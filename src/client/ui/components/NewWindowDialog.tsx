import { useEffect, useMemo, useRef, useState, useId } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  ChevronUp,
  File,
  FileCode2,
  Folder,
  FolderOpen,
  FolderTree,
  Globe2,
  LoaderCircle,
  MessageSquareText,
  PanelsTopLeft,
  Search,
  Sparkles,
  SquareTerminal,
  X,
} from 'lucide-react'
import type {
  BlankTailTarget,
  InsertionZone,
  NewWindowSpec,
  WindowPlacement,
} from '../../../shared/types'
import { localFileKind } from '../../../shared/fileKinds'
import { formatHomePath, parentDirectory, resolveUserPath } from '../../../shared/paths'
import { browserAddressMessage, parseBrowserAddress } from '../../../shared/browserAddress'
import { errorMessage, workbenchApi } from '../../api'
import { useWorkbench, useWorkbenchState } from './WorkbenchContext'
import { automaticPaneTitle } from '../state/windowPresentation'
import { requestHtmlPreviewRefresh } from '../state/htmlPreviewRefresh'
import {
  buildSessionChoiceGroups,
  pickerSessionSignature,
  sessionChoiceTitle,
} from '../state/sessionChoices'
import {
  buildProjectDirectoryChoices,
  selectedProjectDirectoryChoice,
} from '../state/projectDirectoryChoices'

type NewWindowCategory = 'files' | 'editor' | 'terminal' | 'session' | 'browser' | 'dsh-page'
type PlacementDirection = InsertionZone | 'auto'

const CATEGORIES: Array<{
  id: NewWindowCategory
  label: string
  hint: string
  Icon: typeof FolderTree
}> = [
  { id: 'files', label: '文件目录', hint: '浏览一个本地根目录', Icon: FolderTree },
  { id: 'editor', label: '编辑器', hint: '空白文档、Markdown 或只读文档', Icon: FileCode2 },
  { id: 'terminal', label: '终端', hint: '在指定目录启动本地 shell', Icon: SquareTerminal },
  { id: 'session', label: 'Session', hint: '选择已有会话或新建', Icon: MessageSquareText },
  { id: 'browser', label: '浏览器', hint: '隔离 WebView 中的 HTTP(S) 网页', Icon: Globe2 },
  { id: 'dsh-page', label: 'DSH 页面', hint: '一个原生插件页面', Icon: PanelsTopLeft },
]

const DIRECTIONS: Array<{ id: InsertionZone; label: string; Icon: typeof ArrowUp }> = [
  { id: 'top', label: '上方', Icon: ArrowUp },
  { id: 'right', label: '右侧', Icon: ArrowRight },
  { id: 'bottom', label: '下方', Icon: ArrowDown },
  { id: 'left', label: '左侧', Icon: ArrowLeft },
]

function PathRow({
  label,
  value,
  onChange,
  onBrowse,
  browseLabel = '选择',
  placeholder = '~/data 或 /绝对路径',
  testId,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  onBrowse?: () => void
  browseLabel?: string
  placeholder?: string
  testId?: string
}) {
  return (
    <label className="aws-form-row aws-path-row">
      <span className="aws-form-label">{label}</span>
      <span className="aws-path-control">
        <input
          className="aws-text-input"
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(event) => onChange(event.target.value)}
          data-testid={testId}
        />
        {onBrowse && (
          <button className="aws-secondary-button" type="button" onClick={onBrowse}>
            {browseLabel}
          </button>
        )}
      </span>
    </label>
  )
}

export interface NewWindowDialogProps {
  pageId: string
  anchorPaneId: string | null
  blankTail?: BlankTailTarget | null
  /** Directory context captured from the focus window at open time; home when no focus. */
  defaultDirectory: string
  onClose: () => void
}

const NO_STORE_HOOK = (_selector: (value: any) => any): any => undefined
const selectPickerSessionSignature = (value: any): string => pickerSessionSignature(value)

/**
 * Unified creation dialog. Its left side chooses the kind of window; the right
 * side contains that kind's initial settings and the four-way placement
 * relative to the target/focus window. All fields are initial values only.
 */
