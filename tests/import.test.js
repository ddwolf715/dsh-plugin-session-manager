import test from 'node:test'
import assert from 'node:assert/strict'
import {
  groupImportManifest,
  rewriteImportEvent,
  validateImportEntryName,
  validateImportManifest,
} from '../index.js'

const OLD_WORKSPACE = '/old/workspace'

function validManifest() {
  return {
    format: 'dsh-session-export',
    version: 1,
    exportedAt: '2026-12-04T00:00:00.000Z',
    generator: { name: '@local/session-manager', version: '1.2.0' },
    options: { includeArtifacts: true, encrypted: false, encryption: 'none' },
    workspaces: [{ id: 'ws-source', title: '源工作区', path: OLD_WORKSPACE, directoryExists: true }],
    sessions: [{
      id: 'session-import-a',
      title: '待导入会话',
      createdAt: 1,
      header: { type: 'session', version: 4, id: 'session-import-a', createdAt: 1, cwd: OLD_WORKSPACE },
      inheritedEventCount: 0,
      eventCount: 2,
      sizeBytes: 10,
      archived: false,
      pinned: false,
      workspace: { id: 'ws-source', title: '源工作区', path: OLD_WORKSPACE, directoryExists: true },
      files: [{ path: 'sessions/session-import-a/session.jsonl', role: 'events', size: 10 }],
    }],
  }
}

test('validateImportEntryName rejects unsafe paths', () => {
  assert.equal(validateImportEntryName('sessions/a/session.jsonl'), 'sessions/a/session.jsonl')
  assert.throws(() => validateImportEntryName('../escape'), error => error.code === 'import-entry-invalid')
  assert.throws(() => validateImportEntryName('/absolute'), error => error.code === 'import-entry-invalid')
  assert.throws(() => validateImportEntryName('a\\b'), error => error.code === 'import-entry-invalid')
  assert.throws(() => validateImportEntryName(''), error => error.code === 'import-entry-invalid')
})

test('validateImportManifest accepts current format and rejects old intermediates', () => {
  assert.equal(validateImportManifest(validManifest()).version, 1)
  const oldVersion = { ...validManifest(), version: 2 }
  assert.throws(() => validateImportManifest(oldVersion), error => error.code === 'import-source-unsupported-version')
  const intermediate = { ...validManifest() }
  delete intermediate.workspaces
  delete intermediate.options
  assert.throws(() => validateImportManifest(intermediate), error => error.code === 'import-source-unsupported-version')
  const badFile = validManifest()
  badFile.sessions[0].files[0].path = '../escape'
  assert.throws(() => validateImportManifest(badFile), error => error.code === 'import-entry-invalid')
})

test('groupImportManifest groups sessions by source workspace', () => {
  const manifest = validManifest()
  manifest.workspaces.push({ id: 'ws-empty', title: '空工作区', path: '/empty', directoryExists: false })
  const groups = groupImportManifest(manifest)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].key, 'id:ws-source')
  assert.equal(groups[0].sessions.length, 1)
  assert.equal(groups[0].sessions[0].id, 'session-import-a')
  assert.equal(groups[1].sessions.length, 0)
})

test('rewriteImportEvent rewrites workspace and external paths', () => {
  const event = {
    type: 'tool/call',
    data: {
      name: 'bash',
      arguments: JSON.stringify({ command: `cd ${OLD_WORKSPACE} && cat notes.md`, file_path: `${OLD_WORKSPACE}/notes.md` }),
      files: [{ path: `${OLD_WORKSPACE}/a.pdf` }],
      note: 'keep this text',
    },
  }
  const rewritten = rewriteImportEvent(event, {
    workspacePaths: [[OLD_WORKSPACE, '/new/workspace']],
    externalPaths: [['/tmp/old-external.txt', '/home/imported/external.txt']],
  })
  const args = JSON.parse(rewritten.data.arguments)
  assert.equal(args.command, 'cd /new/workspace && cat notes.md')
  assert.equal(args.file_path, '/new/workspace/notes.md')
  assert.equal(rewritten.data.files[0].path, '/new/workspace/a.pdf')
  assert.equal(rewritten.data.note, 'keep this text')
})

test('rewriteImportEvent keeps advertised tool-call arguments byte-identical', () => {
  const originalArguments = `{
  "command": "cd ${OLD_WORKSPACE} && cat notes.md",
  "note": "line\\nwith spaces"
}`
  const advertised = {
    type: 'assistant/message',
    data: {
      message: {
        role: 'assistant',
        content: [{ type: 'tool-call', id: 'call-1', name: 'bash', arguments: originalArguments }],
      },
    },
  }
  const call = { type: 'tool/call', data: { callId: 'call-1', name: 'bash', arguments: originalArguments } }
  const mapping = { workspacePaths: [[OLD_WORKSPACE, '/new/workspace']] }
  const rewrittenAdvertised = rewriteImportEvent(advertised, mapping)
  const rewrittenCall = rewriteImportEvent(call, mapping)
  const expectedArguments = originalArguments.split(OLD_WORKSPACE).join('/new/workspace')
  assert.equal(rewrittenAdvertised.data.message.content[0].arguments, expectedArguments)
  assert.equal(rewrittenCall.data.arguments, expectedArguments)
  assert.equal(rewrittenCall.data.arguments, rewrittenAdvertised.data.message.content[0].arguments)
  assert.equal(JSON.parse(rewrittenCall.data.arguments).command, 'cd /new/workspace && cat notes.md')
})
