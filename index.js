/**
 * Session manager — Host half.
 *
 * Owns the durable operations behind the sidebar panel:
 *  - list Sessions grouped by Workspace,
 *  - move one Session's whole storage directory into `$DSH_HOME/session-manager/trash/`,
 *  - restore it to its original Workspace (or the default Workspace),
 *  - delete one trash entry permanently.
 *
 * The browser reaches these operations through the authenticated
 * `/session-manager` route registered on `ctx.webServer`.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { copyFile, cp, link, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable, Transform, Writable } from 'node:stream'
import { finished, pipeline } from 'node:stream/promises'
import { isDeepStrictEqual } from 'node:util'
import { crc32, createDeflateRaw, inflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DEFAULT_TRASH_DIR = join(DSH_HOME, 'session-manager', 'trash')
const PROJECTION_CACHE_DIR = join(DSH_HOME, 'storages', 'session_projcache', 'sessions')
const META_FILE = 'trash-meta.json'
const CACHE_FILE = 'projection-cache.json'
const ROUTE_PREFIX = '/session-manager'
const WORKSPACE_ENTRY_CACHE = new Map()
const EXPORT_FORMAT = 'dsh-session-export'
const EXPORT_VERSION = 1
const MAX_EXPORT_SESSIONS = 200
const MAX_EXPORT_ENTRIES = 5000
const MAX_EXPORT_BYTES = 4 * 1024 * 1024 * 1024 - 64 * 1024
const MAX_ARTIFACT_ENTRIES = 2000
const MAX_SKIPPED_RECORDS = 200
const MIN_EXPORT_PASSWORD_LENGTH = 8
const EXPORT_BODY_LIMIT = 64 * 1024
const ATTACHMENTS_V1_DIR = join(DSH_HOME, 'attachments', 'v1')
const IMPORT_FORMAT = 'dsh-session-export'
const IMPORT_MANIFEST_VERSION = 1
const IMPORT_TOKEN_TTL_MS = 30 * 60 * 1000
const MAX_IMPORT_ARCHIVE_BYTES = 512 * 1024 * 1024
const MAX_IMPORT_EXTRACTED_BYTES = 4 * 1024 * 1024 * 1024
const MAX_IMPORT_ENTRIES = 5000
const MAX_IMPORT_ENTRY_BYTES = 512 * 1024 * 1024
const IMPORTED_FILES_DIR = join(DSH_HOME, 'imported-files')
const IMPORT_BACKUP_DIRNAME = '.dsh-import-backup'
const IMPORT_CONFLICT_MODES = new Set(['new', 'keep', 'trash'])
// Content comparison is a preview convenience: refuse to read enormous logs so
// inspecting a package stays fast and bounded.
const MAX_IMPORT_COMPARE_EVENTS = 20000
const MAX_IMPORT_COMPARE_BYTES = 16 * 1024 * 1024
const IMPORT_TOKENS = new Map()
const PACKAGE_META = JSON.parse(readFileSync(join(PLUGIN_DIR, 'package.json'), 'utf8'))

/** Required Host services: the HTTP carrier plus the storage and Workspace owners. */
export const inject = ['webServer', 'workspaceRegistry', 'sessionPersistence', 'sessionQuery']

/** A caller-facing failure with an HTTP status and a stable code. */
class ActionError extends Error {
  /**
   * @param {string} code - stable error code shown to the Client.
   * @param {string} message - human-readable explanation.
   * @param {number} [status] - HTTP status.
   */
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'ActionError'
    this.code = code
    this.status = status
  }
}

/**
 * Host plugin body.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host root context.
 */
export function apply(ctx) {
  const trashRoot = DEFAULT_TRASH_DIR
  // Keep every mutating operation in one queue: two trash/restore requests for
  // the same Session must never interleave their filesystem moves.
  let tail = Promise.resolve()
  const serialize = (operation) => {
    const run = tail.then(operation, operation)
    tail = run.catch(() => {})
    return run
  }

  void ensureTrashRoot(trashRoot).catch((error) => {
    ctx.logger?.warn?.(`session-manager: could not create trash directory: ${String(error)}`)
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    handler: (request, response) => handleRequest(ctx, trashRoot, request, response, serialize),
  }), 'session-manager: authenticated route')
}

/**
 * Answer one route request.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} trashRoot - absolute trash directory.
 * @param {import('node:http').IncomingMessage} request - HTTP request.
 * @param {import('node:http').ServerResponse} response - HTTP response.
 * @param {(operation: () => Promise<unknown>) => Promise<unknown>} serialize - mutation queue.
 */
async function handleRequest(ctx, trashRoot, request, response, serialize) {
  try {
    const url = new URL(request.url || '/', 'http://127.0.0.1')
    const method = request.method || 'GET'

    if (method === 'GET' && url.pathname === `${ROUTE_PREFIX}/sessions`) {
      respond(response, 200, { ok: true, ...(await listSessions(ctx)) })
      return
    }
    if (method === 'GET' && url.pathname === `${ROUTE_PREFIX}/trash`) {
      respond(response, 200, { ok: true, ...(await listTrash(ctx, trashRoot)) })
      return
    }
    if (method === 'POST' && url.pathname === `${ROUTE_PREFIX}/trash`) {
      const body = await readBody(request)
      respond(response, 200, { ok: true, ...(await serialize(() => trashSession(ctx, trashRoot, body.sessionId))) })
      return
    }
    if (method === 'POST' && url.pathname === `${ROUTE_PREFIX}/restore`) {
      const body = await readBody(request)
      respond(response, 200, { ok: true, ...(await serialize(() => restoreSession(ctx, trashRoot, body.sessionId))) })
      return
    }
    if (method === 'POST' && url.pathname === `${ROUTE_PREFIX}/purge`) {
      const body = await readBody(request)
      respond(response, 200, { ok: true, ...(await serialize(() => purgeSession(trashRoot, body.sessionId))) })
      return
    }
    if (method === 'POST' && url.pathname === `${ROUTE_PREFIX}/export`) {
      const body = await readBody(request, EXPORT_BODY_LIMIT)
      const options = validateExportOptions(body.options)
      const exported = await serialize(() => createSessionExport(ctx, body.sessionIds, options))
      await streamZip(response, exported)
      return
    }
    if (method === 'POST' && url.pathname === `${ROUTE_PREFIX}/import/upload`) {
      respond(response, 200, { ok: true, ...(await receiveImportUpload(request)) })
      return
    }
    if (method === 'POST' && url.pathname === `${ROUTE_PREFIX}/import/inspect`) {
      const body = await readBody(request, EXPORT_BODY_LIMIT)
      respond(response, 200, { ok: true, ...(await inspectImport(ctx, body)) })
      return
    }
    if (method === 'POST' && url.pathname === `${ROUTE_PREFIX}/import/apply`) {
      const body = await readBody(request, EXPORT_BODY_LIMIT)
      respond(response, 200, { ok: true, ...(await serialize(() => applyImport(ctx, trashRoot, body))) })
      return
    }
    if (method === 'POST' && url.pathname === `${ROUTE_PREFIX}/import/cancel`) {
      const body = await readBody(request, EXPORT_BODY_LIMIT)
      respond(response, 200, { ok: true, ...(await cancelImport(body)) })
      return
    }
    respond(response, 404, { ok: false, code: 'not-found', error: 'Unknown session-manager endpoint.' })
  } catch (error) {
    const failure = error instanceof ActionError
      ? error
      : new ActionError('internal', error instanceof Error ? error.message : String(error), 500)
    if (failure.status >= 500) {
      ctx.logger?.warn?.(`session-manager: ${failure.code}: ${failure.message}`)
    }
    if (!response.headersSent) {
      respond(response, failure.status, {
        ok: false,
        code: failure.code,
        error: failure.message,
      })
    } else {
      response.destroy()
    }
  }
}

/**
 * Write one JSON response.
 * @param {import('node:http').ServerResponse} response - response owner.
 * @param {number} status - HTTP status.
 * @param {unknown} value - JSON-serializable body.
 */
function respond(response, status, value) {
  const body = JSON.stringify(value)
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.setHeader('content-length', Buffer.byteLength(body))
  response.end(body)
}

/**
 * Read a small JSON body.
 * @param {import('node:http').IncomingMessage} request - request stream.
 * @param {number} [limit] - maximum accepted body size in bytes.
 * @returns {Promise<Record<string, unknown>>} parsed object.
 */
async function readBody(request, limit = 16 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new ActionError('body-too-large', 'Request body is too large.', 413)
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  let value
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ActionError('bad-json', 'Request body is not valid JSON.')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionError('bad-body', 'Request body must be a JSON object.')
  }
  return value
}

/**
 * Validate a Session id used as a directory name.
 * @param {unknown} value - caller value.
 * @returns {string} the validated id.
 */
function requireSessionId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u.test(value) || value.includes('..')) {
    throw new ActionError('bad-session-id', 'Invalid session id.')
  }
  return value
}

/**
 * Collect candidate workspace paths from one tool call.
 * @param {string} name - tool name.
 * @param {Record<string, unknown>} args - parsed tool arguments.
 * @param {Set<string>} paths - accumulator.
 */
function collectToolPaths(name, args, paths) {
  const add = value => {
    if (typeof value === 'string' && value.trim() !== '') paths.add(value.trim())
  }
  if (name === 'write' || name === 'edit') {
    add(args.file_path ?? args.path)
    return
  }
  if (name === 'str_replace_editor') {
    add(args.path ?? args.file_path)
    return
  }
  if (name === 'present') {
    for (const file of Array.isArray(args.files) ? args.files : []) {
      add(typeof file === 'string' ? file : file?.path)
    }
    return
  }
  if (name === 'apply_patch') {
    const patch = typeof args === 'string'
      ? args
      : (args.patch ?? args.input ?? args.diff ?? args.content)
    if (typeof patch !== 'string') return
    for (const match of patch.matchAll(/^\*\*\* (?:Add File|Update File|Move to):\s*(.+)$/gmu)) {
      add(match[1])
    }
    return
  }
  if (name === 'bash' && typeof args.command === 'string') {
    collectBashPaths(args.command, paths)
  }
}

/**
 * Conservative extraction of creation-like paths from shell commands.
 * @param {string} command - shell command text.
 * @param {Set<string>} paths - accumulator.
 */
