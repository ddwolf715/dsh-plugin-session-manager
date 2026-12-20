import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildManifest,
  collectSessionArtifacts,
  exportFileName,
  extractAttachmentRefs,
  extractPresentedPaths,
  normalizeExportIds,
  sessionManifest,
  validateExportOptions,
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
    assert.equal((entry.externalAttributes >>> 16) & 0o777, 0o644, `${entry.name} should be world-readable`)
  }
  assert.equal((await stat(archivePath)).size, info.size)
  assert.equal(info.entries, entries.length)
  assert.equal(info.encrypted, false)
})

test('writeZipArchive encrypts every entry with ZipCrypto', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sm-export-encrypted-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const archivePath = join(directory, 'export.zip')
  const entries = [
    { name: 'manifest.json', data: '{"format":"dsh-session-export","version":1}\n' },
    { name: 'sessions/session-a/session.jsonl', data: '{"type":"message"}\n' },
    { name: 'sessions/session-a/artifacts/report.txt', data: 'confidential report' },
  ]
  const info = await writeZipArchive(entries, archivePath, { password: 'secret123', mtime: new Date('2026-12-04T07:30:00Z') })
  assert.equal(info.encrypted, true)
  const bytes = await readFile(archivePath)
  assert.throws(() => readZip(bytes), /encrypted/u)
  assert.throws(() => readZip(bytes, { password: 'wrong-password' }), /password is incorrect/u)
  const archive = readZip(bytes, { password: 'secret123' })
  assert.deepEqual(archive.entries.map(entry => entry.name), entries.map(entry => entry.name))
  for (const entry of archive.entries) {
    assert.equal(entry.flags & 0x1, 0x1, `${entry.name} should be encrypted`)
    assert.equal(entry.flags & 0x08, 0, `${entry.name} should not use a data descriptor`)
  }
  assert.equal(archive.entries[0].data.toString('utf8'), entries[0].data)
  assert.equal(archive.entries[2].data.toString('utf8'), entries[2].data)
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

test('manifest v2 carries workspace index, options, file roles, and skipped records', () => {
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
    files: [
      { path: 'sessions/session-a/session.jsonl', role: 'events', size: 10 },
      { path: 'workspaces/ws-1/files/Bill-resume.pdf', role: 'workspace-file', size: 20, sourcePath: '/work/app/Bill-resume.pdf', relativePath: 'Bill-resume.pdf', sha256: 'abc' },
    ],
    skipped: [{ sourcePath: '/work/app/old.png', reason: 'missing' }],
    skippedCount: 3,
  }], { includeArtifacts: true, encrypted: true }, '2026-12-04T07:30:00.000Z')

  assert.equal(manifest.format, 'dsh-session-export')
  assert.equal(manifest.version, 1)
  assert.equal(manifest.exportedAt, '2026-12-04T07:30:00.000Z')
  assert.deepEqual(manifest.generator, { name: '@ddwolf715/dsh-plugin-session-manager', version: '1.3.1' })
  assert.deepEqual(manifest.options, { includeArtifacts: true, encrypted: true, encryption: 'zipcrypto' })
  assert.deepEqual(manifest.workspaces, [{ id: 'ws-1', title: '应用', path: '/work/app', directoryExists: true }])
  const session = manifest.sessions[0]
  assert.equal(session.id, 'session-a')
  assert.equal(session.createdAt, 123)
  assert.equal(session.archived, true)
  assert.equal(session.inheritedEventCount, 2)
  assert.equal(session.eventCount, 9)
  assert.deepEqual(session.header, { type: 'session', version: 4, id: 'session-a', createdAt: 123, cwd: '/work/app' })
  assert.deepEqual(session.workspace, { id: 'ws-1', title: '应用', path: '/work/app', directoryExists: true })
  assert.deepEqual(session.files[1], {
    path: 'workspaces/ws-1/files/Bill-resume.pdf',
    role: 'workspace-file',
    size: 20,
    sourcePath: '/work/app/Bill-resume.pdf',
    relativePath: 'Bill-resume.pdf',
    sha256: 'abc',
  })
  assert.deepEqual(session.skipped, [{ sourcePath: '/work/app/old.png', reason: 'missing' }])
  assert.equal(session.skippedCount, 3)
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

test('validateExportOptions enforces password rules', () => {
  assert.deepEqual(validateExportOptions(undefined), { includeArtifacts: false, encrypt: false, password: '' })
  assert.deepEqual(validateExportOptions({ includeArtifacts: true }), { includeArtifacts: true, encrypt: false, password: '' })
  assert.deepEqual(validateExportOptions({ encrypt: true, encryption: 'zipcrypto', password: 'secret123' }), {
    includeArtifacts: false,
    encrypt: true,
    password: 'secret123',
  })
  assert.throws(() => validateExportOptions({ encrypt: true }), error => error.code === 'export-password-missing')
  assert.throws(() => validateExportOptions({ encrypt: true, password: 'short' }), error => error.code === 'export-password-too-short')
  assert.throws(() => validateExportOptions({ encryption: 'aes-256' }), error => error.code === 'bad-options')
})

test('extractPresentedPaths reads presented and present-tool references', () => {
  assert.deepEqual(
    extractPresentedPaths({ type: 'deliverables/presented', data: { files: [{ path: '/work/a.md' }, '/work/b.pdf'] } }),
    ['/work/a.md', '/work/b.pdf'],
  )
  assert.deepEqual(
    extractPresentedPaths({ type: 'tool/call', data: { name: 'present', arguments: JSON.stringify({ files: [{ path: '/work/c.md' }] }) } }),
    ['/work/c.md'],
  )
  assert.deepEqual(
    extractPresentedPaths({ type: 'tool/ptc-dispatch', data: { name: 'present', arguments: { files: ['/work/d.png'] } } }),
    ['/work/d.png'],
  )
  assert.deepEqual(extractPresentedPaths({ type: 'message', data: {} }), [])
})

test('extractAttachmentRefs finds nested attachment objects', () => {
  const id = `sha256:${'a'.repeat(64)}`
  const refs = extractAttachmentRefs({
    type: 'message',
    data: {
      content: [
        { type: 'text', text: 'hi' },
        { type: 'image', attachment: { attachmentId: id, mediaType: 'image/png', bytes: 12, name: 'preview.png' } },
      ],
    },
  })
  assert.deepEqual(refs, [{ attachmentId: id, mediaType: 'image/png', name: 'preview.png', bytes: 12 }])
  assert.deepEqual(extractAttachmentRefs({ type: 'message', data: { content: [{ type: 'image', attachment: { attachmentId: id } }] } }), [
    { attachmentId: id, mediaType: '', name: '', bytes: 0 },
  ],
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
