/**
 * Session manager — Client half.
 *
 * One sidebar icon plus the matching main panel. The panel fetches the
 * authenticated Host route and renders two tables: live Workspace sessions and
 * the trash. Mutations refresh DSH's own Session list so the sidebar follows.
 */
window.__ModuleLoader__.load({
  id: '@ddwolf715/dsh-plugin-session-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'session-manager'
    const IMPORT_CONFLICT_MODES = ['new', 'keep', 'trash']
    const DICTS = {
      zh: {
        title: '会话管理',
        subtitle: '按工作区分组列出所有会话，可移入回收站。',
        'trash.title': '回收站',
        'trash.subtitle': '已移入回收站的会话，按原工作区分组。',
        'trash.button': '回收站',
        'action.refresh': '刷新',
        'action.back': '返回会话列表',
        'action.export': '导出',
        'action.exportCount': '导出 ({count})',
        'action.exporting': '导出中…',
        'export.title': '导出会话',
        'export.includeArtifacts': '导出产物文件',
        'export.includeArtifactsHint': '打包会话中展示过的文件与会话引用的附件；不包含工作区源码。',
        'export.encrypt': '加密 ZIP',
        'export.encryptHint': '标准 ZIP 加密（ZipCrypto）；文件名与目录结构仍可见，加密强度较弱。',
        'export.password': '密码',
        'export.passwordConfirm': '确认密码',
        'export.passwordTooShort': '密码至少 8 个字符。',
        'export.passwordMismatch': '两次输入的密码不一致。',
        'action.import': '导入',
        'import.title': '导入会话',
        'import.sourceHint': '选择导出的 ZIP 文件，或选择已解压的导出文件夹。',
        'import.chooseZip': '选择 ZIP 文件…',
        'import.chooseFolder': '选择已解压文件夹…',
        'import.passwordTitle': '该 ZIP 已加密',
        'import.passwordHint': '请输入导出时设置的密码。',
        'import.unlock': '解锁',
        'import.previewTitle': '选择要导入的会话',
        'import.previewHint': '按原工作区分组；为每个工作区分组选择导入到当前 DSH 的哪个工作区。与本地重复的会话可为每个会话选择处理方式。',
        'import.targetWorkspace': '目标工作区',
        'import.chooseDirectory': '选择本机目录…',
        'import.selectWorkspace': '选择工作区…',
        'import.requiredHint': '已勾选会话的工作区必须选择目标工作区。',
        'import.existing': '已存在',
        'import.selectAll': '全选',
        'import.selectedCount': '已选 {count} 个会话',
        'import.apply': '导入 ({count})',
        'import.importing': '正在导入…',
        'import.resultTitle': '导入结果',
        'import.resultImported': '成功导入 {count} 个会话。',
        'import.resultFailed': '失败 {count} 个会话。',
        'import.resultFiles': '文件：恢复 {restored}，覆盖 {replaced}，备份 {backedUp}，跳过 {skipped}。',
        'import.resultAttachments': '附件：恢复 {restored}，复用 {reused}。',
        'import.resultExternal': '外部文件：恢复 {count} 个。',
        'import.resultWarnings': '{count} 条警告',
        'import.workspaceCreated': '已新建工作区「{name}」。',
        'import.done': '完成',
        'import.noSessions': '包里没有可导入的会话。',
        'import.conflictLabel': '重复会话处理',
        'import.conflict.new': '导入为新会话',
        'import.conflict.new.hint': '旧会话会移入回收站。',
        'import.conflict.keep': '保留两个会话',
        'import.conflict.keep.hint': '旧会话会分配新的会话 ID，两个会话都会保留。',
        'import.conflict.trash': '导入到回收站',
        'import.conflict.trash.hint': '本地会话保持不变，新导入的会话会放入回收站。',
        'import.compare.identical': '与本地会话一致，无须导入。',
        'import.compare.newer': '导入内容较新。',
        'import.compare.older': '导入内容较旧。',
        'import.compare.branch': '内容已分叉。',
        'import.resultConflictNew': '「{title}」：旧会话已分配新 ID {id} 并移入回收站。',
        'import.resultConflictKeep': '「{title}」：旧会话已分配新 ID {id}。',
        'import.resultConflictTrash': '「{title}」：新会话已放入回收站（ID {id}）。',
        'error.importSourceInvalid': '不是有效的导出包。',
        'error.importUnsupportedVersion': '该导出包不是当前格式，请用当前版本重新导出。',
        'error.importPasswordRequired': '该 ZIP 需要密码。',
        'error.importPasswordIncorrect': '密码不正确。',
        'error.importTokenExpired': '导入会话已过期，请重新选择来源。',
        'error.importWorkspaceUnknown': '目标工作区不可用，请重新选择。',
        'error.importTooLarge': '导入包超过大小限制。',
        'error.importEntryInvalid': '导入包内容不合法。',
        'error.importAttachFailed': '会话已写入，但挂载到目标工作区失败。',
        'error.importConflictInvalid': '重复会话的处理方式无效。',
        'error.importTrashFailed': '导入的会话无法移入回收站。',
        'error.importSessionIdFailed': '无法为新会话生成 ID。',
        'error.importRekeyFailed': '无法为旧会话分配新的会话 ID。',
        'error.importSessionLive': '该会话当前已打开，请先关闭会话后再替换。',
        'action.detail': '详情',
        'action.revealWorkspace': '打开工作区文件夹',
        'action.revealSession': '打开会话文件所在文件夹',
        'action.archive': '归档',
        'action.unarchive': '激活',
        'action.close': '关闭',
        'action.restore': '还原',
        'action.restoreCount': '还原 ({count})',
        'action.restoreSessions': '还原会话',
        'action.restoreSessionsCount': '还原会话 ({count})',
        'action.moveToTrash': '移入回收站',
        'action.moveToTrashCount': '移入回收站 ({count})',
        'action.purgeCount': '彻底删除 ({count})',
        'action.purge': '彻底删除',
        'action.confirm': '确认',
        'action.confirmPurge': '确认',
        'action.cancel': '取消',
        'action.retry': '重试',
        'column.id': '会话 ID',
        'column.select': '选择',
        'column.title': '会话标题',
        'column.status': '状态',
        'column.created': '创建时间',
        'column.deleted': '删除时间',
        'column.size': '文件大小',
        'column.path': '会话路径',
        'column.workspaceDetail': '工作区详情',
        'column.originalPath': '原始会话路径',
        'column.actions': '操作',
        untitled: '（无标题）',
        archived: '已归档',
        'status.active': '激活',
        'status.archived': '归档',
        'workspace.unknown': '未知工作区',
        'workspace.noPath': '（无目录路径）',
        'filter.status': '状态',
        'filter.active': '激活',
        'filter.archived': '归档',
        'filter.clear': '清空条件',
        'search.placeholder': '搜索会话标题',
        'aria.searchTitle': '搜索会话标题',
        'aria.clearTitle': '清除标题搜索',
        'aria.clearFilters': '清空搜索和状态筛选',
        'empty.filtered': '没有匹配的会话',
        'empty.sessions': '会话列表是空的',
        'empty.trash': '回收站是空的',
        loading: '正在加载…',
        count: '共 {count} 个会话',
        'trash.count': '回收站中有 {count} 个会话',
        'notice.deleted': '已将会话移入回收站。',
        'notice.restored': '会话已还原。',
        'notice.rehomed': '原工作区不可用，会话已放入默认工作区「{workspace}」。',
        'notice.purged': '已彻底删除回收站中的会话。',
        'error.title': '操作失败',
        'error.load': '无法读取会话数据。',
        'error.request': '请求失败。',
        'error.sessionActive': '该会话仍有正在运行的任务，请先停止后再操作。',
        'error.trashExists': '回收站中已存在同 ID 的会话。',
        'error.sessionNotFound': '找不到该会话的存储文件。',
        'error.sessionExists': '会话存储中已存在同 ID 的会话。',
        'error.trashMissing': '回收站中找不到该会话。',
        'error.noWorkspace': '没有可用的工作区。',
        'error.targetExists': '原会话目录已存在，无法还原。',
        'error.fallback': '操作失败：{message}',
        'error.reveal': '无法打开文件夹：{message}',
        'table.caption': '按工作区分组的会话列表',
        'table.trashCaption': '按原工作区分组的回收站会话列表',
        'aria.refresh': '刷新列表',
        'aria.trash': '打开回收站',
        'aria.selectSession': '选择会话',
        'detail.title': '会话详情',
        'detail.workspace': '工作区',
        'purge.title': '彻底删除会话',
        'purge.warning': '此操作不可逆。将彻底删除选中的 {count} 个会话，无法恢复。',
        'purge.instruction': '请输入 DELETE 以确认',
        'notice.bulkDeleted': '已将会话移入回收站，共 {count} 个。',
        'notice.exported': '已导出 {count} 个会话。',
        'notice.exportedDetailed': '已导出 {sessions} 个会话（{artifacts} 个产物文件，跳过 {skipped} 个）：{file}',
        'notice.exportedFallback': '当前环境不支持原生保存对话框，已通过浏览器下载：{file}',
        'error.exportEmpty': '没有可导出的会话。',
        'error.exportPasswordMissing': '请输入加密密码。',
        'error.exportPasswordTooShort': '密码至少 8 个字符。',
        'error.exportEncryptFailed': 'ZIP 加密失败，请重试。',
        'error.exportTooLarge': '导出内容超过大小限制，无法导出。',
        'error.badSessionId': '会话 ID 非法。',
        'notice.bulkRestored': '已还原 {count} 个会话。',
        'notice.bulkPurged': '已彻底删除 {count} 个会话。',
        'menu.moveToTrash': '移入回收站',
        'menu.moveToTrashFailed': '无法将会话移入回收站。',
        'notice.archived': '会话已归档。',
        'notice.unarchived': '会话已取消归档。',
        'error.bulkPartial': '成功 {ok} 个，失败 {failed} 个：{message}',
        'aria.back': '返回会话列表',
      },
      en: {
        title: 'Session manager',
        subtitle: 'Every session grouped by workspace, ready for the trash.',
        'trash.title': 'Trash',
        'trash.subtitle': 'Sessions moved to the trash, grouped by their original workspace.',
        'trash.button': 'Trash',
        'action.refresh': 'Refresh',
        'action.back': 'Back to sessions',
        'action.export': 'Export',
        'action.exportCount': 'Export ({count})',
        'action.exporting': 'Exporting…',
        'export.title': 'Export sessions',
        'export.includeArtifacts': 'Include artifact files',
        'export.includeArtifactsHint': 'Bundles files presented in the session and referenced attachments; workspace source is excluded.',
        'export.encrypt': 'Encrypt ZIP',
        'export.encryptHint': 'Standard ZIP encryption (ZipCrypto). File names and folder structure remain visible; this encryption is weak.',
        'export.password': 'Password',
        'export.passwordConfirm': 'Confirm password',
        'export.passwordTooShort': 'The password must be at least 8 characters.',
        'export.passwordMismatch': 'The passwords do not match.',
        'action.import': 'Import',
        'import.title': 'Import sessions',
        'import.sourceHint': 'Choose an exported ZIP file, or an already extracted export folder.',
        'import.chooseZip': 'Choose ZIP file…',
        'import.chooseFolder': 'Choose extracted folder…',
        'import.passwordTitle': 'This ZIP is encrypted',
        'import.passwordHint': 'Enter the password used when exporting.',
        'import.unlock': 'Unlock',
        'import.previewTitle': 'Choose sessions to import',
        'import.previewHint': 'Grouped by the original workspace. Choose the target workspace in the current DSH for each group. Duplicate sessions can be handled individually.',
        'import.targetWorkspace': 'Target workspace',
        'import.chooseDirectory': 'Choose a local folder…',
        'import.selectWorkspace': 'Choose a workspace…',
        'import.requiredHint': 'Groups with selected sessions need a target workspace.',
        'import.existing': 'Already exists',
        'import.selectAll': 'Select all',
        'import.selectedCount': '{count} sessions selected',
        'import.apply': 'Import ({count})',
        'import.importing': 'Importing…',
        'import.resultTitle': 'Import result',
        'import.resultImported': 'Imported {count} sessions.',
        'import.resultFailed': '{count} sessions failed.',
        'import.resultFiles': 'Files: restored {restored}, replaced {replaced}, backed up {backedUp}, skipped {skipped}.',
        'import.resultAttachments': 'Attachments: restored {restored}, reused {reused}.',
        'import.resultExternal': 'External files: restored {count}.',
        'import.resultWarnings': '{count} warnings',
        'import.workspaceCreated': 'Created workspace "{name}".',
        'import.done': 'Done',
        'import.noSessions': 'The package has no sessions to import.',
        'import.conflictLabel': 'Duplicate session handling',
        'import.conflict.new': 'Import as a new session',
        'import.conflict.new.hint': 'The existing session will be moved to the trash.',
        'import.conflict.keep': 'Keep both sessions',
        'import.conflict.keep.hint': 'The existing session will get a new session ID; both sessions are kept.',
        'import.conflict.trash': 'Import to the trash',
        'import.conflict.trash.hint': 'The local session stays unchanged; the imported session goes to the trash.',
        'import.compare.identical': 'Identical to the local session; no import needed.',
        'import.compare.newer': 'The imported content is newer.',
        'import.compare.older': 'The imported content is older.',
        'import.compare.branch': 'The histories have diverged.',
        'import.resultConflictNew': '"{title}": the existing session got new id {id} and was moved to the trash.',
        'import.resultConflictKeep': '"{title}": the existing session got new id {id}.',
        'import.resultConflictTrash': '"{title}": the imported session was placed in the trash (id {id}).',
        'error.importSourceInvalid': 'This is not a valid export package.',
        'error.importUnsupportedVersion': 'This export package is not the current format. Re-export it with the current version.',
        'error.importPasswordRequired': 'This ZIP needs a password.',
        'error.importPasswordIncorrect': 'The password is incorrect.',
        'error.importTokenExpired': 'The import session expired. Choose the source again.',
        'error.importWorkspaceUnknown': 'The target workspace is unavailable. Choose it again.',
        'error.importTooLarge': 'The import package exceeds the size limit.',
        'error.importEntryInvalid': 'The import package contains invalid entries.',
        'error.importAttachFailed': 'The session was written but could not be attached to the target workspace.',
        'error.importConflictInvalid': 'The duplicate-session handling choice is invalid.',
        'error.importTrashFailed': 'The imported session could not be moved to the trash.',
        'error.importSessionIdFailed': 'Could not allocate an id for the new session.',
        'error.importRekeyFailed': 'Could not assign a new session id to the existing session.',
        'error.importSessionLive': 'This session is currently open. Close it before replacing it.',
        'action.detail': 'Info',
        'action.revealWorkspace': 'Open workspace folder',
        'action.revealSession': 'Show session file location',
        'action.archive': 'Archive',
        'action.unarchive': 'Activate',
        'action.close': 'Close',
        'action.restore': 'Restore',
        'action.restoreCount': 'Restore ({count})',
        'action.restoreSessions': 'Restore sessions',
        'action.restoreSessionsCount': 'Restore sessions ({count})',
        'action.moveToTrash': 'Move to trash',
        'action.moveToTrashCount': 'Move to trash ({count})',
        'action.purgeCount': 'Purge ({count})',
        'action.purge': 'Purge',
        'action.confirm': 'Confirm',
        'action.confirmPurge': 'Confirm',
        'action.cancel': 'Cancel',
        'action.retry': 'Retry',
        'column.id': 'Session ID',
        'column.select': 'Select',
        'column.title': 'Session title',
        'column.status': 'Status',
        'column.created': 'Created',
        'column.deleted': 'Deleted',
        'column.size': 'File size',
        'column.path': 'Session path',
        'column.workspaceDetail': 'Workspace details',
        'column.originalPath': 'Original session path',
        'column.actions': 'Actions',
        untitled: '(untitled)',
        archived: 'Archived',
        'status.active': 'Active',
        'status.archived': 'Archived',
        'workspace.unknown': 'Unknown workspace',
        'workspace.noPath': '(no directory path)',
        'filter.status': 'Status',
        'filter.active': 'Active',
        'filter.archived': 'Archived',
        'filter.clear': 'Clear filters',
        'search.placeholder': 'Search session titles',
        'aria.searchTitle': 'Search session titles',
        'aria.clearTitle': 'Clear title search',
        'aria.clearFilters': 'Clear title and status filters',
        'empty.filtered': 'No matching sessions',
        'empty.sessions': 'The session list is empty',
        'empty.trash': 'The trash is empty',
        loading: 'Loading…',
        count: '{count} sessions',
        'trash.count': '{count} sessions in the trash',
        'notice.deleted': 'Session moved to the trash.',
        'notice.restored': 'Session restored.',
        'notice.rehomed': 'The original workspace is unavailable, so the session was restored into the default workspace “{workspace}”.',
        'notice.purged': 'Trash entry deleted permanently.',
        'error.title': 'Operation failed',
        'error.load': 'Could not read session data.',
        'error.request': 'The request failed.',
        'error.sessionActive': 'This session still has running work. Stop it before changing it.',
        'error.trashExists': 'A trash entry with this session id already exists.',
        'error.sessionNotFound': 'The session storage file was not found.',
        'error.sessionExists': 'A session with this id already exists in storage.',
        'error.trashMissing': 'The trash entry was not found.',
        'error.noWorkspace': 'No workspace is available.',
        'error.targetExists': 'The original session directory already exists.',
        'error.fallback': 'Operation failed: {message}',
        'error.reveal': 'Could not open the folder: {message}',
        'table.caption': 'Sessions grouped by workspace',
        'table.trashCaption': 'Trashed sessions grouped by original workspace',
        'aria.refresh': 'Refresh list',
        'aria.trash': 'Open the trash',
        'aria.selectSession': 'Select session',
        'detail.title': 'Session details',
        'detail.workspace': 'Workspace',
        'purge.title': 'Delete sessions permanently',
        'purge.warning': 'This action is irreversible. {count} selected sessions will be permanently deleted.',
        'purge.instruction': 'Type DELETE to confirm',
        'notice.bulkDeleted': 'Moved {count} sessions to the trash.',
        'notice.exported': 'Exported {count} sessions.',
        'notice.exportedDetailed': 'Exported {sessions} sessions ({artifacts} artifact files, {skipped} skipped): {file}',
        'notice.exportedFallback': 'This environment cannot show the native save dialog; downloaded via the browser: {file}',
        'error.exportEmpty': 'No sessions were selected to export.',
        'error.exportPasswordMissing': 'Enter a password to encrypt the ZIP.',
        'error.exportPasswordTooShort': 'The password must be at least 8 characters.',
        'error.exportEncryptFailed': 'Failed to encrypt the ZIP. Please retry.',
        'error.exportTooLarge': 'The export exceeds the size limit.',
        'error.badSessionId': 'Invalid session id.',
        'notice.bulkRestored': 'Restored {count} sessions.',
        'notice.bulkPurged': 'Permanently deleted {count} sessions.',
        'menu.moveToTrash': 'Move to trash',
        'menu.moveToTrashFailed': 'Could not move the session to the trash.',
        'notice.archived': 'Session archived.',
        'notice.unarchived': 'Session unarchived.',
        'error.bulkPartial': '{ok} succeeded, {failed} failed: {message}',
        'aria.back': 'Back to the session list',
      },
    }

    const ERROR_KEYS = {
      'session-active': 'error.sessionActive',
      'workspace/session-active': 'error.sessionActive',
      'trash-exists': 'error.trashExists',
      'session-not-found': 'error.sessionNotFound',
      'session-exists': 'error.sessionExists',
      'trash-missing': 'error.trashMissing',
      'no-workspace': 'error.noWorkspace',
      'restore-target-exists': 'error.targetExists',
      'export-empty': 'error.exportEmpty',
      'export-too-large': 'error.exportTooLarge',
      'bad-session-id': 'error.badSessionId',
      'export-password-missing': 'error.exportPasswordMissing',
      'export-password-too-short': 'error.exportPasswordTooShort',
      'export-encrypt-failed': 'error.exportEncryptFailed',
      'import-source-invalid': 'error.importSourceInvalid',
      'import-source-unsupported-version': 'error.importUnsupportedVersion',
      'import-password-required': 'error.importPasswordRequired',
      'import-password-incorrect': 'error.importPasswordIncorrect',
      'import-token-invalid': 'error.importTokenExpired',
      'import-token-expired': 'error.importTokenExpired',
      'import-workspace-unknown': 'error.importWorkspaceUnknown',
      'import-too-large': 'error.importTooLarge',
      'import-entry-invalid': 'error.importEntryInvalid',
      'import-attach-failed': 'error.importAttachFailed',
      'import-session-active': 'error.sessionActive',
      'import-conflict-invalid': 'error.importConflictInvalid',
      'import-trash-failed': 'error.importTrashFailed',
      'import-session-id-failed': 'error.importSessionIdFailed',
      'import-conflict-rekey-failed': 'error.importRekeyFailed',
      'import-session-live': 'error.importSessionLive',
      'import-session-missing': 'error.sessionNotFound',
    }

    const CSS = `
.sm-page {
  --sm-accent: var(--dsw-alias-brand-primary-new-colorprimary-new-color, var(--dsw-alias-state-business-primary));
  --sm-business-text: color-mix(in srgb, var(--dsw-alias-state-business-primary) 60%, var(--dsw-alias-label-primary));
  --sm-success-text: color-mix(in srgb, var(--dsw-alias-state-success-primary) 60%, var(--dsw-alias-label-primary));
  --sm-danger-text: color-mix(in srgb, var(--dsw-alias-state-error-primary) 60%, var(--dsw-alias-label-primary));
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  height: 100%;
  min-height: 0;
  padding: calc(28px + var(--dsh-frame-top-clearance, 0px)) clamp(20px, 4vw, 48px) 32px;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
}
.sm-header {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
}
.sm-heading { min-width: 0; }
.sm-title { margin: 0; font-size: 20px; font-weight: 500; line-height: 28px; }
.sm-subtitle { margin: 4px 0 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.sm-meta { margin: 3px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.sm-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.sm-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sm-btn:disabled { opacity: 0.55; cursor: default; }
.sm-btn--primary {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent);
  color: var(--dsw-alias-brand-primary);
}
.sm-btn--danger { color: var(--sm-danger-text); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent); }
.sm-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent);
  color: var(--dsw-alias-brand-primary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.sm-alert, .sm-notice {
  display: flex;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  width: 100%;
  max-width: 1200px;
  margin: 12px auto 0;
  padding: 9px 12px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 18px;
}
.sm-alert {
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 32%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
.sm-notice {
  border: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
}
.sm-alert-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.sm-filters {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  width: 100%;
  max-width: 1200px;
  margin: 16px auto 0;
}
.sm-search {
  position: relative;
  display: flex;
  flex: 0 1 360px;
  align-items: center;
  min-width: 220px;
}
.sm-search-icon {
  position: absolute;
  left: 9px;
  display: inline-flex;
  color: var(--dsw-alias-label-tertiary);
  pointer-events: none;
}
.sm-search-input {
  box-sizing: border-box;
  width: 100%;
  height: 30px;
  padding: 0 30px 0 30px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
}
.sm-search-input::placeholder { color: var(--dsw-alias-label-tertiary); }
.sm-search-input:focus {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-brand-primary);
}
.sm-search-clear {
  position: absolute;
  right: 3px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.sm-search-clear:hover { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); }
.sm-status-filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.sm-filter-label { color: var(--dsw-alias-label-tertiary); }
.sm-filter-option { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
.sm-radio { width: 14px; height: 14px; margin: 0; accent-color: var(--sm-accent); cursor: pointer; }
.sm-table-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 1200px;
  margin: 8px auto 0;
}
.sm-body {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  width: 100%;
  max-width: 1200px;
  margin: 8px auto 0;
  overflow: auto;
  overscroll-behavior: contain;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-base);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2, var(--dsw-alias-border-l2));
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2, var(--dsw-alias-border-l3));
}
.sm-table {
  flex: none;
  width: 100%;
  min-width: 1040px;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  --sm-row-line-height: 18px;
  --sm-row-height: 44px;
}
.sm-table caption { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.sm-table td.sm-select-cell {
  padding-inline: 8px;
  text-align: center;
}
.sm-checkbox {
  width: 15px;
  height: 15px;
  margin: 0;
  vertical-align: middle;
  accent-color: var(--sm-accent);
  cursor: pointer;
}
.sm-checkbox:disabled { opacity: 0.5; cursor: default; }
.sm-table th {
  position: sticky;
  top: 0;
  z-index: 3;
  box-sizing: border-box;
  height: 36px;
  padding: 8px 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
  text-align: left;
  white-space: nowrap;
}
.sm-table th:first-child {
  padding-inline: 6px;
  text-align: center;
}
.sm-table th.sm-actions-head { text-align: center; }
.sm-table td {
  box-sizing: border-box;
  padding: 0 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  vertical-align: middle;
  text-align: left;
  line-height: var(--sm-row-line-height);
}
.sm-table tbody tr:last-child td { border-bottom: 0; }
.sm-row { background: var(--dsw-alias-bg-base); }
.sm-row td {
  height: var(--sm-row-height);
  max-height: var(--sm-row-height);
  overflow: hidden;
  background: inherit;
}
.sm-group td {
  padding: 8px 12px;
  border-bottom: 0;
  border-top: 0.5px solid color-mix(in srgb, var(--sm-accent) 16%, transparent);
  background: color-mix(in srgb, var(--sm-accent) 6%, var(--dsw-alias-bg-base));
  box-shadow: inset 2px 0 0 var(--sm-accent);
}
.sm-group:first-child td { border-top: 0; }
.sm-group + .sm-row td { border-top: 0; }
.sm-group-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.sm-group-toggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 4px; }
.sm-group-chevron {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-secondary);
  transition: transform 120ms ease;
}
.sm-group-chevron--collapsed { transform: rotate(-90deg); }
.sm-group-text { min-width: 0; flex: 1; }
.sm-group-name { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 600; line-height: 19px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-group-path {
  margin-top: 1px;
  color: var(--dsw-alias-label-secondary);
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sm-cell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-mono { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11.5px; }
.sm-path { color: var(--dsw-alias-label-secondary); }
.sm-nowrap { white-space: nowrap; color: var(--dsw-alias-label-secondary); }
.sm-time { white-space: nowrap; color: var(--dsw-alias-label-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
.sm-detail-lines { display: flex; flex-direction: column; gap: 2px; }
.sm-detail-line { white-space: pre-wrap; overflow-wrap: anywhere; }
.sm-size { color: var(--dsw-alias-label-secondary); font-size: 11.5px; font-variant-numeric: tabular-nums; }
.sm-title-text { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; color: var(--dsw-alias-label-primary); font-weight: 500; }
.sm-table th.sm-actions-head {
  right: 0;
  z-index: 4;
  box-shadow: -1px 0 0 var(--dsw-alias-border-l2);
}
.sm-table td.sm-actions {
  position: sticky;
  right: 0;
  z-index: 2;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  padding-inline: 4px;
  text-align: center;
  gap: 1px;
  overflow: visible;
  box-shadow: -1px 0 0 var(--dsw-alias-border-l2);
}
.sm-actions .sm-btn {
  height: 26px;
  padding: 0 4px;
  border-color: transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 500;
}
.sm-actions .sm-btn.sm-action-icon-btn {
  position: relative;
  width: 26px;
  min-width: 26px;
  height: 26px;
  padding: 0;
  border-color: transparent;
  background: transparent;
}
.sm-actions .sm-btn.sm-action-icon-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.sm-actions .sm-btn.sm-action-icon-btn::after {
  content: attr(data-tooltip);
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 20;
  padding: 4px 7px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.18);
  color: var(--dsw-alias-label-primary);
  font-size: 11px;
  font-weight: 400;
  line-height: 16px;
  white-space: nowrap;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translate(0, 2px);
  transition: opacity 120ms ease, transform 120ms ease, visibility 120ms ease;
}
.sm-actions .sm-btn.sm-action-icon-btn:hover:not(:disabled)::after,
.sm-actions .sm-btn.sm-action-icon-btn:focus-visible::after {
  opacity: 1;
  visibility: visible;
  transform: translate(0, 0);
}
.sm-actions .sm-btn--detail { color: var(--dsw-alias-label-primary); }
.sm-actions .sm-btn--primary { color: var(--sm-business-text); }
.sm-actions .sm-btn--success { color: var(--sm-success-text); }
.sm-actions .sm-btn--danger { color: var(--sm-danger-text); }
.sm-status {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 10.5px;
  line-height: 1;
  white-space: nowrap;
}
.sm-status--active {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
  color: var(--sm-success-text);
}
.sm-status--archived {
  box-sizing: border-box;
  border: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}
.sm-state {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  box-sizing: border-box;
  width: 100%;
  min-height: 0;
  padding: 32px;
  color: var(--dsw-alias-label-tertiary);
  text-align: center;
}
.sm-state svg { opacity: 0.7; }
.sm-spinner { width: 16px; height: 16px; border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); border-radius: 999px; animation: sm-spin 800ms linear infinite; }
.sm-spinner--sm { width: 12px; height: 12px; border-width: 1.5px; }
@keyframes sm-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .sm-spinner { animation: none; } .sm-group-chevron { transition: none; } }
.sm-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.45);
}
.sm-modal {
  box-sizing: border-box;
  width: min(480px, 100%);
  max-height: calc(100vh - 48px);
  overflow: auto;
  padding: 20px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.28);
  color: var(--dsw-alias-label-primary);
}
.sm-modal-title { margin: 0; font-size: 16px; font-weight: 600; line-height: 24px; }
.sm-modal-text { margin: 8px 0 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.sm-modal-label { display: block; margin: 16px 0 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.sm-modal-input {
  box-sizing: border-box;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
}
.sm-modal-input:focus {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-brand-primary);
}
.sm-modal--detail { width: min(640px, 100%); }
.sm-detail-list { margin-top: 16px; border-top: 0.5px solid var(--dsw-alias-border-l1); }
.sm-detail-row {
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr);
  gap: 12px;
  align-items: center;
  box-sizing: border-box;
  min-height: calc(3 * 20px);
  padding: 0 4px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.sm-detail-row:last-child { border-bottom: 0; }
.sm-detail-label { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.sm-detail-value {
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.sm-detail-value--mono {
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
}
.sm-detail-workspace { font-weight: 500; }
.sm-detail-path {
  flex: 1 1 auto;
  min-width: 0;
  margin-top: 2px;
  color: var(--dsw-alias-label-secondary);
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}
.sm-detail-path-row { display: flex; align-items: flex-start; gap: 6px; min-width: 0; }
.sm-detail-path-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.sm-icon-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-top: 1px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.sm-icon-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.sm-icon-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.sm-icon-btn:disabled { opacity: 0.45; cursor: default; }
.sm-detail-error { margin: 12px 4px 0; color: var(--sm-danger-text); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.sm-modal-footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; }
.sm-modal-footer .sm-btn { min-width: 64px; }
.sm-export-check { display: flex; align-items: flex-start; gap: 8px; margin: 14px 2px 0; cursor: pointer; }
.sm-export-check-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.sm-export-check-label { font-size: 13px; font-weight: 500; }
.sm-export-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 17px; }
.sm-export-passwords { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.sm-export-fields { display: flex; gap: 10px; }
.sm-export-field { display: flex; flex: 1 1 0; flex-direction: column; min-width: 0; }
.sm-export-field .sm-modal-label { margin: 0 0 4px; }
.sm-export-field .sm-modal-input { height: 30px; padding: 0 8px; font-size: 12.5px; }
.sm-modal--import { width: min(840px, 100%); }
.sm-import-section { margin-top: 14px; }
.sm-import-group { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--dsw-alias-border-l1); }
.sm-import-group:first-of-type { margin-top: 8px; padding-top: 0; border-top: 0; }
.sm-import-group-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.sm-import-source { min-width: 0; }
.sm-import-source-title { font-size: 13px; font-weight: 600; }
.sm-import-source-path { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); overflow-wrap: anywhere; }
.sm-import-target { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.sm-import-target-label { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.sm-import-select { box-sizing: border-box; height: 28px; min-width: 160px; max-width: 320px; padding: 0 8px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 6px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; }
.sm-import-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; }
.sm-import-check { display: inline-flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; cursor: pointer; }
.sm-import-count { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.sm-import-sessions { display: flex; flex-direction: column; gap: 4px; max-height: 340px; overflow: auto; margin-top: 6px; }
.sm-import-session { display: flex; flex-direction: column; gap: 4px; padding: 4px 2px; }
.sm-import-session-main { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.sm-import-session-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; }
.sm-import-session-meta { flex: none; color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: nowrap; }
.sm-import-existing { flex: none; color: var(--dsw-alias-label-tertiary); font-size: 11px; }
.sm-import-session--conflict { padding: 6px 8px; border-radius: 7px; background: var(--dsw-alias-bg-layer-2); border: 0.5px solid var(--dsw-alias-border-l1); }
.sm-import-session--unselected .sm-import-conflict-options { opacity: 0.62; }
.sm-import-conflict { display: flex; flex-direction: column; gap: 4px; padding-left: 23px; }
.sm-import-conflict-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.sm-import-conflict-title { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.sm-import-conflict-label { flex: none; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.sm-import-conflict-status { color: var(--dsw-alias-label-tertiary); font-size: 10.5px; line-height: 15px; }
.sm-import-conflict-options { display: inline-flex; flex: none; align-items: stretch; gap: 2px; padding: 2px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 7px; background: var(--dsw-alias-bg-layer-1); }
.sm-import-conflict-option { appearance: none; margin: 0; padding: 2px 8px; border: 0; border-radius: 5px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; line-height: 16px; white-space: nowrap; cursor: pointer; }
.sm-import-conflict-option:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.sm-import-conflict-option:focus-visible { outline: 2px solid var(--sm-accent); outline-offset: 1px; }
.sm-import-conflict-option--active { background: color-mix(in srgb, var(--sm-accent) 16%, transparent); color: var(--dsw-alias-label-primary); font-weight: 600; }
.sm-import-conflict-option:disabled { opacity: 0.5; cursor: default; }
.sm-import-conflict-hint { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 10.5px; line-height: 15px; }
.sm-import-error { margin: 12px 2px 0; color: var(--sm-danger-text); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.sm-import-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 16px; }
.sm-import-footer-actions { display: flex; gap: 8px; }
.sm-import-result { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; font-size: 12.5px; line-height: 18px; }
.sm-import-result-line { color: var(--dsw-alias-label-secondary); }
.sm-import-warning { color: var(--dsw-alias-label-tertiary); font-size: 11.5px; line-height: 16px; overflow-wrap: anywhere; }
.sm-export-error { margin: 12px 2px 0; color: var(--sm-danger-text); font-size: 12px; line-height: 18px; }
@media (hover: hover) {
  .sm-row:hover { background: var(--dsw-alias-interactive-bg-hover-solid); }
  .sm-group:hover td { background: color-mix(in srgb, var(--sm-accent) 10%, var(--dsw-alias-bg-base)); }
  .sm-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); }
  .sm-btn--primary:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent); color: var(--dsw-alias-brand-primary); }
  .sm-btn--danger:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent); color: var(--sm-danger-text); }
  .sm-actions .sm-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
  .sm-actions .sm-btn--primary:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent); color: var(--sm-business-text); }
  .sm-actions .sm-btn--success:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); color: var(--sm-success-text); }
  .sm-actions .sm-btn--danger:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent); color: var(--sm-danger-text); }
}
.sm-row--selected,
.sm-row--selected:hover {
  background: color-mix(in srgb, var(--sm-accent) 9%, var(--dsw-alias-bg-base));
}
@media (max-width: 700px) {
  .sm-page { padding-top: calc(20px + var(--dsh-frame-top-clearance, 0px)); padding-inline: 20px; }
  .sm-title { font-size: 18px; }
}
`

    function refreshIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M12.9 6.2A5.2 5.2 0 1 0 13 9.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
        h('path', { d: 'M12.9 2.8v3.5H9.4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function trashIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false' },
        h('g', { transform: 'translate(8 8) scale(1.1) translate(-8 -8)' },
          h('path', {
            d: 'M3 4.5h10M6 4.5V3.2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.3M4.4 4.5l.5 8.2a1.2 1.2 0 0 0 1.2 1.1h3.8a1.2 1.2 0 0 0 1.2-1.1l.5-8.2',
            fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round',
            vectorEffect: 'non-scaling-stroke',
          }),
          h('path', {
            d: 'M6.6 7v4.2M9.4 7v4.2',
            fill: 'none', stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'round',
            vectorEffect: 'non-scaling-stroke',
          })))
    }

    function archiveIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('path', {
          d: 'M13.5 2.5H2.5C1.94772 2.5 1.5 2.94772 1.5 3.5V4.5C1.5 5.05228 1.94772 5.5 2.5 5.5H13.5C14.0523 5.5 14.5 5.05228 14.5 4.5V3.5C14.5 2.94772 14.0523 2.5 13.5 2.5Z',
          stroke: 'currentColor', strokeWidth: 1.2, vectorEffect: 'non-scaling-stroke',
        }),
        h('path', {
          d: 'M2.5 5.5V13.5C2.5 13.7652 2.60536 14.0196 2.79289 14.2071C2.98043 14.3946 3.23478 14.5 3.5 14.5H12.5C12.7652 14.5 13.0196 14.3946 13.2071 14.2071C13.3946 14.0196 13.5 13.7652 13.5 13.5V5.5',
          stroke: 'currentColor', strokeWidth: 1.2, vectorEffect: 'non-scaling-stroke',
        }),
        h('path', {
          d: 'M6.5 9.5H9.5',
          stroke: 'currentColor', strokeWidth: 1.2, vectorEffect: 'non-scaling-stroke',
        }))
    }

    function unarchiveIcon() {
      return h('svg', { viewBox: '0 0 20 20', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('path', {
          d: 'M15.8659 2.05975C17.2603 2.05995 18.3913 3.19096 18.3914 4.58527V5.4874C18.3914 6.02747 18.2192 6.52672 17.9303 6.93735C17.9336 6.96524 17.9388 6.99318 17.9388 7.02195V12.8884C17.9388 13.6345 17.9395 14.2379 17.8996 14.7254C17.8642 15.1593 17.7936 15.5499 17.6373 15.9141L17.5654 16.0685C17.278 16.6328 16.8405 17.1046 16.3038 17.434L16.0679 17.5661C15.66 17.7739 15.2196 17.8598 14.7237 17.9003C14.2362 17.9401 13.6327 17.9405 12.8867 17.9405H7.11122C6.36511 17.9405 5.76171 17.9401 5.27418 17.9003C4.84051 17.8649 4.44949 17.7952 4.08545 17.6391L3.93104 17.5661C3.36673 17.2785 2.89392 16.8414 2.56465 16.3044L2.43245 16.0685C2.22473 15.6608 2.13878 15.2211 2.09825 14.7254C2.05841 14.2379 2.05912 13.6345 2.05912 12.8884V7.02195C2.05912 6.99284 2.06422 6.96449 2.06758 6.93629C1.77931 6.52592 1.60858 6.02687 1.60858 5.4874V4.58527C1.60876 3.19084 2.73962 2.05975 4.1341 2.05975H15.8659ZM16.4984 7.92936C16.296 7.98169 16.0847 8.01288 15.8659 8.01291H4.1341C3.91478 8.01291 3.70246 7.98194 3.49955 7.92936V12.8884C3.49955 13.6582 3.50053 14.1927 3.53445 14.608C3.56769 15.0146 3.62923 15.244 3.71635 15.415L3.7925 15.5514C3.98339 15.8627 4.25749 16.1165 4.58464 16.2833L4.72529 16.3435C4.88095 16.3993 5.08638 16.4402 5.39158 16.4651C5.80685 16.4991 6.34138 16.5001 7.11122 16.5001H12.8867C13.6564 16.5001 14.1911 16.499 14.6063 16.4651C15.0128 16.432 15.2423 16.3703 15.4133 16.2833L15.5508 16.2061C15.8618 16.0152 16.116 15.7419 16.2827 15.415L16.3429 15.2732C16.3985 15.1177 16.4396 14.9128 16.4645 14.608C16.4985 14.1927 16.4984 13.6583 16.4984 12.8884V7.92936ZM4.1341 3.50019C3.53511 3.50019 3.0492 3.98631 3.04902 4.58527V5.4874C3.04902 6.08649 3.535 6.57248 4.1341 6.57248H15.8659C16.4648 6.57228 16.951 6.08638 16.951 5.4874V4.58527C16.9509 3.98644 16.4647 3.50038 15.8659 3.50019H4.1341Z',
          fill: 'currentColor', fillRule: 'evenodd', clipRule: 'evenodd',
        }),
        h('path', {
          d: 'M10 14.1V10.1M7.85 12.05L10 9.9L12.15 12.05',
          stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
    }

    function detailIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('path', {
          d: 'M1.5 8C3.36 4.41 5.52 2.63 8 2.63C10.48 2.63 12.64 4.41 14.5 8C12.64 11.59 10.48 13.37 8 13.37C5.52 13.37 3.36 11.59 1.5 8Z',
          stroke: 'currentColor', strokeWidth: 1.2, vectorEffect: 'non-scaling-stroke',
        }),
        h('circle', {
          cx: 8, cy: 8, r: 2.25,
          stroke: 'currentColor', strokeWidth: 1.2, vectorEffect: 'non-scaling-stroke',
        }))
    }

    function restoreIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('path', {
          d: 'M3.2 6.6 6.5 3.3M3.2 6.6l3.3 3.3',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M3.2 6.6h5.8a3.3 3.3 0 0 1 0 6.6H6.4',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round',
        }))
    }

    function purgeIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('g', { transform: 'translate(8 8) scale(1.1) translate(-8 -8)' },
          h('path', {
            d: 'M3 4.5h10M6 4.5V3.2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.3M4.4 4.5l.5 8.2a1.2 1.2 0 0 0 1.2 1.1h3.8a1.2 1.2 0 0 0 1.2-1.1l.5-8.2',
            stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round',
            vectorEffect: 'non-scaling-stroke',
          }),
          h('path', {
            d: 'M6.4 7.2 9.6 10.4M9.6 7.2 6.4 10.4',
            stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round',
            vectorEffect: 'non-scaling-stroke',
          })))
    }

    function importIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('path', {
          d: 'M8 2v7.4M5.2 6.6 8 9.4l2.8-2.8',
          stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M2.7 10.4v1.9a1.2 1.2 0 0 0 1.2 1.2h8.2a1.2 1.2 0 0 0 1.2-1.2v-1.9',
          stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round',
        }))
    }

    function exportIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('path', {
          d: 'M8 9.4V2M5.2 4.8 8 2l2.8 2.8',
          stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M2.7 10.4v1.9a1.2 1.2 0 0 0 1.2 1.2h8.2a1.2 1.2 0 0 0 1.2-1.2v-1.9',
          stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round',
        }))
    }

    function confirmIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('path', {
          d: 'M3 8.5 6.2 11.7 13 4.9',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
    }

    function cancelIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false', fill: 'none' },
        h('path', {
          d: 'M4 4 12 12M12 4 4 12',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
        }))
    }

    function backIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M10.8 3.3 5.9 8l4.9 4.7', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function folderIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false' },
        h('path', {
          d: 'M2 5.2a1.4 1.4 0 0 1 1.4-1.4h2.5l1.2 1.4h5.5A1.4 1.4 0 0 1 14 6.6v4.6a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.2V5.2Z',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }))
    }

    function emptyIcon() {
      return h('svg', { viewBox: '0 0 48 48', width: 40, height: 40, 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M9 28.5 13 12h22l4 16.5v7a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2v-7Z', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinejoin: 'round' }),
        h('path', { d: 'M9 28.5h9l2 4h8l2-4h9', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinejoin: 'round' }))
    }

    function groupChevronIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      }, h('path', {
        d: 'M4 6l4 4 4-4',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function searchIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      },
      h('circle', { cx: 7, cy: 7, r: 4.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 }),
      h('path', { d: 'M10.2 10.2 13.5 13.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }))
    }

    function panelIcon(size, active) {
      return h('svg', {
        viewBox: '0 0 36 36',
        width: size,
        height: size,
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block', opacity: active ? 1 : 0.9 },
      },
      h('g', { stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round', fill: 'none' },
        h('path', { d: 'M6.8 10.5h14.2' }),
        h('path', { d: 'M6.8 16.5h14.2' }),
        h('path', { d: 'M6.8 22.5h8.6' })),
      h('g', { stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' },
        h('path', { d: 'M22.4 15.1h7.6' }),
        h('path', { d: 'M24.6 15.1v-1.7a1.9 1.9 0 0 1 1.9-1.9h.9a1.9 1.9 0 0 1 1.9 1.9v1.7' }),
        h('path', { d: 'M24.2 18.3v6.8M29.2 18.3v6.8' }),
        h('path', { d: 'M21.6 15.1h9.2l-.72 12.7a2.2 2.2 0 0 1-2.19 2.07h-3.38a2.2 2.2 0 0 1-2.19-2.07l-.72-12.7Z' })))
    }

    function useLocaleRevision(locale) {
      const [, setRevision] = React.useState(0)
      React.useEffect(() => locale.subscribe(() => {
        setRevision(value => value + 1)
      }), [locale])
    }

    function formatTime(value) {
      const ms = typeof value === 'string' ? Date.parse(value) : value
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—'
      const date = new Date(ms)
      if (Number.isNaN(date.getTime())) return '—'
      const pad = number => String(number).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
        + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '—'
      if (bytes < 1024) return `${bytes} B`
      const units = ['K', 'M', 'G', 'T']
      let value = bytes
      let unit = ''
      for (const next of units) {
        value /= 1024
        unit = next
        if (value < 1024) break
      }
      return `${value.toFixed(1)} ${unit}`
    }

    function shortenPath(value, home) {
      if (typeof value !== 'string' || value === '') return ''
      if (typeof home !== 'string' || home === '') return value
      const prefix = home.replace(/[\\/]+$/u, '')
      if (prefix === '' || prefix === '/') return value
      if (value === prefix) return '~'
      for (const separator of ['/', '\\']) {
        if (value.startsWith(`${prefix}${separator}`)) return `~${value.slice(prefix.length)}`
      }
      return value
    }

    function fetchJson(path, options) {
      return fetch(path, {
        cache: 'no-store',
        credentials: 'same-origin',
        ...options,
      }).then(async (response) => {
        let data = {}
        try {
          data = await response.json()
        } catch {
          data = {}
        }
        if (!response.ok || data.ok !== true) {
          const error = new Error(data.error || `Request failed (${response.status}).`)
          error.code = data.code
          throw error
        }
        return data
      })
    }

    function exportFileNameFromResponse(response) {
      const disposition = response.headers.get('content-disposition') || ''
      const match = /filename="([^"]+)"/u.exec(disposition) || /filename=([^;]+)/u.exec(disposition)
      if (match !== null) {
        const value = match[1].trim()
        if (value !== '') return value.replace(/[\\/]/gu, '_')
      }
      return defaultExportFileName()
    }

    function saveBlob(blob, fileName) {
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = fileName
      anchor.style.display = 'none'
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => { URL.revokeObjectURL(url) }, 1000)
    }

    function defaultExportFileName(now = new Date()) {
      const pad = number => String(number).padStart(2, '0')
      return `session-export-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.zip`
    }

    async function pickSaveHandle(suggestedName) {
      const picker = window.showSaveFilePicker
      if (typeof picker !== 'function') return null
      try {
        return await picker.call(window, { suggestedName, startIn: 'downloads' })
      } catch (error) {
        if (error?.name === 'AbortError') return null
        try {
          return await picker.call(window, { suggestedName })
        } catch (retryError) {
          if (retryError?.name === 'AbortError') return null
          throw retryError
        }
      }
    }

    async function writeResponseToFileHandle(response, handle) {
      const writable = await handle.createWritable()
      try {
        const reader = response.body?.getReader?.()
        if (reader === undefined) throw new Error('This browser cannot stream the export to disk.')
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          await writable.write(value)
        }
        await writable.close()
        return handle.name
      } catch (error) {
        try { await writable.abort() } catch { /* ignore */ }
        try { await response.body?.cancel?.() } catch { /* ignore */ }
        if (typeof handle.remove === 'function') {
          try { await handle.remove() } catch { /* ignore */ }
        }
        throw error
      }
    }

    async function pickImportZipFile() {
      if (typeof window.showOpenFilePicker === 'function') {
        try {
          const [handle] = await window.showOpenFilePicker({
            types: [{ description: 'ZIP', accept: { 'application/zip': ['.zip'] } }],
          })
          return await handle.getFile()
        } catch (error) {
          if (error?.name === 'AbortError') return null
          throw error
        }
      }
      return await new Promise(resolve => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.zip,application/zip'
        input.style.display = 'none'
        document.body.append(input)
        input.addEventListener('change', () => {
          const file = input.files && input.files.length > 0 ? input.files[0] : null
          input.remove()
          resolve(file)
        }, { once: true })
        input.click()
      })
    }

    function importBaseName(value) {
      if (typeof value !== 'string') return ''
      const parts = value.split(/[\\/]/u).filter(Boolean)
      return parts.length > 0 ? parts[parts.length - 1] : ''
    }

    function readExportMeta(response) {
      const numberHeader = name => {
        const value = response.headers.get(name)
        if (value === null) return undefined
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : undefined
      }
      return {
        sessions: numberHeader('x-session-manager-export-sessions'),
        artifacts: numberHeader('x-session-manager-export-artifacts'),
        skipped: numberHeader('x-session-manager-export-skipped'),
        encrypted: response.headers.get('x-session-manager-export-encrypted') === 'true',
      }
    }

    function Page() {
      const locale = React.useContext(LocaleContext)
      useLocaleRevision(locale)
      const t = locale.bind(NS)
      const tRef = React.useRef(t)
      tRef.current = t
      const manager = React.useContext(ManagerContext)
      const ctx = manager.ctx
      const trashFilter = manager.trashFilter
      const [view, setView] = React.useState('sessions')
      const [sessionData, setSessionData] = React.useState({ groups: [], total: 0 })
      const [trashData, setTrashData] = React.useState({ groups: [], total: 0 })
      const [homeDir, setHomeDir] = React.useState('')
      const [loading, setLoading] = React.useState(true)
      const [busyId, setBusyId] = React.useState(null)
      const [busyAction, setBusyAction] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [confirmPurgeId, setConfirmPurgeId] = React.useState(null)
      const COLLAPSED_STORAGE_KEY = 'session-manager.collapsed-groups.v1'
      const [collapsedGroups, setCollapsedGroups] = React.useState(() => {
        try {
          const parsed = JSON.parse(localStorage.getItem(COLLAPSED_STORAGE_KEY) || '[]')
          return new Set(Array.isArray(parsed) ? parsed.filter(key => typeof key === 'string') : [])
        } catch {
          return new Set()
        }
      })
      const [selectedIds, setSelectedIds] = React.useState(() => new Set())
      const [bulkBusy, setBulkBusy] = React.useState(false)
      const [exportBusy, setExportBusy] = React.useState(false)
      const [exportOpen, setExportOpen] = React.useState(false)
      const [exportIncludeArtifacts, setExportIncludeArtifacts] = React.useState(true)
      const [exportEncrypt, setExportEncrypt] = React.useState(false)
      const [exportPassword, setExportPassword] = React.useState('')
      const [exportPasswordConfirm, setExportPasswordConfirm] = React.useState('')
      const [exportError, setExportError] = React.useState(null)
      const [importStage, setImportStage] = React.useState(null)
      const [importBusy, setImportBusy] = React.useState(false)
      const [importError, setImportError] = React.useState(null)
      const [importToken, setImportToken] = React.useState(null)
      const [importPreview, setImportPreview] = React.useState(null)
      const [importPassword, setImportPassword] = React.useState('')
      const [importMappings, setImportMappings] = React.useState({})
      const [importSelected, setImportSelected] = React.useState({})
      const [importConflicts, setImportConflicts] = React.useState({})
      const [importResult, setImportResult] = React.useState(null)
      const [purgeOpen, setPurgeOpen] = React.useState(false)
      const [purgeText, setPurgeText] = React.useState('')
      const [purgeTargets, setPurgeTargets] = React.useState([])
      const [detail, setDetail] = React.useState(null)
      const [detailError, setDetailError] = React.useState(null)
      const [revealing, setRevealing] = React.useState(null)
      const [canReveal, setCanReveal] = React.useState(true)
      const [titleQuery, setTitleQuery] = React.useState('')
      const [statusFilter, setStatusFilter] = React.useState(null)

      const describeError = React.useCallback((failure) => {
        const translate = tRef.current
        const code = failure?.code ?? failure?.rpcError?.code
        const key = code ? ERROR_KEYS[code] : undefined
        if (key) return translate(key)
        return translate('error.fallback', { message: failure instanceof Error ? failure.message : String(failure) })
      }, [])

      const load = React.useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
          const [sessions, trash] = await Promise.all([
            fetchJson('/session-manager/sessions'),
            fetchJson('/session-manager/trash'),
          ])
          setSessionData({ groups: Array.isArray(sessions.groups) ? sessions.groups : [], total: Number(sessions.total) || 0 })
          setTrashData({ groups: Array.isArray(trash.groups) ? trash.groups : [], total: Number(trash.total) || 0 })
          setHomeDir(typeof sessions.home === 'string' ? sessions.home : (typeof trash.home === 'string' ? trash.home : ''))
        } catch (failure) {
          setError(describeError(failure))
        } finally {
          setLoading(false)
        }
      }, [describeError])

      React.useEffect(() => { void load() }, [load])
      React.useEffect(() => manager.onReload(() => { void load() }), [manager, load])

      React.useEffect(() => {
        if (notice === null) return undefined
        const timer = window.setTimeout(() => { setNotice(null) }, 4200)
        return () => { window.clearTimeout(timer) }
      }, [notice])

      React.useEffect(() => {
        if (!purgeOpen) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') closePurgeDialog()
        }
        window.addEventListener('keydown', onKey)
        return () => { window.removeEventListener('keydown', onKey) }
      }, [purgeOpen])

      React.useEffect(() => {
        if (!exportOpen) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') closeExportDialog()
        }
        window.addEventListener('keydown', onKey)
        return () => { window.removeEventListener('keydown', onKey) }
      }, [exportOpen, exportBusy])

      React.useEffect(() => {
        if (importStage === null) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') closeImportDialog()
        }
        window.addEventListener('keydown', onKey)
        return () => { window.removeEventListener('keydown', onKey) }
      }, [importStage, importBusy])

      React.useEffect(() => {
        if (detail === null) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') closeDetail()
        }
        window.addEventListener('keydown', onKey)
        return () => { window.removeEventListener('keydown', onKey) }
      }, [detail])

      React.useEffect(() => {
        try {
          localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify([...collapsedGroups]))
        } catch {
          // Storage may be unavailable; collapse state still works in memory.
        }
      }, [collapsedGroups])

      React.useEffect(() => {
        let cancelled = false
        const remote = ctx.remote?.session
        if (remote === undefined || typeof remote.canOpenWorkspacePath !== 'function') return undefined
        void remote.canOpenWorkspacePath().then((result) => {
          if (!cancelled) setCanReveal(result?.ok === true && result.value === true)
        }).catch(() => {
          if (!cancelled) setCanReveal(false)
        })
        return () => { cancelled = true }
      }, [ctx.remote])

      async function refreshSidebarWorkspace(workspaceId) {
        if (!workspaceId) return
        try {
          const snapshot = ctx.workspaces.list.getSnapshot()
          const workspace = snapshot.items.find(item => String(item.workspaceId) === String(workspaceId))
          if (workspace === undefined) return
          // Re-apply the same title. The Host performs no write, but its unary
          // reply re-installs this Workspace in the client model, so the left
          // sidebar rebuilds that workspace group from fresh Host state.
          await ctx.workspaces.rename(workspaceId, workspace.title)
        } catch (failure) {
          console.warn('[session-manager] sidebar workspace refresh failed:', failure)
        }
      }

      async function refreshWorkspace() {
        try {
          await ctx.sessions.refresh()
        } catch (failure) {
          console.warn('[session-manager] session list refresh failed:', failure)
        }
      }

      async function mutate(id, route, success) {
        setBusyId(id)
        setBusyAction(route)
        setError(null)
        setNotice(null)
        try {
          const result = await fetchJson(`/session-manager/${route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: id }),
          })
          setConfirmPurgeId(null)
          setNotice(success(result))
          if (route === 'trash' || route === 'purge') trashFilter.add(id)
          if (route === 'restore') trashFilter.remove(id)
          removeSelected(id)
          if (route === 'trash') {
            await refreshSidebarWorkspace(result.workspaceId)
          }
          await refreshWorkspace()
          await load()
        } catch (failure) {
          setError(describeError(failure))
        } finally {
          setBusyId(null)
          setBusyAction(null)
        }
      }

      async function toggleArchive(session) {
        const id = session.id
        const action = session.archived ? 'unarchive' : 'archive'
        setBusyId(id)
        setBusyAction(action)
        setError(null)
        setNotice(null)
        try {
          if (session.archived) {
            await ctx.workspaces.unarchiveSession(id)
            setNotice(t('notice.unarchived'))
          } else {
            await ctx.workspaces.archiveSession(id)
            setNotice(t('notice.archived'))
          }
          await refreshWorkspace()
          await load()
        } catch (failure) {
          setError(describeError(failure))
        } finally {
          setBusyId(null)
          setBusyAction(null)
        }
      }

      function toggleSelected(id, checked) {
        setSelectedIds(previous => {
          const next = new Set(previous)
          if (checked) next.add(id)
          else next.delete(id)
          return next
        })
      }

      function removeSelected(id) {
        setSelectedIds(previous => {
          if (!previous.has(id)) return previous
          const next = new Set(previous)
          next.delete(id)
          return next
        })
      }

      async function bulkMutate(route, ids, success) {
        if (ids.length === 0) return
        setBulkBusy(true)
        setError(null)
        setNotice(null)
        const workspaceIds = new Set()
        let ok = 0
        let failed = 0
        let firstFailure
        try {
          for (const id of ids) {
            try {
              const result = await fetchJson(`/session-manager/${route}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ sessionId: id }),
              })
              ok += 1
              if (route === 'trash' || route === 'purge') trashFilter.add(id)
              if (route === 'restore') trashFilter.remove(id)
              if (result.workspaceId) workspaceIds.add(String(result.workspaceId))
            } catch (failure) {
              failed += 1
              if (firstFailure === undefined) firstFailure = failure
            }
          }
          for (const workspaceId of workspaceIds) await refreshSidebarWorkspace(workspaceId)
          await refreshWorkspace()
          await load()
          setSelectedIds(new Set())
          if (failed === 0) setNotice(success(ok))
          else setError(t('error.bulkPartial', { ok, failed, message: describeError(firstFailure) }))
        } finally {
          setBulkBusy(false)
        }
      }

      function openExportDialog() {
        if (selectedVisibleIds.length === 0) return
        setExportError(null)
        setExportIncludeArtifacts(true)
        setExportEncrypt(false)
        setExportPassword('')
        setExportPasswordConfirm('')
        setExportOpen(true)
      }

      function closeExportDialog() {
        if (exportBusy) return
        setExportOpen(false)
        setExportError(null)
        setExportPassword('')
        setExportPasswordConfirm('')
      }

      async function confirmExport() {
        const ids = selectedVisibleIds
        if (ids.length === 0) return
        if (exportEncrypt) {
          if (exportPassword.length < 8) { setExportError(t('export.passwordTooShort')); return }
          if (exportPassword !== exportPasswordConfirm) { setExportError(t('export.passwordMismatch')); return }
        }
        setExportBusy(true)
        setExportError(null)
        setNotice(null)
        let fileHandle = null
        try {
          if (typeof window.showSaveFilePicker === 'function') {
            fileHandle = await pickSaveHandle(defaultExportFileName())
            if (fileHandle === null) return
          }
          const options = { includeArtifacts: exportIncludeArtifacts, encrypt: exportEncrypt }
          if (exportEncrypt) {
            options.encryption = 'zipcrypto'
            options.password = exportPassword
          }
          const response = await fetch('/session-manager/export', {
            method: 'POST',
            cache: 'no-store',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionIds: ids, options }),
          })
          const contentType = response.headers.get('content-type') || ''
          if (!response.ok || contentType.includes('application/json')) {
            let data = {}
            try {
              data = await response.json()
            } catch {
              data = {}
            }
            const failure = new Error(data.error || `Request failed (${response.status}).`)
            if (data.code !== undefined) failure.code = data.code
            throw failure
          }
          const fileName = exportFileNameFromResponse(response)
          const meta = readExportMeta(response)
          let savedName = fileName
          let fallback = false
          if (fileHandle !== null) {
            savedName = await writeResponseToFileHandle(response, fileHandle)
          } else {
            const blob = await response.blob()
            saveBlob(blob, fileName)
            fallback = true
          }
          setExportOpen(false)
          setExportPassword('')
          setExportPasswordConfirm('')
          setNotice(fallback
            ? t('notice.exportedFallback', { file: savedName })
            : t('notice.exportedDetailed', {
              sessions: meta.sessions ?? ids.length,
              artifacts: meta.artifacts ?? 0,
              skipped: meta.skipped ?? 0,
              file: savedName,
            }))
        } catch (failure) {
          setExportError(describeError(failure))
        } finally {
          setExportBusy(false)
        }
      }

      function resetImportState() {
        setImportStage(null)
        setImportBusy(false)
        setImportError(null)
        setImportToken(null)
        setImportPreview(null)
        setImportPassword('')
        setImportMappings({})
        setImportSelected({})
        setImportConflicts({})
        setImportResult(null)
      }

      function openImportDialog() {
        resetImportState()
        setImportStage('source')
      }

      async function cancelImportTokenQuietly(token) {
        if (typeof token !== 'string' || token === '') return
        try {
          await fetchJson('/session-manager/import/cancel', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token }),
          })
        } catch { /* ignore cancellation failures */ }
      }

      function closeImportDialog() {
        if (importBusy) return
        if (typeof importToken === 'string') void cancelImportTokenQuietly(importToken)
        resetImportState()
      }

      function defaultImportMappings(preview) {
        const mappings = {}
        const workspaces = Array.isArray(preview?.current?.workspaces) ? preview.current.workspaces : []
        const defaultId = typeof preview?.current?.defaultWorkspaceId === 'string' ? preview.current.defaultWorkspaceId : ''
        for (const group of preview?.groups || []) {
          if (!Array.isArray(group.sessions) || group.sessions.length === 0) continue
          const source = group.sourceWorkspace || {}
          const sourceTitle = typeof source.title === 'string' ? source.title : ''
          const sourceBase = importBaseName(source.path || '')
          let target = ''
          const defaultWorkspace = defaultId === '' ? undefined : workspaces.find(item => item.id === defaultId)
          if (defaultWorkspace !== undefined && (sourceTitle === defaultWorkspace.title || (sourceBase !== '' && importBaseName(defaultWorkspace.path) === sourceBase))) {
            target = defaultWorkspace.id
          }
          if (target === '') {
            const candidates = workspaces.filter(item => item.title === sourceTitle)
            if (candidates.length > 0) target = candidates[0].id
          }
          if (target !== '') mappings[group.key] = target
        }
        return mappings
      }

      function defaultImportSelected(preview) {
        const selected = {}
        for (const group of preview?.groups || []) {
          selected[group.key] = (Array.isArray(group.sessions) ? group.sessions : [])
            .filter(session => {
              if (session.exists !== true) return true
              // A newer package copy or a diverged history is worth importing;
              // identical or older copies stay unselected by default.
              const kind = session.compare?.kind
              return kind === 'newer' || kind === 'branch'
            })
            .map(session => session.id)
        }
        return selected
      }

      function defaultImportConflicts(preview) {
        const conflicts = {}
        for (const group of preview?.groups || []) {
          for (const session of Array.isArray(group.sessions) ? group.sessions : []) {
            if (session.exists !== true) continue
            const kind = session.compare?.kind
            conflicts[session.id] = kind === 'newer'
              ? 'new'
              : (kind === 'branch' ? 'keep' : (kind === 'identical' || kind === 'older' ? 'trash' : 'keep'))
          }
        }
        return conflicts
      }

      async function inspectImportSource(request, password) {
        setImportBusy(true)
        setImportError(null)
        try {
          const payload = { ...request }
          if (typeof password === 'string' && password !== '') payload.password = password
          const data = await fetchJson('/session-manager/import/inspect', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const groups = Array.isArray(data.groups) ? data.groups : []
          if (groups.every(group => !Array.isArray(group.sessions) || group.sessions.length === 0)) {
            if (request.kind === 'zip' && typeof request.token === 'string') setImportToken(request.token)
            setImportStage('source')
            setImportError(t('import.noSessions'))
            return
          }
          const preview = { ...data, groups }
          setImportPreview(preview)
          setImportMappings(defaultImportMappings(preview))
          setImportSelected(defaultImportSelected(preview))
          setImportConflicts(defaultImportConflicts(preview))
          setImportStage('preview')
          if (request.kind === 'zip' && typeof request.token === 'string') setImportToken(request.token)
        } catch (failure) {
          const code = failure?.code
          if (code === 'import-password-required' || code === 'import-password-incorrect') {
            if (request.kind === 'zip' && typeof request.token === 'string') setImportToken(request.token)
            setImportStage('password')
            setImportError(describeError(failure))
          } else {
            setImportStage('source')
            setImportError(describeError(failure))
          }
        } finally {
          setImportBusy(false)
        }
      }

      async function chooseImportZip() {
        if (importBusy) return
        setImportError(null)
        let file
        try {
          file = await pickImportZipFile()
        } catch (error) {
          setImportError(describeError(error))
          return
        }
        if (file === null) return
        setImportBusy(true)
        try {
          const uploaded = await fetchJson('/session-manager/import/upload', {
            method: 'POST',
            headers: { 'content-type': 'application/zip' },
            body: file,
          })
          setImportBusy(false)
          await inspectImportSource({ kind: 'zip', token: uploaded.token })
        } catch (failure) {
          setImportBusy(false)
          setImportError(describeError(failure))
        }
      }

      async function chooseImportFolder() {
        if (importBusy) return
        setImportError(null)
        let path
        try {
          path = await ctx.uiWorkspace.pickDirectory()
        } catch (error) {
          setImportError(describeError(error))
          return
        }
        if (path === null || path === undefined) return
        await inspectImportSource({ kind: 'folder', path })
      }

      async function submitImportPassword() {
        if (importBusy || typeof importToken !== 'string') return
        await inspectImportSource({ kind: 'zip', token: importToken }, importPassword)
      }

      async function chooseImportDirectory(groupKey) {
        if (importBusy || importPreview === null) return
        setImportError(null)
        let path
        try {
          path = await ctx.uiWorkspace.pickDirectory()
        } catch (error) {
          setImportError(describeError(error))
          return
        }
        if (path === null || path === undefined) return
        const normalized = String(path).replace(/[\\/]+$/u, '')
        const workspaces = Array.isArray(importPreview.current?.workspaces) ? importPreview.current.workspaces : []
        const group = importPreview.groups.find(item => item.key === groupKey)
        try {
          let target = workspaces.find(item => String(item.path || '').replace(/[\\/]+$/u, '') === normalized)
          if (target === undefined) {
            const created = await ctx.workspaces.create({ path })
            const workspaceId = String(created.workspaceId)
            const agentTitle = group?.sourceWorkspace?.title || importBaseName(path) || path
            const title = workspaces.some(item => item.title === agentTitle) ? (importBaseName(path) || agentTitle) : agentTitle
            if (title !== created.title) {
              try { await ctx.workspaces.rename(workspaceId, title) } catch { /* keep the created title */ }
            }
            target = { id: workspaceId, title, path: created.path || path, isDefault: false }
            setImportPreview(previous => previous === null ? previous : { ...previous, current: { ...previous.current, workspaces: [...workspaces, target] } })
          }
          setImportMappings(previous => ({ ...previous, [groupKey]: target.id }))
        } catch (failure) {
          setImportError(describeError(failure))
        }
      }

      function toggleImportSession(groupKey, id, checked) {
        setImportSelected(previous => {
          const current = Array.isArray(previous[groupKey]) ? previous[groupKey] : []
          const next = checked ? [...new Set([...current, id])] : current.filter(item => item !== id)
          return { ...previous, [groupKey]: next }
        })
      }

      function chooseImportConflict(groupKey, id, mode) {
        if (importBusy) return
        setImportConflicts(previous => ({ ...previous, [id]: mode }))
        setImportSelected(previous => {
          const current = Array.isArray(previous[groupKey]) ? previous[groupKey] : []
          return current.includes(id) ? previous : { ...previous, [groupKey]: [...current, id] }
        })
      }

      function toggleImportGroup(groupKey, checked) {
        const group = importPreview?.groups.find(item => item.key === groupKey)
        if (group === undefined) return
        const ids = (Array.isArray(group.sessions) ? group.sessions : []).map(session => session.id)
        setImportSelected(previous => ({ ...previous, [groupKey]: checked ? ids : [] }))
      }

      async function runImport() {
        if (!canImport || importPreview === null) return
        setImportBusy(true)
        setImportError(null)
        try {
          const selections = importPreview.groups
            .filter(group => (importSelected[group.key] || []).length > 0)
            .map(group => ({
              groupKey: group.key,
              workspaceId: importMappings[group.key] || '',
              sessionIds: importSelected[group.key],
            }))
          const conflictResolutions = {}
          for (const group of importPreview.groups) {
            const chosen = new Set(importSelected[group.key] || [])
            for (const session of Array.isArray(group.sessions) ? group.sessions : []) {
              if (session.exists !== true || !chosen.has(session.id)) continue
              conflictResolutions[session.id] = importConflicts[session.id] || 'keep'
            }
          }
          const result = await fetchJson('/session-manager/import/apply', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: importPreview.token, selections, conflictResolutions }),
          })
          setImportResult(result)
          setImportPreview(null)
          setImportToken(null)
          setImportStage('result')
          try { await ctx.sessions.refresh() } catch { /* the panel refresh below still runs */ }
          await refreshWorkspace()
          await load()
        } catch (failure) {
          setImportError(describeError(failure))
        } finally {
          setImportBusy(false)
        }
      }

      function openPurgeDialog() {
        if (selectedVisibleIds.length === 0) return
        setPurgeTargets(selectedVisibleIds)
        setPurgeText('')
        setPurgeOpen(true)
      }

      function closePurgeDialog() {
        setPurgeOpen(false)
        setPurgeText('')
        setPurgeTargets([])
      }

      function confirmPurge() {
        if (purgeText !== 'DELETE' || purgeTargets.length === 0) return
        const ids = purgeTargets
        closePurgeDialog()
        void bulkMutate('purge', ids, count => t('notice.bulkPurged', { count }))
      }

      function openDetail(group, session) {
        setDetail({
          kind: view,
          session,
          workspace: { title: group.title || '', path: group.path || '' },
        })
        setDetailError(null)
        setRevealing(null)
      }

      function closeDetail() {
        setDetail(null)
        setDetailError(null)
        setRevealing(null)
      }

      async function revealPath(path, action, label) {
        if (!path || !canReveal) return
        setRevealing(`${action}:${path}`)
        setDetailError(null)
        try {
          const request = action === 'reveal' ? { path, action: 'reveal' } : { path }
          const result = await ctx.remote.session.openWorkspacePath(request)
          if (result?.ok !== true) {
            const failure = result?.error
            const failureError = new Error(failure?.message || label)
            if (failure?.code !== undefined) failureError.code = failure.code
            throw failureError
          }
        } catch (failure) {
          setDetailError(t('error.reveal', { message: failure instanceof Error ? failure.message : String(failure) }))
        } finally {
          setRevealing(null)
        }
      }

      function revealButton(label, path, action) {
        if (!path || !canReveal) return null
        const busy = revealing === `${action}:${path}`
        return h('button', {
          type: 'button',
          className: 'sm-icon-btn',
          title: label,
          'aria-label': label,
          disabled: busy,
          onClick: () => { void revealPath(path, action, label) },
        }, busy
          ? h('span', { className: 'sm-spinner sm-spinner--sm', 'aria-hidden': true })
          : folderIcon())
      }

      function detailRow(key, label, value, options = {}) {
        return h('div', { className: 'sm-detail-row', key },
          h('div', { className: 'sm-detail-label' }, label),
          h('div', { className: `sm-detail-value${options.mono ? ' sm-detail-value--mono' : ''}` }, value))
      }

      function displayPath(value) {
        return shortenPath(value, homeDir)
      }

      function switchView(next) {
        setView(next)
        setError(null)
        setNotice(null)
        setConfirmPurgeId(null)
        setSelectedIds(new Set())
        setTitleQuery('')
        setStatusFilter(null)
        setPurgeOpen(false)
        setPurgeText('')
        setPurgeTargets([])
        void load()
      }

      const allGroups = view === 'trash' ? trashData.groups : sessionData.groups
      const normalizedQuery = titleQuery.trim().toLocaleLowerCase()
      const groups = allGroups.map(group => {
        const sessions = (Array.isArray(group.sessions) ? group.sessions : []).filter(session => {
          if (statusFilter === 'active' && session.archived) return false
          if (statusFilter === 'archived' && !session.archived) return false
          if (normalizedQuery !== '') {
            const title = (session.title || t('untitled')).toLocaleLowerCase()
            if (!title.includes(normalizedQuery)) return false
          }
          return true
        })
        return { ...group, sessions }
      }).filter(group => group.sessions.length > 0)
      const filteredTotal = groups.reduce((sum, group) => sum + group.sessions.length, 0)
      const hasFilters = normalizedQuery !== '' || statusFilter !== null
      const emptyText = hasFilters
        ? t('empty.filtered')
        : t(view === 'trash' ? 'empty.trash' : 'empty.sessions')
      const suggestionTitles = [...new Set(
        allGroups.flatMap(group => (Array.isArray(group.sessions) ? group.sessions : []))
          .filter(session => statusFilter === null || (statusFilter === 'archived') === session.archived)
          .map(session => session.title)
          .filter(title => typeof title === 'string' && title !== ''),
      )].sort((left, right) => left.localeCompare(right)).slice(0, 100)

      function groupKeyOf(group) {
        return `${view}:${group.workspaceId || 'unknown'}:${group.path || group.title || ''}`
      }

      function toggleGroup(key) {
        setCollapsedGroups(previous => {
          const next = new Set(previous)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }

      const visibleGroups = groups.filter(group => !collapsedGroups.has(groupKeyOf(group)))
      const visibleSessions = visibleGroups.flatMap(group => Array.isArray(group.sessions) ? group.sessions : [])
      const visibleIds = new Set(visibleSessions.map(session => session.id))
      const selectedVisibleIds = [...selectedIds].filter(id => visibleIds.has(id))
      const selectedCount = selectedVisibleIds.length
      const importPreviewGroups = importPreview === null ? [] : importPreview.groups.filter(group => Array.isArray(group.sessions) && group.sessions.length > 0)
      const importSelections = importPreviewGroups
        .filter(group => (importSelected[group.key] || []).length > 0)
        .map(group => ({ groupKey: group.key, workspaceId: importMappings[group.key] || '', sessionIds: importSelected[group.key] }))
      const importSelectedTotal = importSelections.reduce((sum, selection) => sum + selection.sessionIds.length, 0)
      const importMissingTarget = importSelections.some(selection => selection.workspaceId === '')
      const canImport = importStage === 'preview' && importSelectedTotal > 0 && !importMissingTarget && !importBusy

      function groupHeader(group, key, collapsed) {
        return h('tr', { className: 'sm-group', key },
          h('td', { colSpan: view === 'trash' ? 8 : 7 },
            h('button', {
              type: 'button',
              className: 'sm-group-toggle',
              'aria-expanded': !collapsed,
              onClick: () => { toggleGroup(key) },
            },
            h('span', {
              className: `sm-group-chevron${collapsed ? ' sm-group-chevron--collapsed' : ''}`,
              'aria-hidden': true,
            }, groupChevronIcon()),
            h('span', { className: 'sm-group-text' },
              h('div', { className: 'sm-group-name', title: group.title || '' }, group.title || t('workspace.unknown')),
              h('div', { className: 'sm-group-path', title: group.path || '' }, displayPath(group.path) || t('workspace.noPath'))))))
      }

      function sessionRow(session, group) {
        const busy = busyId === session.id
        const disabled = busy || bulkBusy || exportBusy
        return h('tr', {
          className: `sm-row${selectedIds.has(session.id) ? ' sm-row--selected' : ''}`,
          key: session.id,
          onDoubleClick: event => {
            if (event.target.closest?.('button, input, a, label')) return
            openDetail(group, session)
          },
        },
          h('td', { className: 'sm-cell sm-select-cell' },
            h('input', {
              type: 'checkbox',
              className: 'sm-checkbox',
              checked: selectedIds.has(session.id),
              disabled: bulkBusy || exportBusy,
              title: t('aria.selectSession'),
              'aria-label': `${t('aria.selectSession')}: ${session.title || t('untitled')}`,
              onChange: event => { toggleSelected(session.id, event.target.checked) },
            })),
          h('td', { className: 'sm-cell' },
            h('span', { className: 'sm-title-text', title: session.title || t('untitled') }, session.title || t('untitled'))),
          h('td', { className: 'sm-cell' },
            h('span', {
              className: `sm-status ${session.archived ? 'sm-status--archived' : 'sm-status--active'}`,
            }, session.archived ? t('status.archived') : t('status.active'))),
          h('td', { className: 'sm-cell sm-time' }, formatTime(session.createdAt)),
          h('td', { className: 'sm-cell sm-size' }, formatBytes(session.sizeBytes)),
          h('td', { className: 'sm-cell sm-mono sm-path', title: session.path || '' }, displayPath(session.path) || '—'),
          h('td', { className: 'sm-cell sm-actions' },
            h('button', {
              type: 'button',
              className: 'sm-btn sm-btn--detail sm-action-icon-btn',
              disabled,
              'data-tooltip': t('action.detail'),
              'aria-label': t('action.detail'),
              onClick: () => { openDetail(group, session) },
            }, detailIcon()),
            h('button', {
              type: 'button',
              className: `sm-btn sm-action-icon-btn${session.archived ? ' sm-btn--success' : ' sm-btn--primary'}`,
              disabled,
              'data-tooltip': session.archived ? t('action.unarchive') : t('action.archive'),
              'aria-label': session.archived ? t('action.unarchive') : t('action.archive'),
              onClick: () => { void toggleArchive(session) },
            }, busy && (busyAction === 'archive' || busyAction === 'unarchive')
              ? h('span', { className: 'sm-spinner', 'aria-hidden': true })
              : (session.archived ? unarchiveIcon() : archiveIcon())),
            h('button', {
              type: 'button',
              className: 'sm-btn sm-btn--danger sm-action-icon-btn',
              disabled,
              'data-tooltip': t('menu.moveToTrash'),
              'aria-label': t('menu.moveToTrash'),
              onClick: () => { void mutate(session.id, 'trash', () => t('notice.deleted')) },
            }, busy && busyAction === 'trash'
              ? h('span', { className: 'sm-spinner', 'aria-hidden': true })
              : trashIcon())))
      }

      function trashRow(session, group) {
        const busy = busyId === session.id
        const disabled = busy || bulkBusy
        const confirming = confirmPurgeId === session.id
        return h('tr', {
          className: `sm-row${selectedIds.has(session.id) ? ' sm-row--selected' : ''}`,
          key: session.id,
          onDoubleClick: event => {
            if (event.target.closest?.('button, input, a, label')) return
            openDetail(group, session)
          },
        },
          h('td', { className: 'sm-cell sm-select-cell' },
            h('input', {
              type: 'checkbox',
              className: 'sm-checkbox',
              checked: selectedIds.has(session.id),
              disabled: bulkBusy || exportBusy,
              title: t('aria.selectSession'),
              'aria-label': `${t('aria.selectSession')}: ${session.title || t('untitled')}`,
              onChange: event => { toggleSelected(session.id, event.target.checked) },
            })),
          h('td', { className: 'sm-cell' },
            h('span', { className: 'sm-title-text', title: session.title || t('untitled') }, session.title || t('untitled'))),
          h('td', { className: 'sm-cell' },
            h('span', {
              className: `sm-status ${session.archived ? 'sm-status--archived' : 'sm-status--active'}`,
            }, session.archived ? t('status.archived') : t('status.active'))),
          h('td', { className: 'sm-cell sm-time' }, formatTime(session.createdAt)),
          h('td', { className: 'sm-cell sm-time' }, formatTime(session.deletedAt)),
          h('td', { className: 'sm-cell sm-size' }, formatBytes(session.sizeBytes)),
          h('td', { className: 'sm-cell sm-mono sm-path', title: session.originalPath || '' }, displayPath(session.originalPath) || '—'),
          h('td', { className: 'sm-cell sm-actions' },
            confirming ? null : h('button', {
              type: 'button',
              className: 'sm-btn sm-btn--detail sm-action-icon-btn',
              disabled,
              'data-tooltip': t('action.detail'),
              'aria-label': t('action.detail'),
              onClick: () => { openDetail(group, session) },
            }, detailIcon()),
            confirming ? null : h('button', {
              type: 'button',
              className: 'sm-btn sm-btn--primary sm-action-icon-btn',
              disabled,
              'data-tooltip': t('action.restore'),
              'aria-label': t('action.restore'),
              onClick: () => {
                void mutate(session.id, 'restore', result => result.rehomed
                  ? t('notice.rehomed', { workspace: result.targetTitle || t('workspace.unknown') })
                  : t('notice.restored'))
              },
            }, busy && busyAction === 'restore'
              ? h('span', { className: 'sm-spinner', 'aria-hidden': true })
              : restoreIcon()),
            confirming
              ? h(React.Fragment, null,
                h('button', {
                  type: 'button',
                  className: 'sm-btn sm-btn--danger sm-action-icon-btn',
                  disabled,
                  'data-tooltip': t('action.purge'),
                  'aria-label': t('action.purge'),
                  onClick: () => { void mutate(session.id, 'purge', () => t('notice.purged')) },
                }, busy && busyAction === 'purge'
                  ? h('span', { className: 'sm-spinner', 'aria-hidden': true })
                  : confirmIcon()),
                h('button', {
                  type: 'button',
                  className: 'sm-btn sm-action-icon-btn',
                  disabled,
                  'data-tooltip': t('action.cancel'),
                  'aria-label': t('action.cancel'),
                  onClick: () => { setConfirmPurgeId(null) },
                }, cancelIcon()))
              : h('button', {
                type: 'button',
                className: 'sm-btn sm-btn--danger sm-action-icon-btn',
                disabled,
                'data-tooltip': t('action.purge'),
                'aria-label': t('action.purge'),
                onClick: () => { setConfirmPurgeId(session.id) },
              }, purgeIcon())))
      }

      const rows = groups.flatMap((group) => {
        const key = groupKeyOf(group)
        const collapsed = collapsedGroups.has(key)
        const sessions = Array.isArray(group.sessions) ? group.sessions : []
        return [
          groupHeader(group, key, collapsed),
          ...(collapsed ? [] : sessions.map(session => view === 'trash' ? trashRow(session, group) : sessionRow(session, group))),
        ]
      })

      const empty = groups.length === 0
      const body = loading && sessionData.total === 0 && trashData.total === 0
        ? h('div', { className: 'sm-state', role: 'status' }, h('span', { className: 'sm-spinner', 'aria-hidden': true }), h('div', null, t('loading')))
        : empty
          ? h('div', { className: 'sm-state' }, emptyIcon(), h('div', null, emptyText))
          : h('table', { className: 'sm-table' },
            h('caption', null, t(view === 'trash' ? 'table.trashCaption' : 'table.caption')),
            h('colgroup', null,
              h('col', { style: { width: '5%' } }),
              h('col', { style: { width: view === 'trash' ? '20%' : '26%' } }),
              h('col', { style: { width: '8%' } }),
              h('col', { style: { width: '14%' } }),
              view === 'trash' ? h('col', { style: { width: '14%' } }) : null,
              h('col', { style: { width: view === 'trash' ? '7%' : '8%' } }),
              h('col', { style: { width: view === 'trash' ? '20%' : '27%' } }),
              h('col', { style: { width: '12%' } })),
            h('thead', null, h('tr', null,
              h('th', null, t('column.select')),
              h('th', null, t('column.title')),
              h('th', null, t('column.status')),
              h('th', null, t('column.created')),
              view === 'trash' ? h('th', null, t('column.deleted')) : null,
              h('th', null, t('column.size')),
              h('th', null, t(view === 'trash' ? 'column.originalPath' : 'column.path')),
              h('th', { className: 'sm-actions-head' }, t('column.actions')))),
            h('tbody', null, rows))

      const detailSessionPath = detail === null
        ? ''
        : detail.kind === 'trash' ? detail.session.originalPath : detail.session.path

      return h('div', { className: 'sm-page' },
        h('style', null, CSS),
        h('header', { className: 'sm-header' },
          h('div', { className: 'sm-heading' },
            h('h1', { className: 'sm-title' }, view === 'trash' ? t('trash.title') : t('title')),
            h('p', { className: 'sm-subtitle' }, view === 'trash' ? t('trash.subtitle') : t('subtitle')),
            h('p', { className: 'sm-meta' }, view === 'trash' ? t('trash.count', { count: filteredTotal }) : t('count', { count: filteredTotal }))),
          h('div', { className: 'sm-toolbar' },
            h('button', {
              type: 'button',
              className: 'sm-btn',
              disabled: loading || busyId !== null || bulkBusy || exportBusy,
              title: t('aria.refresh'),
              onClick: () => { void load() },
            }, loading ? h('span', { className: 'sm-spinner', 'aria-hidden': true }) : refreshIcon(), t('action.refresh')),
            view === 'trash'
              ? h('button', {
                type: 'button',
                className: 'sm-btn',
                disabled: bulkBusy || exportBusy,
                title: t('aria.back'),
                onClick: () => { switchView('sessions') },
              }, backIcon(), t('action.back'))
              : h('button', {
                type: 'button',
                className: 'sm-btn sm-btn--primary',
                disabled: bulkBusy || exportBusy,
                title: t('aria.trash'),
                onClick: () => { switchView('trash') },
              }, trashIcon(), t('trash.button'), h('span', { className: 'sm-badge' }, String(trashData.total))))),
        error !== null ? h('div', { className: 'sm-alert', role: 'alert' },
          h('span', { className: 'sm-alert-text' }, `${t('error.title')}: ${error}`),
          h('button', { type: 'button', className: 'sm-btn', onClick: () => { void load() } }, t('action.retry'))) : null,
        notice !== null ? h('div', { className: 'sm-notice', role: 'status' }, notice) : null,
        h('div', { className: 'sm-filters', role: 'search' },
          h('div', { className: 'sm-search' },
            h('span', { className: 'sm-search-icon', 'aria-hidden': true }, searchIcon()),
            h('input', {
              className: 'sm-search-input',
              type: 'text',
              value: titleQuery,
              placeholder: t('search.placeholder'),
              'aria-label': t('aria.searchTitle'),
              list: 'sm-title-options',
              autoComplete: 'off',
              onChange: event => { setTitleQuery(event.target.value) },
            }),
            titleQuery !== ''
              ? h('button', {
                type: 'button',
                className: 'sm-search-clear',
                'aria-label': t('aria.clearTitle'),
                onClick: () => { setTitleQuery('') },
              }, '×')
              : null,
            h('datalist', { id: 'sm-title-options' },
              suggestionTitles.map(title => h('option', { key: title, value: title })))),
          h('div', { className: 'sm-status-filter', role: 'radiogroup', 'aria-label': t('filter.status') },
            h('span', { className: 'sm-filter-label' }, t('filter.status')),
            h('label', { className: 'sm-filter-option' },
              h('input', {
                type: 'radio',
                name: 'sm-status-filter',
                className: 'sm-radio',
                checked: statusFilter === 'active',
                onChange: () => { setStatusFilter('active') },
              }),
              t('filter.active')),
            h('label', { className: 'sm-filter-option' },
              h('input', {
                type: 'radio',
                name: 'sm-status-filter',
                className: 'sm-radio',
                checked: statusFilter === 'archived',
                onChange: () => { setStatusFilter('archived') },
              }),
              t('filter.archived'))),
          h('button', {
            type: 'button',
            className: 'sm-btn',
            'aria-label': t('aria.clearFilters'),
            onClick: () => {
              setTitleQuery('')
              setStatusFilter(null)
            },
          }, t('filter.clear'))),
        h('div', { className: 'sm-table-toolbar' },
          view === 'trash'
            ? h(React.Fragment, null,
              h('button', {
                type: 'button',
                className: `sm-btn${selectedCount > 0 ? ' sm-btn--primary' : ''}`,
                disabled: selectedCount === 0 || bulkBusy || busyId !== null || loading,
                'aria-busy': bulkBusy ? 'true' : undefined,
                onClick: () => {
                  void bulkMutate('restore', selectedVisibleIds, count => t('notice.bulkRestored', { count }))
                },
              }, restoreIcon(),
              selectedCount > 0 ? t('action.restoreSessionsCount', { count: selectedCount }) : t('action.restoreSessions')),
              h('button', {
                type: 'button',
                className: `sm-btn${selectedCount > 0 ? ' sm-btn--danger' : ''}`,
                disabled: selectedCount === 0 || bulkBusy || busyId !== null || loading,
                onClick: openPurgeDialog,
              }, purgeIcon(),
              selectedCount > 0 ? t('action.purgeCount', { count: selectedCount }) : t('action.purge')))
            : h(React.Fragment, null,
              h('button', {
                type: 'button',
                className: 'sm-btn',
                disabled: loading || busyId !== null || bulkBusy || exportBusy || importBusy,
                onClick: openImportDialog,
              }, importIcon(), t('action.import')),
              h('button', {
                type: 'button',
                className: 'sm-btn',
                disabled: selectedCount === 0 || bulkBusy || exportBusy || busyId !== null || loading,
                'aria-busy': exportBusy ? 'true' : undefined,
                onClick: openExportDialog,
              }, exportBusy
                ? h(React.Fragment, null,
                  h('span', { className: 'sm-spinner', 'aria-hidden': true }),
                  t('action.exporting'))
                : h(React.Fragment, null,
                  exportIcon(),
                  selectedCount > 0 ? t('action.exportCount', { count: selectedCount }) : t('action.export'))),
              h('button', {
                type: 'button',
                className: `sm-btn${selectedCount > 0 ? ' sm-btn--danger' : ''}`,
                disabled: selectedCount === 0 || bulkBusy || exportBusy || busyId !== null || loading,
                'aria-busy': bulkBusy ? 'true' : undefined,
                onClick: () => {
                  void bulkMutate('trash', selectedVisibleIds, count => t('notice.bulkDeleted', { count }))
                },
              }, trashIcon(),
              selectedCount > 0 ? t('action.moveToTrashCount', { count: selectedCount }) : t('action.moveToTrash')))),
        h('main', { className: 'sm-body', 'aria-busy': loading ? 'true' : 'false' }, body),
        purgeOpen ? h('div', { className: 'sm-modal-backdrop', role: 'presentation' },
          h('div', {
            className: 'sm-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'sm-purge-title',
          },
          h('h2', { id: 'sm-purge-title', className: 'sm-modal-title' }, t('purge.title')),
          h('p', { className: 'sm-modal-text' }, t('purge.warning', { count: purgeTargets.length })),
          h('label', { className: 'sm-modal-label', htmlFor: 'sm-purge-input' }, t('purge.instruction')),
          h('input', {
            id: 'sm-purge-input',
            className: 'sm-modal-input',
            type: 'text',
            value: purgeText,
            autoFocus: true,
            autoComplete: 'off',
            spellCheck: false,
            placeholder: 'DELETE',
            onChange: event => { setPurgeText(event.target.value) },
          }),
          h('div', { className: 'sm-modal-footer' },
            h('button', {
              type: 'button',
              className: 'sm-btn',
              onClick: closePurgeDialog,
            }, t('action.cancel')),
            h('button', {
              type: 'button',
              className: `sm-btn${purgeText === 'DELETE' ? ' sm-btn--danger' : ''}`,
              disabled: purgeText !== 'DELETE' || bulkBusy,
              onClick: confirmPurge,
            }, t('action.confirm'))))) : null,
        importStage === 'source' || importStage === 'password' ? h('div', { className: 'sm-modal-backdrop', role: 'presentation' },
          h('div', { className: 'sm-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sm-import-title' },
            h('h2', { id: 'sm-import-title', className: 'sm-modal-title' }, t(importStage === 'password' ? 'import.passwordTitle' : 'import.title')),
            importStage === 'source'
              ? h(React.Fragment, null,
                h('p', { className: 'sm-modal-text' }, t('import.sourceHint')),
                h('div', { className: 'sm-import-section', style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
                  h('button', { type: 'button', className: 'sm-btn sm-btn--primary', disabled: importBusy || loading, onClick: () => { void chooseImportZip() } }, t('import.chooseZip')),
                  h('button', { type: 'button', className: 'sm-btn', disabled: importBusy || loading, onClick: () => { void chooseImportFolder() } }, t('import.chooseFolder'))))
              : h(React.Fragment, null,
                h('p', { className: 'sm-modal-text' }, t('import.passwordHint')),
                h('label', { className: 'sm-modal-label', htmlFor: 'sm-import-password' }, t('export.password')),
                h('input', {
                  id: 'sm-import-password',
                  className: 'sm-modal-input',
                  type: 'password',
                  value: importPassword,
                  autoComplete: 'current-password',
                  disabled: importBusy,
                  onChange: event => { setImportPassword(event.target.value) },
                  onKeyDown: event => { if (event.key === 'Enter') void submitImportPassword() },
                })),
            importBusy ? h('p', { className: 'sm-import-count' }, t('import.importing')) : null,
            importError !== null ? h('p', { className: 'sm-import-error', role: 'alert' }, importError) : null,
            h('div', { className: 'sm-modal-footer' },
              h('button', { type: 'button', className: 'sm-btn', disabled: importBusy, onClick: closeImportDialog }, t('action.cancel')),
              importStage === 'password'
                ? h('button', { type: 'button', className: 'sm-btn sm-btn--primary', disabled: importBusy || importPassword === '', onClick: () => { void submitImportPassword() } }, t('import.unlock'))
                : null)))
        : null,
        importStage === 'preview' && importPreview !== null ? h('div', { className: 'sm-modal-backdrop', role: 'presentation' },
          h('div', { className: 'sm-modal sm-modal--import', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sm-import-preview-title' },
            h('h2', { id: 'sm-import-preview-title', className: 'sm-modal-title' }, t('import.previewTitle')),
            h('p', { className: 'sm-modal-text' }, t('import.previewHint')),
            h('div', { className: 'sm-import-section' }, importPreviewGroups.map(group => {
              const selectedForGroup = importSelected[group.key] || []
              const selectable = group.sessions
              const allSelected = selectable.length > 0 && selectable.every(session => selectedForGroup.includes(session.id))
              return h('div', { className: 'sm-import-group', key: group.key },
                h('div', { className: 'sm-import-group-head' },
                  h('div', { className: 'sm-import-source' },
                    h('div', { className: 'sm-import-source-title' }, group.sourceWorkspace?.title || t('workspace.unknown')),
                    h('div', { className: 'sm-import-source-path' }, group.sourceWorkspace?.path || '—')),
                  h('div', { className: 'sm-import-target' },
                    h('span', { className: 'sm-import-target-label' }, t('import.targetWorkspace')),
                    h('select', {
                      className: 'sm-import-select',
                      value: importMappings[group.key] || '',
                      disabled: importBusy,
                      onChange: event => { const value = event.target.value; setImportMappings(previous => ({ ...previous, [group.key]: value })) },
                    },
                    h('option', { value: '' }, t('import.selectWorkspace')),
                    (importPreview.current?.workspaces || []).map(workspace => h('option', { key: workspace.id, value: workspace.id }, workspace.title + ' — ' + workspace.path))),
                    h('button', { type: 'button', className: 'sm-btn', disabled: importBusy, onClick: () => { void chooseImportDirectory(group.key) } }, t('import.chooseDirectory')))),
                h('div', { className: 'sm-import-actions' },
                  h('label', { className: 'sm-import-check' },
                    h('input', {
                      type: 'checkbox',
                      className: 'sm-checkbox',
                      checked: allSelected,
                      disabled: importBusy || selectable.length === 0,
                      onChange: event => { toggleImportGroup(group.key, event.target.checked) },
                    }),
                    t('import.selectAll')),
                  h('span', { className: 'sm-import-count' }, t('import.selectedCount', { count: selectedForGroup.length }))),
                h('div', { className: 'sm-import-sessions' }, group.sessions.map(session => {
                  const checked = selectedForGroup.includes(session.id)
                  const conflictMode = session.exists === true ? (importConflicts[session.id] || 'keep') : null
                  const compareKind = session.exists === true ? session.compare?.kind : null
                  const compareNote = compareKind === 'unknown' ? null : compareKind
                  const mainRow = h('label', { className: 'sm-import-session-main', key: 'main' },
                    h('input', {
                      type: 'checkbox',
                      className: 'sm-checkbox',
                      checked,
                      disabled: importBusy,
                      onChange: event => { toggleImportSession(group.key, session.id, event.target.checked) },
                    }),
                    h('span', { className: 'sm-import-session-title', title: session.title || t('untitled') }, session.title || t('untitled')),
                    h('span', { className: 'sm-import-session-meta' }, formatTime(session.createdAt) + ' · ' + formatBytes(session.sizeBytes) + ' · ' + session.eventCount),
                    session.exists === true ? h('span', { className: 'sm-import-existing' }, t('import.existing')) : null)
                  if (session.exists !== true) {
                    return h('div', { className: 'sm-import-session', key: session.id }, mainRow)
                  }
                  return h('div', {
                    className: 'sm-import-session sm-import-session--conflict' + (checked ? '' : ' sm-import-session--unselected'),
                    key: session.id,
                  },
                    mainRow,
                    h('div', { className: 'sm-import-conflict' },
                      h('div', { className: 'sm-import-conflict-head' },
                        h('div', { className: 'sm-import-conflict-title' },
                          h('span', { className: 'sm-import-conflict-label' }, t('import.conflictLabel')),
                          compareNote ? h('span', { className: 'sm-import-conflict-status' }, t('import.compare.' + compareNote)) : null),
                        h('div', { className: 'sm-import-conflict-options', role: 'group', 'aria-label': t('import.conflictLabel') },
                          IMPORT_CONFLICT_MODES.map(mode => h('button', {
                            key: mode,
                            type: 'button',
                            className: 'sm-import-conflict-option' + (conflictMode === mode ? ' sm-import-conflict-option--active' : ''),
                            'aria-pressed': conflictMode === mode ? 'true' : 'false',
                            title: t('import.conflict.' + mode),
                            disabled: importBusy,
                            onClick: () => { chooseImportConflict(group.key, session.id, mode) },
                          }, t('import.conflict.' + mode))))),
                      checked ? h('p', { className: 'sm-import-conflict-hint' }, t('import.conflict.' + conflictMode + '.hint')) : null))
                }))
              )
            })),
            importError !== null ? h('p', { className: 'sm-import-error', role: 'alert' }, importError) : null,
            importMissingTarget ? h('p', { className: 'sm-import-error' }, t('import.requiredHint')) : null,
            h('div', { className: 'sm-import-footer' },
              h('span', { className: 'sm-import-count' }, t('import.selectedCount', { count: importSelectedTotal })),
              h('div', { className: 'sm-import-footer-actions' },
                h('button', { type: 'button', className: 'sm-btn', disabled: importBusy, onClick: closeImportDialog }, t('action.cancel')),
                h('button', {
                  type: 'button',
                  className: 'sm-btn sm-btn--primary',
                  disabled: !canImport,
                  'aria-busy': importBusy ? 'true' : undefined,
                  onClick: () => { void runImport() },
                }, importBusy
                  ? h(React.Fragment, null,
                    h('span', { className: 'sm-spinner', 'aria-hidden': true }),
                    t('import.importing'))
                  : t('import.apply', { count: importSelectedTotal }))))))
        : null,
        importStage === 'result' && importResult !== null ? h('div', { className: 'sm-modal-backdrop', role: 'presentation' },
          h('div', { className: 'sm-modal sm-modal--import', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sm-import-result-title' },
            h('h2', { id: 'sm-import-result-title', className: 'sm-modal-title' }, t('import.resultTitle')),
            h('div', { className: 'sm-import-result' },
              h('div', { className: 'sm-import-result-line' }, t('import.resultImported', { count: Array.isArray(importResult.imported) ? importResult.imported.length : 0 })),
              Array.isArray(importResult.failed) && importResult.failed.length > 0
                ? h('div', { className: 'sm-import-result-line' }, t('import.resultFailed', { count: importResult.failed.length }))
                : null,
              h('div', { className: 'sm-import-result-line' }, t('import.resultFiles', importResult.files || { restored: 0, replaced: 0, backedUp: 0, skipped: 0 })),
              h('div', { className: 'sm-import-result-line' }, t('import.resultAttachments', importResult.attachments || { restored: 0, reused: 0 })),
              importResult.files && importResult.files.externalRestored > 0
                ? h('div', { className: 'sm-import-result-line' }, t('import.resultExternal', { count: importResult.files.externalRestored }))
                : null,
              ...(Array.isArray(importResult.imported) ? importResult.imported.filter(item => item?.conflict).slice(0, 10) : []).map(item => h('div', {
                className: 'sm-import-result-line',
                key: 'conflict:' + item.id,
              }, t(item.conflict === 'trash'
                ? 'import.resultConflictTrash'
                : (item.conflict === 'new' && item.oldTrashed !== false ? 'import.resultConflictNew' : 'import.resultConflictKeep'), {
                title: item.title || item.id,
                id: item.conflict === 'trash' ? item.id : (item.previousSessionId || item.id),
              }))),
              Array.isArray(importResult.warnings) && importResult.warnings.length > 0
                ? h('div', { className: 'sm-import-warning' }, t('import.resultWarnings', { count: importResult.warnings.length }))
                : null,
              ...(Array.isArray(importResult.failed) ? importResult.failed.slice(0, 10) : []).map(item => h('div', { className: 'sm-import-warning', key: `failed:${item.id}` }, `${item.id}: ${item.message || item.code}`)),
              ...(Array.isArray(importResult.warnings) ? importResult.warnings.slice(0, 10) : []).map((item, index) => h('div', { className: 'sm-import-warning', key: `warning:${index}` }, item.message || item.code))),
            h('div', { className: 'sm-modal-footer' },
              h('button', { type: 'button', className: 'sm-btn sm-btn--primary', onClick: closeImportDialog }, t('import.done')))))
        : null,
        exportOpen ? h('div', { className: 'sm-modal-backdrop', role: 'presentation' },
          h('div', {
            className: 'sm-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'sm-export-title',
          },
          h('h2', { id: 'sm-export-title', className: 'sm-modal-title' }, t('export.title')),
          h('label', { className: 'sm-export-check' },
            h('input', {
              type: 'checkbox',
              className: 'sm-checkbox',
              checked: exportIncludeArtifacts,
              disabled: exportBusy,
              onChange: event => { setExportIncludeArtifacts(event.target.checked) },
            }),
            h('span', { className: 'sm-export-check-text' },
              h('span', { className: 'sm-export-check-label' }, t('export.includeArtifacts')),
              h('span', { className: 'sm-export-hint' }, t('export.includeArtifactsHint')))),
          h('label', { className: 'sm-export-check' },
            h('input', {
              type: 'checkbox',
              className: 'sm-checkbox',
              checked: exportEncrypt,
              disabled: exportBusy,
              onChange: event => { setExportEncrypt(event.target.checked) },
            }),
            h('span', { className: 'sm-export-check-text' },
              h('span', { className: 'sm-export-check-label' }, t('export.encrypt')))),
          exportEncrypt ? h('div', { className: 'sm-export-passwords' },
            h('div', { className: 'sm-export-fields' },
              h('div', { className: 'sm-export-field' },
                h('label', { className: 'sm-modal-label', htmlFor: 'sm-export-password' }, t('export.password')),
                h('input', {
                  id: 'sm-export-password',
                  className: 'sm-modal-input',
                  type: 'password',
                  value: exportPassword,
                  autoComplete: 'new-password',
                  disabled: exportBusy,
                  onChange: event => { setExportPassword(event.target.value) },
                })),
              h('div', { className: 'sm-export-field' },
                h('label', { className: 'sm-modal-label', htmlFor: 'sm-export-password-confirm' }, t('export.passwordConfirm')),
                h('input', {
                  id: 'sm-export-password-confirm',
                  className: 'sm-modal-input',
                  type: 'password',
                  value: exportPasswordConfirm,
                  autoComplete: 'new-password',
                  disabled: exportBusy,
                  onChange: event => { setExportPasswordConfirm(event.target.value) },
                }))),
            h('p', { className: 'sm-export-hint' }, t('export.encryptHint'))) : null,
          exportError !== null ? h('p', { className: 'sm-export-error', role: 'alert' }, exportError) : null,
          h('div', { className: 'sm-modal-footer' },
            h('button', {
              type: 'button',
              className: 'sm-btn',
              disabled: exportBusy,
              onClick: closeExportDialog,
            }, t('action.cancel')),
            h('button', {
              type: 'button',
              className: 'sm-btn sm-btn--primary',
              disabled: exportBusy || loading,
              'aria-busy': exportBusy ? 'true' : undefined,
              onClick: () => { void confirmExport() },
            }, exportBusy
              ? h(React.Fragment, null,
                h('span', { className: 'sm-spinner', 'aria-hidden': true }),
                t('action.exporting'))
              : t('action.export'))))) : null,
        detail ? h('div', { className: 'sm-modal-backdrop', role: 'presentation' },
          h('div', {
            className: 'sm-modal sm-modal--detail',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'sm-detail-title',
          },
          h('h2', { id: 'sm-detail-title', className: 'sm-modal-title' }, t('detail.title')),
          h('div', { className: 'sm-detail-list' },
            detailRow('workspace', t('detail.workspace'),
              h(React.Fragment, null,
                h('div', { className: 'sm-detail-workspace' }, detail.workspace.title || t('workspace.unknown')),
                h('div', { className: 'sm-detail-path-row' },
                  h('span', { className: 'sm-detail-path', title: detail.workspace.path || '' }, displayPath(detail.workspace.path) || t('workspace.noPath')),
                  revealButton(t('action.revealWorkspace'), detail.workspace.path, 'open')))),
            detailRow('id', t('column.id'), detail.session.id, { mono: true }),
            detailRow('title', t('column.title'), detail.session.title || t('untitled')),
            detailRow('status', t('column.status'),
              h('span', {
                className: `sm-status ${detail.session.archived ? 'sm-status--archived' : 'sm-status--active'}`,
              }, detail.session.archived ? t('status.archived') : t('status.active'))),
            detailRow('created', t('column.created'), formatTime(detail.session.createdAt)),
            detail.kind === 'trash'
              ? detailRow('deleted', t('column.deleted'), formatTime(detail.session.deletedAt))
              : null,
            detailRow('size', t('column.size'), formatBytes(detail.session.sizeBytes)),
            detailRow('path', t(detail.kind === 'trash' ? 'column.originalPath' : 'column.path'),
              h('div', { className: 'sm-detail-path-row' },
                h('span', { className: 'sm-detail-path-text', title: detailSessionPath || '' }, displayPath(detailSessionPath) || '—'),
                detail.kind === 'trash'
                  ? null
                  : revealButton(t('action.revealSession'), detailSessionPath, 'reveal')),
              { mono: true }),
            detailRow('workspaceDetail', t('column.workspaceDetail'),
              Array.isArray(detail.session.workspaceEntries) && detail.session.workspaceEntries.length > 0
                ? h('div', { className: 'sm-detail-lines' },
                  detail.session.workspaceEntries.map((entry, index) => h('div', {
                    className: 'sm-detail-line',
                    key: `${entry}:${index}`,
                  }, entry)))
                : '—')),
          detailError !== null ? h('p', { className: 'sm-detail-error', role: 'alert' }, detailError) : null,
          h('div', { className: 'sm-modal-footer' },
            h('button', {
              type: 'button',
              className: 'sm-btn',
              onClick: closeDetail,
            }, t('action.close'))))) : null)
    }

    const LocaleContext = React.createContext(null)
    const ManagerContext = React.createContext(null)

    return {
      inject: ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'remote', 'remote.session', 'contextMenus'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        for (const [localeId, dict] of Object.entries(DICTS)) {
          ctx.effect(() => ctx.locale.register(NS, localeId, dict), `session-manager locale ${localeId}`)
        }

        // DSH keeps an idle Agent/Session alive after its log moves to trash.
        // Detaching it from the Workspace therefore makes the sidebar show it
        // as "Ungrouped". Filter those trash ids out of the client catalog;
        // this is display-only and never archives the Host Session.
        const HIDDEN_STORAGE_KEY = 'session-manager.hidden-sessions.v1'
        function loadHiddenIds() {
          try {
            const parsed = JSON.parse(localStorage.getItem(HIDDEN_STORAGE_KEY) || '[]')
            return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : []
          } catch {
            return []
          }
        }
        const hiddenTrashIds = new Set()
        function saveHiddenIds() {
          try {
            localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify([...hiddenTrashIds]))
          } catch {
            // Storage may be unavailable; the in-memory filter still works.
          }
        }
        const sessionsService = ctx.sessions
        let syncPending = false
        function syncHiddenSessions() {
          const store = sessionsService.list
          let snapshot
          try {
            snapshot = store.getSnapshot()
          } catch {
            return
          }
          if (typeof store.set !== 'function') {
            // Compatibility fallback for a Client build whose store face is
            // not writable: relay a synthetic removal through the session
            // controller's list sink.
            if (typeof sessionsService.handleSessionRemoved === 'function') {
              for (const id of hiddenTrashIds) {
                if (snapshot.ids.includes(id)) sessionsService.handleSessionRemoved(id)
              }
            }
            return
          }
          const hidden = snapshot.ids.filter(id => hiddenTrashIds.has(String(id)))
          if (hidden.length === 0) return
          const ids = snapshot.ids.filter(id => !hiddenTrashIds.has(String(id)))
          const byId = { ...snapshot.byId }
          for (const id of hidden) delete byId[String(id)]
          try {
            // Display-only filter: the Resident Session and the Host catalog
            // stay intact, so Restore can re-add the row without side effects.
            store.set({ ...snapshot, ids, byId })
          } catch (failure) {
            console.warn('[session-manager] could not hide trashed session:', failure)
          }
        }
        function scheduleHiddenSync() {
          if (syncPending) return
          syncPending = true
          queueMicrotask(() => {
            syncPending = false
            syncHiddenSessions()
          })
        }
        const trashFilter = {
          add(id) {
            if (!id) return
            hiddenTrashIds.add(String(id))
            saveHiddenIds()
            scheduleHiddenSync()
          },
          remove(id) {
            if (!id) return
            hiddenTrashIds.delete(String(id))
            saveHiddenIds()
          },
        }
        const reloadListeners = new Set()
        function requestReload() {
          for (const listener of [...reloadListeners]) {
            try {
              listener()
            } catch (failure) {
              console.warn('[session-manager] panel reload failed:', failure)
            }
          }
        }
        async function refreshSidebarWorkspace(workspaceId) {
          if (!workspaceId) return
          try {
            const snapshot = ctx.workspaces.list.getSnapshot()
            const workspace = snapshot.items.find(item => String(item.workspaceId) === String(workspaceId))
            if (workspace === undefined) return
            // Re-apply the same title. The Host performs no write, but its unary
            // reply re-installs this Workspace in the client model, so the left
            // sidebar rebuilds that workspace group from fresh Host state.
            await ctx.workspaces.rename(workspaceId, workspace.title)
          } catch (failure) {
            console.warn('[session-manager] sidebar workspace refresh failed:', failure)
          }
        }
        async function refreshSessions() {
          try {
            await ctx.sessions.refresh()
          } catch (failure) {
            console.warn('[session-manager] session list refresh failed:', failure)
          }
        }
        /**
         * Move one Session's storage into the plugin trash, hide it from the
         * client catalog, and refresh both the sidebar and an open panel.
         * @param {string} sessionId - Session to trash.
         * @returns {Promise<object>} the Host answer.
         */
        async function deleteSessionToTrash(sessionId) {
          const result = await fetchJson('/session-manager/trash', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
          trashFilter.add(sessionId)
          if (result.workspaceId) await refreshSidebarWorkspace(result.workspaceId)
          await refreshSessions()
          requestReload()
          return result
        }
        const managerValue = {
          ctx,
          trashFilter,
          onReload(listener) {
            reloadListeners.add(listener)
            return () => { reloadListeners.delete(listener) }
          },
        }
        ctx.effect(() => sessionsService.list.subscribe(scheduleHiddenSync), 'session-manager: hide trashed sessions')
        syncHiddenSessions()
        // The Host trash listing is authoritative. Rebuild the hidden set from it
        // instead of trusting localStorage: a Session id trashed earlier and then
        // restored or re-imported must not stay hidden. Re-run when the Session
        // catalog changes because an import can reuse such an id.
        let hydratePending = false
        function hydrateHiddenFromTrash() {
          if (hydratePending) return
          hydratePending = true
          queueMicrotask(() => {
            hydratePending = false
            void fetchJson('/session-manager/trash').then((data) => {
              const previous = hiddenTrashIds.size
              hiddenTrashIds.clear()
              for (const group of Array.isArray(data.groups) ? data.groups : []) {
                for (const session of Array.isArray(group.sessions) ? group.sessions : []) {
                  if (session && session.id) hiddenTrashIds.add(String(session.id))
                }
              }
              saveHiddenIds()
              syncHiddenSessions()
              if (previous > hiddenTrashIds.size) {
                try {
                  void sessionsService.refresh?.()
                } catch {
                  // Best effort; the next catalog pull re-adds the row.
                }
              }
            }).catch((failure) => {
              console.warn('[session-manager] could not hydrate trashed sessions:', failure)
            })
          })
        }
        ctx.effect(() => sessionsService.list.subscribe(() => {
          if (hiddenTrashIds.size > 0) hydrateHiddenFromTrash()
        }), 'session-manager: reconcile trashed sessions')
        hydrateHiddenFromTrash()

        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon',
          key: 'session-manager.trash',
        }, function SessionManagerTrashMenuIcon() {
          return trashIcon()
        }))

        if (ctx.contextMenus !== undefined) {
          ctx.effect(() => ctx.contextMenus.register({
            id: 'session-manager.move-to-trash',
            target: 'session',
            order: 610,
            observe: () => [ctx.locale],
            resolve: target => [{
              id: 'moveToTrash',
              label: t('menu.moveToTrash'),
              icon: { key: 'session-manager.trash' },
              danger: true,
              afterContent: true,
              failureLabel: t('menu.moveToTrashFailed'),
              run: async () => {
                try {
                  await deleteSessionToTrash(target.sessionId)
                  ctx.contextMenus.notify?.(t('notice.deleted'), true)
                } catch (failure) {
                  const code = failure?.code ?? failure?.rpcError?.code
                  const key = code ? ERROR_KEYS[code] : undefined
                  const message = key
                    ? t(key)
                    : t('error.fallback', { message: failure instanceof Error ? failure.message : String(failure) })
                  ctx.contextMenus.notify?.(message)
                }
              },
            }],
          }), 'session-manager: session delete menu')
        }

        function SidebarEntry({ size = 16, active = false }) {
          return panelIcon(size, active)
        }

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'session-manager',
          order: 15,
          label: () => t('title'),
        }, SidebarEntry))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'session-manager',
        }, function SessionManagerPage() {
          return h(LocaleContext.Provider, { value: ctx.locale },
            h(ManagerContext.Provider, { value: managerValue },
              h(Page)))
        }))
      },
    }
  },
})
