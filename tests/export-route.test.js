import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readZip, sha256 } from './zip-reader.js'

const TEST_HOME = await mkdtemp(join(tmpdir(), 'sm-route-home-'))
process.env.DSH_HOME = TEST_HOME
const { apply } = await import('../index.js')

after(() => rm(TEST_HOME, { recursive: true, force: true }))

const TITLES = { 'session-a': '会话 A', 'session-b': '会话 B' }

/**
 * Start a real HTTP server backed by the plugin's export route and a fake Host context.
 * @returns {Promise<{url: string, workspacePath: string, attachmentId: string, attachmentBytes: Buffer, resumePath: string, close: () => Promise<void>}>} fixture.
 */
async function startExportServer() {
  const root = await mkdtemp(join(tmpdir(), 'sm-route-test-'))
  const workspacePath = join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  const resumePath = join(workspacePath, 'Bill-resume.md')
  const resumeBytes = Buffer.from('# Bill\n\nresume body\n', 'utf8')
  await writeFile(resumePath, resumeBytes)
  const attachmentBytes = Buffer.from('fake-png-bytes', 'utf8')
  const attachmentId = `sha256:${createHash('sha256').update(attachmentBytes).digest('hex')}`
  const attachmentPath = join(TEST_HOME, 'attachments', 'v1', 'objects', attachmentId.slice(7, 9), attachmentId.slice(7))
  await mkdir(join(TEST_HOME, 'attachments', 'v1', 'objects', attachmentId.slice(7, 9)), { recursive: true })
  await writeFile(attachmentPath, attachmentBytes)

  const sessions = {}
  for (const id of ['session-a', 'session-b']) {
    const directory = join(root, 'sessions', 'ws', id)
    await mkdir(directory, { recursive: true })
    const logPath = join(directory, 'session.v4.jsonl.zstd')
    await writeFile(logPath, `fake-log-${id}`)
    await writeFile(join(directory, 'session.lock'), '')
    sessions[id] = {
      logPath,
      header: {
        type: 'session',
        version: 4,
        id,
        createdAt: 1795403580952,
        cwd: workspacePath,
        isSeeded: false,
        delegationDepth: 0,
      },
      events: id === 'session-a'
        ? [
          { type: 'deliverables/presented', data: { turn: 1, files: [{ path: resumePath }, { path: join(workspacePath, 'missing.pdf') }] } },
          { type: 'message', data: { content: [{ type: 'text', text: 'hi' }, { type: 'image', attachment: { attachmentId, mediaType: 'image/png', bytes: attachmentBytes.length, name: 'preview.png' } }] } },
        ]
        : [{ type: 'message', data: { text: 'second' } }],
    }
  }
  await writeFile(join(root, 'sessions', 'ws', 'session-a', 'notes.txt'), 'artifact')

  let handler
  const ctx = {
    effect(callback) { callback() },
    logger: { warn() {} },
    webServer: {
      register(definition) {
        handler = definition.handler
        return () => {}
      },
    },
    workspaceRegistry: {
      list() {
        return [{ id: 'ws-1', title: '演示工作区', path: workspacePath, sessionIds: Object.keys(sessions) }]
      },
      archivedSessionIds: [],
      pinnedSessionIds: [],
      get() { return undefined },
    },
    sessionPersistence: {
      async stat(id) {
        const session = sessions[id]
        return session === undefined
          ? undefined
          : { header: session.header, location: { path: session.logPath }, sizeBytes: 12 }
      },
      async open(id) {
        const session = sessions[id]
        if (session === undefined) throw new Error(`unexpected session: ${id}`)
        let delivered = false
        return {
          header: session.header,
          inheritedEventCount: 0,
          async read() {
            if (delivered) return { events: [] }
            delivered = true
            return { events: session.events }
          },
          async close() {},
        }
      },
    },
    sessionQuery: {
      async readTitleSnapshots(ids) {
        return ids.map(id => ({ status: 'fulfilled', sessionId: id, value: { title: { title: TITLES[id] } } }))
      },
    },
  }
  apply(ctx)
  assert.equal(typeof handler, 'function')
  const server = http.createServer((request, response) => { handler(request, response) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    url: `http://127.0.0.1:${address.port}`,
    workspacePath,
    attachmentId,
    attachmentBytes,
    resumePath,
    async close() {
      await new Promise(resolve => server.close(resolve))
      await rm(root, { recursive: true, force: true })
    },
  }
}

async function requestExport(fixture, body) {
  return fetch(`${fixture.url}/session-manager/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

test('POST /session-manager/export bundles presented deliverables and attachments', async (t) => {
  const fixture = await startExportServer()
  t.after(() => fixture.close())
  const response = await requestExport(fixture, {
    sessionIds: ['session-a', 'session-b'],
    options: { includeArtifacts: true },
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') || '', /application\/zip/u)
  assert.match(response.headers.get('content-disposition') || '', /session-export-\d{8}-\d{6}\.zip/u)
  assert.equal(response.headers.get('x-session-manager-export-sessions'), '2')
  assert.equal(response.headers.get('x-session-manager-export-artifacts'), '2')
  assert.equal(response.headers.get('x-session-manager-export-skipped'), '1')
  assert.equal(response.headers.get('x-session-manager-export-encrypted'), 'false')

  const archive = readZip(Buffer.from(await response.arrayBuffer()))
  assert.deepEqual(archive.entries.map(entry => entry.name), [
    'manifest.json',
    'sessions/session-a/session.jsonl',
    'sessions/session-a/artifacts/notes.txt',
    'sessions/session-b/session.jsonl',
    'workspaces/ws-1/files/Bill-resume.md',
    `attachments/${fixture.attachmentId.slice(7)}`,
  ])

  const manifest = JSON.parse(archive.entries[0].data.toString('utf8'))
  assert.equal(manifest.version, 1)
  assert.deepEqual(manifest.options, { includeArtifacts: true, encrypted: false, encryption: 'none' })
  assert.deepEqual(manifest.workspaces, [{
    id: 'ws-1',
    title: '演示工作区',
    path: fixture.workspacePath,
    directoryExists: true,
  }])
  const first = manifest.sessions[0]
  assert.equal(first.eventCount, 2)
  assert.deepEqual(first.files.map(file => file.role), ['events', 'artifact', 'workspace-file', 'attachment'])
  const workspaceFile = first.files[2]
  assert.equal(workspaceFile.relativePath, 'Bill-resume.md')
  assert.equal(workspaceFile.sourcePath, fixture.resumePath)
  assert.equal(workspaceFile.sha256, sha256(Buffer.from('# Bill\n\nresume body\n', 'utf8')))
  const attachment = first.files[3]
  assert.equal(attachment.attachmentId, fixture.attachmentId)
  assert.equal(attachment.mediaType, 'image/png')
  assert.equal(attachment.name, 'preview.png')
  assert.deepEqual(first.skipped, [{ sourcePath: join(fixture.workspacePath, 'missing.pdf'), reason: 'missing' }])
  assert.equal(first.skippedCount, 1)

  const resumeEntry = archive.entries.find(entry => entry.name === 'workspaces/ws-1/files/Bill-resume.md')
  assert.deepEqual(resumeEntry.data, Buffer.from('# Bill\n\nresume body\n', 'utf8'))
  const attachmentEntry = archive.entries.find(entry => entry.name === `attachments/${fixture.attachmentId.slice(7)}`)
  assert.deepEqual(attachmentEntry.data, fixture.attachmentBytes)
})

test('includeArtifacts=false keeps only session history and V1 session-directory files', async (t) => {
  const fixture = await startExportServer()
  t.after(() => fixture.close())
  const response = await requestExport(fixture, {
    sessionIds: ['session-a'],
    options: { includeArtifacts: false },
  })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-session-manager-export-artifacts'), '0')
  assert.equal(response.headers.get('x-session-manager-export-skipped'), '0')
  const archive = readZip(Buffer.from(await response.arrayBuffer()))
  assert.deepEqual(archive.entries.map(entry => entry.name), [
    'manifest.json',
    'sessions/session-a/session.jsonl',
    'sessions/session-a/artifacts/notes.txt',
  ])
  const manifest = JSON.parse(archive.entries[0].data.toString('utf8'))
  assert.equal(manifest.options.includeArtifacts, false)
  assert.deepEqual(manifest.sessions[0].skipped, [])
})

test('encrypted export can be read with the password only', async (t) => {
  const fixture = await startExportServer()
  t.after(() => fixture.close())
  const response = await requestExport(fixture, {
    sessionIds: ['session-a'],
    options: { includeArtifacts: true, encrypt: true, encryption: 'zipcrypto', password: 'secret123' },
  })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-session-manager-export-encrypted'), 'true')
  const bytes = Buffer.from(await response.arrayBuffer())
  assert.throws(() => readZip(bytes), /encrypted/u)
  const archive = readZip(bytes, { password: 'secret123' })
  const manifest = JSON.parse(archive.entries[0].data.toString('utf8'))
  assert.deepEqual(manifest.options, { includeArtifacts: true, encrypted: true, encryption: 'zipcrypto' })
  assert.ok(archive.entries.some(entry => entry.name === 'workspaces/ws-1/files/Bill-resume.md'))
  assert.ok(!archive.entries.some(entry => entry.name.endsWith('.tmp')))
})

test('export password rules are enforced by the Host', async (t) => {
  const fixture = await startExportServer()
  t.after(() => fixture.close())
  const missing = await requestExport(fixture, {
    sessionIds: ['session-a'],
    options: { encrypt: true },
  })
  assert.equal(missing.status, 400)
  assert.equal((await missing.json()).code, 'export-password-missing')
  const tooShort = await requestExport(fixture, {
    sessionIds: ['session-a'],
    options: { encrypt: true, password: 'short' },
  })
  assert.equal(tooShort.status, 400)
  assert.equal((await tooShort.json()).code, 'export-password-too-short')
})

test('legacy requests without options keep V1 semantics', async (t) => {
  const fixture = await startExportServer()
  t.after(() => fixture.close())
  const response = await requestExport(fixture, { sessionIds: ['session-a'] })
  assert.equal(response.status, 200)
  const archive = readZip(Buffer.from(await response.arrayBuffer()))
  const manifest = JSON.parse(archive.entries[0].data.toString('utf8'))
  assert.equal(manifest.version, 1)
  assert.deepEqual(manifest.options, { includeArtifacts: false, encrypted: false, encryption: 'none' })
  assert.ok(!archive.entries.some(entry => entry.name.startsWith('workspaces/') || entry.name.startsWith('attachments/')))
})

test('POST /session-manager/export reports validation failures as JSON', async (t) => {
  const fixture = await startExportServer()
  t.after(() => fixture.close())

  const missing = await requestExport(fixture, { sessionIds: ['session-missing'] })
  assert.equal(missing.status, 404)
  assert.match(missing.headers.get('content-type') || '', /application\/json/u)
  assert.deepEqual(await missing.json(), {
    ok: false,
    code: 'session-not-found',
    error: 'The session storage for "session-missing" was not found.',
  })

  const empty = await requestExport(fixture, { sessionIds: [] })
  assert.equal(empty.status, 400)
  assert.equal((await empty.json()).code, 'export-empty')

  const traversal = await requestExport(fixture, { sessionIds: ['../escape'] })
  assert.equal(traversal.status, 400)
  assert.equal((await traversal.json()).code, 'bad-session-id')
})
