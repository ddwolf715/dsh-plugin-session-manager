import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildManifest,
  collectSessionArtifacts,
  exportFileName,
  normalizeExportIds,
  sessionManifest,
  writeZipArchive,
} from '../index.js'
import { readZip } from './zip-reader.js'

test('writeZipArchive produces a readable ZIP32 archive', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sm-export-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const artifactPath = join(directory, 'artifact-中文.txt')
  await writeFile(artifactPath, 'hello 世界', 'utf8')
  const archivePath = join(directory, 'export.zip')
  const entries = [
    { name: 'manifest.json', data: '{"format":"dsh-session-export","version":1}\n' },
    { name: 'sessions/session-a/session.jsonl', data: '{"type":"message"}\n{"type":"tool/call"}\n' },
    { name: 'sessions/session-a/artifacts/artifact-中文.txt', path: artifactPath, size: Buffer.byteLength('hello 世界') },
    { name: 'sessions/session-a/artifacts/empty.txt', data: '' },
  ]

  const info = await writeZipArchive(entries, archivePath, { mtime: new Date('2026-12-04T07:30:00Z') })
  const archive = readZip(await readFile(archivePath))
  assert.equal(archive.entries.length, entries.length)
  assert.deepEqual(archive.entries.map(entry => entry.name), entries.map(entry => entry.name))
  assert.equal(archive.entries[0].data.toString('utf8'), entries[0].data)
  assert.equal(archive.entries[2].data.toString('utf8'), 'hello 世界')
  assert.equal(archive.entries[3].data.length, 0)
  for (const entry of archive.entries) {
    assert.equal(entry.flags & 0x800, 0x800, `${entry.name} should carry the UTF-8 flag`)
    assert.equal(entry.flags & 0x08, 0x08, `${entry.name} should carry a data descriptor`)
  }
  assert.equal((await stat(archivePath)).size, info.size)
  assert.equal(info.entries, entries.length)
})

test('writeZipArchive rejects unsafe entry names and oversized archives', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sm-export-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await assert.rejects(
    writeZipArchive([{ name: '../escape.txt', data: 'x' }], join(directory, 'escape.zip')),
    error => error.code === 'export-failed',
  )
  await assert.rejects(
    writeZipArchive([{ name: 'big.bin', data: Buffer.alloc(2048) }], join(directory, 'big.zip'), { maxBytes: 10 }),
    error => error.code === 'export-too-large',
  )
})

test('sessionManifest keeps workspace name and path for the future importer', () => {
  const manifest = buildManifest([{
    id: 'session-a',
    title: '会话标题',
    header: { type: 'session', version: 4, id: 'session-a', createdAt: 123, cwd: '/work/app' },
    inheritedEventCount: 2,
    eventCount: 9,
    sizeBytes: 42,
    archived: true,
    pinned: false,
    workspace: { id: 'ws-1', title: '应用', path: '/work/app', directoryExists: true },
    files: [{ path: 'sessions/session-a/session.jsonl', role: 'events', size: 10 }],
    skipped: ['link.md'],
  }], '2026-12-04T07:30:00.000Z')

  assert.equal(manifest.format, 'dsh-session-export')
  assert.equal(manifest.version, 1)
  assert.equal(manifest.exportedAt, '2026-12-04T07:30:00.000Z')
  assert.deepEqual(manifest.generator, { name: '@local/session-manager', version: '1.1.0' })
  const session = manifest.sessions[0]
  assert.equal(session.id, 'session-a')
  assert.equal(session.title, '会话标题')
  assert.equal(session.createdAt, 123)
  assert.equal(session.cwd, '/work/app')
  assert.equal(session.archived, true)
  assert.equal(session.inheritedEventCount, 2)
  assert.equal(session.eventCount, 9)
  assert.deepEqual(session.header, { type: 'session', version: 4, id: 'session-a', createdAt: 123, cwd: '/work/app' })
  assert.deepEqual(session.workspace, { id: 'ws-1', title: '应用', path: '/work/app', directoryExists: true })
  assert.deepEqual(session.files, [{ path: 'sessions/session-a/session.jsonl', role: 'events', size: 10 }])
  assert.deepEqual(session.skipped, ['link.md'])
})

test('sessionManifest falls back to cwd when the workspace path is missing', () => {
  const session = sessionManifest({
    id: 'session-b',
    header: { createdAt: 7, cwd: '/fallback' },
    workspace: { id: '', title: '', path: '' },
  })
  assert.equal(session.workspace.path, '/fallback')
  assert.equal(session.workspace.directoryExists, false)
  assert.equal(session.createdAt, 7)
})

test('normalizeExportIds validates, deduplicates, and limits the request', () => {
  assert.deepEqual(normalizeExportIds(['session-a', 'session-b', 'session-a']), ['session-a', 'session-b'])
  assert.throws(() => normalizeExportIds([]), error => error.code === 'export-empty')
  assert.throws(() => normalizeExportIds('session-a'), error => error.code === 'export-empty')
  assert.throws(() => normalizeExportIds(['../escape']), error => error.code === 'bad-session-id')
  assert.throws(
    () => normalizeExportIds(Array.from({ length: 201 }, (_, index) => `session-${index}`)),
    error => error.code === 'export-too-large',
  )
})

test('collectSessionArtifacts skips the log, locks, junk, and symlinks', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sm-artifacts-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const sessionDirectory = join(root, 'session-a')
  await mkdir(join(sessionDirectory, 'artifacts', 'sub'), { recursive: true })
  const logPath = join(sessionDirectory, 'session.v4.jsonl.zstd')
  await writeFile(logPath, 'log')
  await writeFile(join(sessionDirectory, 'session.lock'), 'lock')
  await writeFile(join(sessionDirectory, '.DS_Store'), 'junk')
  await writeFile(join(sessionDirectory, 'notes.md'), 'notes')
  await writeFile(join(sessionDirectory, 'artifacts', 'report.pdf'), 'pdf')
  await writeFile(join(sessionDirectory, 'artifacts', 'sub', '中文.txt'), '中文')
  await symlink(join(sessionDirectory, 'notes.md'), join(sessionDirectory, 'link.md'))

  const collected = await collectSessionArtifacts(sessionDirectory, logPath)
  assert.deepEqual(collected.files.map(file => file.relative), [
    'artifacts/report.pdf',
    'artifacts/sub/中文.txt',
    'notes.md',
  ])
  assert.deepEqual(collected.skipped, ['link.md'])
  assert.equal(collected.totalBytes, 3 + 6 + 5)
})

test('exportFileName uses a local timestamp', () => {
  assert.equal(
    exportFileName(new Date(2026, 11, 4, 15, 30, 12)),
    'session-export-20261204-153012.zip',
  )
})
