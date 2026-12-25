import type { AppInstance, AppKind, WorkPage, WorkbenchState } from '../../../shared/types'
import { baseName } from './workbench'

const KIND_LABEL: Record<AppKind, string> = {
  files: '文件目录',
  editor: '文本编辑器',
  image: '图片',
  document: '文档',
  terminal: 'Ghostty 终端',
  'dsh-terminal': 'DSH 终端',
  browser: '浏览器',
  session: 'DSH 会话',
  'dsh-page': 'DSH 页面',
}

/**
 * Human label for tabs, menus and drag hints. Workspace numbers remain durable
 * ownership metadata, but they are deliberately not shown in the interface.
 */
export function workspaceLabel(page: Pick<WorkPage, 'name'>): string {
  return page.name.trim() || '未命名工作区'
}

/** Automatic title of one app instance, before honouring a user-defined rename. */
export function automaticAppTitle(app: AppInstance | undefined, sessions?: any): string {
  if (!app) return '窗口'
  const override = app.customTitle?.trim()
  if (override) return override
  if (app.kind === 'session') {
    const summary = sessions?.byId?.[app.sessionId ?? '']
    const live = summary?.displayTitle ?? summary?.title
    return typeof live === 'string' && live.trim() ? live.trim() : (app.title ?? 'DSH 会话')
  }
  if (app.kind === 'dsh-page') return app.title ?? 'DSH 页面'
  if (app.kind === 'dsh-terminal') return app.title ?? 'DSH 终端'
  if (app.kind === 'browser') {
    if (app.htmlPath) return `HTML 预览 · ${baseName(app.htmlPath)}`
    if (app.browserUrl) {
      try {
        return `浏览器 · ${new URL(app.browserUrl).hostname}`
      } catch {
        // Stored addresses are canonical; fall through to a stable title.
      }
    }
    return KIND_LABEL.browser
  }
  if (app.kind === 'files') return '文件目录'
  if (app.kind === 'editor') return app.filePath ? baseName(app.filePath) : KIND_LABEL.editor
  if (app.kind === 'image') return app.filePath ? baseName(app.filePath) : KIND_LABEL.image
  if (app.kind === 'document') return app.filePath ? baseName(app.filePath) : KIND_LABEL.document
  return KIND_LABEL.terminal
}

/** Automatic title, before honouring a user-defined window rename. */
export function automaticPaneTitle(state: WorkbenchState, paneId: string, sessions?: any): string {
  const pane = state.panes[paneId]
  return automaticAppTitle(pane ? state.apps[pane.appId] : undefined, sessions)
}
