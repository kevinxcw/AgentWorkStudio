import type { AppInstance, TerminalTab, WorkbenchState } from './types.js'

export interface TerminalTabLocation {
  paneId: string
  app: AppInstance
  tab: TerminalTab
}

export function isTerminalKind(kind: unknown): kind is TerminalTab['kind'] {
  return kind === 'terminal' || kind === 'dsh-terminal'
}

/** A terminal app's pages. Legacy fixtures without tabs get a single page. */
export function terminalTabsOf(app: AppInstance | undefined, fallbackId?: string): TerminalTab[] {
  if (!app || !isTerminalKind(app.kind)) return []
  if (Array.isArray(app.terminalTabs) && app.terminalTabs.length > 0) return app.terminalTabs
  return [terminalTabFromApp(app, fallbackId ?? app.id)]
}

export function activeTerminalTabOf(
  app: AppInstance | undefined,
  fallbackId?: string,
): TerminalTab | undefined {
  const tabs = terminalTabsOf(app, fallbackId)
  if (tabs.length === 0) return undefined
  return tabs.find((tab) => tab.id === app?.activeTerminalTabId) ?? tabs[0]
}

/** Project one page into the app-shaped value expected by legacy callers. */
export function terminalTabFromApp(app: AppInstance, id: string): TerminalTab {
  const tab: TerminalTab = { id, kind: app.kind as TerminalTab['kind'] }
  if (app.title !== undefined) tab.title = app.title
  if (app.directory !== undefined) tab.directory = app.directory
  if (app.sessionId !== undefined) tab.sessionId = app.sessionId
  if (app.dshTerminalId !== undefined) tab.dshTerminalId = app.dshTerminalId
  if (app.dshShellPath !== undefined) tab.dshShellPath = app.dshShellPath
  return tab
}

export function terminalTabAsApp(tab: TerminalTab): AppInstance {
  return {
    id: tab.id,
    kind: tab.kind,
    ...(tab.title !== undefined ? { title: tab.title } : {}),
    ...(tab.directory !== undefined ? { directory: tab.directory } : {}),
    ...(tab.sessionId !== undefined ? { sessionId: tab.sessionId } : {}),
    ...(tab.dshTerminalId !== undefined ? { dshTerminalId: tab.dshTerminalId } : {}),
    ...(tab.dshShellPath !== undefined ? { dshShellPath: tab.dshShellPath } : {}),
  }
}

/** Every terminal page across every workspace, including inactive tabs. */
export function listTerminalTabs(
  state: Pick<WorkbenchState, 'panes' | 'apps'> | null | undefined,
): TerminalTabLocation[] {
  if (!state) return []
  const entries: TerminalTabLocation[] = []
  for (const [paneId, pane] of Object.entries(state.panes)) {
    const app = state.apps[pane.appId]
    if (!app || !isTerminalKind(app.kind)) continue
    for (const tab of terminalTabsOf(app, paneId)) entries.push({ paneId, app, tab })
  }
  return entries
}

export function findTerminalTab(
  state: Pick<WorkbenchState, 'panes' | 'apps'>,
  tabId: string,
): TerminalTabLocation | undefined {
  return listTerminalTabs(state).find((entry) => entry.tab.id === tabId)
}

/** User-facing label for a terminal page, independent of its window title. */
export function terminalTabTitle(tab: TerminalTab, liveCwd?: string): string {
  const explicit = tab.title?.trim()
  if (explicit) return explicit
  if (tab.kind === 'dsh-terminal') return 'DSH 终端'
  const cwd = (liveCwd ?? tab.directory ?? '').replace(/\/+$/, '')
  const leaf = cwd.split('/').pop()
  return leaf || '终端'
}
