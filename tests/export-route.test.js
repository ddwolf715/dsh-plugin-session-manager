import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { readZip } from './zip-reader.js'

const TITLES = { 'session-a': '会话 A', 'session-b': '会话 B' }

/**
 * Start a real HTTP server backed by the plugin's export route and a fake Host context.
 * @returns {Promise<{url: string, workspacePath: string, close: () => Promise<void>}>} fixture.
 */
async function startExportServer() {
  const root = await mkdtemp(join(tmpdir(), 'sm-route-test-'))
  const workspacePath = join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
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
        ? [{ type: 'message', data: { text: 'hi' } }, { type: 'tool/call', data: { name: 'bash' } }]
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
    async close() {
      await new Promise(resolve => server.close(resolve))
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('POST /session-manager/export returns one zip for the selected sessions', async (t) => {
  const fixture = await startExportServer()
  t.after(() => fixture.close())
  const response = await fetch(`${fixture.url}/session-manager/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionIds: ['session-a', 'session-b'] }),
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') || '', /application\/zip/u)
  assert.match(response.headers.get('content-disposition') || '', /session-export-\d{8}-\d{6}\.zip/u)

  const archive = readZip(Buffer.from(await response.arrayBuffer()))
  assert.deepEqual(archive.entries.map(entry => entry.name), [
    'manifest.json',
    'sessions/session-a/session.jsonl',
    'sessions/session-a/artifacts/notes.txt',
    'sessions/session-b/session.jsonl',
  ])

  const manifest = JSON.parse(archive.entries[0].data.toString('utf8'))
  assert.equal(manifest.format, 'dsh-session-export')
  assert.equal(manifest.version, 1)
  assert.equal(manifest.generator.name, '@local/session-manager')
  assert.equal(manifest.sessions.length, 2)
  assert.deepEqual(manifest.sessions.map(session => session.id), ['session-a', 'session-b'])
  assert.deepEqual(manifest.sessions.map(session => session.title), ['会话 A', '会话 B'])

  const first = manifest.sessions[0]
  assert.equal(first.eventCount, 2)
  assert.equal(first.inheritedEventCount, 0)
  assert.equal(first.header.cwd, fixture.workspacePath)
  assert.deepEqual(first.workspace, {
    id: 'ws-1',
    title: '演示工作区',
    path: fixture.workspacePath,
    directoryExists: true,
  })
  assert.deepEqual(first.files, [
    { path: 'sessions/session-a/session.jsonl', role: 'events', size: archive.entries[1].uncompressedSize },
    { path: 'sessions/session-a/artifacts/notes.txt', role: 'artifact', size: 8 },
  ])
  assert.deepEqual(first.skipped, [])
  assert.equal(manifest.sessions[1].eventCount, 1)
  assert.ok(!archive.entries.some(entry => entry.name.endsWith('session.lock')))

  const firstEvents = archive.entries[1].data.toString('utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(firstEvents.map(event => event.type), ['message', 'tool/call'])
  assert.equal(archive.entries[2].data.toString('utf8'), 'artifact')
  const secondEvents = archive.entries[3].data.toString('utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(secondEvents.map(event => event.data.text), ['second'])
})

test('POST /session-manager/export reports validation failures as JSON', async (t) => {
  const fixture = await startExportServer()
  t.after(() => fixture.close())

  const missing = await fetch(`${fixture.url}/session-manager/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionIds: ['session-missing'] }),
  })
  assert.equal(missing.status, 404)
  assert.match(missing.headers.get('content-type') || '', /application\/json/u)
  assert.deepEqual(await missing.json(), {
    ok: false,
    code: 'session-not-found',
    error: 'The session storage for "session-missing" was not found.',
  })

  const empty = await fetch(`${fixture.url}/session-manager/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionIds: [] }),
  })
  assert.equal(empty.status, 400)
  assert.equal((await empty.json()).code, 'export-empty')

  const traversal = await fetch(`${fixture.url}/session-manager/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionIds: ['../escape'] }),
  })
  assert.equal(traversal.status, 400)
  assert.equal((await traversal.json()).code, 'bad-session-id')
})
