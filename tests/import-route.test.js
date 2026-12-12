import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const TEST_HOME = await mkdtemp(join(tmpdir(), 'sm-import-home-'))
process.env.DSH_HOME = TEST_HOME
const { apply, writeZipArchive, rewriteImportEvent } = await import('../index.js')
after(() => rm(TEST_HOME, { recursive: true, force: true }))
const PLUGIN_TRASH = fileURLToPath(new URL('../trash', import.meta.url))
const createdTrashIds = new Set()
after(() => Promise.all([...createdTrashIds].map(id => rm(join(PLUGIN_TRASH, id), { recursive: true, force: true }))))

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function buildFixture({ encrypted = false, password, extraEvents = [] } = {}) {
  const oldWorkspace = '/old/source-workspace'
  const sessionId = 'session-import-a'
  const noteContent = Buffer.from('# imported notes\n')
  const attachmentBytes = Buffer.from('fake-image-bytes')
  const attachmentHex = sha256Hex(attachmentBytes)
  const externalBytes = Buffer.from('external content')
  const externalSha = sha256Hex(externalBytes)
  const externalSourcePath = '/tmp/dsh-import-external.txt'
  const events = [
    { type: 'deliverables/presented', data: { turn: 1, files: [{ path: `${oldWorkspace}/notes.md`, description: 'notes' }] } },
    { type: 'tool/call', data: { turn: 1, step: 1, callId: 'call-1', name: 'bash', arguments: JSON.stringify({ command: `cd ${oldWorkspace} && cat notes.md && cat ${externalSourcePath}`, description: 'read' }) } },
    ...extraEvents,
  ]
  const sessionJsonl = `${events.map(event => JSON.stringify(event)).join('\n')}\n`
  const manifest = {
    format: 'dsh-session-export',
    version: 1,
    exportedAt: '2026-12-04T00:00:00.000Z',
    generator: { name: '@local/session-manager', version: '1.2.0' },
    options: { includeArtifacts: true, encrypted, encryption: encrypted ? 'zipcrypto' : 'none' },
    workspaces: [{ id: 'ws-source', title: '源工作区', path: oldWorkspace, directoryExists: true }],
    sessions: [{
      id: sessionId,
      title: '待导入会话',
      createdAt: 1,
      header: { type: 'session', version: 4, id: sessionId, createdAt: 1, cwd: oldWorkspace, isSeeded: false, delegationDepth: 0 },
      inheritedEventCount: 0,
      eventCount: events.length,
      sizeBytes: 10,
      archived: true,
      pinned: true,
      workspace: { id: 'ws-source', title: '源工作区', path: oldWorkspace, directoryExists: true },
      files: [
        { path: `sessions/${sessionId}/session.jsonl`, role: 'events', size: Buffer.byteLength(sessionJsonl) },
        { path: 'workspaces/ws-source/files/notes.md', role: 'workspace-file', size: noteContent.length, sourcePath: `${oldWorkspace}/notes.md`, relativePath: 'notes.md', sha256: sha256Hex(noteContent) },
        { path: `attachments/${attachmentHex}`, role: 'attachment', size: attachmentBytes.length, attachmentId: `sha256:${attachmentHex}`, mediaType: 'image/png', name: 'preview.png', sha256: attachmentHex },
        { path: `files/external/${externalSha.slice(0, 2)}/${externalSha}`, role: 'external-file', size: externalBytes.length, sourcePath: externalSourcePath, sha256: externalSha },
      ],
      skipped: [],
      skippedCount: 0,
    }],
  }
  const entries = [
    { name: 'manifest.json', data: `${JSON.stringify(manifest, null, 2)}\n` },
    { name: `sessions/${sessionId}/session.jsonl`, data: sessionJsonl },
    { name: 'workspaces/ws-source/files/notes.md', data: noteContent },
    { name: `attachments/${attachmentHex}`, data: attachmentBytes },
    { name: `files/external/${externalSha.slice(0, 2)}/${externalSha}`, data: externalBytes },
  ]
  return { oldWorkspace, sessionId, noteContent, attachmentHex, externalBytes, externalSha, externalSourcePath, manifest, entries }
}

async function buildZip(fixture, { encrypted = false, password } = {}) {
  const directory = await mkdtemp(join(TEST_HOME, 'zip-'))
  const zipPath = join(directory, 'export.zip')
  await writeZipArchive(fixture.entries, zipPath, encrypted ? { password } : {})
  return readFile(zipPath)
}