export function NewWindowDialog({
  pageId,
  anchorPaneId,
  blankTail = null,
  defaultDirectory,
  onClose,
}: NewWindowDialogProps) {
  const { home, dispatch, controller, useSessions, useWorkspaces } = useWorkbench()
  const state = useWorkbenchState((current) => current)
  const readSessions = useSessions ?? NO_STORE_HOOK
  const readWorkspaces = useWorkspaces ?? NO_STORE_HOOK
  // Return a primitive signature so high-frequency stream/usage snapshots
  // cannot rerender the entire open dialog unless a visible choice changes.
  const sessionSignature = readSessions(selectPickerSessionSignature)
  const sessions = controller.getSessionsSnapshot()
  const workspaces = readWorkspaces((value: any) => value)
  const page = state.pages.find((candidate) => candidate.id === pageId)
  const emptyWorkspace = page?.layout === null
  const fillingTail = !emptyWorkspace && blankTail !== null
  const target = anchorPaneId ? state.panes[anchorPaneId] : undefined
  const targetTitle = anchorPaneId ? automaticPaneTitle(state, anchorPaneId, sessions) : ''
  const pages = useMemo(() => controller.listNativePages(), [controller])
  const sessionGroups = useMemo(
    () => buildSessionChoiceGroups(sessions, workspaces),
    [sessionSignature, workspaces],
  )
  const projectDirectoryChoices = useMemo(
    () => buildProjectDirectoryChoices(workspaces),
    [workspaces],
  )
  const availableSessionIds = useMemo(
    () => sessionGroups.flatMap((group) => group.sessions.map((session) => session.id)),
    [sessionGroups],
  )
  const [category, setCategory] = useState<NewWindowCategory>('files')
  const [direction, setDirection] = useState<PlacementDirection>('right')

  const [filesRoot, setFilesRoot] = useState(defaultDirectory)
  const [showHidden, setShowHidden] = useState(state.settings.files.showHiddenByDefault)
  const [editorMode, setEditorMode] = useState<'blank' | 'file'>('blank')
  const [editorDirectory, setEditorDirectory] = useState(defaultDirectory)
  const [editorFile, setEditorFile] = useState('')
  const [terminalDirectory, setTerminalDirectory] = useState(defaultDirectory)
  const [sessionMode, setSessionMode] = useState<'existing' | 'new'>(
    availableSessionIds.length > 0 ? 'existing' : 'new',
  )
  const [selectedSessionId, setSelectedSessionId] = useState(availableSessionIds[0] ?? '')
  const [sessionQuery, setSessionQuery] = useState('')
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [newSessionDirectory, setNewSessionDirectory] = useState(defaultDirectory)
  const [selectedProjectWorkspaceId, setSelectedProjectWorkspaceId] = useState<string>()
  const [browserUrl, setBrowserUrl] = useState('')
  const [selectedPanelId, setSelectedPanelId] = useState(pages[0]?.panelId ?? '')
  const [chooserOpen, setChooserOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [browsing, setBrowsing] = useState(false)
  const titleId = 'aws-new-window-title'
  const sessionPickerId = useId()
  const projectPickerLabelId = useId()
  const projectDirectoryListRef = useRef<HTMLDivElement>(null)
  const normalizedSessionQuery = sessionQuery.trim().toLowerCase()
  const selectedProjectChoice = selectedProjectDirectoryChoice(
    projectDirectoryChoices,
    newSessionDirectory,
    home,
    defaultDirectory,
    selectedProjectWorkspaceId,
  )

  useEffect(() => {
    if (selectedSessionId && availableSessionIds.includes(selectedSessionId)) return
    const next = availableSessionIds[0] ?? ''
    if (next !== selectedSessionId) setSelectedSessionId(next)
  }, [availableSessionIds, selectedSessionId])

  useEffect(() => {
    if (availableSessionIds.length === 0 && sessionMode === 'existing') setSessionMode('new')
  }, [availableSessionIds.length, sessionMode])

  useEffect(() => {
    if (category !== 'session' || sessionMode !== 'new' || !selectedProjectChoice) return
    const list = projectDirectoryListRef.current
    if (!list) return
    const option = Array.from(
      list.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((candidate) => candidate.dataset.workspaceId === selectedProjectChoice.workspaceId)
    if (!option) return
    const listRect = list.getBoundingClientRect()
    const optionRect = option.getBoundingClientRect()
    if (optionRect.top < listRect.top) {
      list.scrollTop -= listRect.top - optionRect.top
    } else if (optionRect.bottom > listRect.bottom) {
      list.scrollTop += optionRect.bottom - listRect.bottom
    }
  }, [category, sessionMode, selectedProjectChoice, projectDirectoryChoices])

  const filteredSessionGroups = useMemo(() => {
    if (!normalizedSessionQuery) return sessionGroups
    return sessionGroups.flatMap((group) => {
      const matched = group.sessions.filter((session) =>
        session.title.toLowerCase().includes(normalizedSessionQuery)
        || session.id.toLowerCase().includes(normalizedSessionQuery),
      )
      return matched.length > 0 ? [{ ...group, sessions: matched }] : []
    })
  }, [normalizedSessionQuery, sessionGroups])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (chooserOpen) setChooserOpen(false)
      else if (!submitting) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [chooserOpen, onClose, submitting])

  if (!page) return null

  const resolveDirectory = (raw: string, base = defaultDirectory): string => {
    const resolved = resolveUserPath(raw, home, base)
    if (!resolved) throw new Error('请输入绝对路径、~/ 开头的路径，或相对于默认目录的路径。')
    return resolved
  }

  const checkDirectory = async (path: string): Promise<string> => {
    const info = await workbenchApi.statPath(path)
    if (info.kind !== 'directory') throw new Error(`这不是一个目录：${path}`)
    return info.path
  }

  const pickDirectory = async (apply: (path: string) => void) => {
    if (browsing) return
    setBrowsing(true)
    setError(null)
    try {
      const selected = await controller.pickDirectory()
      if (selected) apply(selected)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBrowsing(false)
    }
  }

  const submit = async () => {
    if (submitting) return
    setError(null)
    if (!page) {
      setError('来源工作区已经不存在，请关闭弹窗后从其他窗口重新新建。')
      return
    }
    let placement: WindowPlacement | undefined
    if (emptyWorkspace) {
      placement = { targetPaneId: null, zone: 'fill' }
    } else if (blankTail) {
      placement = { targetPaneId: null, zone: 'fill', blankTail }
    } else if (direction !== 'auto') {
      if (!anchorPaneId || !target) {
        setError('没有可用的定位窗口。请先点击一个窗口，再打开新建窗口。')
        return
      }
      placement = { targetPaneId: anchorPaneId, zone: direction }
    }

    setSubmitting(true)
    try {
      let spec: NewWindowSpec
      if (category === 'files') {
        const root = await checkDirectory(resolveDirectory(filesRoot))
        spec = { kind: 'files', fileRoot: root, showHidden }
      } else if (category === 'editor') {
        if (editorMode === 'blank') {
          const directory = resolveDirectory(editorDirectory)
          await checkDirectory(directory)
          spec = { kind: 'editor', directory }
        } else {
          const base = resolveUserPath(editorDirectory, home, defaultDirectory) ?? defaultDirectory
          const path = resolveDirectory(editorFile, base)
          const info = await workbenchApi.statPath(path)
          if (info.kind !== 'file') throw new Error(`请选择已有文件，而不是目录：${path}`)
          const kind = localFileKind(path)
          if (kind === 'html') {
            await controller.flushDirtyDocument(path)
            requestHtmlPreviewRefresh(path)
          }
          spec = kind === 'image' || kind === 'document'
            ? { kind, filePath: path, directory: parentDirectory(path) }
            : kind === 'html'
              ? { kind: 'browser', htmlPath: path, directory: parentDirectory(path) }
              : { kind: 'editor', filePath: path, directory: parentDirectory(path) }
        }
      } else if (category === 'terminal') {
        const directory = resolveDirectory(terminalDirectory)
        await checkDirectory(directory)
        spec = { kind: 'terminal', directory }
      } else if (category === 'session') {
        if (sessionMode === 'new') {
          const directory = await checkDirectory(resolveDirectory(newSessionDirectory))
          const workspaceId = selectedProjectChoice?.path === directory
            ? selectedProjectChoice.workspaceId
            : undefined
          const sessionId = await controller.createNativeSession(directory, workspaceId)
          spec = {
            kind: 'session',
            sessionId,
            title: controller.sessionTitle(sessionId),
            directory,
          }
        } else {
          if (!selectedSessionId || !availableSessionIds.includes(selectedSessionId)) {
            throw new Error('请选择一个 Session，或切换到“新建 Session”。')
          }
          const summary = sessions?.byId?.[selectedSessionId]
          spec = {
            kind: 'session',
            sessionId: selectedSessionId,
            title: sessionChoiceTitle(summary, selectedSessionId),
            ...(typeof summary?.cwd === 'string' && summary.cwd.startsWith('/')
              ? { directory: summary.cwd }
              : {}),
          }
        }
      } else if (category === 'browser') {
        if (!browserUrl.trim()) {
          spec = { kind: 'browser' }
        } else {
          const parsed = parseBrowserAddress(browserUrl, window.location.origin)
          if (!parsed.ok) throw new Error(browserAddressMessage(parsed.reason))
          spec = { kind: 'browser', url: parsed.url }
        }
      } else {
        const nativePage = pages.find((candidate) => candidate.panelId === selectedPanelId)
        if (!nativePage) throw new Error('请选择一个 DSH 页面。')
        if (!controller.openNativePageWindow(nativePage.panelId, nativePage.title, placement, pageId)) {
          throw new Error('这个 DSH 页面现在无法打开。')
        }
        onClose()
        return
      }
      dispatch({
        type: 'createWindow',
        spec,
        ...(placement ? { placement } : {}),
        targetPageId: pageId,
      })
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSubmitting(false)
    }
  }

  const selectedSummary = sessions?.byId?.[selectedSessionId]
  const toggleSessionGroup = (key: string) => {
    setExpandedGroups((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  return (
    <>
      <div
        className="aws-dialog-layer"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget && !submitting) onClose()
        }}
      >
        <section
          className="aws-dialog new-window-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <header className="aws-dialog-header">
            <div>
              <h2 id={titleId}>新建窗口</h2>
              <p>
                {emptyWorkspace
                  ? '当前工作区为空，新窗口会占满整个工作区。'
                  : fillingTail
                    ? '新窗口将填入标题栏下方的空白区域。'
                      : target
                        ? direction === 'auto'
                          ? '新窗口将自动选择当前工作区中的合适位置。'
                          : `新窗口将占据“${targetTitle}”的${DIRECTIONS.find((item) => item.id === direction)?.label ?? ''}半边`
                        : '请选择新窗口的设置。'}
              </p>
            </div>
            <button
              className="aws-dialog-close"
              type="button"
              aria-label="关闭新建窗口弹窗"
              onClick={onClose}
              disabled={submitting}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </header>

          <div className="new-window-dialog-body">
            <nav className="new-window-categories" aria-label="窗口类型">
              {CATEGORIES.map(({ id, label, hint, Icon }) => (
                <button
                  key={id}
                  className={`new-window-category ${category === id ? 'is-active' : ''}`}
                  type="button"
                  aria-pressed={category === id}
                  onClick={() => {
                    setCategory(id)
                    setError(null)
                  }}
                  data-testid={`new-window-category-${id}`}
                >
                  <span className="new-window-category-icon" aria-hidden="true">
                    <Icon size={17} strokeWidth={1.65} />
                  </span>
                  <span className="new-window-category-text">
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </span>
                </button>
              ))}
            </nav>

            <div className="new-window-settings">
              <div className="new-window-settings-scroll">
                {category === 'files' && (
                  <section className="aws-form-section" aria-label="文件目录初始设置">
                    <h3>初始设置</h3>
                    <PathRow
                      label="根目录"
                      value={filesRoot}
                      onChange={setFilesRoot}
                      onBrowse={() => void pickDirectory(setFilesRoot)}
                      testId="new-window-files-root"
                    />
                    <p className="aws-form-hint">只影响这个新窗口的浏览范围，不会改变其他窗口或工作区。</p>
                    <label className="aws-check-row">
                      <input
                        type="checkbox"
                        checked={showHidden}
                        onChange={(event) => setShowHidden(event.target.checked)}
                      />
                      <span>显示隐藏文件</span>
                    </label>
                  </section>
                )}

                {category === 'editor' && (
                  <section className="aws-form-section" aria-label="编辑器初始设置">
                    <h3>初始设置</h3>
                    <div className="aws-segmented" role="radiogroup" aria-label="编辑器打开方式">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={editorMode === 'blank'}
                        className={editorMode === 'blank' ? 'is-active' : ''}
                        onClick={() => setEditorMode('blank')}
                      >
                        空白文档
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={editorMode === 'file'}
                        className={editorMode === 'file' ? 'is-active' : ''}
                        onClick={() => setEditorMode('file')}
                      >
                        打开已有文件
                      </button>
                    </div>
                    {editorMode === 'blank' ? (
                      <>
                        <PathRow
                          label="默认目录"
                          value={editorDirectory}
                          onChange={setEditorDirectory}
                          onBrowse={() => void pickDirectory(setEditorDirectory)}
                          testId="new-window-editor-directory"
                        />
                        <p className="aws-form-hint">创建空白文档，并作为这个窗口的目录上下文。</p>
                      </>
                    ) : (
                      <>
                        <PathRow
                          label="文件路径"
                          value={editorFile}
                          onChange={setEditorFile}
                          onBrowse={() => setChooserOpen(true)}
                          browseLabel="浏览文件"
                          placeholder="~/data/config.toml"
                          testId="new-window-editor-file"
                        />
                        <p className="aws-form-hint">
                          文件选择器从 {formatHomePath(editorDirectory || defaultDirectory, home)} 开始。
                        </p>
                      </>
                    )}
                  </section>
                )}

                {category === 'terminal' && (
                  <section className="aws-form-section" aria-label="终端初始设置">
                    <h3>初始设置</h3>
                    <PathRow
                      label="起始目录"
                      value={terminalDirectory}
                      onChange={setTerminalDirectory}
                      onBrowse={() => void pickDirectory(setTerminalDirectory)}
                      testId="new-window-terminal-directory"
                    />
                    <p className="aws-form-hint">新终端从这个目录启动；之后在 shell 中 cd 会实时更新标题。</p>
                  </section>
                )}

                {category === 'session' && (
                  <section className="aws-form-section" aria-label="Session 初始设置">
                    <h3>选择 Session</h3>
                    <div className="aws-segmented" role="radiogroup" aria-label="Session 来源">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={sessionMode === 'existing'}
                        className={sessionMode === 'existing' ? 'is-active' : ''}
                        disabled={availableSessionIds.length === 0}
                        onClick={() => setSessionMode('existing')}
                      >
                        已有 Session
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={sessionMode === 'new'}
                        className={sessionMode === 'new' ? 'is-active' : ''}
                        onClick={() => setSessionMode('new')}
                      >
                        新建 Session
                      </button>
                    </div>
                    {sessionMode === 'existing' ? (
                      <>
                        <label className="aws-search-field">
                          <Search size={14} aria-hidden="true" />
                          <input
                            value={sessionQuery}
                            onChange={(event) => {
                              const value = event.target.value
                              setSessionQuery(value)
                              if (value.trim()) {
                                setExpandedGroups(new Set(sessionGroups.map((group) => group.key)))
                              }
                            }}
                            placeholder="筛选 Session"
                            aria-label="筛选已有 Session"
                          />
                        </label>
                        <div
                          className="aws-session-picker"
                          role="group"
                          aria-label="按工作区排列的已有 Session"
                        >
                          {filteredSessionGroups.length === 0 ? (
                            <p className="aws-session-picker-empty">没有符合条件的 Session。</p>
                          ) : (
                            filteredSessionGroups.map((group, index) => {
                              const expanded = expandedGroups.has(group.key)
                              const listId = `${sessionPickerId}-group-${index}`
                              return (
                                <section
                                  key={group.key}
                                  className={`aws-session-group ${expanded ? 'is-expanded' : ''}`}
                                  data-session-group={group.key}
                                  data-workspace-id={group.workspaceId ?? ''}
                                >
                                  <button
                                    type="button"
                                    className="aws-session-group-toggle"
                                    aria-expanded={expanded}
                                    aria-controls={listId}
                                    title={group.path ?? group.title}
                                    data-testid={`session-group-toggle-${group.key}`}
                                    onClick={() => toggleSessionGroup(group.key)}
                                  >
                                    <ChevronRight
                                      className="aws-session-group-chevron"
                                      size={13}
                                      aria-hidden="true"
                                    />
                                    {expanded ? (
                                      <FolderOpen
                                        className="aws-session-group-folder"
                                        size={15}
                                        strokeWidth={1.65}
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Folder
                                        className="aws-session-group-folder"
                                        size={15}
                                        strokeWidth={1.65}
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="aws-session-group-title">{group.title}</span>
                                    <span className="aws-session-group-count">
                                      {group.sessions.length}
                                    </span>
                                  </button>
                                  {expanded && (
                                    <div
                                      className="aws-session-group-list"
                                      id={listId}
                                      role="listbox"
                                      aria-label={`${group.title} 的 Session`}
                                    >
                                      {group.sessions.map((session) => {
                                        const selected = session.id === selectedSessionId
                                        return (
                                          <button
                                            key={session.id}
                                            className={`aws-session-option ${
                                              selected ? 'is-selected' : ''
                                            }`}
                                            type="button"
                                            role="option"
                                            aria-selected={selected}
                                            title={session.id}
                                            data-session-id={session.id}
                                            onClick={() => setSelectedSessionId(session.id)}
                                          >
                                            <MessageSquareText
                                              size={14}
                                              strokeWidth={1.6}
                                              aria-hidden="true"
                                            />
                                            <span>{session.title}</span>
                                            {selected && (
                                              <span className="aws-session-selected">已选择</span>
                                            )}
                                          </button>
                                        )
                                      })}
                                    </div>
                                  )}
                                </section>
                              )
                            })
                          )}
                        </div>
                        {selectedSummary?.cwd && (
                          <p className="aws-form-hint" title={selectedSummary.cwd}>
                            工作目录 · {formatHomePath(selectedSummary.cwd, home)}
                          </p>
                        )}
                        <p className="aws-form-hint">
                          点击工作区可展开或收起；已经打开的 Session 只会切回并聚焦原窗口，不会重复创建。
                        </p>
                      </>
                    ) : (
                      <>
                        <PathRow
                          label="工作目录"
                          value={newSessionDirectory}
                          onChange={(value) => {
                            setNewSessionDirectory(value)
                            setSelectedProjectWorkspaceId(undefined)
                          }}
                          onBrowse={() => void pickDirectory((value) => {
                            setNewSessionDirectory(value)
                            setSelectedProjectWorkspaceId(undefined)
                          })}
                          testId="new-window-session-directory"
                        />
                        <p className="aws-form-hint">
                          使用 DSH 原生新会话界面；提交第一条消息前不会发送任何内容。
                          该目录没有 DSH Workspace 时会自动注册。
                        </p>
                        <div className="aws-project-directory-picker">
                          <div
                            className="aws-project-directory-label"
                            id={projectPickerLabelId}
                          >
                            从侧边栏项目选择
                          </div>
                          {projectDirectoryChoices.length === 0 ? (
                            <p className="aws-project-directory-empty">
                              侧边栏暂无已有项目，仍可手动输入或使用上方的「选择」。
                            </p>
                          ) : (
                            <div
                              className="aws-project-directory-list"
                              role="listbox"
                              aria-labelledby={projectPickerLabelId}
                              ref={projectDirectoryListRef}
                            >
                              {projectDirectoryChoices.map((choice) => {
                                const selected = choice.workspaceId === selectedProjectChoice?.workspaceId
                                return (
                                  <button
                                    key={choice.workspaceId}
                                    className={`aws-project-directory-option ${
                                      selected ? 'is-selected' : ''
                                    }`}
                                    type="button"
                                    role="option"
                                    aria-selected={selected}
                                    title={choice.path}
                                    data-workspace-id={choice.workspaceId}
                                    data-project-directory={choice.path}
                                    onClick={() => {
                                      setSelectedProjectWorkspaceId(choice.workspaceId)
                                      setNewSessionDirectory(choice.path)
                                      setError(null)
                                    }}
                                  >
                                    <FolderOpen
                                      size={15}
                                      strokeWidth={1.6}
                                      aria-hidden="true"
                                    />
                                    <span className="aws-project-directory-copy">
                                      <span className="aws-project-directory-name">
                                        {choice.title}
                                      </span>
                                      <span className="aws-project-directory-path">
                                        {formatHomePath(choice.path, home)}
                                      </span>
                                    </span>
                                    {selected && (
                                      <span className="aws-session-selected">已选择</span>
                                    )}
                                  </button>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </section>
                )}

                {category === 'browser' && (
                  <section className="aws-form-section" aria-label="浏览器初始设置">
                    <h3>初始设置</h3>
                    <label className="aws-form-row">
                      <span className="aws-form-label">网址</span>
                      <input
                        className="aws-text-input"
                        value={browserUrl}
                        placeholder="https://example.com（可留空打开起始页）"
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        onChange={(event) => setBrowserUrl(event.target.value)}
                        data-testid="new-window-browser-url"
                      />
                    </label>
                    <p className="aws-form-hint">
                      网页运行在 DSH 的临时隔离分区，不使用 Edge 账号或保存的密码。
                      需要时可在窗口工具栏把当前网址交给 Edge，由 Edge 的密码管理器负责登录。
                    </p>
                  </section>
                )}

                {category === 'dsh-page' && (
                  <section className="aws-form-section" aria-label="DSH 页面初始设置">
                    <h3>选择 DSH 页面</h3>
                    {pages.length === 0 ? (
                      <p className="aws-form-hint">当前没有可作为窗口打开的 DSH 页面。</p>
                    ) : (
                      <div className="aws-native-page-picker" role="listbox" aria-label="DSH 页面">
                        {pages.map((choice) => {
                          const selected = selectedPanelId === choice.panelId
                          const alreadyOpen = Object.values(state.apps).some(
                            (app) => app.kind === 'dsh-page' && app.panelId === choice.panelId,
                          )
                          return (
                            <button
                              key={choice.panelId}
                              className={`aws-native-page-option ${selected ? 'is-selected' : ''}`}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              onClick={() => setSelectedPanelId(choice.panelId)}
                            >
                              <PanelsTopLeft size={15} strokeWidth={1.6} aria-hidden="true" />
                              <span>{choice.title}</span>
                              {alreadyOpen && <span className="aws-session-selected">已打开</span>}
                            </button>
                          )
                        })}
                      </div>
                    )}
                    <p className="aws-form-hint">已经打开的页面再次选择时会聚焦原窗口。</p>
                  </section>
                )}
              </div>

              <section className="aws-form-section new-window-placement" aria-label="新窗口位置">
                <h3>新建位置</h3>
                {emptyWorkspace ? (
                  <p className="aws-form-hint">占满当前空白工作区。</p>
                ) : fillingTail ? (
                  <p className="aws-form-hint">
                    填入已收起窗口下方的空白区域，占满该列剩余高度。
                  </p>
                ) : (
                  <>
                    <p className="aws-form-hint">
                      相对 focus 窗口
                      {target ? `：${targetTitle}` : ''}
                    </p>
                    <div className="placement-grid" role="radiogroup" aria-label="新窗口位置">
                      {DIRECTIONS.map(({ id, label, Icon }) => (
                        <button
                          key={id}
                          className={`placement-button placement-${id} ${direction === id ? 'is-active' : ''}`}
                          type="button"
                          role="radio"
                          aria-checked={direction === id}
                          onClick={() => setDirection(id)}
                          data-testid={`new-window-placement-${id}`}
                        >
                          <Icon size={16} strokeWidth={1.7} aria-hidden="true" />
                          <span>{label}</span>
                        </button>
                      ))}
                      <button
                        className={`placement-button placement-center ${
                          direction === 'auto' ? 'is-active' : ''
                        }`}
                        type="button"
                        role="radio"
                        aria-checked={direction === 'auto'}
                        title="根据现有窗格尺寸与比例自动选择位置"
                        onClick={() => setDirection('auto')}
                        data-testid="new-window-placement-auto"
                      >
                        <Sparkles size={13} strokeWidth={1.7} aria-hidden="true" />
                        <span>自适应</span>
                      </button>
                    </div>
                  </>
                )}
                <p className="aws-form-hint placement-note">
                  {emptyWorkspace
                    ? '创建后占满整个工作区并获得 focus。'
                    : fillingTail
                      ? '新窗口填入标题栏下方的空白区域并获得 focus。'
                      : direction === 'auto'
                        ? '根据现有窗格尺寸与比例自动选择位置；新建后新窗口获得 focus。'
                        : '新窗口占所选半边，原窗口缩到另一半；新建后新窗口获得 focus。'}
                </p>
              </section>

              {error && (
                <div className="aws-dialog-error" role="alert" data-testid="new-window-error">
                  {error}
                </div>
              )}
            </div>
          </div>

          <footer className="aws-dialog-footer">
            <button className="aws-secondary-button" type="button" onClick={onClose} disabled={submitting}>
              取消
            </button>
            <button
              className="aws-primary-button"
              type="button"
              onClick={() => void submit()}
              disabled={submitting || browsing || (category === 'dsh-page' && pages.length === 0)}
              data-testid="new-window-submit"
            >
              {submitting && <LoaderCircle size={13} className="spin" aria-hidden="true" />}
              创建窗口
            </button>
          </footer>
        </section>
      </div>

      {chooserOpen && (
        <FileChooserDialog
          home={home}
          initialDirectory={
            resolveUserPath(editorDirectory, home, defaultDirectory) ?? defaultDirectory
          }
          onPick={(path) => {
            setEditorFile(path)
            setEditorDirectory(parentDirectory(path))
            setChooserOpen(false)
          }}
          onClose={() => setChooserOpen(false)}
        />
      )}
    </>
  )
}

function FileChooserDialog({
  home,
  initialDirectory,
  onPick,
  onClose,
}: {
  home: string
  initialDirectory: string
  onPick: (path: string) => void
  onClose: () => void
}) {
  const [current, setCurrent] = useState(initialDirectory)
  const [pathDraft, setPathDraft] = useState(initialDirectory)
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof workbenchApi.listDir>>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestSequence = useRef(0)

  const load = async (input: string, base: string) => {
    const resolved = resolveUserPath(input, home, base)
    if (!resolved) {
      setError('请输入有效的目录路径。')
      return
    }
    const sequence = ++requestSequence.current
    setLoading(true)
    setError(null)
    try {
      const info = await workbenchApi.statPath(resolved)
      if (info.kind !== 'directory') throw new Error('这个路径不是目录。')
      const next = await workbenchApi.listDir(info.path)
      if (sequence !== requestSequence.current) return
      setCurrent(info.path)
      setPathDraft(info.path)
      setEntries(next)
    } catch (caught) {
      if (sequence === requestSequence.current) setError(errorMessage(caught))
    } finally {
      if (sequence === requestSequence.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load(initialDirectory, initialDirectory)
    // The chooser opens for one explicit starting directory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDirectory])

  const goUp = () => void load(parentDirectory(current), current)
  return (
    <div
      className="aws-dialog-layer is-chooser"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="aws-dialog file-chooser-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="选择已有文件"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="aws-dialog-header">
          <div>
            <h2>选择已有文件</h2>
            <p>浏览目录并选择一个文本文件。</p>
          </div>
          <button className="aws-dialog-close" type="button" aria-label="关闭文件选择器" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="file-chooser-path">
          <button className="aws-secondary-button" type="button" onClick={goUp} title="上一级目录">
            <ChevronUp size={14} aria-hidden="true" /> 上一级
          </button>
          <form
            className="file-chooser-form"
            onSubmit={(event) => {
              event.preventDefault()
              void load(pathDraft, current)
            }}
          >
            <input
              className="aws-text-input"
              value={pathDraft}
              spellCheck={false}
              aria-label="当前目录"
              onChange={(event) => setPathDraft(event.target.value)}
            />
            <button className="aws-secondary-button" type="submit">
              前往
            </button>
          </form>
        </div>
        {error && (
          <div className="aws-dialog-error" role="alert">
            {error}
          </div>
        )}
        <div className="file-chooser-list">
          {loading ? (
            <div className="tree-note">
              <LoaderCircle size={13} className="spin" aria-hidden="true" /> 正在读取目录…
            </div>
          ) : entries.length === 0 ? (
            <div className="tree-note">空目录</div>
          ) : (
            entries.filter((entry) => !entry.hidden).map((entry) => {
              const directory = entry.kind === 'directory'
              return (
                <button
                  key={entry.path}
                  className="file-chooser-entry"
                  type="button"
                  onClick={() => {
                    if (directory) void load(entry.path, current)
                    else onPick(entry.path)
                  }}
                >
                  {directory ? (
                    <Folder size={15} strokeWidth={1.6} aria-hidden="true" />
                  ) : (
                    <File size={15} strokeWidth={1.6} aria-hidden="true" />
                  )}
                  <span>{entry.name}</span>
                </button>
              )
            })
          )}
        </div>
        <footer className="aws-dialog-footer">
          <span className="file-chooser-current" title={current}>
            {formatHomePath(current, home)}
          </span>
          <button className="aws-secondary-button" type="button" onClick={onClose}>
            取消
          </button>
        </footer>
      </section>
    </div>
  )
}