function collectBashPaths(command, paths) {
  const addToken = token => {
    let value = token.replace(/^['"]|['"]$/gu, '')
    if (value === '' || value.startsWith('-') || value.startsWith('$') || value.startsWith('~')) return
    if (/[(){}<>|&;$*?`]/u.test(value) || /^[0-9]+$/u.test(value)) return
    paths.add(value)
  }
  for (const segment of command.split(/&&|\|\||;|\n/u)) {
    const text = segment.trim()
    if (text === '') continue
    const tokens = text.match(/"[^"]*"|'[^']*'|[^\s]+/gu) ?? []
    if (tokens.length === 0) continue
    const commandName = tokens[0].replace(/^.*\//u, '')
    if (commandName === 'mkdir' || commandName === 'touch') {
      for (const token of tokens.slice(1)) addToken(token)
    } else if (commandName === 'cp' || commandName === 'mv' || commandName === 'ln') {
      const positional = tokens.slice(1).filter(token => !token.startsWith('-'))
      if (positional.length > 0) addToken(positional[positional.length - 1])
    } else if (commandName === 'tee') {
      for (const token of tokens.slice(1)) addToken(token)
    }
    for (const match of text.matchAll(/(?:^|\s)(?:>>?)\s*([^\s;&|]+)/gu)) {
      addToken(match[1])
    }
  }
}

/**
 * Map a path to the top-level workspace entry it belongs to.
 * @param {string} workspacePath - workspace directory.
 * @param {string} candidate - tool path, relative or absolute.
 * @param {Set<string>} topLevel - accumulator of top-level names.
 */
function collectTopLevel(workspacePath, candidate, topLevel) {
  if (typeof candidate !== 'string' || candidate === '') return
  if (candidate.startsWith('~')) return
  const absolute = isAbsolute(candidate) ? candidate : resolve(workspacePath, candidate)
  const rel = relative(workspacePath, absolute)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return
  const top = rel.split(/[\\/]/u)[0]
  if (top !== '' && top !== '.' && top !== '..') topLevel.add(top)
}

/**
 * Read the top-level workspace entries a Session created or touched, based
 * on successful file-tool and conservative shell creation paths.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} sessionId - Session id.
 * @param {string} workspacePath - Workspace directory.
 * @returns {Promise<string[]>} display entries, directory names ending in `/`.
 */
async function workspaceEntriesFor(ctx, sessionId, workspacePath) {
  if (!workspacePath) return []
  let snapshot
  try {
    snapshot = await ctx.sessionPersistence.stat(sessionId)
  } catch {
    return []
  }
  if (snapshot?.location?.path === undefined) return []
  let fileStat
  try {
    fileStat = await stat(snapshot.location.path)
  } catch {
    return []
  }
  const cacheKey = `${workspacePath}:${snapshot.location.path}:${fileStat.mtimeMs}:${fileStat.size}`
  const cached = WORKSPACE_ENTRY_CACHE.get(sessionId)
  if (cached !== undefined && cached.key === cacheKey) return cached.entries

  let events
  try {
    events = await ctx.sessionQuery.inspectSession(sessionId, session => session.snapshotEvents())
  } catch {
    return []
  }
  const paths = new Set()
  for (const event of events) {
    if (event?.type !== 'tool/call' || typeof event.data?.name !== 'string') continue
    const raw = event.data.arguments
    if (typeof raw !== 'string') continue
    let args
    try {
      args = JSON.parse(raw)
    } catch {
      continue
    }
    if (args !== null && typeof args === 'object' && !Array.isArray(args)) {
      collectToolPaths(event.data.name, args, paths)
    }
  }

  const topLevel = new Set()
  for (const candidate of paths) collectTopLevel(workspacePath, candidate, topLevel)
  const entries = []
  for (const name of topLevel) {
    let info
    try {
      info = await stat(join(workspacePath, name))
    } catch {
      continue
    }
    entries.push(info.isDirectory() ? `${name}/` : name)
  }
  entries.sort((left, right) => left.localeCompare(right))
  WORKSPACE_ENTRY_CACHE.set(sessionId, { key: cacheKey, entries })
  return entries
}

/**
 * List every persisted Session that a Workspace accounts for.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @returns {Promise<{groups: unknown[], total: number, home: string}>} table payload.
 */
async function listSessions(ctx) {
  const workspaces = ctx.workspaceRegistry.list()
  const snapshots = await ctx.sessionPersistence.list()
  const byId = new Map(snapshots.map(snapshot => [String(snapshot.header.id), snapshot]))
  const archived = new Set(ctx.workspaceRegistry.archivedSessionIds.map(String))
  const seen = new Set()
  const collected = []
  const groups = []

  for (const workspace of workspaces) {
    const rows = []
    for (const rawId of workspace.sessionIds) {
      const id = String(rawId)
      if (seen.has(id)) continue
      const snapshot = byId.get(id)
      if (snapshot?.location?.path === undefined) continue
      seen.add(id)
      collected.push(id)
      rows.push({ id, snapshot, workspacePath: workspace.path })
    }
    if (rows.length > 0) groups.push({ workspace, rows })
  }

  const titles = await readTitles(ctx, collected)
  const entriesById = new Map()
  await Promise.all(groups.flatMap(({ rows }) => rows.map(async row => {
    entriesById.set(row.id, await workspaceEntriesFor(ctx, row.id, row.workspacePath))
  })))
  return {
    total: collected.length,
    home: homedir(),
    groups: groups.map(({ workspace, rows }) => ({
      workspaceId: String(workspace.id),
      title: workspace.title || workspace.path,
      path: workspace.path,
      sessions: rows.map(({ id, snapshot }) => ({
        id,
        title: titles.get(id) || '',
        createdAt: snapshot.header.createdAt,
        sizeBytes: Number(snapshot.sizeBytes ?? 0),
        path: snapshot.location.path,
        cwd: snapshot.header.cwd ?? '',
        archived: archived.has(id),
        workspaceEntries: entriesById.get(id) ?? [],
      })),
    })),
  }
}

/**
 * Read durable titles in one query, tolerating an unreadable log per Session.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string[]} ids - Session ids.
 * @returns {Promise<Map<string, string>>} id to title.
 */
async function readTitles(ctx, ids) {
  const titles = new Map()
  if (ids.length === 0) return titles
  try {
    const results = await ctx.sessionQuery.readTitleSnapshots(ids)
    for (const result of results) {
      if (result.status !== 'fulfilled') continue
      const title = result.value?.title?.title
      if (typeof title === 'string' && title.length > 0) titles.set(String(result.sessionId), title)
    }
  } catch (error) {
    ctx.logger?.warn?.(`session-manager: title read failed: ${String(error)}`)
  }
  return titles
}

/**
 * List every trash entry grouped by its recorded Workspace.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} trashRoot - absolute trash directory.
 * @returns {Promise<{groups: unknown[], total: number, home: string}>} trash payload.
 */
async function listTrash(ctx, trashRoot) {
  await ensureTrashRoot(trashRoot)
  const workspaces = ctx.workspaceRegistry.list()
  const current = new Map(workspaces.map(workspace => [String(workspace.id), workspace]))
  const order = new Map(workspaces.map((workspace, index) => [String(workspace.id), index]))
  const groups = new Map()
  let total = 0

  for (const entry of await readdir(trashRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const id = entry.name
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u.test(id) || id.includes('..')) continue
    const directory = join(trashRoot, id)
    let meta
    try {
      meta = JSON.parse(await readFile(join(directory, META_FILE), 'utf8'))
    } catch {
      continue
    }
    if (meta === null || typeof meta !== 'object' || typeof meta.id !== 'string') continue
    const workspaceId = typeof meta.workspaceId === 'string' ? meta.workspaceId : ''
    const workspace = workspaceId === '' ? undefined : current.get(workspaceId)
    const key = workspaceId !== '' ? workspaceId : (typeof meta.workspacePath === 'string' ? meta.workspacePath : 'unknown')
    let group = groups.get(key)
    if (group === undefined) {
      group = {
        workspaceId: workspaceId === '' ? null : workspaceId,
        title: workspace?.title || meta.workspaceTitle || '',
        path: workspace?.path || meta.workspacePath || '',
        sessions: [],
      }
      groups.set(key, group)
    }
    group.sessions.push({
      id,
      title: typeof meta.title === 'string' ? meta.title : '',
      createdAt: Number(meta.createdAt) || 0,
      sizeBytes: Number(meta.sizeBytes) || 0,
      originalPath: typeof meta.originalPath === 'string' ? meta.originalPath : '',
      deletedAt: typeof meta.deletedAt === 'string' ? meta.deletedAt : '',
      cwd: typeof meta.cwd === 'string' ? meta.cwd : '',
      archived: meta.archived === true,
      workspaceEntries: Array.isArray(meta.workspaceEntries)
        ? meta.workspaceEntries.filter(entry => typeof entry === 'string')
        : [],
    })
    total += 1
  }

  const ordered = [...groups.values()].sort((left, right) => {
    const leftRank = order.get(left.workspaceId) ?? Number.MAX_SAFE_INTEGER
    const rightRank = order.get(right.workspaceId) ?? Number.MAX_SAFE_INTEGER
    return leftRank - rightRank || left.title.localeCompare(right.title)
  })
  for (const group of ordered) {
    group.sessions.sort((left, right) => String(right.deletedAt).localeCompare(String(left.deletedAt)))
  }
  return { total, home: homedir(), groups: ordered }
}

/**
 * Move one Session's storage into trash and detach it from its Workspaces.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} trashRoot - absolute trash directory.
 * @param {unknown} rawId - requested Session id.
 * @param {{title?: string}} [options] - optional metadata overrides.
 * @returns {Promise<{workspaceId: string | null}>} operation result.
 */
async function trashSession(ctx, trashRoot, rawId, options = {}) {
  const id = requireSessionId(rawId)
  // Use the same activity waterfall that gates DSH's own archive action:
  // an idle Agent (DSH keeps one per loaded Session) is not activity, while a
  // running turn, job, subagent, or schedule protects the Session.
  const activity = await ctx.waterfall(
    'workspace/session-activity',
    { sessionId: id },
    () => Promise.resolve([]),
  )
  if (activity.length > 0) {
    const kinds = activity.map(entry => entry.kind).join(', ')
    throw new ActionError(
      'session-active',
      `This session still has running work (${kinds}). Stop it before deleting the session.`,
      409,
    )
  }

  const snapshot = await ctx.sessionPersistence.stat(id)
  if (snapshot?.location?.path === undefined) {
    throw new ActionError('session-not-found', 'The session storage file was not found.', 404)
  }

  const registry = ctx.workspaceRegistry
  const memberships = registry.list().filter(workspace => workspace.sessionIds.includes(id))
  const primary = memberships[0]
  const archived = registry.archivedSessionIds.includes(id)
  const pinned = registry.pinnedSessionIds.includes(id)
  const title = typeof options?.title === 'string' && options.title !== ''
    ? options.title
    : (await readTitles(ctx, [id])).get(id) || ''
  const workspaceEntries = primary?.path === undefined
    ? []
    : await workspaceEntriesFor(ctx, id, primary.path)

  const directory = dirname(snapshot.location.path)
  const trashDirectory = join(trashRoot, id)
  if (await pathExists(trashDirectory)) {
    throw new ActionError('trash-exists', 'A trash entry with this session id already exists.', 409)
  }

  const cachePath = join(PROJECTION_CACHE_DIR, `${id}.json`)
  const hasCache = await pathExists(cachePath)
  const meta = {
    version: 1,
    id,
    title,
    createdAt: snapshot.header.createdAt,
    sizeBytes: Number(snapshot.sizeBytes ?? 0),
    originalPath: snapshot.location.path,
    originalSessionDir: directory,
    cwd: snapshot.header.cwd ?? '',
    workspaceId: primary === undefined ? null : String(primary.id),
    workspaceTitle: primary?.title ?? null,
    workspacePath: primary?.path ?? null,
    archived,
    pinned,
    workspaceEntries,
    deletedAt: new Date().toISOString(),
  }

  let moved = false
  let cacheMoved = false
  try {
    if (archived) await registry.unarchiveSession(id)
    if (pinned) await registry.unpinSession(id)
    for (const workspace of memberships) await workspace.detachSession(id)
    await ensureTrashRoot(trashRoot)
    await moveDirectory(directory, trashDirectory)
    moved = true
    if (hasCache) {
      await moveFile(cachePath, join(trashDirectory, CACHE_FILE))
      cacheMoved = true
    }
    await writeFile(join(trashDirectory, META_FILE), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  } catch (error) {
    if (cacheMoved) {
      try {
        await moveFile(join(trashDirectory, CACHE_FILE), cachePath)
      } catch {
        // Best effort: the cache is derived data.
      }
    }
    if (moved) {
      try {
        await moveDirectory(trashDirectory, directory)
      } catch {
        // Keep the original failure; the entry remains in trash.
      }
    }
    for (const workspace of memberships) {
      try {
        await workspace.attachSession(id)
      } catch {
        // Membership rollback is best effort; the session files are intact.
      }
    }
    if (archived) {
      try {
        await registry.archiveSession(id)
      } catch {
        // Best effort.
      }
    }
    if (pinned) {
      try {
        await registry.pinSession(id)
      } catch {
        // Best effort.
      }
    }
    throw error
  }

  return { workspaceId: primary === undefined ? null : String(primary.id) }
}

/**
 * Restore one trash entry.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} trashRoot - absolute trash directory.
 * @param {unknown} rawId - requested Session id.
 * @returns {Promise<{workspaceId: string, rehomed: boolean, targetTitle: string}>} operation result.
 */
async function restoreSession(ctx, trashRoot, rawId) {
  const id = requireSessionId(rawId)
  const trashDirectory = join(trashRoot, id)
  if (!(await pathExists(trashDirectory))) {
    throw new ActionError('trash-missing', 'The trash entry was not found.', 404)
  }
  if (await ctx.sessionPersistence.stat(id) !== undefined) {
    throw new ActionError('session-exists', 'A session with this id already exists in storage.', 409)
  }

  let meta
  try {
    meta = JSON.parse(await readFile(join(trashDirectory, META_FILE), 'utf8'))
  } catch {
    throw new ActionError('trash-meta-missing', 'The trash entry has no readable metadata.', 500)
  }
  const originalDirectory = typeof meta.originalSessionDir === 'string' ? meta.originalSessionDir : ''
  if (originalDirectory === '') {
    throw new ActionError('trash-meta-invalid', 'The trash entry has no original session directory.', 500)
  }

  const registry = ctx.workspaceRegistry
  const original = typeof meta.workspaceId === 'string' ? registry.get(meta.workspaceId) : undefined
  const target = original !== undefined && await workspaceIsUsable(original)
    ? original
    : await defaultWorkspace(ctx)

  const cwd = typeof meta.cwd === 'string' ? meta.cwd : ''
  const canonicalCwd = cwd === '' ? null : await realpathOrNull(cwd)
  const rehome = canonicalCwd === null || canonicalCwd !== target.path

  if (!rehome) {
    await restoreInPlace(ctx, id, trashDirectory, originalDirectory, target, meta)
    return { workspaceId: String(target.id), rehomed: false, targetTitle: target.title }
  }

  await rehomeInto(ctx, id, trashRoot, trashDirectory, originalDirectory, target, meta)
  return { workspaceId: String(target.id), rehomed: true, targetTitle: target.title }
}

/**
 * Restore the files to their original directory and attach the Session.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} id - Session id.
 * @param {string} trashDirectory - current trash entry.
 * @param {string} originalDirectory - original session directory.
 * @param {{ attachSession: (id: string) => Promise<void>, id: string }} target - Workspace to attach.
 * @param {Record<string, unknown>} meta - trash metadata.
 */
async function restoreInPlace(ctx, id, trashDirectory, originalDirectory, target, meta) {
  if (await pathExists(originalDirectory)) {
    throw new ActionError('restore-target-exists', 'The original session directory already exists.', 409)
  }
  await mkdir(dirname(originalDirectory), { recursive: true })
  const cacheInTrash = join(trashDirectory, CACHE_FILE)
  const cachePath = join(PROJECTION_CACHE_DIR, `${id}.json`)
  const hasCache = await pathExists(cacheInTrash)
  let movedCache = false

  let metaRemoved = false
  try {
    await rm(join(trashDirectory, META_FILE), { force: true })
    metaRemoved = true
    if (hasCache) {
      await mkdir(PROJECTION_CACHE_DIR, { recursive: true })
      await moveFile(cacheInTrash, cachePath)
      movedCache = true
    }
    await moveDirectory(trashDirectory, originalDirectory)
    await target.attachSession(id)
  } catch (error) {
    if (await pathExists(originalDirectory)) {
      try {
        await moveDirectory(originalDirectory, trashDirectory)
      } catch {
        // Keep the original failure.
      }
    }
    if (movedCache) {
      try {
        await moveFile(cachePath, join(trashDirectory, CACHE_FILE))
      } catch {
        // Derived data.
      }
    }
    if (metaRemoved) {
      try {
        await writeFile(join(trashDirectory, META_FILE), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
      } catch {
        // Metadata is already available from the caller.
      }
    }
    throw error
  }
}

/**
 * Rehome a Session whose original Workspace is gone: replay its log into a new
 * generation whose header cwd is the target Workspace.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} id - Session id.
 * @param {string} trashRoot - absolute trash directory.
 * @param {string} trashDirectory - current trash entry.
 * @param {string} originalDirectory - original session directory.
 * @param {{ path: string, attachSession: (id: string) => Promise<void> }} target - target Workspace.
 * @param {Record<string, unknown>} meta - trash metadata.
 */
async function rehomeInto(ctx, id, trashRoot, trashDirectory, originalDirectory, target, meta) {
  if (await pathExists(originalDirectory)) {
    throw new ActionError('restore-target-exists', 'The original session directory already exists.', 409)
  }
  await mkdir(dirname(originalDirectory), { recursive: true })
  await moveDirectory(trashDirectory, originalDirectory)

  const replayPath = join(trashRoot, `${id}.replay.ndjson`)
  let reader
  let writer
  let createdSession = false
  try {
    reader = await ctx.sessionPersistence.open(id, 'read')
    const header = { ...reader.header, cwd: target.path }
    const inheritedEventCount = reader.inheritedEventCount

    const replay = await open(replayPath, 'w')
    try {
      let offset = 0
      for (;;) {
        const result = await reader.read(offset, 250)
        const events = result.events
        if (events.length === 0) break
        const lines = `${events.map(event => JSON.stringify(event)).join('\n')}\n`
        await replay.write(lines)
        offset += events.length
      }
    } finally {
      await replay.close()
    }
    await reader.close()
    reader = undefined

    // The original directory must leave the storage root before the replayed
    // generation can be created under the same id.
    await moveDirectory(originalDirectory, trashDirectory)

    writer = await ctx.sessionPersistence.create(header, { inheritedEventCount })
    createdSession = true
    const input = createReadStream(replayPath, { encoding: 'utf8' })
    const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })
    let batch = []
    for await (const line of lines) {
      if (line.trim() === '') continue
      batch.push(JSON.parse(line))
      if (batch.length >= 200) {
        await writer.append(batch)
        batch = []
      }
    }
    if (batch.length > 0) await writer.append(batch)
    await writer.flush()
    await writer.close()
    writer = undefined

    await target.attachSession(id)
  } catch (error) {
    if (reader !== undefined) {
      try {
        await reader.close()
      } catch {
        // Keep the original failure.
      }
    }
    if (writer !== undefined) {
      try {
        await writer.close()
      } catch {
        // Keep the original failure.
      }
    }
    // Remove a partially created generation, then put the original files back
    // into trash so the entry can be retried. Only touch the storage path when
    // this call really created a new generation: a failed create would
    // otherwise make `stat` report the original log and delete it.
    if (createdSession) {
      try {
        const created = await ctx.sessionPersistence.stat(id)
        if (created?.location?.path !== undefined) {
          await rm(dirname(created.location.path), { recursive: true, force: true })
        }
      } catch {
        // Best effort.
      }
    }
    try {
      if (await pathExists(originalDirectory)) await moveDirectory(originalDirectory, trashDirectory)
    } catch {
      // Keep the original failure.
    }
    throw error
  } finally {
    await rm(replayPath, { force: true }).catch(() => {})
  }

  // Success: the trash entry is no longer needed.
  try {
    await rm(trashDirectory, { recursive: true, force: true })
  } catch (error) {
    ctx.logger?.warn?.(`session-manager: restored "${id}" but could not remove trash entry: ${String(error)}`)
  }
  await rm(join(PROJECTION_CACHE_DIR, `${id}.json`), { force: true }).catch(() => {})
}

/**
 * Delete one trash entry permanently.
 * @param {string} trashRoot - absolute trash directory.
 * @param {unknown} rawId - requested Session id.
 * @returns {Promise<{id: string}>} operation result.
 */
async function purgeSession(trashRoot, rawId) {
  const id = requireSessionId(rawId)
  const trashDirectory = join(trashRoot, id)
  if (!(await pathExists(trashDirectory))) {
    throw new ActionError('trash-missing', 'The trash entry was not found.', 404)
  }
  await rm(trashDirectory, { recursive: true, force: true })
  return { id }
}

/**
 * Pick the default Workspace, falling back to the first usable registration.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @returns {Promise<any>} a usable Workspace.
 */
async function defaultWorkspace(ctx) {
  const workspaces = ctx.workspaceRegistry.list()
  if (workspaces.length === 0) {
    throw new ActionError('no-workspace', 'No Workspace is registered to receive this session.', 409)
  }
  let defaultId
  try {
    const state = JSON.parse(
      await readFile(join(DSH_HOME, 'storages', 'workspace.json'), 'utf8'),
    )
    defaultId = state?.global?.defaultWorkspaceId
  } catch {
    defaultId = undefined
  }
  const preferred = typeof defaultId === 'string' ? ctx.workspaceRegistry.get(defaultId) : undefined
  const candidates = preferred === undefined
    ? workspaces
    : [preferred, ...workspaces.filter(workspace => workspace.id !== preferred.id)]
  for (const workspace of candidates) {
    if (await workspaceIsUsable(workspace)) return workspace
  }
  throw new ActionError('no-workspace', 'No usable Workspace is registered to receive this session.', 409)
}

/**
 * Whether a Workspace directory currently exists.
 * @param {{ status: () => Promise<'ok' | 'missing-dir'> }} workspace - Workspace entity.
 * @returns {Promise<boolean>} true when usable.
 */
async function workspaceIsUsable(workspace) {
  try {
    return await workspace.status() === 'ok'
  } catch {
    return false
  }
}

/**
 * Resolve an existing directory to its canonical path.
 * @param {string} path - candidate path.
 * @returns {Promise<string | null>} canonical path, or null.
 */
async function realpathOrNull(path) {
  try {
    return await realpath(path)
  } catch {
    return null
  }
}

/**
 * Create the trash directory if needed.
 * @param {string} trashRoot - absolute trash directory.
 */
async function ensureTrashRoot(trashRoot) {
  await mkdir(trashRoot, { recursive: true })
}

/**
 * Check for an existing path.
 * @param {string} path - path to check.
 * @returns {Promise<boolean>} true when it exists.
 */
async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/**
 * Move a directory, falling back to copy/remove across devices.
 * @param {string} from - source directory.
 * @param {string} to - destination directory.
 */
async function moveDirectory(from, to) {
  try {
    await rename(from, to)
    return
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
  }
  await cp(from, to, { recursive: true, force: false, errorOnExist: true })
  await rm(from, { recursive: true, force: true })
}

/**
 * Move one file, falling back to copy/remove across devices.
 * @param {string} from - source file.
 * @param {string} to - destination file.
 */
async function moveFile(from, to) {
  try {
    await rename(from, to)
    return
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
  }
  await cp(from, to, { force: false, errorOnExist: true })
  await rm(from, { force: true })
}

/** ZIP32 signatures, flags, and helpers used by the export writers. */
const ZIP_LOCAL_SIGNATURE = 0x04034b50
const ZIP_CENTRAL_SIGNATURE = 0x02014b50
const ZIP_DESCRIPTOR_SIGNATURE = 0x08074b50
const ZIP_EOCD_SIGNATURE = 0x06054b50
const ZIP_FLAGS_STREAMED = 0x0808
const ZIP_FLAGS_ENCRYPTED = 0x0801
const ZIP_METHOD = 8
const ZIP_FILE_ATTRIBUTES = ((0o100644 << 16) >>> 0)

/** Standard CRC-32 table used by the ZIP encryption key schedule. */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1)
    }
    table[index] = value >>> 0
  }
  return table
})()

/**
 * Update one byte of the traditional PKZIP CRC key.
 * @param {number} crc - current key.
 * @param {number} byte - next plaintext byte.
 * @returns {number} updated key.
 */
function crc32Byte(crc, byte) {
  return (CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0
}

/**
 * Build the traditional PKZIP (ZipCrypto) key state for one password.
 * @param {Buffer} password - password bytes.
 * @returns {{update: (byte: number) => void, decryptByte: () => number}} key state.
 */
function createZipCryptoKeys(password) {
  let key0 = 0x12345678
  let key1 = 0x23456789
  let key2 = 0x34567890
  const update = byte => {
    key0 = crc32Byte(key0, byte)
    key1 = (Math.imul((key1 + (key0 & 0xff)) >>> 0, 0x08088405) + 1) >>> 0
    key2 = crc32Byte(key2, (key1 >>> 24) & 0xff)
  }
  for (const byte of password) update(byte)
  return {
    update,
    decryptByte() {
      const temp = (key2 | 2) & 0xffff
      return ((temp * (temp ^ 1)) >>> 8) & 0xff
    },
  }
}

/**
 * Encrypt one plaintext byte and advance the key state.
 * @param {{update: (byte: number) => void, decryptByte: () => number}} keys - key state.
 * @param {number} byte - plaintext byte.
 * @returns {number} ciphertext byte.
 */
function encryptZipCryptoByte(keys, byte) {
  const cipher = (byte ^ keys.decryptByte()) & 0xff
  keys.update(byte)
  return cipher
}

/**
 * Validate the session ids requested for one export.
 * @param {unknown} value - caller-provided id list.
 * @returns {string[]} unique, valid session ids in request order.
 */
export function normalizeExportIds(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ActionError('export-empty', 'No sessions were selected to export.')
  }
  if (value.length > MAX_EXPORT_SESSIONS) {
    throw new ActionError('export-too-large', `At most ${MAX_EXPORT_SESSIONS} sessions can be exported at once.`, 413)
  }
  const ids = []
  const seen = new Set()
  for (const candidate of value) {
    const id = requireSessionId(candidate)
    if (seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  if (ids.length === 0) throw new ActionError('export-empty', 'No sessions were selected to export.')
  return ids
}

/**
 * Validate and normalize the optional export options.
 * @param {unknown} raw - caller-provided options.
 * @returns {{includeArtifacts: boolean, encrypt: boolean, password: string}} normalized options.
 */
export function validateExportOptions(raw) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  if (source.encryption !== undefined && source.encryption !== 'zipcrypto') {
    throw new ActionError('bad-options', 'Unsupported ZIP encryption mode.', 400)
  }
  const includeArtifacts = source.includeArtifacts === true
  const encrypt = source.encrypt === true
  const password = typeof source.password === 'string' ? source.password : ''
  if (encrypt) {
    if (password === '') {
      throw new ActionError('export-password-missing', 'A password is required to encrypt the ZIP.', 400)
    }
    if (password.length < MIN_EXPORT_PASSWORD_LENGTH) {
      throw new ActionError('export-password-too-short', `The ZIP password must be at least ${MIN_EXPORT_PASSWORD_LENGTH} characters.`, 400)
    }
  }
  return { includeArtifacts, encrypt, password: encrypt ? password : '' }
}

/**
 * Normalize one manifest file record.
 * @param {Record<string, any>} file - file record.
 * @returns {Record<string, unknown>} manifest file record.
 */
function manifestFile(file) {
  const source = file !== null && typeof file === 'object' ? file : {}
  const result = {
    path: typeof source.path === 'string' ? source.path : '',
    role: typeof source.role === 'string' ? source.role : 'artifact',
    size: Number(source.size) || 0,
  }
  for (const key of ['sourcePath', 'relativePath', 'sha256', 'attachmentId', 'mediaType', 'name']) {
    if (typeof source[key] === 'string' && source[key] !== '') result[key] = source[key]
  }
  return result
}

/**
 * Map one resolved session to its manifest entry.
 * @param {Record<string, any>} entry - resolved session facts.
 * @returns {Record<string, unknown>} manifest entry.
 */
export function sessionManifest(entry) {
  const source = entry !== null && typeof entry === 'object' ? entry : {}
  const header = source.header !== null && typeof source.header === 'object' ? { ...source.header } : {}
  const cwd = typeof header.cwd === 'string' ? header.cwd : (typeof source.cwd === 'string' ? source.cwd : '')
  const workspace = source.workspace !== null && typeof source.workspace === 'object' ? source.workspace : {}
  const skippedSource = Array.isArray(source.skipped) ? source.skipped : []
  const skipped = skippedSource
    .map(item => {
      if (typeof item === 'string') return { sourcePath: item, reason: 'unsupported' }
      if (item !== null && typeof item === 'object' && typeof item.sourcePath === 'string') {
        return { sourcePath: item.sourcePath, reason: typeof item.reason === 'string' ? item.reason : 'unknown' }
      }
      return null
    })
    .filter(Boolean)
    .slice(0, MAX_SKIPPED_RECORDS)
  return {
    id: typeof source.id === 'string' ? source.id : '',
    title: typeof source.title === 'string' ? source.title : '',
    createdAt: Number(header.createdAt ?? source.createdAt ?? 0),
    cwd,
    archived: source.archived === true,
    pinned: source.pinned === true,
    sizeBytes: Number(source.sizeBytes) || 0,
    header,
    inheritedEventCount: Number(source.inheritedEventCount) || 0,
    eventCount: Number(source.eventCount) || 0,
    workspace: {
      id: typeof workspace.id === 'string' ? workspace.id : '',
      title: typeof workspace.title === 'string' ? workspace.title : '',
      path: typeof workspace.path === 'string' && workspace.path !== '' ? workspace.path : cwd,
      directoryExists: workspace.directoryExists === true,
    },
    files: Array.isArray(source.files) ? source.files.map(manifestFile) : [],
    skipped,
    skippedCount: Number(source.skippedCount) || skipped.length,
  }
}

/**
 * Build the root export manifest.
 * @param {Array<Record<string, any>>} sessions - resolved session facts.
 * @param {{includeArtifacts?: boolean, encrypted?: boolean}|string} [options] - export options or legacy ISO timestamp.
 * @param {string} [exportedAt] - ISO timestamp.
 * @returns {Record<string, unknown>} manifest payload.
 */
export function buildManifest(sessions, options = {}, exportedAt = new Date().toISOString()) {
  let source = options
  if (typeof source === 'string') {
    exportedAt = source
    source = {}
  }
  if (source === null || typeof source !== 'object') source = {}
  const encrypted = source.encrypted === true
  const normalizedSessions = (Array.isArray(sessions) ? sessions : []).map(sessionManifest)
  const workspaces = []
  const seenWorkspaces = new Set()
  for (const session of normalizedSessions) {
    const workspace = session.workspace
    const key = `${workspace.id}|${workspace.path}`
    if (seenWorkspaces.has(key)) continue
    seenWorkspaces.add(key)
    workspaces.push({
      id: workspace.id,
      title: workspace.title,
      path: workspace.path,
      directoryExists: workspace.directoryExists,
    })
  }
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt,
    generator: { name: PACKAGE_META.name, version: PACKAGE_META.version },
    options: {
      includeArtifacts: source.includeArtifacts === true,
      encrypted,
      encryption: encrypted ? 'zipcrypto' : 'none',
    },
    workspaces,
    sessions: normalizedSessions,
  }
}

/**
 * Build the local download file name for one export.
 * @param {Date} [value] - timestamp shown in the name.
 * @returns {string} file name.
 */
export function exportFileName(value = new Date()) {
  const pad = number => String(number).padStart(2, '0')
  const stamp = [value.getFullYear(), pad(value.getMonth() + 1), pad(value.getDate())].join('')
  const clock = [pad(value.getHours()), pad(value.getMinutes()), pad(value.getSeconds())].join('')
  return `session-export-${stamp}-${clock}.zip`
}

/**
 * Collect regular files stored beside one session log (its V1 artifacts).
 * @param {string} sessionDirectory - directory holding the session log.
 * @param {string} logPath - absolute path of the session log itself.
 * @returns {Promise<{files: Array<{relative: string, absolute: string, size: number}>, skipped: string[], totalBytes: number}>} collected artifacts.
 */
export async function collectSessionArtifacts(sessionDirectory, logPath) {
  const files = []
  const skipped = []
  let totalBytes = 0
  const logAbsolute = resolve(logPath)

  async function walk(directory, prefix) {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const absolute = join(directory, entry.name)
      const relativePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isSymbolicLink()) { skipped.push(relativePath); continue }
      if (entry.isDirectory()) { await walk(absolute, relativePath); continue }
      if (!entry.isFile()) { skipped.push(relativePath); continue }
      if (entry.name === '.DS_Store' || entry.name.endsWith('.lock')) continue
      if (resolve(absolute) === logAbsolute) continue
      const info = await stat(absolute)
      files.push({ relative: relativePath, absolute, size: info.size })
      totalBytes += info.size
    }
  }

  await walk(sessionDirectory, '')
  return { files, skipped, totalBytes }
}

/**
 * Extract workspace file paths presented to the user by one event.
 * @param {Record<string, any>} event - session event.
 * @returns {string[]} presented paths.
 */
export function extractPresentedPaths(event) {
  const paths = []
  const collect = files => {
    if (!Array.isArray(files)) return
    for (const file of files) {
      if (typeof file === 'string' && file !== '') paths.push(file)
      else if (file !== null && typeof file === 'object' && typeof file.path === 'string' && file.path !== '') paths.push(file.path)
    }
  }
  if (event?.type === 'deliverables/presented') collect(event.data?.files)
  if (event?.type === 'tool/call' && event.data?.name === 'present') {
    let args = event.data.arguments
    if (typeof args === 'string') {
      try { args = JSON.parse(args) } catch { args = undefined }
    }
    if (args !== null && typeof args === 'object') collect(args.files)
  }
  if (event?.type === 'tool/ptc-dispatch' && event.data?.name === 'present' && event.data?.arguments !== null && typeof event.data?.arguments === 'object') {
    collect(event.data.arguments.files)
  }
  return paths
}

/**
 * Extract DSH attachment references carried by one event.
 * @param {Record<string, any>} event - session event.
 * @returns {Array<{attachmentId: string, mediaType: string, name: string, bytes: number}>} attachment references.
 */
export function extractAttachmentRefs(event) {
  const refs = []
  const seen = new Set()
  const walk = (value, depth) => {
    if (depth > 12 || value === null || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1)
      return
    }
    if (typeof value.attachmentId === 'string' && /^sha256:[0-9a-f]{64}$/u.test(value.attachmentId) && !seen.has(value.attachmentId)) {
      seen.add(value.attachmentId)
      refs.push({
        attachmentId: value.attachmentId,
        mediaType: typeof value.mediaType === 'string' ? value.mediaType : '',
        name: typeof value.name === 'string' ? value.name : '',
        bytes: Number(value.bytes) || 0,
      })
    }
    for (const item of Object.values(value)) walk(item, depth + 1)
  }
  walk(event?.data, 0)
  return refs
}

/**
 * Write one session's decoded event history as JSON Lines and collect its file references.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} id - session id.
 * @param {string} targetPath - staging file path.
 * @param {number} [maxBytes] - maximum staged bytes accepted.
 * @returns {Promise<{header: Record<string, unknown>, inheritedEventCount: number, eventCount: number, size: number, presented: string[], attachments: Array<Record<string, unknown>>}>} staged facts.
 */
async function writeSessionEvents(ctx, id, targetPath, maxBytes = MAX_EXPORT_BYTES) {
  const handle = await open(targetPath, 'w')
  let reader
  try {
    reader = await ctx.sessionPersistence.open(id, 'read')
    const header = reader?.header !== null && typeof reader?.header === 'object' ? reader.header : {}
    const inheritedEventCount = Number(reader?.inheritedEventCount) || 0
    const presented = new Set()
    const attachments = new Map()
    let offset = 0
    let eventCount = 0
    let written = 0
    for (;;) {
      const result = await reader.read(offset, 250)
      const events = Array.isArray(result?.events) ? result.events : []
      if (events.length === 0) break
      for (const event of events) {
        for (const path of extractPresentedPaths(event)) presented.add(path)
        for (const ref of extractAttachmentRefs(event)) {
          if (!attachments.has(ref.attachmentId)) attachments.set(ref.attachmentId, ref)
        }
      }
      const lines = `${events.map(event => JSON.stringify(event)).join('\n')}\n`
      const buffer = Buffer.from(lines, 'utf8')
      written += buffer.length
      if (written > maxBytes) {
        throw new ActionError('export-too-large', 'The export exceeds the 4 GB ZIP limit.', 413)
      }
      await writeAll(handle, buffer)
      offset += events.length
      eventCount += events.length
    }
    const info = await handle.stat()
    return {
      header,
      inheritedEventCount,
      eventCount,
      size: info.size,
      presented: [...presented],
      attachments: [...attachments.values()],
    }
  } finally {
    if (reader !== undefined && typeof reader.close === 'function') {
      try { await reader.close() } catch { /* best effort */ }
    }
    await handle.close().catch(() => {})
  }
}

/**
 * Resolve the primary workspace that lists one session.
 * @param {any[]} workspaces - registered Workspaces.
 * @param {string} id - session id.
 * @param {string} cwd - session working directory.
 * @returns {{id: string, title: string, path: string}} workspace facts.
 */
function primaryWorkspaceFor(workspaces, id, cwd) {
  for (const workspace of workspaces) {
    const sessionIds = Array.isArray(workspace?.sessionIds) ? workspace.sessionIds : []
    if (!sessionIds.some(raw => String(raw) === id)) continue
    return {
      id: String(workspace.id),
      title: workspace.title || workspace.path || '',
      path: typeof workspace.path === 'string' ? workspace.path : '',
    }
  }
  return { id: '', title: '', path: typeof cwd === 'string' ? cwd : '' }
}

/**
 * Resolve one referenced path against the workspace or session cwd.
 * @param {string} raw - event-provided path.
 * @param {string} workspacePath - primary workspace directory.
 * @param {string} cwd - session working directory.
 * @returns {string|null} absolute path or null.
 */
function resolveReferencePath(raw, workspacePath, cwd) {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  let value = raw.trim()
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) value = join(homedir(), value.slice(2))
  if (!isAbsolute(value)) value = resolve(workspacePath || cwd || homedir(), value)
  return resolve(value)
}

/**
 * Compute a workspace-relative POSIX path when the file lives inside the workspace.
 * @param {string} workspacePath - workspace directory.
 * @param {string} absolute - absolute file path.
 * @returns {string|null} relative POSIX path or null.
 */
function workspaceRelativeFor(workspacePath, absolute) {
  if (typeof workspacePath !== 'string' || workspacePath === '') return null
  const relativePath = relative(resolve(workspacePath), resolve(absolute))
  if (relativePath === '' || relativePath === '.' || relativePath.startsWith('..') || isAbsolute(relativePath)) return null
  return relativePath.split(/[\\/]/u).join('/')
}

/**
 * Hash one file with sha256.
 * @param {string} path - file path.
 * @returns {Promise<string>} hex digest.
 */
async function hashFile(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/**
 * Resolve referenced deliverables and attachment objects into archive entries.
 * @param {Array<Record<string, any>>} staged - staged sessions with presented/attachment refs.
 * @returns {Promise<{entries: Map<string, {name: string, path: string, size: number}>, perSession: Map<string, {files: Array<Record<string, unknown>>, skipped: Array<{sourcePath: string, reason: string}>, skippedCount: number}>, artifactCount: number, artifactBytes: number, skippedTotal: number}>} resolved artifacts.
 */
async function resolveReferencedArtifacts(staged) {
  const entries = new Map()
  const perSession = new Map()
  let artifactCount = 0
  let artifactBytes = 0
  let skippedTotal = 0

  for (const item of staged) {
    const files = []
    const skipped = []
    let skippedCount = 0
    const recordSkip = (sourcePath, reason) => {
      skippedCount += 1
      if (skipped.length < MAX_SKIPPED_RECORDS) skipped.push({ sourcePath, reason })
    }

    const addFile = async rawPath => {
      const absolute = resolveReferencePath(rawPath, item.workspace.path, item.snapshot.header?.cwd)
      if (absolute === null) { recordSkip(String(rawPath), 'invalid-path'); return }
      let info
      try {
        info = await lstat(absolute)
      } catch {
        recordSkip(absolute, 'missing')
        return
      }
      if (info.isSymbolicLink()) { recordSkip(absolute, 'symlink'); return }
      if (info.isDirectory()) { recordSkip(absolute, 'directory'); return }
      if (!info.isFile()) { recordSkip(absolute, 'not-a-file'); return }
      const sha256 = await hashFile(absolute)
      const relativePath = workspaceRelativeFor(item.workspace.path, absolute)
      let zipName
      let role
      let sourcePath = absolute
      if (relativePath !== null) {
        zipName = `workspaces/${item.workspace.id}/files/${relativePath}`
        role = 'workspace-file'
      } else {
        zipName = `files/external/${sha256.slice(0, 2)}/${sha256}`
        role = 'external-file'
      }
      let record = entries.get(zipName)
      if (record === undefined) {
        record = { name: zipName, path: absolute, size: info.size }
        entries.set(zipName, record)
        artifactCount += 1
        artifactBytes += info.size
      }
      const manifestRecord = {
        path: zipName,
        role,
        size: info.size,
        sourcePath,
        sha256,
      }
      if (relativePath !== null) manifestRecord.relativePath = relativePath
      if (!files.some(file => file.path === zipName)) files.push(manifestRecord)
    }

    const addAttachment = async ref => {
      const hex = ref.attachmentId.slice('sha256:'.length)
      const candidates = [
        join(ATTACHMENTS_V1_DIR, 'objects', hex.slice(0, 2), hex),
        join(ATTACHMENTS_V1_DIR, 'file-objects', hex.slice(0, 2), hex),
      ]
      let found = null
      for (const candidate of candidates) {
        try {
          const info = await stat(candidate)
          if (info.isFile()) { found = { path: candidate, size: info.size }; break }
        } catch { /* try the next object location */ }
      }
      if (found === null) { recordSkip(ref.attachmentId, 'attachment-missing'); return }
      const zipName = `attachments/${hex}`
      if (!entries.has(zipName)) {
        entries.set(zipName, { name: zipName, path: found.path, size: found.size })
        artifactCount += 1
        artifactBytes += found.size
      }
      const manifestRecord = {
        path: zipName,
        role: 'attachment',
        size: found.size,
        attachmentId: ref.attachmentId,
        sha256: hex,
      }
      if (ref.mediaType !== '') manifestRecord.mediaType = ref.mediaType
      if (ref.name !== '') manifestRecord.name = ref.name
      if (!files.some(file => file.path === zipName)) files.push(manifestRecord)
    }

    for (const path of item.presented) await addFile(path)
    for (const ref of item.attachments) await addAttachment(ref)
    perSession.set(item.id, { files, skipped, skippedCount })
    skippedTotal += skippedCount
    if (artifactCount > MAX_ARTIFACT_ENTRIES) {
      throw new ActionError('export-too-large', `The export exceeds ${MAX_ARTIFACT_ENTRIES} artifact files.`, 413)
    }
  }

  return { entries, perSession, artifactCount, artifactBytes, skippedTotal }
}

/**
 * Build one export archive in a temporary directory.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {unknown} rawIds - requested session ids.
 * @param {{includeArtifacts?: boolean, encrypt?: boolean, password?: string}} [options] - export options.
 * @returns {Promise<{zipPath: string, fileName: string, size: number, cleanup: () => Promise<void>, meta: {sessions: number, artifacts: number, artifactBytes: number, skipped: number, encrypted: boolean}}>} prepared archive.
 */
async function createSessionExport(ctx, rawIds, options = {}) {
  const ids = normalizeExportIds(rawIds)
  const includeArtifacts = options.includeArtifacts === true
  const encrypt = options.encrypt === true
  const password = encrypt ? String(options.password || '') : ''
  const snapshots = []
  for (const id of ids) {
    const snapshot = await ctx.sessionPersistence.stat(id)
    if (snapshot?.location?.path === undefined) {
      throw new ActionError('session-not-found', `The session storage for "${id}" was not found.`, 404)
    }
    snapshots.push({ id, snapshot })
  }

  const workspaces = ctx.workspaceRegistry.list()
  const archivedIds = new Set((ctx.workspaceRegistry.archivedSessionIds || []).map(String))
  const pinnedIds = new Set((ctx.workspaceRegistry.pinnedSessionIds || []).map(String))
  const titles = await readTitles(ctx, ids)
  const exportDate = new Date()
  const workDirectory = await mkdtemp(join(tmpdir(), 'dsh-session-manager-export-'))
  const zipPath = join(workDirectory, 'session-export.zip')

  try {
    const staged = []
    let remainingBytes = MAX_EXPORT_BYTES
    for (const { id, snapshot } of snapshots) {
      const sessionDirectory = dirname(snapshot.location.path)
      const artifacts = await collectSessionArtifacts(sessionDirectory, snapshot.location.path)
      remainingBytes -= artifacts.totalBytes
      if (remainingBytes <= 0) throw new ActionError('export-too-large', 'The export exceeds the 4 GB ZIP limit.', 413)
      const stagePath = join(workDirectory, `${id}.jsonl`)
      const events = await writeSessionEvents(ctx, id, stagePath, remainingBytes)
      remainingBytes -= events.size
      if (remainingBytes <= 0) throw new ActionError('export-too-large', 'The export exceeds the 4 GB ZIP limit.', 413)
      const workspace = primaryWorkspaceFor(workspaces, id, snapshot.header?.cwd ?? '')
      const directoryExists = workspace.path !== '' && await pathExists(workspace.path)
      staged.push({
        id,
        snapshot,
        artifacts,
        stagePath,
        events,
        workspace: { ...workspace, directoryExists },
        presented: events.presented,
        attachments: events.attachments,
      })
    }

    const resolved = includeArtifacts
      ? await resolveReferencedArtifacts(staged)
      : { entries: new Map(), perSession: new Map(), artifactCount: 0, artifactBytes: 0, skippedTotal: 0 }

    const manifestSessions = staged.map(item => {
      const sessionResolved = resolved.perSession.get(item.id) || { files: [], skipped: [], skippedCount: 0 }
      const sessionDirectorySkipped = item.artifacts.skipped.map(sourcePath => ({ sourcePath, reason: 'symlink-or-unsupported' }))
      return {
        id: item.id,
        title: titles.get(item.id) || '',
        createdAt: item.snapshot.header?.createdAt,
        cwd: item.snapshot.header?.cwd ?? '',
        archived: archivedIds.has(item.id),
        pinned: pinnedIds.has(item.id),
        sizeBytes: Number(item.snapshot.sizeBytes ?? 0),
        header: item.events.header,
        inheritedEventCount: item.events.inheritedEventCount,
        eventCount: item.events.eventCount,
        workspace: item.workspace,
        files: [
          { path: `sessions/${item.id}/session.jsonl`, role: 'events', size: item.events.size },
          ...item.artifacts.files.map(artifact => ({
            path: `sessions/${item.id}/artifacts/${artifact.relative}`,
            role: 'artifact',
            size: artifact.size,
          })),
          ...sessionResolved.files,
        ],
        skipped: [...sessionDirectorySkipped, ...sessionResolved.skipped],
        skippedCount: sessionDirectorySkipped.length + sessionResolved.skippedCount,
      }
    })
    const manifest = buildManifest(manifestSessions, { includeArtifacts, encrypted: encrypt }, exportDate.toISOString())
    const manifestBuffer = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

    const uniqueEntries = new Map()
    const addEntry = entry => {
      if (!uniqueEntries.has(entry.name)) uniqueEntries.set(entry.name, entry)
    }
    addEntry({ name: 'manifest.json', data: manifestBuffer })
    for (const item of staged) {
      addEntry({ name: `sessions/${item.id}/session.jsonl`, path: item.stagePath, size: item.events.size })
      for (const artifact of item.artifacts.files) {
        addEntry({
          name: `sessions/${item.id}/artifacts/${artifact.relative}`,
          path: artifact.absolute,
          size: artifact.size,
        })
      }
    }
    for (const entry of resolved.entries.values()) addEntry(entry)

    const entrySize = entry => entry.data !== undefined ? Buffer.byteLength(entry.data) : (Number(entry.size) || 0)
    let totalBytes = 0
    for (const entry of uniqueEntries.values()) totalBytes += entrySize(entry)
    if (uniqueEntries.size > MAX_EXPORT_ENTRIES) {
      throw new ActionError('export-too-large', `The export exceeds ${MAX_EXPORT_ENTRIES} archive entries.`, 413)
    }
    if (totalBytes > MAX_EXPORT_BYTES) {
      throw new ActionError('export-too-large', 'The export exceeds the 4 GB ZIP limit.', 413)
    }

    await writeZipArchive([...uniqueEntries.values()], zipPath, {
      maxBytes: MAX_EXPORT_BYTES,
      mtime: exportDate,
      password: encrypt ? password : undefined,
    })
    const info = await stat(zipPath)
    return {
      zipPath,
      fileName: exportFileName(exportDate),
      size: info.size,
      cleanup: () => rm(workDirectory, { recursive: true, force: true }),
      meta: {
        sessions: staged.length,
        artifacts: resolved.artifactCount,
        artifactBytes: resolved.artifactBytes,
        skipped: resolved.skippedTotal,
        encrypted: encrypt,
      },
    }
  } catch (error) {
    await rm(workDirectory, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

/**
 * Stream a prepared export archive to the HTTP response, then remove it.
 * @param {import('node:http').ServerResponse} response - response owner.
 * @param {{zipPath: string, fileName: string, size: number, cleanup: () => Promise<void>, meta: Record<string, unknown>}} exported - prepared archive.
 */
async function streamZip(response, exported) {
  const stream = createReadStream(exported.zipPath)
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    void exported.cleanup().catch(() => {})
  }
  stream.on('close', cleanup)
  stream.on('error', () => {
    if (!response.destroyed) response.destroy()
  })
  response.on('finish', cleanup)
  try {
    const meta = exported.meta || {}
    response.statusCode = 200
    response.setHeader('content-type', 'application/zip')
    response.setHeader('content-disposition', `attachment; filename="${exported.fileName}"`)
    response.setHeader('cache-control', 'no-store')
    response.setHeader('content-length', String(exported.size))
    response.setHeader('x-session-manager-export-sessions', String(Number(meta.sessions) || 0))
    response.setHeader('x-session-manager-export-artifacts', String(Number(meta.artifacts) || 0))
    response.setHeader('x-session-manager-export-artifact-bytes', String(Number(meta.artifactBytes) || 0))
    response.setHeader('x-session-manager-export-skipped', String(Number(meta.skipped) || 0))
    response.setHeader('x-session-manager-export-encrypted', meta.encrypted === true ? 'true' : 'false')
    stream.pipe(response)
    await finished(response)
  } catch {
    // A client abort is not an export failure; cleanup still runs below.
  } finally {
    if (!stream.closed) {
      stream.destroy()
      await once(stream, 'close').catch(() => {})
    }
    cleanup()
  }
}

/**
 * Write entries into one ZIP32 archive. When a password is given, every entry is
 * encrypted with the traditional PKZIP (ZipCrypto) scheme.
 * @param {Array<{name: string, data?: Buffer|string, path?: string, size?: number}>} entries - archive entries in output order.
 * @param {string} targetPath - target archive path.
 * @param {{maxBytes?: number, mtime?: Date, password?: string}} [options] - limits, timestamp, and optional password.
 * @returns {Promise<{size: number, entries: number, encrypted: boolean}>} written archive facts.
 */
export async function writeZipArchive(entries, targetPath, options = {}) {
  const maxBytes = Number(options.maxBytes) || MAX_EXPORT_BYTES
  const stamp = dosDateTime(options.mtime instanceof Date ? options.mtime : new Date())
  const password = typeof options.password === 'string' && options.password !== '' ? Buffer.from(options.password, 'utf8') : null
  const handle = await open(targetPath, 'w')
  const state = { offset: 0, central: [] }
  let tail = Promise.resolve()

  /**
   * Append bytes at the current archive offset, serialized in call order.
   * @param {Buffer} buffer - bytes to append.
   * @returns {Promise<void>} resolution after the write.
   */
  function writeBuffer(buffer) {
    const next = tail.then(async () => {
      if (buffer.length === 0) return
      if (state.offset + buffer.length > maxBytes) {
        throw new ActionError('export-too-large', 'The export exceeds the 4 GB ZIP limit.', 413)
      }
      await handle.write(buffer, 0, buffer.length, state.offset)
      state.offset += buffer.length
    })
    tail = next.catch(() => {})
    return next
  }

  /**
   * Resolve one entry's data source.
   * @param {{data?: Buffer|string, path?: string}} entry - archive entry.
   * @returns {import('node:stream').Readable} readable source.
   */
  function entrySource(entry) {
    if (entry?.data !== undefined) return Readable.from([Buffer.from(entry.data)])
    if (typeof entry?.path === 'string') return createReadStream(entry.path)
    throw new ActionError('export-failed', 'An export entry has no data source.', 500)
  }

  /**
   * Write an unencrypted entry using a data descriptor.
   * @param {{data?: Buffer|string, path?: string, size?: number}} entry - archive entry.
   * @param {Buffer} nameBuffer - UTF-8 entry name.
   * @param {number} localOffset - local header offset.
   * @returns {Promise<void>} resolution after the entry is complete.
   */
  async function writeStreamedEntry(entry, nameBuffer, localOffset) {
    const header = Buffer.alloc(30)
    header.writeUInt32LE(ZIP_LOCAL_SIGNATURE, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(ZIP_FLAGS_STREAMED, 6)
    header.writeUInt16LE(ZIP_METHOD, 8)
    header.writeUInt16LE(stamp.time, 10)
    header.writeUInt16LE(stamp.date, 12)
    header.writeUInt32LE(0, 14)
    header.writeUInt32LE(0, 18)
    header.writeUInt32LE(0, 22)
    header.writeUInt16LE(nameBuffer.length, 26)
    header.writeUInt16LE(0, 28)
    await writeBuffer(header)
    await writeBuffer(nameBuffer)

    let checksum = 0
    let uncompressed = 0
    let compressed = 0
    await pipeline(
      entrySource(entry),
      new Transform({
        transform(chunk, encoding, callback) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          checksum = crc32(buffer, checksum)
          uncompressed += buffer.length
          callback(null, buffer)
        },
      }),
      createDeflateRaw({ level: 6 }),
      new Writable({
        write(chunk, encoding, callback) {
          compressed += chunk.length
          writeBuffer(chunk).then(() => callback(), error => callback(error))
        },
      }),
    )
    if (entry?.size !== undefined && Number(entry.size) !== uncompressed) {
      throw new ActionError('export-failed', 'A session file changed while it was being exported. Please retry.', 500)
    }
    if (uncompressed > 0xffffffff) {
      throw new ActionError('export-too-large', 'A session file exceeds the 4 GB ZIP limit.', 413)
    }
    const descriptor = Buffer.alloc(16)
    descriptor.writeUInt32LE(ZIP_DESCRIPTOR_SIGNATURE, 0)
    descriptor.writeUInt32LE(checksum >>> 0, 4)
    descriptor.writeUInt32LE(compressed >>> 0, 8)
    descriptor.writeUInt32LE(uncompressed >>> 0, 12)
    await writeBuffer(descriptor)
    state.central.push({ nameBuffer, checksum, compressed, uncompressed, offset: localOffset, flags: ZIP_FLAGS_STREAMED })
  }

  /**
   * Write one ZipCrypto-encrypted entry with known sizes (no data descriptor).
   * @param {{data?: Buffer|string, path?: string, size?: number}} entry - archive entry.
   * @param {Buffer} nameBuffer - UTF-8 entry name.
   * @param {number} localOffset - local header offset.
   * @param {number} entryIndex - temporary file suffix.
   * @returns {Promise<void>} resolution after the entry is complete.
   */
  async function writeEncryptedEntry(entry, nameBuffer, localOffset, entryIndex) {
    const tempPath = `${targetPath}.${entryIndex}.tmp`
    let tempHandle
    try {
      let checksum = 0
      for await (const chunk of entrySource(entry)) checksum = crc32(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk), checksum)
      const keys = createZipCryptoKeys(password)
      const plainHeader = Buffer.concat([randomBytes(11), Buffer.from([(checksum >>> 24) & 0xff])])
      const encryptedHeader = Buffer.alloc(12)
      for (let index = 0; index < 12; index += 1) encryptedHeader[index] = encryptZipCryptoByte(keys, plainHeader[index])

      tempHandle = await open(tempPath, 'w')
      await writeAll(tempHandle, encryptedHeader)
      let tempOffset = 12
      let compressedBytes = 0
      let uncompressed = 0
      const sink = new Writable({
        write(chunk, encoding, callback) {
          const input = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          const output = Buffer.allocUnsafe(input.length)
          for (let index = 0; index < input.length; index += 1) output[index] = encryptZipCryptoByte(keys, input[index])
          compressedBytes += output.length
          tempHandle.write(output, 0, output.length, tempOffset).then(result => {
            tempOffset += result.bytesWritten
            callback()
          }, callback)
        },
      })
      await pipeline(
        entrySource(entry),
        new Transform({
          transform(chunk, encoding, callback) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            uncompressed += buffer.length
            callback(null, buffer)
          },
        }),
        createDeflateRaw({ level: 6 }),
        sink,
      )
      await tempHandle.close()
      tempHandle = undefined
      if (entry?.size !== undefined && Number(entry.size) !== uncompressed) {
        throw new ActionError('export-failed', 'A session file changed while it was being exported. Please retry.', 500)
      }
      if (uncompressed > 0xffffffff || compressedBytes + 12 > 0xffffffff) {
        throw new ActionError('export-too-large', 'A session file exceeds the 4 GB ZIP limit.', 413)
      }
      const compressedSize = compressedBytes + 12
      const header = Buffer.alloc(30)
      header.writeUInt32LE(ZIP_LOCAL_SIGNATURE, 0)
      header.writeUInt16LE(20, 4)
      header.writeUInt16LE(ZIP_FLAGS_ENCRYPTED, 6)
      header.writeUInt16LE(ZIP_METHOD, 8)
      header.writeUInt16LE(stamp.time, 10)
      header.writeUInt16LE(stamp.date, 12)
      header.writeUInt32LE(checksum >>> 0, 14)
      header.writeUInt32LE(compressedSize >>> 0, 18)
      header.writeUInt32LE(uncompressed >>> 0, 22)
      header.writeUInt16LE(nameBuffer.length, 26)
      header.writeUInt16LE(0, 28)
      await writeBuffer(header)
      await writeBuffer(nameBuffer)
      for await (const chunk of createReadStream(tempPath)) {
        await writeBuffer(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      state.central.push({ nameBuffer, checksum, compressed: compressedSize, uncompressed, offset: localOffset, flags: ZIP_FLAGS_ENCRYPTED })
    } finally {
      if (tempHandle !== undefined) await tempHandle.close().catch(() => {})
      await rm(tempPath, { force: true }).catch(() => {})
    }
  }

  try {
    let entryIndex = 0
    for (const entry of entries) {
      const name = zipEntryName(entry?.name)
      const nameBuffer = Buffer.from(name, 'utf8')
      if (nameBuffer.length > 0xffff) {
        throw new ActionError('export-too-large', 'An archive entry name is too long.', 413)
      }
      const localOffset = state.offset
      if (password === null) await writeStreamedEntry(entry, nameBuffer, localOffset)
      else await writeEncryptedEntry(entry, nameBuffer, localOffset, entryIndex)
      entryIndex += 1
    }

    const centralOffset = state.offset
    for (const item of state.central) {
      const header = Buffer.alloc(46)
      header.writeUInt32LE(ZIP_CENTRAL_SIGNATURE, 0)
      header.writeUInt16LE(0x031e, 4)
      header.writeUInt16LE(20, 6)
      header.writeUInt16LE(item.flags, 8)
      header.writeUInt16LE(ZIP_METHOD, 10)
      header.writeUInt16LE(stamp.time, 12)
      header.writeUInt16LE(stamp.date, 14)
      header.writeUInt32LE(item.checksum >>> 0, 16)
      header.writeUInt32LE(item.compressed >>> 0, 20)
      header.writeUInt32LE(item.uncompressed >>> 0, 24)
      header.writeUInt16LE(item.nameBuffer.length, 28)
      header.writeUInt16LE(0, 30)
      header.writeUInt16LE(0, 32)
      header.writeUInt16LE(0, 34)
      header.writeUInt16LE(0, 36)
      header.writeUInt32LE(ZIP_FILE_ATTRIBUTES, 38)
      header.writeUInt32LE(item.offset, 42)
      await writeBuffer(header)
      await writeBuffer(item.nameBuffer)
    }
    const centralSize = state.offset - centralOffset
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(ZIP_EOCD_SIGNATURE, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(state.central.length, 8)
    eocd.writeUInt16LE(state.central.length, 10)
    eocd.writeUInt32LE(centralSize, 12)
    eocd.writeUInt32LE(centralOffset, 16)
    eocd.writeUInt16LE(0, 20)
    await writeBuffer(eocd)
    await tail
    return { size: state.offset, entries: state.central.length, encrypted: password !== null }
  } finally {
    await tail.catch(() => {})
    await handle.close().catch(() => {})
  }
}

/**
 * Validate one ZIP entry name.
 * @param {unknown} name - caller-provided entry name.
 * @returns {string} the validated relative name.
 */
function zipEntryName(name) {
  if (typeof name !== 'string' || name === '' || name.startsWith('/') || name.includes('\\') || /[\u0000-\u001f]/u.test(name)) {
    throw new ActionError('export-failed', 'Invalid archive entry name.', 500)
  }
  const parts = name.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new ActionError('export-failed', 'Invalid archive entry name.', 500)
  }
  return name
}

/**
 * Convert a timestamp to DOS date and time fields.
 * @param {Date} value - timestamp.
 * @returns {{time: number, date: number}} DOS fields.
 */
function dosDateTime(value) {
  const year = Math.max(1980, value.getFullYear())
  return {
    time: (value.getHours() << 11) | (value.getMinutes() << 5) | Math.floor(value.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate(),
  }
}

/**
 * Write a whole buffer to a file handle.
 * @param {import('node:fs/promises').FileHandle} handle - target file.
 * @param {Buffer} buffer - bytes to write.
 */
async function writeAll(handle, buffer) {
  let written = 0
  while (written < buffer.length) {
    const result = await handle.write(buffer, written, buffer.length - written)
    written += result.bytesWritten
  }
}

/** ============================ Session import (V3) ============================ */

/**
 * Validate one import archive entry name.
 * @param {unknown} name - archive or manifest path.
 * @returns {string} the validated relative POSIX path.
 */
export function validateImportEntryName(name) {
  if (typeof name !== 'string' || name === '' || name.startsWith('/') || name.includes('\\') || /[\u0000-\u001f]/u.test(name)) {
    throw new ActionError('import-entry-invalid', 'Invalid archive entry path.', 400)
  }
  const parts = name.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new ActionError('import-entry-invalid', 'Invalid archive entry path.', 400)
  }
  return name
}

/**
 * Validate the manifest of a current-format export package.
 * @param {unknown} value - parsed manifest.
 * @returns {Record<string, any>} the validated manifest.
 */
export function validateImportManifest(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionError('import-source-invalid', 'The archive has no readable manifest.', 400)
  }
  if (value.format !== IMPORT_FORMAT) {
    throw new ActionError('import-source-invalid', 'The archive is not a session export.', 400)
  }
  if (value.version !== IMPORT_MANIFEST_VERSION) {
    throw new ActionError('import-source-unsupported-version', 'This export package is not the current format. Re-export it with the current plugin version.', 400)
  }
  if (!Array.isArray(value.workspaces) || !Array.isArray(value.sessions) || value.options === null || typeof value.options !== 'object') {
    throw new ActionError('import-source-unsupported-version', 'This export package is an older intermediate format. Re-export it with the current plugin version.', 400)
  }
  for (const session of value.sessions) {
    if (session === null || typeof session !== 'object' || typeof session.id !== 'string') {
      throw new ActionError('import-source-invalid', 'The manifest has an invalid session entry.', 400)
    }
    try { requireSessionId(session.id) } catch {
      throw new ActionError('import-source-invalid', 'The manifest has an invalid session id.', 400)
    }
    if (session.workspace === null || typeof session.workspace !== 'object' || !Array.isArray(session.files)) {
      throw new ActionError('import-source-unsupported-version', 'The manifest session entry is missing workspace/file metadata.', 400)
    }
    for (const file of session.files) {
      if (file === null || typeof file !== 'object' || typeof file.role !== 'string') {
        throw new ActionError('import-source-invalid', 'The manifest has an invalid file entry.', 400)
      }
      validateImportEntryName(file.path)
    }
  }
  return value
}

/**
 * Derive one stable key for a source workspace.
 * @param {Record<string, any>} workspace - manifest workspace.
 * @returns {string} group key.
 */
function importWorkspaceKey(workspace) {
  if (typeof workspace?.id === 'string' && workspace.id !== '') return `id:${workspace.id}`
  if (typeof workspace?.path === 'string' && workspace.path !== '') return `path:${workspace.path}`
  return `title:${typeof workspace?.title === 'string' ? workspace.title : ''}`
}

/**
 * Group manifest sessions by their source workspace, preserving manifest order.
 * @param {Record<string, any>} manifest - validated manifest.
 * @returns {Array<{key: string, sourceWorkspace: Record<string, any>, sessions: Array<Record<string, any>>}>} groups.
 */
export function groupImportManifest(manifest) {
  const groups = new Map()
  const ensure = workspace => {
    const key = importWorkspaceKey(workspace)
    let group = groups.get(key)
    if (group === undefined) {
      group = { key, sourceWorkspace: { id: workspace?.id || '', title: workspace?.title || workspace?.path || '', path: workspace?.path || '' }, sessions: [] }
      groups.set(key, group)
    }
    return group
  }
  for (const workspace of manifest.workspaces) ensure(workspace)
  for (const session of manifest.sessions) {
    const group = ensure(session.workspace)
    const header = session.header !== null && typeof session.header === 'object' ? session.header : {}
    group.sessions.push({
      id: session.id,
      title: typeof session.title === 'string' ? session.title : '',
      createdAt: Number(session.createdAt ?? header.createdAt ?? 0),
      sizeBytes: Number(session.sizeBytes) || 0,
      eventCount: Number(session.eventCount) || 0,
      archived: session.archived === true,
      pinned: session.pinned === true,
      header,
      inheritedEventCount: Number(session.inheritedEventCount) || 0,
      workspace: session.workspace,
      files: session.files,
    })
  }
  return [...groups.values()]
}

/**
 * Rewrite the references of one imported event.
 * @param {Record<string, any>} event - source event.
 * @param {{workspacePaths?: Array<[string, string]>, externalPaths?: Array<[string, string]>}} mapping - path mappings.
 * @returns {Record<string, any>} rewritten event.
 */
export function rewriteImportEvent(event, mapping) {
  const workspacePaths = Array.isArray(mapping?.workspacePaths) ? mapping.workspacePaths : []
  const externalPaths = Array.isArray(mapping?.externalPaths) ? mapping.externalPaths : []
  const replaceText = value => {
    let text = value
    for (const pair of workspacePaths) {
      const [from, to] = pair || []
      if (typeof from === 'string' && from !== '' && typeof to === 'string' && from !== to) text = text.split(from).join(to)
    }
    for (const pair of externalPaths) {
      const [from, to] = pair || []
      if (typeof from === 'string' && from !== '' && typeof to === 'string' && from !== to) text = text.split(from).join(to)
    }
    return text
  }
  const walk = value => {
    if (typeof value === 'string') return replaceText(value)
    if (Array.isArray(value)) return value.map(walk)
    if (value !== null && typeof value === 'object') {
      const result = {}
      for (const [key, item] of Object.entries(value)) result[key] = walk(item)
      return result
    }
    return value
  }
  // Keep every string field on the same plain-text rewrite path. In particular
  // a tool/call's arguments must stay byte-identical to the arguments advertised
  // by its assistant/message tool-call block; re-serializing only one side makes
  // the imported log fail DSH replay validation.
  return walk(event)
}

/**
 * Preset names this Host can restore right now.
 *
 * A durable `permission/preset` is only portable while the target Host
 * advertises the same name. The experimental `auto` preset, for example,
 * exists only while the auto-review integration is live; resuming a log that
 * names it otherwise fails ("cannot restore preset \"auto\" without its active
 * integration") and DSH disposes the freshly opened session, which also drops
 * its sidebar row until the next Host restart.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @returns {Set<string> | undefined} available preset names, or undefined when the service is absent.
 */
export function availablePermissionPresetNames(ctx) {
  try {
    const service = typeof ctx?.get === 'function' ? ctx.get('permissionPresets') : undefined
    const names = service?.names
    if (Array.isArray(names)) return new Set(names.map(name => String(name)))
  } catch {
    // The preset registry is optional; without it keep the source intent as-is.
  }
  return undefined
}

/**
 * Receive one raw ZIP upload and keep it for inspection.
 * @param {import('node:http').IncomingMessage} request - request stream.
 * @returns {Promise<{token: string, bytes: number}>} uploaded archive token.
 */
async function receiveImportUpload(request) {
  const tempDirectory = await mkdtemp(join(tmpdir(), 'dsh-session-manager-upload-'))
  const zipPath = join(tempDirectory, 'import.zip')
  const handle = await open(zipPath, 'w')
  let size = 0
  try {
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_IMPORT_ARCHIVE_BYTES) {
        throw new ActionError('import-too-large', 'The import archive exceeds 512 MB.', 413)
      }
      await writeAll(handle, buffer)
    }
    await handle.close()
  } catch (error) {
    await handle.close().catch(() => {})
    await rm(tempDirectory, { recursive: true, force: true }).catch(() => {})
    throw error
  }
  if (size === 0) {
    await rm(tempDirectory, { recursive: true, force: true }).catch(() => {})
    throw new ActionError('import-source-invalid', 'The uploaded archive is empty.', 400)
  }
  const entry = createImportToken({ kind: 'zip', zipPath, tempDirectory })
  return { token: entry.token, bytes: size }
}

/**
 * Create one import token with TTL cleanup.
 * @param {Record<string, any>} record - token state.
 * @returns {Record<string, any>} token entry.
 */
function createImportToken(record) {
  const token = randomUUID()
  const entry = { token, createdAt: Date.now(), ...record }
  entry.timer = setTimeout(() => { void cleanupImportToken(token) }, IMPORT_TOKEN_TTL_MS)
  entry.timer.unref?.()
  IMPORT_TOKENS.set(token, entry)
  return entry
}

/**
 * Remove one import token and its temporary files.
 * @param {string} token - import token.
 * @returns {Promise<void>} resolution after cleanup.
 */
async function cleanupImportToken(token) {
  const entry = IMPORT_TOKENS.get(token)
  if (entry === undefined) return
  IMPORT_TOKENS.delete(token)
  if (entry.timer !== undefined) clearTimeout(entry.timer)
  if (typeof entry.tempDirectory === 'string') {
    await rm(entry.tempDirectory, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Resolve one live import token.
 * @param {unknown} rawToken - caller token.
 * @returns {Record<string, any>} token entry.
 */
function requireImportToken(rawToken) {
  const token = typeof rawToken === 'string' ? rawToken : ''
  const entry = IMPORT_TOKENS.get(token)
  if (entry === undefined) {
    throw new ActionError('import-token-invalid', 'The import session was not found. Choose the source again.', 404)
  }
  if (Date.now() - entry.createdAt > IMPORT_TOKEN_TTL_MS) {
    void cleanupImportToken(token)
    throw new ActionError('import-token-expired', 'The import session expired. Choose the source again.', 410)
  }
  return entry
}

/**
 * Decrypt one ZipCrypto payload.
 * @param {Buffer} buffer - encrypted bytes (header + data).
 * @param {string} password - password.
 * @returns {{data: Buffer, checkByte: number}} decrypted payload.
 */
function decryptZipCrypto(buffer, password) {
  const keys = createZipCryptoKeys(Buffer.from(password, 'utf8'))
  const plain = Buffer.alloc(buffer.length)
  for (let index = 0; index < buffer.length; index += 1) {
    plain[index] = buffer[index] ^ keys.decryptByte()
    keys.update(plain[index])
  }
  if (plain.length < 12) throw new Error('encrypted entry is too short')
  return { data: plain.subarray(12), checkByte: plain[11] }
}

/**
 * Read the central directory of one ZIP32 archive.
 * @param {string} zipPath - archive path.
 * @returns {Promise<{entries: Array<Record<string, any>>, totalUncompressed: number}>} parsed index.
 */
async function readZipIndex(zipPath) {
  const handle = await open(zipPath, 'r')
  try {
    const info = await handle.stat()
    const tailLength = Math.min(info.size, 66 * 1024)
    const tail = Buffer.alloc(tailLength)
    await handle.read(tail, 0, tailLength, info.size - tailLength)
    let eocd = -1
    for (let index = tail.length - 22; index >= 0; index -= 1) {
      if (tail.readUInt32LE(index) === ZIP_EOCD_SIGNATURE) { eocd = index; break }
    }
    if (eocd < 0) throw new ActionError('import-source-invalid', 'The archive is not a readable ZIP file.', 400)
    const totalEntries = tail.readUInt16LE(eocd + 10)
    const centralSize = tail.readUInt32LE(eocd + 12)
    const centralOffset = tail.readUInt32LE(eocd + 16)
    if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      throw new ActionError('import-source-invalid', 'ZIP64 archives are not supported.', 400)
    }
    if (totalEntries > MAX_IMPORT_ENTRIES) throw new ActionError('import-too-large', 'The archive contains too many files.', 413)
    if (centralOffset + centralSize > info.size) throw new ActionError('import-source-invalid', 'The archive directory is out of range.', 400)
    const central = Buffer.alloc(centralSize)
    await handle.read(central, 0, centralSize, centralOffset)
    const entries = []
    let totalUncompressed = 0
    let cursor = 0
    for (let index = 0; index < totalEntries; index += 1) {
      if (central.readUInt32LE(cursor) !== ZIP_CENTRAL_SIGNATURE) {
        throw new ActionError('import-source-invalid', 'The archive directory is corrupted.', 400)
      }
      const flags = central.readUInt16LE(cursor + 8)
      const method = central.readUInt16LE(cursor + 10)
      const checksum = central.readUInt32LE(cursor + 16)
      const compressedSize = central.readUInt32LE(cursor + 20)
      const uncompressedSize = central.readUInt32LE(cursor + 24)
      const nameLength = central.readUInt16LE(cursor + 28)
      const extraLength = central.readUInt16LE(cursor + 30)
      const commentLength = central.readUInt16LE(cursor + 32)
      const localOffset = central.readUInt32LE(cursor + 42)
      if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
        throw new ActionError('import-source-invalid', 'ZIP64 archives are not supported.', 400)
      }
      if (uncompressedSize > MAX_IMPORT_ENTRY_BYTES) throw new ActionError('import-too-large', 'One archive entry is too large.', 413)
      const name = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
      const localHeader = Buffer.alloc(30)
      await handle.read(localHeader, 0, 30, localOffset)
      if (localHeader.readUInt32LE(0) !== ZIP_LOCAL_SIGNATURE) {
        throw new ActionError('import-source-invalid', 'The archive entry header is corrupted.', 400)
      }
      const localNameLength = localHeader.readUInt16LE(26)
      const localExtraLength = localHeader.readUInt16LE(28)
      entries.push({
        name,
        flags,
        method,
        crc: checksum,
        compressedSize,
        uncompressedSize,
        dataOffset: localOffset + 30 + localNameLength + localExtraLength,
        encrypted: (flags & 0x1) === 0x1,
      })
      totalUncompressed += uncompressedSize
      cursor += 46 + nameLength + extraLength + commentLength
    }
    if (totalUncompressed > MAX_IMPORT_EXTRACTED_BYTES) throw new ActionError('import-too-large', 'The archive expands beyond 4 GB.', 413)
    return { entries, totalUncompressed }
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * Read one entry from a ZIP32 archive.
 * @param {string} zipPath - archive path.
 * @param {Record<string, any>} entry - archive entry.
 * @param {string} password - optional ZipCrypto password.
 * @returns {Promise<Buffer>} entry bytes.
 */
async function readZipEntryBuffer(zipPath, entry, password) {
  const handle = await open(zipPath, 'r')
  try {
    const buffer = Buffer.alloc(entry.compressedSize)
    await handle.read(buffer, 0, buffer.length, entry.dataOffset)
    let payload = buffer
    if (entry.encrypted) {
      if (typeof password !== 'string' || password === '') {
        throw new ActionError('import-password-required', 'This archive is encrypted. Enter its password.', 400)
      }
      let decrypted
      try {
        decrypted = decryptZipCrypto(buffer, password)
      } catch {
        throw new ActionError('import-password-incorrect', 'The archive password is incorrect.', 400)
      }
      if (decrypted.checkByte !== ((entry.crc >>> 24) & 0xff)) {
        throw new ActionError('import-password-incorrect', 'The archive password is incorrect.', 400)
      }
      payload = decrypted.data
    }
    let data
    try {
      data = entry.method === 8 ? inflateRawSync(payload) : payload
    } catch {
      if (entry.encrypted) throw new ActionError('import-password-incorrect', 'The archive password is incorrect.', 400)
      throw new ActionError('import-source-invalid', 'An archive entry could not be decompressed.', 400)
    }
    if (data.length !== entry.uncompressedSize || (crc32(data) >>> 0) !== entry.crc) {
      if (entry.encrypted) throw new ActionError('import-password-incorrect', 'The archive password is incorrect.', 400)
      throw new ActionError('import-source-invalid', 'An archive entry failed its checksum.', 400)
    }
    return data
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * Test whether one package entry exists.
 * @param {Record<string, any>} tokenEntry - import token.
 * @param {string} name - package entry name.
 * @returns {Promise<boolean>} true when present.
 */
async function packageEntryExists(tokenEntry, name) {
  const safeName = validateImportEntryName(name)
  if (tokenEntry.kind === 'zip') return tokenEntry.zipEntries?.has(safeName) === true
  const root = resolve(tokenEntry.rootDir)
  const absolute = resolve(root, safeName)
  const relation = relative(root, absolute)
  if (relation === '' || relation.startsWith('..') || isAbsolute(relation)) return false
  return pathExists(absolute)
}

/**
 * Read one package entry.
 * @param {Record<string, any>} tokenEntry - import token.
 * @param {string} name - package entry name.
 * @returns {Promise<Buffer>} entry bytes.
 */
async function readPackageFile(tokenEntry, name) {
  const safeName = validateImportEntryName(name)
  if (tokenEntry.kind === 'zip') {
    const entry = tokenEntry.zipEntries?.get(safeName)
    if (entry === undefined) throw new ActionError('import-entry-invalid', `Missing archive entry: ${safeName}`, 400)
    return readZipEntryBuffer(tokenEntry.zipPath, entry, tokenEntry.password)
  }
  const root = resolve(tokenEntry.rootDir)
  const absolute = resolve(root, safeName)
  const relation = relative(root, absolute)
  if (relation === '' || relation.startsWith('..') || isAbsolute(relation)) {
    throw new ActionError('import-entry-invalid', 'Invalid package entry path.', 400)
  }
  return readFile(absolute)
}

/**
 * Read the uncompressed size of one package event log without extracting it.
 * @param {Record<string, any>} tokenEntry - import token.
 * @param {string} eventPath - package path of the log.
 * @returns {Promise<number | undefined>} byte size, or undefined when unknown.
 */
async function importEventFileSize(tokenEntry, eventPath) {
  if (tokenEntry.kind === 'zip') {
    const entry = tokenEntry.zipEntries?.get(eventPath)
    return entry === undefined ? undefined : Number(entry.uncompressedSize)
  }
  try {
    return (await stat(join(tokenEntry.rootDir, eventPath))).size
  } catch {
    return undefined
  }
}

/**
 * Compare the portable header fields of a local session and a package session.
 * The package header is expected to be imported with the local cwd, so the
 * source cwd is normalized to it before comparison.
 * @param {Record<string, any>} localHeader - stored local header.
 * @param {Record<string, any>} importedHeader - manifest header.
 * @param {string} localCwd - local header cwd.
 * @param {string} sourceCwd - package workspace/cwd.
 * @param {number} localInherited - local inherited event count.
 * @param {number} importedInherited - package inherited event count.
 * @returns {boolean} true when the portable header matches.
 */
function compareImportHeader(localHeader, importedHeader, localCwd, sourceCwd, localInherited, importedInherited) {
  const sameString = (left, right) => (typeof left === 'string' ? left : '') === (typeof right === 'string' ? right : '')
  const sameNumber = (left, right) => {
    const normalizedLeft = Number.isFinite(Number(left)) ? Number(left) : null
    const normalizedRight = Number.isFinite(Number(right)) ? Number(right) : null
    return normalizedLeft === normalizedRight
  }
  if (!sameNumber(localHeader.createdAt, importedHeader.createdAt)) return false
  if (Boolean(localHeader.isSeeded) !== Boolean(importedHeader.isSeeded)) return false
  if (localInherited !== importedInherited) return false
  if (!sameString(localHeader.parentSession, importedHeader.parentSession)) return false
  if (!sameString(localHeader.origin, importedHeader.origin)) return false
  if (!sameNumber(localHeader.delegationDepth ?? 0, importedHeader.delegationDepth ?? 0)) return false
  if (!sameString(localHeader.agentPreset, importedHeader.agentPreset)) return false
  const importedCwd = typeof importedHeader.cwd === 'string' ? importedHeader.cwd : ''
  const normalizedImportedCwd = sourceCwd !== '' && localCwd !== '' && importedCwd === sourceCwd ? localCwd : importedCwd
  return sameString(localHeader.cwd, normalizedImportedCwd)
}

/**
 * Compare one existing local session with the package copy of the same id.
 *
 * The comparison replays the package log through the same path and permission
 * preset transformations the real import applies, using the local session cwd
 * as the destination. It then walks both histories:
 * - identical: both event sequences and portable headers match;
 * - newer: the local sequence is a prefix of the package sequence;
 * - older: the package sequence is a prefix of the local sequence;
 * - branch: both histories share a prefix but one or both then diverge.
 * "unknown" means the log was too large, unreadable, or could not be compared;
 * callers should keep the conservative no-auto-default behavior in that case.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {Record<string, any>} tokenEntry - import token.
 * @param {Record<string, any>} session - grouped manifest session.
 * @param {Record<string, any>} snapshot - local persistence snapshot.
 * @returns {Promise<{kind: 'identical' | 'newer' | 'older' | 'branch' | 'unknown'}>} comparison.
 */
async function compareImportSession(ctx, tokenEntry, session, snapshot) {
  if (snapshot?.location?.path === undefined) return { kind: 'unknown' }
  const importedHeader = session.header !== null && typeof session.header === 'object' ? session.header : {}
  const eventFile = Array.isArray(session.files)
    ? session.files.find(file => file?.role === 'events' && typeof file.path === 'string')
    : undefined
  const eventPath = eventFile?.path || 'sessions/' + session.id + '/session.jsonl'
  if (Number(session.eventCount) > MAX_IMPORT_COMPARE_EVENTS) return { kind: 'unknown' }
  const declaredSize = Number(eventFile?.size)
  if (Number.isFinite(declaredSize) && declaredSize > MAX_IMPORT_COMPARE_BYTES) return { kind: 'unknown' }
  const actualSize = await importEventFileSize(tokenEntry, eventPath).catch(() => undefined)
  if (actualSize !== undefined && actualSize > MAX_IMPORT_COMPARE_BYTES) return { kind: 'unknown' }

  const localHeader = snapshot.header !== null && typeof snapshot.header === 'object' ? snapshot.header : {}
  const localCwd = typeof localHeader.cwd === 'string' ? localHeader.cwd : ''
  const sourceCwd = typeof session.workspace?.path === 'string' && session.workspace.path !== ''
    ? session.workspace.path
    : (typeof importedHeader.cwd === 'string' ? importedHeader.cwd : '')
  const localDirectory = dirname(snapshot.location.path)

  const externalPaths = []
  const artifactPaths = []
  for (const file of Array.isArray(session.files) ? session.files : []) {
    if (file === null || typeof file !== 'object') continue
    if (file.role === 'external-file'
      && typeof file.sourcePath === 'string' && file.sourcePath !== ''
      && typeof file.sha256 === 'string' && file.sha256 !== '') {
      const name = importSafeFileName(file.sourcePath) || file.sha256
      externalPaths.push([file.sourcePath, join(IMPORTED_FILES_DIR, file.sha256, name)])
      continue
    }
    if (file.role === 'artifact' && typeof file.sourcePath === 'string' && file.sourcePath !== '' && typeof file.path === 'string') {
      const prefix = 'sessions/' + session.id + '/artifacts/'
      if (!file.path.startsWith(prefix)) continue
      const relativePath = importRelativePath(file.path.slice(prefix.length))
      artifactPaths.push([file.sourcePath, join(localDirectory, 'artifacts', relativePath)])
    }
  }
  const workspacePaths = sourceCwd !== '' && localCwd !== '' && sourceCwd !== localCwd ? [[sourceCwd, localCwd]] : []
  const mapping = { workspacePaths, externalPaths: [...externalPaths, ...artifactPaths] }

  const availablePresets = availablePermissionPresetNames(ctx)
  const buffer = await readPackageFile(tokenEntry, eventPath)
  if (buffer.length > MAX_IMPORT_COMPARE_BYTES) return { kind: 'unknown' }
  const importedEvents = []
  for (const line of buffer.toString('utf8').split('\n')) {
    if (line.trim() === '') continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      return { kind: 'unknown' }
    }
    const rewritten = rewriteImportEvent(event, mapping)
    if (rewritten?.type === 'permission/preset' && availablePresets !== undefined) {
      const preset = rewritten.data?.preset
      if (typeof preset !== 'string' || !availablePresets.has(preset)) continue
    }
    importedEvents.push(rewritten)
    if (importedEvents.length > MAX_IMPORT_COMPARE_EVENTS) return { kind: 'unknown' }
  }

  let reader
  try {
    reader = await ctx.sessionPersistence.open(session.id, 'read')
  } catch {
    return { kind: 'unknown' }
  }
  try {
    const localInherited = Number(reader.inheritedEventCount) || 0
    const importedInherited = Number(session.inheritedEventCount) || 0
    const headerMatches = compareImportHeader(localHeader, importedHeader, localCwd, sourceCwd, localInherited, importedInherited)
    let offset = 0
    let index = 0
    let localCount = 0
    let diverged = false
    let localHasExtra = false
    for (;;) {
      const result = await reader.read(offset, 250)
      const events = Array.isArray(result?.events) ? result.events : []
      if (events.length === 0) break
      for (const event of events) {
        localCount += 1
        if (index >= importedEvents.length) {
          localHasExtra = true
          break
        }
        if (!isDeepStrictEqual(event, importedEvents[index])) {
          diverged = true
          break
        }
        index += 1
        if (localCount > MAX_IMPORT_COMPARE_EVENTS) return { kind: 'unknown' }
      }
      if (diverged || localHasExtra) break
      offset += events.length
    }
    if (localCount > MAX_IMPORT_COMPARE_EVENTS) return { kind: 'unknown' }
    if (diverged || !headerMatches) return { kind: 'branch' }
    if (localHasExtra) return { kind: 'older' }
    if (index < importedEvents.length) return { kind: 'newer' }
    return { kind: 'identical' }
  } finally {
    await reader.close().catch(() => {})
  }
}

/**
 * Inspect one import source and build the preview.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {Record<string, any>} body - inspect request.
 * @returns {Promise<Record<string, any>>} preview payload.
 */
async function inspectImport(ctx, body) {
  const kind = body?.kind
  let tokenEntry
  if (kind === 'folder') {
    const rawPath = typeof body.path === 'string' ? body.path : ''
    if (!isAbsolute(rawPath)) throw new ActionError('import-source-invalid', 'Choose an absolute folder path.', 400)
    const resolved = resolve(rawPath)
    const info = await stat(resolved).catch(() => null)
    if (info === null || !info.isDirectory()) throw new ActionError('import-source-invalid', 'The selected folder does not exist.', 400)
    tokenEntry = createImportToken({ kind: 'folder', rootDir: resolved })
  } else if (kind === 'zip') {
    tokenEntry = requireImportToken(body.token)
    if (tokenEntry.kind !== 'zip') throw new ActionError('import-source-invalid', 'The upload token is invalid.', 400)
    if (typeof body.password === 'string') tokenEntry.password = body.password
    if (tokenEntry.index === undefined) {
      tokenEntry.index = await readZipIndex(tokenEntry.zipPath)
      tokenEntry.zipEntries = new Map(tokenEntry.index.entries.map(entry => [entry.name, entry]))
    }
  } else {
    throw new ActionError('import-source-invalid', 'Unsupported import source.', 400)
  }

  try {
    let manifest
    try {
      manifest = validateImportManifest(JSON.parse((await readPackageFile(tokenEntry, 'manifest.json')).toString('utf8')))
    } catch (error) {
      if (error instanceof ActionError) throw error
      throw new ActionError('import-source-invalid', 'The archive manifest is not valid JSON.', 400)
    }
    tokenEntry.manifest = manifest
    const groups = groupImportManifest(manifest)
    for (const group of groups) {
      for (const session of group.sessions) {
        const snapshot = await ctx.sessionPersistence.stat(session.id).catch(() => undefined)
        session.exists = snapshot?.location?.path !== undefined
        if (session.exists) {
          try {
            session.compare = await compareImportSession(ctx, tokenEntry, session, snapshot)
          } catch {
            session.compare = { kind: 'unknown' }
          }
        }
      }
      const counts = { workspaceFiles: 0, externalFiles: 0, attachments: 0, missingFiles: 0 }
      for (const session of group.sessions) {
        for (const file of session.files) {
          if (file.role === 'workspace-file') counts.workspaceFiles += 1
          else if (file.role === 'external-file') counts.externalFiles += 1
          else if (file.role === 'attachment') counts.attachments += 1
          if (['workspace-file', 'external-file', 'attachment'].includes(file.role)) {
            try {
              if (!(await packageEntryExists(tokenEntry, file.path))) counts.missingFiles += 1
            } catch {
              counts.missingFiles += 1
            }
          }
        }
      }
      group.counts = counts
    }
    tokenEntry.groups = groups
    const defaultWorkspaceId = await readDefaultWorkspaceId()
    const currentWorkspaces = ctx.workspaceRegistry.list().map(workspace => ({
      id: String(workspace.id),
      title: workspace.title || workspace.path || '',
      path: typeof workspace.path === 'string' ? workspace.path : '',
      isDefault: String(workspace.id) === defaultWorkspaceId,
    }))
    const encrypted = tokenEntry.kind === 'zip' && (tokenEntry.index?.entries || []).some(entry => entry.encrypted)
    return {
      token: tokenEntry.token,
      source: { kind: tokenEntry.kind, encrypted },
      manifest: { format: manifest.format, version: manifest.version, exportedAt: manifest.exportedAt, options: manifest.options },
      current: { defaultWorkspaceId, workspaces: currentWorkspaces },
      groups,
      warnings: [],
    }
  } catch (error) {
    const isPasswordError = error instanceof ActionError && (error.code === 'import-password-required' || error.code === 'import-password-incorrect')
    if (!isPasswordError) await cleanupImportToken(tokenEntry.token)
    throw error
  }
}

/**
 * Read the current default workspace id.
 * @returns {Promise<string>} workspace id or empty string.
 */
async function readDefaultWorkspaceId() {
  try {
    const state = JSON.parse(await readFile(join(DSH_HOME, 'storages', 'workspace.json'), 'utf8'))
    return typeof state?.global?.defaultWorkspaceId === 'string' ? state.global.defaultWorkspaceId : ''
  } catch {
    return ''
  }
}

/**
 * Normalize one relative file path from a manifest.
 * @param {unknown} value - manifest relative path.
 * @returns {string} validated relative POSIX path.
 */
function importRelativePath(value) {
  if (typeof value !== 'string' || value === '') throw new ActionError('import-entry-invalid', 'The manifest has an invalid relative path.', 400)
  const normalized = value.split(/[\\/]/u).filter(part => part !== '' && part !== '.').join('/')
  if (normalized === '' || normalized.split('/').some(part => part === '..')) {
    throw new ActionError('import-entry-invalid', 'The manifest has an invalid relative path.', 400)
  }
  return normalized
}

/**
 * Return a safe file name for imported external files/attachment references.
 * @param {unknown} value - source name or path.
 * @returns {string} sanitized file name.
 */
function importSafeFileName(value) {
  if (typeof value !== 'string') return ''
  const name = value.split(/[\\/]/u).pop() || ''
  const safe = name.replace(/[\u0000-\u001f<>:"|?*]/gu, '_').trim()
  if (safe === '' || safe === '.' || safe === '..') return ''
  return safe
}

/**
 * Test whether bytes are a recognizable image payload.
 * @param {Buffer} data - file bytes.
 * @returns {boolean} true for PNG/JPEG/GIF/WebP.
 */
function looksLikeImageBytes(data) {
  if (data.length >= 8 && data.readUInt32BE(0) === 0x89504e47) return true
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return true
  if (data.length >= 6 && data.toString('ascii', 0, 3) === 'GIF') return true
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return true
  return false
}

/**
 * Compute the sha256 hex digest of one buffer.
 * @param {Buffer} data - bytes.
 * @returns {string} hex digest.
 */
function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

/**
 * Write one content-addressed attachment object, preserving its id.
 * @param {Record<string, any>} tokenEntry - import token.
 * @param {Record<string, any>} file - manifest attachment record.
 * @param {{restored: number, reused: number}} stats - counters.
 * @param {Array<Record<string, any>>} warnings - warning accumulator.
 * @returns {Promise<void>} resolution after the object is stored.
 */
async function restoreImportAttachment(tokenEntry, file, stats, warnings) {
  const attachmentId = typeof file.attachmentId === 'string' ? file.attachmentId : ''
  const hex = attachmentId.startsWith('sha256:') ? attachmentId.slice(7) : (typeof file.sha256 === 'string' ? file.sha256 : '')
  if (!/^[0-9a-f]{64}$/u.test(hex)) {
    warnings.push({ code: 'invalid-attachment', message: `Skipped attachment with an invalid id: ${file.path}` })
    return
  }
  const data = await readPackageFile(tokenEntry, file.path)
  if (sha256Hex(data) !== hex) {
    warnings.push({ code: 'attachment-checksum', message: `Attachment checksum mismatch: ${hex}` })
    return
  }
  const isImage = (typeof file.mediaType === 'string' && file.mediaType.startsWith('image/')) || looksLikeImageBytes(data)
  const objectPath = isImage
    ? join(ATTACHMENTS_V1_DIR, 'objects', hex.slice(0, 2), hex)
    : join(ATTACHMENTS_V1_DIR, 'file-objects', hex.slice(0, 2), hex)
  if (await pathExists(objectPath)) {
    stats.reused += 1
  } else {
    await mkdir(dirname(objectPath), { recursive: true })
    const temporary = `${objectPath}.import-${randomUUID()}`
    await writeFile(temporary, data)
    await rename(temporary, objectPath)
    stats.restored += 1
  }
  if (!isImage) {
    const name = importSafeFileName(file.name || file.sourcePath || '')
    if (name !== '') {
      const referencePath = join(ATTACHMENTS_V1_DIR, 'files', hex.slice(0, 2), hex, name)
      if (!(await pathExists(referencePath))) {
        await mkdir(dirname(referencePath), { recursive: true })
        try { await link(objectPath, referencePath) } catch { await copyFile(objectPath, referencePath).catch(() => {}) }
      }
    }
  }
}

/**
 * Restore one workspace file into the target workspace.
 * @param {Record<string, any>} tokenEntry - import token.
 * @param {{id: string, path: string}} targetWorkspace - target workspace facts.
 * @param {Record<string, any>} file - manifest file record.
 * @param {Record<string, number>} stats - counters.
 * @param {string} stamp - backup timestamp.
 * @param {Map<string, string>} done - already-restored relative paths per workspace.
 * @param {Array<Record<string, any>>} warnings - warning accumulator.
 * @returns {Promise<void>} resolution after the file is restored.
 */
async function restoreImportWorkspaceFile(tokenEntry, targetWorkspace, file, stats, stamp, done, warnings) {
  if (typeof file.relativePath !== 'string' || file.relativePath === '') {
    warnings.push({ code: 'missing-relative-path', message: `Skipped workspace file without a relative path: ${file.path}` })
    return
  }
  const relativePath = importRelativePath(file.relativePath)
  const key = `${targetWorkspace.id}|${relativePath}`
  if (done.has(key)) return
  const data = await readPackageFile(tokenEntry, file.path)
  const expected = typeof file.sha256 === 'string' ? file.sha256 : ''
  if (expected !== '' && sha256Hex(data) !== expected) {
    warnings.push({ code: 'file-checksum', message: `Workspace file checksum mismatch: ${relativePath}` })
    stats.skipped += 1
    return
  }
  const root = resolve(targetWorkspace.path)
  const absolute = resolve(root, relativePath)
  const relation = relative(root, absolute)
  if (relation === '' || relation.startsWith('..') || isAbsolute(relation)) {
    throw new ActionError('import-entry-invalid', 'A workspace file would escape the target workspace.', 400)
  }
  let existing = null
  try { existing = await stat(absolute) } catch { existing = null }
  let replaced = false
  if (existing !== null && existing.isFile()) {
    const existingHash = await hashFile(absolute)
    if (expected !== '' && existingHash === expected) {
      stats.skipped += 1
      done.set(key, expected)
      return
    }
    const backupPath = join(root, IMPORT_BACKUP_DIRNAME, stamp, relativePath)
    await mkdir(dirname(backupPath), { recursive: true })
    await copyFile(absolute, backupPath)
    stats.backedUp += 1
    replaced = true
  }
  await mkdir(dirname(absolute), { recursive: true })
  await writeFile(absolute, data)
  if (replaced) stats.replaced += 1
  else stats.restored += 1
  done.set(key, expected)
}

/**
 * Restore one external file into the imported-files directory.
 * @param {Record<string, any>} tokenEntry - import token.
 * @param {Record<string, any>} file - manifest file record.
 * @param {Record<string, number>} stats - counters.
 * @param {Array<Record<string, any>>} warnings - warning accumulator.
 * @returns {Promise<[string, string]|null>} old path to new path mapping.
 */
async function restoreImportExternalFile(tokenEntry, file, stats, warnings) {
  const data = await readPackageFile(tokenEntry, file.path)
  const expected = typeof file.sha256 === 'string' ? file.sha256 : ''
  if (expected !== '' && sha256Hex(data) !== expected) {
    warnings.push({ code: 'file-checksum', message: `External file checksum mismatch: ${file.sourcePath || file.path}` })
    return null
  }
  const hex = expected !== '' ? expected : sha256Hex(data)
  const name = importSafeFileName(file.sourcePath || file.path) || hex
  const directory = join(IMPORTED_FILES_DIR, hex)
  const absolute = join(directory, name)
  if (!(await pathExists(absolute))) {
    await mkdir(directory, { recursive: true })
    await writeFile(absolute, data)
    stats.externalRestored += 1
  }
  const oldPath = typeof file.sourcePath === 'string' ? file.sourcePath : ''
  return oldPath === '' ? null : [oldPath, absolute]
}

/**
 * Remove a partially created imported session.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} id - session id.
 * @returns {Promise<void>} resolution after cleanup.
 */
async function removeImportedSession(ctx, id) {
  const snapshot = await ctx.sessionPersistence.stat(id).catch(() => undefined)
  if (snapshot?.location?.path === undefined) return
  await rm(dirname(snapshot.location.path), { recursive: true, force: true }).catch(() => {})
}

/**
 * Import one session log with rewritten references.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {Record<string, any>} tokenEntry - import token.
 * @param {{session: Record<string, any>, workspace: Record<string, any>, targetId?: string}} item - import item.
 * @param {Array<[string, string]>} workspacePaths - workspace path mapping.
 * @param {Array<[string, string]>} externalPaths - external path mapping.
 * @returns {Promise<void>} resolution after the session is attached.
 */
async function importOneSession(ctx, tokenEntry, item, workspacePaths, externalPaths) {
  const session = item.session
  const workspace = item.workspace
  // A conflict resolution may import the package under an id that differs from
  // the manifest id: "trash" keeps the local session untouched and uses a fresh
  // id, while package entries always stay addressed by the manifest id.
  const targetId = typeof item.targetId === 'string' && item.targetId !== '' ? item.targetId : session.id
  const sourceText = (await readPackageFile(tokenEntry, `sessions/${session.id}/session.jsonl`)).toString('utf8')
  const header = { ...(session.header || {}), id: targetId, cwd: workspace.path }
  const mapping = { workspacePaths, externalPaths }
  // Only presets the target Host advertises can be restored; a log naming a
  // preset whose integration is not active here cannot be resumed at all.
  const availablePresets = availablePermissionPresetNames(ctx)
  const droppedPermissionPresets = new Set()
  let writer
  try {
    writer = await ctx.sessionPersistence.create(header, { inheritedEventCount: session.inheritedEventCount })
    let batch = []
    for (const line of sourceText.split('\n')) {
      if (line.trim() === '') continue
      let event
      try {
        event = JSON.parse(line)
      } catch {
        throw new ActionError('import-source-invalid', 'A session log line is not valid JSON.', 400)
      }
      const rewritten = rewriteImportEvent(event, mapping)
      if (rewritten?.type === 'permission/preset' && availablePresets !== undefined) {
        const preset = rewritten.data?.preset
        if (typeof preset !== 'string' || !availablePresets.has(preset)) {
          droppedPermissionPresets.add(String(preset))
          continue
        }
      }
      batch.push(rewritten)
      if (batch.length >= 200) {
        await writer.append(batch)
        batch = []
      }
    }
    if (batch.length > 0) await writer.append(batch)
    await writer.flush()
    await writer.close()
    writer = undefined
  } catch (error) {
    if (writer !== undefined) await writer.close().catch(() => {})
    await removeImportedSession(ctx, targetId)
    throw error instanceof ActionError ? error : new ActionError('import-session-failed', error instanceof Error ? error.message : String(error), 500)
  }
  let attachedWorkspace = workspace
  try {
    // Re-open the new generation through DSH's persistence contract so schema /
    // replay validation failures surface here instead of leaving an invisible,
    // unreadable session behind.
    if (typeof ctx.sessionPersistence.open === 'function') {
      let handle
      try {
        handle = await ctx.sessionPersistence.open(targetId, 'read')
        const read = await handle.read(0)
        if (!Array.isArray(read?.events)) throw new Error('the persisted session log returned no event list')
      } catch (error) {
        throw new ActionError('import-session-invalid', `The imported session log failed validation: ${error instanceof Error ? error.message : String(error)}`, 500)
      } finally {
        if (handle !== undefined) await handle.close().catch(() => {})
      }
    }
    // Refresh the stored-session catalog so attachSession can read the just-written header.
    try { await ctx.sessionPersistence.list() } catch { /* best effort */ }
    if (typeof ctx.workspaceRegistry.get === 'function') {
      const fresh = ctx.workspaceRegistry.get(String(workspace.id))
      if (fresh !== undefined) attachedWorkspace = fresh
    }
    const isAttached = () => ctx.workspaceRegistry.list().some(candidate =>
      String(candidate.id) === String(workspace.id)
      && Array.isArray(candidate.sessionIds)
      && candidate.sessionIds.includes(targetId))
    await attachedWorkspace.attachSession(targetId)
    if (!isAttached()) {
      await new Promise(resolve => setTimeout(resolve, 50))
      if (typeof ctx.workspaceRegistry.get === 'function') {
        const retry = ctx.workspaceRegistry.get(String(workspace.id))
        if (retry !== undefined) {
          attachedWorkspace = retry
          await retry.attachSession(targetId)
        }
      }
      if (!isAttached()) {
        throw new ActionError('import-attach-failed', `The session could not be attached to the target workspace: ${workspace.path}`, 500)
      }
    }
    if (session.archived) await ctx.workspaceRegistry.archiveSession(targetId).catch(() => {})
    if (session.pinned) await ctx.workspaceRegistry.pinSession(targetId).catch(() => {})
    const artifacts = session.files.filter(file => file.role === 'artifact')
    if (artifacts.length > 0) {
      const snapshot = await ctx.sessionPersistence.stat(targetId)
      if (snapshot?.location?.path !== undefined) {
        const sessionDirectory = dirname(snapshot.location.path)
        for (const artifact of artifacts) {
          const prefix = `sessions/${session.id}/artifacts/`
          if (!artifact.path.startsWith(prefix)) continue
          const relativePath = importRelativePath(artifact.path.slice(prefix.length))
          const target = join(sessionDirectory, 'artifacts', relativePath)
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, await readPackageFile(tokenEntry, artifact.path))
        }
      }
    }
  } catch (error) {
    if (typeof attachedWorkspace.detachSession === 'function') await attachedWorkspace.detachSession(targetId).catch(() => {})
    if (session.archived) await ctx.workspaceRegistry.unarchiveSession(targetId).catch(() => {})
    if (session.pinned) await ctx.workspaceRegistry.unpinSession(targetId).catch(() => {})
    await removeImportedSession(ctx, targetId)
    throw error instanceof ActionError ? error : new ActionError('import-attach-failed', error instanceof Error ? error.message : String(error), 500)
  }
  return { droppedPermissionPresets: [...droppedPermissionPresets] }
}

/**
 * Whether one entry in a session-owned directory belongs to the persistence
 * backend (the log generation or its lock) rather than to session payloads.
 * @param {string} name - directory entry name.
 * @returns {boolean} true for storage-owned entries.
 */
function isSessionStorageEntry(name) {
  return name === 'session.lock' || /^session(?:\.[^/]+)?\.jsonl(?:\.zstd)?$/u.test(name)
}

/**
 * Copy non-log payloads (artifacts and any other session-owned files) from one
 * session directory to another. Replaying a log never carries these files.
 * @param {string} fromDirectory - source session directory.
 * @param {string} toDirectory - destination session directory.
 * @returns {Promise<void>} resolution after every payload is copied.
 */
async function copySessionExtras(fromDirectory, toDirectory) {
  const entries = await readdir(fromDirectory, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (isSessionStorageEntry(entry.name)) continue
    await cp(join(fromDirectory, entry.name), join(toDirectory, entry.name), {
      recursive: true,
      force: false,
      errorOnExist: true,
    })
  }
}

/**
 * Allocate a fresh session id that is free in storage, the trash, and the
 * projection cache. DSH session ids conventionally use the session-<uuid> form.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} trashRoot - absolute trash directory.
 * @returns {Promise<string>} unused session id.
 */
async function allocateImportSessionId(ctx, trashRoot) {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const id = 'session-' + randomUUID()
    const snapshot = await ctx.sessionPersistence.stat(id).catch(() => undefined)
    if (snapshot?.location?.path !== undefined) continue
    if (await pathExists(join(trashRoot, id))) continue
    if (await pathExists(join(PROJECTION_CACHE_DIR, id + '.json'))) continue
    return id
  }
  throw new ActionError('import-session-id-failed', 'Could not allocate a new session id.', 500)
}

/**
 * Validate the caller's per-session conflict choices.
 * @param {unknown} value - conflictResolutions request field.
 * @returns {Map<string, 'new' | 'keep' | 'trash'>} id to resolution.
 */
function normalizeImportConflictResolutions(value) {
  const resolutions = new Map()
  if (value === undefined || value === null) return resolutions
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionError('import-conflict-invalid', 'The conflict resolutions must be an object.', 400)
  }
  for (const [rawId, rawMode] of Object.entries(value)) {
    const id = requireSessionId(rawId)
    if (typeof rawMode !== 'string' || !IMPORT_CONFLICT_MODES.has(rawMode)) {
      throw new ActionError('import-conflict-invalid', 'Unknown conflict resolution for session "' + id + '".', 400)
    }
    resolutions.set(id, rawMode)
  }
  return resolutions
}

/**
 * Replace one existing session with a replayed generation under a fresh id,
 * preserving its header metadata, event log, artifacts, archive/pin state, and
 * Workspace memberships. The old generation is removed only after the
 * replacement is attached, so a failure leaves the original recoverable.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} sourceId - existing session id.
 * @param {string} targetId - fresh session id.
 * @returns {Promise<{id: string, title: string}>} the replacement identity.
 */
async function rekeySession(ctx, sourceId, targetId) {
  const source = requireSessionId(sourceId)
  const target = requireSessionId(targetId)
  if (source === target) {
    throw new ActionError('import-conflict-rekey-failed', 'The replacement session id must differ from the existing one.', 500)
  }
  const snapshot = await ctx.sessionPersistence.stat(source)
  if (snapshot?.location?.path === undefined) {
    throw new ActionError('import-session-missing', 'The existing session storage was not found.', 404)
  }
  // A live in-memory Session still owns a writer for the old id; swapping its
  // storage underneath it would leave the sidebar pointing at stale state.
  try {
    const live = typeof ctx.get === 'function' ? ctx.get('sessions')?.get?.(source) : undefined
    if (live !== undefined) {
      throw new ActionError('import-session-live', 'This session is currently open. Close it before replacing it.', 409)
    }
  } catch (error) {
    if (error instanceof ActionError) throw error
  }
  if (typeof ctx.waterfall === 'function') {
    const activity = await ctx.waterfall(
      'workspace/session-activity',
      { sessionId: source },
      () => Promise.resolve([]),
    )
    if (activity.length > 0) {
      const kinds = activity.map(entry => entry.kind).join(', ')
      throw new ActionError(
        'import-session-active',
        'This session still has running work (' + kinds + '). Stop it before replacing it.',
        409,
      )
    }
  }

  const registry = ctx.workspaceRegistry
  const memberships = registry.list().filter(workspace =>
    Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(source))
  const archivedIds = Array.isArray(registry.archivedSessionIds) ? registry.archivedSessionIds : []
  const pinnedIds = Array.isArray(registry.pinnedSessionIds) ? registry.pinnedSessionIds : []
  const archived = archivedIds.includes(source)
  const pinned = pinnedIds.includes(source)
  const title = (await readTitles(ctx, [source])).get(source) || ''
  const sourceDirectory = dirname(snapshot.location.path)
  const sourceCache = join(PROJECTION_CACHE_DIR, source + '.json')
  const targetCache = join(PROJECTION_CACHE_DIR, target + '.json')
  const hasCache = await pathExists(sourceCache)
  if (await pathExists(targetCache)) {
    throw new ActionError('import-conflict-rekey-failed', 'The new session id already has a cached projection.', 409)
  }

  let reader
  let writer
  let created = false
  let copiedCache = false
  const attached = []
  const detached = []
  let targetArchived = false
  let targetPinned = false
  let sourceUnarchived = false
  let sourceUnpinned = false

  const cleanupTarget = async () => {
    for (const workspace of attached) {
      await workspace.detachSession(target).catch(() => {})
    }
    if (targetPinned) await registry.unpinSession(target).catch(() => {})
    if (targetArchived) await registry.unarchiveSession(target).catch(() => {})
    if (copiedCache) await moveFile(targetCache, sourceCache).catch(() => {})
    if (created) await removeImportedSession(ctx, target)
  }

  try {
    reader = await ctx.sessionPersistence.open(source, 'read')
    const inheritedEventCount = Number(reader.inheritedEventCount) || 0
    writer = await ctx.sessionPersistence.create(
      { ...reader.header, id: target },
      { inheritedEventCount },
    )
    created = true
    let offset = 0
    for (;;) {
      const result = await reader.read(offset, 250)
      const events = Array.isArray(result?.events) ? result.events : []
      if (events.length === 0) break
      await writer.append(events)
      offset += events.length
    }
    await writer.flush()
    await writer.close()
    writer = undefined
    await reader.close()
    reader = undefined

    // Validate the replacement through the same replay contract as an import,
    // then carry over every payload the log does not encode (artifacts).
    if (typeof ctx.sessionPersistence.open === 'function') {
      const handle = await ctx.sessionPersistence.open(target, 'read')
      try {
        const read = await handle.read(0)
        if (!Array.isArray(read?.events)) throw new Error('the rekeyed session log returned no event list')
      } finally {
        await handle.close().catch(() => {})
      }
    }
    const targetSnapshot = await ctx.sessionPersistence.stat(target)
    if (targetSnapshot?.location?.path === undefined) {
      throw new Error('the rekeyed session has no storage location')
    }
    await copySessionExtras(sourceDirectory, dirname(targetSnapshot.location.path))

    if (hasCache) {
      await mkdir(PROJECTION_CACHE_DIR, { recursive: true })
      await moveFile(sourceCache, targetCache)
      copiedCache = true
    }

    // Refresh the stored-session catalog so attachSession can read the new header.
    try { await ctx.sessionPersistence.list() } catch { /* best effort */ }
    for (const workspace of memberships) {
      await workspace.attachSession(target)
      attached.push(workspace)
    }
    if (archived) {
      await registry.archiveSession(target)
      targetArchived = true
    }
    // Archive and pin are mutually exclusive in the registry. Historical data
    // that somehow carries both keeps the archive bit (the stronger state).
    if (pinned && !archived) {
      await registry.pinSession(target)
      targetPinned = true
    }

    // Only now retire the original id: the replacement is attached and the
    // original can be reattached if this tail fails.
    if (archived) {
      await registry.unarchiveSession(source)
      sourceUnarchived = true
    }
    if (pinned) {
      await registry.unpinSession(source)
      sourceUnpinned = true
    }
    for (const workspace of memberships) {
      await workspace.detachSession(source)
      detached.push(workspace)
    }
    await rm(sourceDirectory, { recursive: true, force: true })
  } catch (error) {
    if (writer !== undefined) await writer.close().catch(() => {})
    if (reader !== undefined) await reader.close().catch(() => {})
    if (sourceUnarchived) await registry.archiveSession(source).catch(() => {})
    if (sourceUnpinned) await registry.pinSession(source).catch(() => {})
    for (const workspace of detached) {
      await workspace.attachSession(source).catch(() => {})
    }
    await cleanupTarget()
    throw error instanceof ActionError
      ? error
      : new ActionError('import-conflict-rekey-failed', 'Could not assign a new id to the existing session: ' + (error instanceof Error ? error.message : String(error)), 500)
  }
  return { id: target, title }
}

/**
 * Undo a completed rekey after the replacement import failed.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} originalId - the id the existing session had.
 * @param {string} rekeyedId - the id the existing session now has.
 * @returns {Promise<boolean>} whether the original id was restored.
 */
async function rollbackSessionRekey(ctx, originalId, rekeyedId) {
  const snapshot = await ctx.sessionPersistence.stat(originalId).catch(() => undefined)
  if (snapshot?.location?.path !== undefined) return false
  try {
    await rekeySession(ctx, rekeyedId, originalId)
    return true
  } catch {
    return false
  }
}

/**
 * Detach and remove one freshly imported session (used when an import-to-trash
 * request cannot actually reach the trash).
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} id - imported session id.
 * @returns {Promise<void>} resolution after best-effort cleanup.
 */
async function removeSessionEverywhere(ctx, id) {
  const registry = ctx.workspaceRegistry
  for (const workspace of registry.list()) {
    if (Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(id)) {
      await workspace.detachSession(id).catch(() => {})
    }
  }
  if (Array.isArray(registry.archivedSessionIds) && registry.archivedSessionIds.includes(id)) {
    await registry.unarchiveSession(id).catch(() => {})
  }
  if (Array.isArray(registry.pinnedSessionIds) && registry.pinnedSessionIds.includes(id)) {
    await registry.unpinSession(id).catch(() => {})
  }
  await rm(join(PROJECTION_CACHE_DIR, id + '.json'), { force: true }).catch(() => {})
  await removeImportedSession(ctx, id)
}

/**
 * Apply one inspected import.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {string} trashRoot - absolute trash directory.
 * @param {Record<string, any>} body - apply request.
 * @returns {Promise<Record<string, any>>} import result.
 */
async function applyImport(ctx, trashRoot, body) {
  const tokenEntry = requireImportToken(body.token)
  if (tokenEntry.manifest === undefined || tokenEntry.groups === undefined) {
    throw new ActionError('import-source-invalid', 'Inspect the package before importing it.', 400)
  }
  if (!Array.isArray(body.selections) || body.selections.length === 0) {
    throw new ActionError('import-source-invalid', 'Choose at least one session to import.', 400)
  }
  const groups = new Map(tokenEntry.groups.map(group => [group.key, group]))
  const workspaces = new Map(ctx.workspaceRegistry.list().map(workspace => [String(workspace.id), workspace]))
  const conflictResolutions = normalizeImportConflictResolutions(body.conflictResolutions)
  const plan = []
  const failed = []
  for (const selection of body.selections) {
    const group = groups.get(String(selection?.groupKey))
    if (group === undefined) throw new ActionError('import-source-invalid', 'The import selection refers to an unknown workspace group.', 400)
    const workspaceId = typeof selection?.workspaceId === 'string' ? selection.workspaceId : ''
    const workspace = workspaces.get(workspaceId)
    if (workspace === undefined) throw new ActionError('import-workspace-unknown', 'Choose an existing target workspace.', 400)
    const status = await workspace.status().catch(() => 'missing-dir')
    if (status !== 'ok') throw new ActionError('import-workspace-unknown', 'The target workspace directory is not available.', 400)
    const ids = Array.isArray(selection.sessionIds) ? selection.sessionIds : []
    for (const rawId of ids) {
      const id = typeof rawId === 'string' ? rawId : ''
      const session = group.sessions.find(candidate => candidate.id === id)
      if (session === undefined) throw new ActionError('import-source-invalid', 'The import selection refers to an unknown session.', 400)
      // Re-check at apply time: the preview may be older than another import or
      // a session created locally in the meantime.
      const snapshot = await ctx.sessionPersistence.stat(id).catch(() => undefined)
      const exists = snapshot?.location?.path !== undefined
      const resolution = conflictResolutions.get(id)
      if (exists && resolution === undefined) {
        failed.push({ id, code: 'import-session-exists', message: 'A session with this id already exists.' })
        continue
      }
      if (plan.some(item => item.session.id === id)) continue
      plan.push({ session, workspace, exists, resolution: exists ? resolution : undefined })
    }
  }
  const fileStats = { restored: 0, replaced: 0, backedUp: 0, skipped: 0, externalRestored: 0 }
  const attachmentStats = { restored: 0, reused: 0, remapped: 0 }
  const warnings = []
  const imported = []
  const recordPresetWarnings = (outcome, session, resultId) => {
    if (!Array.isArray(outcome?.droppedPermissionPresets) || outcome.droppedPermissionPresets.length === 0) return
    warnings.push({
      code: 'import-permission-preset-dropped',
      sessionId: resultId,
      message: 'Session "' + (session.title || session.id) + '" referenced permission preset(s) '
        + outcome.droppedPermissionPresets.join(', ')
        + ' that this DSH cannot restore; the imported log omits them so the session stays openable.',
    })
  }
  try {
    const attachmentFiles = []
    const seenAttachments = new Set()
    for (const item of plan) {
      for (const file of item.session.files) {
        if (file.role !== 'attachment') continue
        const key = typeof file.attachmentId === 'string' ? file.attachmentId : file.path
        if (seenAttachments.has(key)) continue
        seenAttachments.add(key)
        attachmentFiles.push(file)
      }
    }
    for (const file of attachmentFiles) await restoreImportAttachment(tokenEntry, file, attachmentStats, warnings)

    const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
    const restoredWorkspaceFiles = new Map()
    const externalBySession = new Map()
    for (const item of plan) {
      const externalPaths = []
      for (const file of item.session.files) {
        if (file.role === 'workspace-file') {
          await restoreImportWorkspaceFile(tokenEntry, item.workspace, file, fileStats, stamp, restoredWorkspaceFiles, warnings)
        } else if (file.role === 'external-file') {
          const mapping = await restoreImportExternalFile(tokenEntry, file, fileStats, warnings)
          if (mapping !== null) externalPaths.push(mapping)
        }
      }
      externalBySession.set(item.session.id, externalPaths)
    }

    for (const item of plan) {
      const sourceWorkspacePath = typeof item.session.workspace?.path === 'string' ? item.session.workspace.path : (typeof item.session.header?.cwd === 'string' ? item.session.header.cwd : '')
      const workspacePaths = sourceWorkspacePath !== '' && sourceWorkspacePath !== item.workspace.path ? [[sourceWorkspacePath, item.workspace.path]] : []
      const externalPaths = externalBySession.get(item.session.id) || []
      try {
        // Import into the trash under a fresh id; the local session stays put.
        if (item.resolution === 'trash') {
          const targetId = await allocateImportSessionId(ctx, trashRoot)
          const outcome = await importOneSession(ctx, tokenEntry, { ...item, targetId }, workspacePaths, externalPaths)
          try {
            await trashSession(ctx, trashRoot, targetId, { title: item.session.title })
          } catch (error) {
            if (!(await pathExists(join(trashRoot, targetId, META_FILE)))) {
              await removeSessionEverywhere(ctx, targetId)
              await rm(join(trashRoot, targetId), { recursive: true, force: true }).catch(() => {})
              throw new ActionError(
                'import-trash-failed',
                'The imported session could not be moved to the trash: ' + (error instanceof Error ? error.message : String(error)),
                500,
              )
            }
          }
          imported.push({ id: targetId, title: item.session.title, workspaceId: null, conflict: 'trash', trashed: true })
          recordPresetWarnings(outcome, item.session, targetId)
          continue
        }

        // Give the imported session the canonical id: replay the local session
        // into a fresh generation first so the import target id is free.
        if (item.resolution === 'new' || item.resolution === 'keep') {
          const rekeyedId = await allocateImportSessionId(ctx, trashRoot)
          const replaced = await rekeySession(ctx, item.session.id, rekeyedId)
          let outcome
          try {
            outcome = await importOneSession(ctx, tokenEntry, item, workspacePaths, externalPaths)
          } catch (error) {
            const restored = await rollbackSessionRekey(ctx, item.session.id, rekeyedId)
            const suffix = restored
              ? ''
              : ' The existing session was kept under the new id "' + rekeyedId + '".'
            failed.push({
              id: item.session.id,
              code: error?.code || 'import-session-failed',
              message: (error instanceof Error ? error.message : String(error)) + suffix,
            })
            continue
          }
          let oldTrashed = false
          if (item.resolution === 'new') {
            try {
              await trashSession(ctx, trashRoot, rekeyedId, { title: replaced.title })
              oldTrashed = true
            } catch (error) {
              if (await pathExists(join(trashRoot, rekeyedId, META_FILE))) {
                oldTrashed = true
              } else {
                warnings.push({
                  code: 'import-old-session-trash-failed',
                  sessionId: rekeyedId,
                  message: 'The imported session was created, but its previous local copy ("' + rekeyedId
                    + '") could not be moved to the trash: ' + (error instanceof Error ? error.message : String(error)),
                })
              }
            }
          }
          imported.push({
            id: item.session.id,
            title: item.session.title,
            workspaceId: String(item.workspace.id),
            conflict: item.resolution,
            previousSessionId: rekeyedId,
            ...(item.resolution === 'new' ? { oldTrashed } : {}),
          })
          recordPresetWarnings(outcome, item.session, item.session.id)
          continue
        }

        const outcome = await importOneSession(ctx, tokenEntry, item, workspacePaths, externalPaths)
        imported.push({ id: item.session.id, title: item.session.title, workspaceId: String(item.workspace.id) })
        recordPresetWarnings(outcome, item.session, item.session.id)
      } catch (error) {
        failed.push({ id: item.session.id, code: error?.code || 'import-session-failed', message: error instanceof Error ? error.message : String(error) })
      }
    }
  } finally {
    await cleanupImportToken(tokenEntry.token)
  }
  return { imported, failed, files: fileStats, attachments: attachmentStats, warnings }
}

/**
 * Cancel one import token.
 * @param {Record<string, any>} body - cancel request.
 * @returns {Promise<{cancelled: true}>} result.
 */
async function cancelImport(body) {
  const token = typeof body?.token === 'string' ? body.token : ''
  await cleanupImportToken(token)
  return { cancelled: true }
}