async function writeFolderFixture(fixture, directory) {
  for (const entry of fixture.entries) {
    const absolute = join(directory, entry.name)
    await mkdir(join(absolute, '..'), { recursive: true })
    await writeFile(absolute, entry.data)
  }
  return directory
}

async function createFixtureServer(workspacePaths) {
  const sessionsRoot = await mkdtemp(join(TEST_HOME, 'sessions-'))
  const state = {
    sessions: new Map(),
    existingIds: new Set(),
    attached: [],
    archived: [],
    pinned: [],
    archivedIds: [],
    pinnedIds: [],
    failCreateOnce: null,
  }
  const workspaces = workspacePaths.map((path, index) => ({
    id: `ws-target-${index + 1}`,
    title: `目标工作区${index + 1}`,
    path,
    sessionIds: [],
    status: async () => 'ok',
    async attachSession(id) {
      state.attached.push(id)
      if (!this.sessionIds.includes(id)) this.sessionIds = [id, ...this.sessionIds]
    },
    async detachSession(id) {
      this.sessionIds = this.sessionIds.filter(candidate => candidate !== id)
    },
  }))
  let handler
  const ctx = {
    effect(callback) { callback() },
    logger: { warn() {} },
    // The target Host advertises only the configured presets here; the
    // experimental "auto" preset needs a live integration.
    get(name) {
      return name === 'permissionPresets' ? { names: ['workspace-write', 'danger-full-access', 'read-only'] } : undefined
    },
    webServer: { register(definition) { handler = definition.handler; return () => {} } },
    waterfall() { return Promise.resolve([]) },
    sessionQuery: {
      async readTitleSnapshots(ids) {
        return ids.map(id => ({ status: 'fulfilled', sessionId: id, value: {} }))
      },
    },
    workspaceRegistry: {
      list() { return workspaces },
      get(id) { return workspaces.find(workspace => workspace.id === id) },
      get archivedSessionIds() { return state.archivedIds },
      get pinnedSessionIds() { return state.pinnedIds },
      async archiveSession(id) {
        state.archived.push(id)
        if (!state.archivedIds.includes(id)) state.archivedIds.push(id)
        state.pinnedIds = state.pinnedIds.filter(candidate => candidate !== id)
      },
      async unarchiveSession(id) {
        state.archivedIds = state.archivedIds.filter(candidate => candidate !== id)
      },
      async pinSession(id) {
        state.pinned.push(id)
        if (!state.pinnedIds.includes(id)) state.pinnedIds.unshift(id)
      },
      async unpinSession(id) {
        state.pinnedIds = state.pinnedIds.filter(candidate => candidate !== id)
      },
    },
    sessionPersistence: {
      async stat(id) {
        if (state.existingIds.has(id)) {
          return { header: { id }, location: { path: join(sessionsRoot, id, 'session.log') }, sizeBytes: 0 }
        }
        const directory = join(sessionsRoot, id)
        const directoryExists = await stat(directory).then(() => true, () => false)
        if (!directoryExists) {
          state.sessions.delete(id)
          return undefined
        }
        const record = state.sessions.get(id)
        if (record === undefined) return undefined
        return { header: record.header, location: { path: join(directory, 'session.log') }, sizeBytes: 0 }
      },
      async create(header, options) {
        const id = String(header.id)
        if (state.failCreateOnce === id) {
          state.failCreateOnce = null
          throw new Error('injected create failure')
        }
        const directory = join(sessionsRoot, id)
        const directoryExists = await stat(directory).then(() => true, () => false)
        if (directoryExists) throw new Error('session "' + id + '" already exists')
        await mkdir(directory, { recursive: true })
        const record = {
          header,
          options: options || {},
          inheritedEventCount: Number(options?.inheritedEventCount) || 0,
          events: [],
        }
        state.sessions.set(id, record)
        return {
          async append(batch) { record.events.push(...batch) },
          async flush() {},
          async close() {},
        }
      },
      async open(id) {
        if (state.failOpen) throw new Error('format v4 log is invalid: tool/call mismatch')
        const record = state.sessions.get(id)
        const directory = join(sessionsRoot, id)
        const directoryExists = await stat(directory).then(() => true, () => false)
        if (record === undefined || !directoryExists) throw new Error('session "' + id + '" not found')
        return {
          header: record.header,
          inheritedEventCount: record.inheritedEventCount,
          async read(offset = 0, limit = 250) { return { events: record.events.slice(offset, offset + limit) } },
          async close() {},
        }
      },
      async list() {
        const snapshots = []
        for (const [id, record] of state.sessions) {
          const directoryExists = await stat(join(sessionsRoot, id)).then(() => true, () => false)
          if (!directoryExists) continue
          snapshots.push({ header: record.header, location: { path: join(sessionsRoot, id, 'session.log') }, sizeBytes: 0 })
        }
        return snapshots
      },
    },
  }
  apply(ctx)
  const server = http.createServer((request, response) => handler(request, response))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const postJson = async (pathname, body) => {
    const response = await fetch(`${base}${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    let data = {}
    try { data = await response.json() } catch { data = {} }
    return { status: response.status, data }
  }
  const upload = async zipBuffer => {
    const response = await fetch(`${base}/session-manager/import/upload`, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: zipBuffer })
    return { status: response.status, data: await response.json() }
  }
  return {
    base,
    state,
    workspaces,
    sessionsRoot,
    postJson,
    upload,
    async close() { await new Promise(resolve => server.close(resolve)) },
  }
}

async function makeWorkspace() {
  const path = await mkdtemp(join(TEST_HOME, 'workspace-'))
  return path
}

async function seedExistingSession(server, { id, title, cwd, events = [], archived = false, pinned = false, createdAt = 12345 }) {
  const header = {
    type: 'session',
    version: 4,
    id,
    createdAt,
    cwd,
    isSeeded: false,
    delegationDepth: 0,
  }
  await mkdir(join(server.sessionsRoot, id), { recursive: true })
  server.state.sessions.set(id, { header, options: {}, inheritedEventCount: 0, events, title })
  server.workspaces[0].sessionIds = [id, ...server.workspaces[0].sessionIds.filter(candidate => candidate !== id)]
  if (archived) {
    server.state.archivedIds.push(id)
    server.state.archived.push(id)
  }
  if (pinned) {
    server.state.pinnedIds.push(id)
    server.state.pinned.push(id)
  }
  return header
}

function localEvents(text) {
  return [{
    type: 'assistant/message',
    seq: 0,
    time: 1,
    data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
  }]
}

async function readTrashEntry(id) {
  createdTrashIds.add(id)
  const directory = join(PLUGIN_TRASH, id)
  const meta = JSON.parse(await readFile(join(directory, 'trash-meta.json'), 'utf8'))
  return { directory, meta }
}

function packageSessionEvents(fixture) {
  const entry = fixture.entries.find(candidate => candidate.name === 'sessions/' + fixture.sessionId + '/session.jsonl')
  return entry.data.trim().split('\n').filter(line => line !== '').map(line => JSON.parse(line))
}

function rewrittenSessionEvents(fixture, targetPath) {
  const externalTarget = join(TEST_HOME, 'imported-files', fixture.externalSha, 'dsh-import-external.txt')
  return packageSessionEvents(fixture).map(event => rewriteImportEvent(event, {
    workspacePaths: [[fixture.oldWorkspace, targetPath]],
    externalPaths: [[fixture.externalSourcePath, externalTarget]],
  }))
}

test('imports a ZIP package and rewrites references', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())

  const uploaded = await fixtureServer.upload(zipBuffer)
  assert.equal(uploaded.status, 200)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  assert.equal(inspected.status, 200)
  assert.equal(inspected.data.groups.length, 1)
  const session = inspected.data.groups[0].sessions[0]
  assert.equal(session.id, fixture.sessionId)
  assert.equal(session.exists, false)
  assert.deepEqual(inspected.data.groups[0].counts, { workspaceFiles: 1, externalFiles: 1, attachments: 1, missingFiles: 0 })

  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.imported.length, 1)
  assert.equal(applied.data.failed.length, 0)
  assert.equal(applied.data.files.restored, 1)
  assert.equal(applied.data.files.externalRestored, 1)
  assert.equal(applied.data.attachments.restored, 1)

  assert.deepEqual(await readFile(join(targetPath, 'notes.md')), fixture.noteContent)
  const attachmentPath = join(TEST_HOME, 'attachments', 'v1', 'objects', fixture.attachmentHex.slice(0, 2), fixture.attachmentHex)
  assert.deepEqual(await readFile(attachmentPath), Buffer.from('fake-image-bytes'))
  const importedExternalPath = join(TEST_HOME, 'imported-files', fixture.externalSha, 'dsh-import-external.txt')
  assert.deepEqual(await readFile(importedExternalPath), fixture.externalBytes)

  const record = fixtureServer.state.sessions.get(fixture.sessionId)
  assert.equal(record.header.cwd, targetPath)
  assert.equal(record.events.length, 2)
  assert.equal(record.events[0].data.files[0].path, join(targetPath, 'notes.md'))
  const args = JSON.parse(record.events[1].data.arguments)
  assert.match(args.command, new RegExp(targetPath.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')))
  assert.match(args.command, new RegExp(importedExternalPath.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')))
  assert.deepEqual(fixtureServer.state.attached, [fixture.sessionId])
  assert.deepEqual(fixtureServer.state.archived, [fixture.sessionId])
  assert.deepEqual(fixtureServer.state.pinned, [fixture.sessionId])
})

test('drops a permission preset the target Host cannot restore', async (t) => {
  const fixture = buildFixture({
    extraEvents: [
      { type: 'permission/preset', data: { preset: 'auto' } },
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
    ],
  })
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())

  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.imported.length, 1)
  assert.equal(applied.data.failed.length, 0)
  assert.ok(applied.data.warnings.some(warning => warning.code === 'import-permission-preset-dropped'))
  const record = fixtureServer.state.sessions.get(fixture.sessionId)
  assert.equal(record.events.some(event => event.type === 'permission/preset'), false)
  // The knob events stay, so the session's effective permissions are preserved.
  assert.equal(record.events.some(event => event.type === 'sandbox/mode'), true)
})

test('imports an extracted folder', async (t) => {
  const fixture = buildFixture()
  const sourceFolder = await mkdtemp(join(TEST_HOME, 'folder-'))
  await writeFolderFixture(fixture, sourceFolder)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())

  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'folder', path: sourceFolder })
  assert.equal(inspected.status, 200)
  assert.equal(inspected.data.source.kind, 'folder')
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: inspected.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.imported.length, 1)
  assert.deepEqual(await readFile(join(targetPath, 'notes.md')), fixture.noteContent)
})

test('encrypted ZIP requires the password', async (t) => {
  const fixture = buildFixture({ encrypted: true })
  const zipBuffer = await buildZip(fixture, { encrypted: true, password: 'secret123' })
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())

  const uploaded = await fixtureServer.upload(zipBuffer)
  const missing = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  assert.equal(missing.status, 400)
  assert.equal(missing.data.code, 'import-password-required')
  const wrong = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token, password: 'wrong-password' })
  assert.equal(wrong.status, 400)
  assert.equal(wrong.data.code, 'import-password-incorrect')
  const ok = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token, password: 'secret123' })
  assert.equal(ok.status, 200)
  assert.equal(ok.data.source.encrypted, true)
})

test('rejects old intermediate packages', async (t) => {
  const fixture = buildFixture()
  const oldManifest = {
    format: 'dsh-session-export',
    version: 1,
    exportedAt: '2026-12-04T00:00:00.000Z',
    generator: { name: '@local/session-manager', version: '1.1.0' },
    sessions: [],
  }
  const zipBuffer = await buildZip({ entries: [{ name: 'manifest.json', data: JSON.stringify(oldManifest) }], noteContent: fixture.noteContent })
  const fixtureServer = await createFixtureServer([await makeWorkspace()])
  t.after(() => fixtureServer.close())
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  assert.equal(inspected.status, 400)
  assert.equal(inspected.data.code, 'import-source-unsupported-version')
})

test('skips sessions that already exist', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  fixtureServer.state.existingIds.add(fixture.sessionId)
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  assert.equal(inspected.data.groups[0].sessions[0].exists, true)
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.imported.length, 0)
  assert.equal(applied.data.failed[0].code, 'import-session-exists')
})

test('backs up conflicting workspace files before replacing them', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  await writeFile(join(targetPath, 'notes.md'), '# old local notes\n')
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
  })
  assert.equal(applied.data.files.backedUp, 1)
  assert.equal(applied.data.files.replaced, 1)
  assert.deepEqual(await readFile(join(targetPath, 'notes.md')), fixture.noteContent)
  const backupRoot = join(targetPath, '.dsh-import-backup')
  const stamps = await readdir(backupRoot)
  assert.equal(stamps.length, 1)
  assert.deepEqual(await readFile(join(backupRoot, stamps[0], 'notes.md')), Buffer.from('# old local notes\n'))
})
test('reports attach failure and removes the created session', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  fixtureServer.workspaces[0].attachSession = async () => { throw new Error('workspace attach failed') }
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.imported.length, 0)
  assert.equal(applied.data.failed[0].code, 'import-attach-failed')
  const sessionDirectory = await stat(join(fixtureServer.sessionsRoot, fixture.sessionId)).then(() => 'exists', () => 'missing')
  assert.equal(sessionDirectory, 'missing')
})

test('detects a silent attach drop and reports failure', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  fixtureServer.workspaces[0].attachSession = async () => {}
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
  })
  assert.equal(applied.data.imported.length, 0)
  assert.equal(applied.data.failed[0].code, 'import-attach-failed')
})
test('rejects a log that DSH cannot re-open and removes it', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  fixtureServer.state.failOpen = true
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
  })
  assert.equal(applied.data.imported.length, 0)
  assert.equal(applied.data.failed[0].code, 'import-session-invalid')
  const sessionDirectory = await stat(join(fixtureServer.sessionsRoot, fixture.sessionId)).then(() => 'exists', () => 'missing')
  assert.equal(sessionDirectory, 'missing')
})

test('imports a duplicate as a new session while keeping both', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  await seedExistingSession(fixtureServer, {
    id: fixture.sessionId,
    title: 'Local copy',
    cwd: targetPath,
    events: localEvents('local history'),
  })
  await mkdir(join(fixtureServer.sessionsRoot, fixture.sessionId, 'artifacts'), { recursive: true })
  await writeFile(join(fixtureServer.sessionsRoot, fixture.sessionId, 'artifacts', 'old.txt'), 'old artifact')
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  assert.equal(inspected.data.groups[0].sessions[0].exists, true)
  assert.equal(inspected.data.groups[0].sessions[0].compare.kind, 'branch')
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
    conflictResolutions: { [fixture.sessionId]: 'keep' },
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.failed.length, 0)
  assert.equal(applied.data.imported.length, 1)
  const imported = applied.data.imported[0]
  assert.equal(imported.id, fixture.sessionId)
  assert.equal(imported.conflict, 'keep')
  assert.match(imported.previousSessionId, /^session-/u)
  assert.notEqual(imported.previousSessionId, fixture.sessionId)

  const records = fixtureServer.state.sessions
  assert.ok(records.has(fixture.sessionId))
  assert.ok(records.has(imported.previousSessionId))
  assert.equal(records.get(fixture.sessionId).events.length, 2)
  assert.equal(records.get(imported.previousSessionId).events[0].data.message.content[0].text, 'local history')
  assert.equal(records.get(imported.previousSessionId).header.id, imported.previousSessionId)
  assert.equal(await readFile(join(fixtureServer.sessionsRoot, imported.previousSessionId, 'artifacts', 'old.txt'), 'utf8'), 'old artifact')
  assert.deepEqual(fixtureServer.workspaces[0].sessionIds.slice(0, 2), [fixture.sessionId, imported.previousSessionId])
})

test('a new-session duplicate moves the local copy to the trash', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  await seedExistingSession(fixtureServer, {
    id: fixture.sessionId,
    title: 'Local copy',
    cwd: targetPath,
    events: localEvents('local history'),
  })
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
    conflictResolutions: { [fixture.sessionId]: 'new' },
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.failed.length, 0)
  const imported = applied.data.imported[0]
  assert.equal(imported.id, fixture.sessionId)
  assert.equal(imported.conflict, 'new')
  assert.equal(imported.oldTrashed, true)
  assert.match(imported.previousSessionId, /^session-/u)

  const trashEntry = await readTrashEntry(imported.previousSessionId)
  assert.equal(trashEntry.meta.id, imported.previousSessionId)
  const localDirectoryExists = await stat(join(fixtureServer.sessionsRoot, imported.previousSessionId)).then(() => true, () => false)
  assert.equal(localDirectoryExists, false)
  assert.equal(fixtureServer.workspaces[0].sessionIds.includes(imported.previousSessionId), false)
  assert.equal(fixtureServer.state.sessions.get(fixture.sessionId).events.length, 2)
})

test('importing a duplicate to the trash keeps the local session and uses a fresh id', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  await seedExistingSession(fixtureServer, {
    id: fixture.sessionId,
    title: 'Local copy',
    cwd: targetPath,
    events: localEvents('local history'),
  })
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
    conflictResolutions: { [fixture.sessionId]: 'trash' },
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.failed.length, 0)
  assert.equal(applied.data.imported.length, 1)
  const imported = applied.data.imported[0]
  assert.equal(imported.conflict, 'trash')
  assert.equal(imported.trashed, true)
  assert.equal(imported.workspaceId, null)
  assert.match(imported.id, /^session-/u)
  assert.notEqual(imported.id, fixture.sessionId)

  const trashEntry = await readTrashEntry(imported.id)
  assert.equal(trashEntry.meta.id, imported.id)
  const localRecord = fixtureServer.state.sessions.get(fixture.sessionId)
  assert.equal(localRecord.events[0].data.message.content[0].text, 'local history')
  assert.equal(localRecord.header.id, fixture.sessionId)
  assert.deepEqual(fixtureServer.workspaces[0].sessionIds, [fixture.sessionId])
})

test('restores the original id when the replacement import fails after a rekey', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  await seedExistingSession(fixtureServer, {
    id: fixture.sessionId,
    title: 'Local copy',
    cwd: targetPath,
    events: localEvents('local history'),
  })
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  fixtureServer.state.failCreateOnce = fixture.sessionId
  const applied = await fixtureServer.postJson('/session-manager/import/apply', {
    token: uploaded.data.token,
    selections: [{ groupKey: inspected.data.groups[0].key, workspaceId: fixtureServer.workspaces[0].id, sessionIds: [fixture.sessionId] }],
    conflictResolutions: { [fixture.sessionId]: 'keep' },
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.data.imported.length, 0)
  assert.equal(applied.data.failed.length, 1)
  assert.equal(applied.data.failed[0].code, 'import-session-failed')
  assert.doesNotMatch(applied.data.failed[0].message, /kept under the new id/u)

  const record = fixtureServer.state.sessions.get(fixture.sessionId)
  assert.ok(record !== undefined)
  assert.equal(record.header.id, fixture.sessionId)
  assert.equal(record.events[0].data.message.content[0].text, 'local history')
  assert.deepEqual(fixtureServer.workspaces[0].sessionIds, [fixture.sessionId])
})

test('preview marks an identical local session for skipping', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  await seedExistingSession(fixtureServer, {
    id: fixture.sessionId,
    title: 'Local copy',
    cwd: targetPath,
    createdAt: 1,
    events: rewrittenSessionEvents(fixture, targetPath),
  })
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  const session = inspected.data.groups[0].sessions[0]
  assert.equal(session.exists, true)
  assert.equal(session.compare.kind, 'identical')
})

test('preview marks a longer package history as newer', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  const localEvents = rewrittenSessionEvents(fixture, targetPath)
  localEvents.pop()
  await seedExistingSession(fixtureServer, {
    id: fixture.sessionId,
    title: 'Local copy',
    cwd: targetPath,
    createdAt: 1,
    events: localEvents,
  })
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  assert.equal(inspected.data.groups[0].sessions[0].compare.kind, 'newer')
})

test('preview marks a longer local history as older', async (t) => {
  const fixture = buildFixture()
  const zipBuffer = await buildZip(fixture)
  const targetPath = await makeWorkspace()
  const fixtureServer = await createFixtureServer([targetPath])
  t.after(() => fixtureServer.close())
  const localEvents = rewrittenSessionEvents(fixture, targetPath)
  localEvents.push({ type: 'assistant/message', data: { message: { role: 'assistant', content: [] } } })
  await seedExistingSession(fixtureServer, {
    id: fixture.sessionId,
    title: 'Local copy',
    cwd: targetPath,
    createdAt: 1,
    events: localEvents,
  })
  const uploaded = await fixtureServer.upload(zipBuffer)
  const inspected = await fixtureServer.postJson('/session-manager/import/inspect', { kind: 'zip', token: uploaded.data.token })
  assert.equal(inspected.data.groups[0].sessions[0].compare.kind, 'older')
})
