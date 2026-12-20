import { memo, useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Code2,
  FileText,
  LoaderCircle,
  PencilLine,
  RefreshCw,
  Save,
} from 'lucide-react'
import { CodeEditor } from './CodeEditor'
import { MarkdownView } from '../components/MarkdownView'
import { DefaultAppButton } from '../components/DefaultAppButton'
import { EditorSettingsButton } from '../components/EditorSettingsButton'
import { useWorkbench, useWorkbenchState } from '../components/WorkbenchContext'
import { isDocumentDirty } from '../state/workbench'
import { errorMessage, workbenchApi } from '../../api'
import {
  fileExtension,
  isImagePath,
  isMarkdownPath,
  isReadonlyDocumentPath,
} from '../../../shared/fileKinds'
import type { MarkdownViewMode } from '../../../shared/types'
import { editorTypographyStyle } from '../editorTypography'
import {
  consumePendingHeadingReveal,
  requestHeadingReveal,
  subscribeHeadingReveal,
} from '../../markdown/navigation'

function messageOf(error: unknown): string {
  return errorMessage(error)
}

const TEXT_EXTENSIONS = new Set([
  'md', 'markdown', 'mdx', 'txt', 'text', 'csv', 'tsv', 'json', 'jsonc',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java',
  'c', 'cc', 'cpp', 'h', 'hpp', 'cs', 'swift', 'kt', 'kts', 'php', 'sql',
  'css', 'scss', 'less', 'html', 'htm', 'xml', 'svg', 'vue', 'svelte',
  'yml', 'yaml', 'toml', 'ini', 'conf', 'cfg', 'env', 'sh', 'zsh', 'bash',
  'fish', 'ps1', 'bat', 'cmd', 'log', 'gitignore', 'dockerfile', 'makefile',
])

function isWorkbenchTextPath(path: string): boolean {
  const extension = fileExtension(path)
  return extension === '' || TEXT_EXTENSIONS.has(extension)
}

const MARKDOWN_MODES: Array<{
  id: MarkdownViewMode
  label: string
  title: string
  Icon: typeof PencilLine
}> = [
  {
    id: 'edit',
    label: '编辑',
    title: '行内实时预览：光标处显示 Markdown 标记，其余内容保持最终排版',
    Icon: PencilLine,
  },
  {
    id: 'source',
    label: '源码',
    title: '源码模式：显示并编辑完整 Markdown 原文，不渲染',
    Icon: Code2,
  },
  {
    id: 'read',
    label: '阅读',
    title: '阅读模式：渲染全文，只读',
    Icon: BookOpen,
  },
]

export const EditorPane = memo(function EditorPane({ appId, paneId }: { appId: string; paneId: string }) {
  const { home, dispatch, controller } = useWorkbench()
  const app = useWorkbenchState((state) => state.apps[appId])
  const path = app?.kind === 'editor' ? app.filePath : undefined
  const document = useWorkbenchState((state) => (path ? state.documents[path] : undefined))
  const editorSettings = useWorkbenchState((state) => state.editorSettings)
  const workspaceRoot = useWorkbenchState((state) => state.workspaceRoot)
  // View persistence is write-only while mounted: selection/scroll writes
  // must never rerender the editor shell and its CodeMirror host.
  const paneUi = controller.getSnapshot().state?.paneUi[paneId]
  const markdown = path ? isMarkdownPath(path) : false
  const mode: MarkdownViewMode = markdown
    ? (app?.kind === 'editor' ? app.markdownViewMode ?? 'edit' : 'edit')
    : 'source'
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)
  const [linkError, setLinkError] = useState<string | null>(null)
  const [headingReveal, setHeadingReveal] = useState<{ fragment: string; nonce: number } | null>(null)
  const savingRef = useRef(false)
  const readScrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const docPath = document?.path
  const uiMatchesDocument = docPath !== undefined && paneUi?.editorPath === docPath
  const restoredView = uiMatchesDocument
    && typeof paneUi.editorAnchor === 'number'
    && typeof paneUi.editorHead === 'number'
    ? {
        anchor: paneUi.editorAnchor,
        head: paneUi.editorHead,
        scrollTop: paneUi.editorScrollTop ?? 0,
      }
    : null
  const rememberSelection = useCallback(
    (anchor: number, head: number) => {
      if (!docPath) return
      dispatch({
        type: 'updatePaneUi',
        paneId,
        patch: { editorPath: docPath, editorAnchor: anchor, editorHead: head },
      })
    },
    [dispatch, docPath, paneId],
  )
  const rememberScroll = useCallback(
    (scrollTop: number) => {
      if (!docPath) return
      dispatch({
        type: 'updatePaneUi',
        paneId,
        patch: {
          editorPath: docPath,
          editorScrollTop: Math.max(0, Math.round(scrollTop)),
        },
      })
    },
    [dispatch, docPath, paneId],
  )
  const rememberReadScroll = useCallback(
    (scrollTop: number) => {
      if (!docPath) return
      if (readScrollTimerRef.current) clearTimeout(readScrollTimerRef.current)
      readScrollTimerRef.current = setTimeout(() => {
        dispatch({
          type: 'updatePaneUi',
          paneId,
          patch: {
            editorPath: docPath,
            editorReadScrollTop: Math.max(0, Math.round(scrollTop)),
          },
        })
      }, 160)
    },
    [dispatch, docPath, paneId],
  )
  useEffect(
    () => () => {
      if (readScrollTimerRef.current) clearTimeout(readScrollTimerRef.current)
    },
    [docPath],
  )
  const revealHeading = useCallback((fragment: string) => {
    setHeadingReveal({ fragment, nonce: Date.now() })
  }, [])
  const openLinkedPath = useCallback(
    async (target: string, fragment?: string) => {
      setLinkError(null)
      try {
        const info = await workbenchApi.statPath(target)
        if (info.kind === 'directory') {
          dispatch({
            type: 'createWindow',
            spec: { kind: 'files', fileRoot: info.path, showHidden: false },
            placement: { targetPaneId: paneId, zone: 'right' },
          })
          return
        }
        if (isImagePath(info.path) || isReadonlyDocumentPath(info.path) || isWorkbenchTextPath(info.path)) {
          dispatch({ type: 'openLinkedFile', fromPaneId: paneId, path: info.path })
        } else {
          try {
            await workbenchApi.readFile(info.path)
            dispatch({ type: 'openLinkedFile', fromPaneId: paneId, path: info.path })
          } catch {
            await workbenchApi.openWithDefault(info.path)
            return
          }
        }
        if (fragment) requestHeadingReveal(info.path, fragment)
      } catch (error) {
        setLinkError(`无法打开链接：${messageOf(error)}`)
      }
    },
    [dispatch, paneId],
  )
  const openFragment = useCallback(
    (fragment: string) => {
      if (docPath) requestHeadingReveal(docPath, fragment)
    },
    [docPath],
  )

  useEffect(() => {
    if (!path || !document || document.status !== 'loading') return
    let cancelled = false
    void (async () => {
      try {
        const result = await workbenchApi.readFile(path)
        if (!cancelled) dispatch({ type: 'docLoaded', path, content: result.content })
      } catch (error) {
        if (!cancelled) dispatch({ type: 'docLoadError', path, error: messageOf(error) })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [path, document?.status, document?.error, dispatch])

  useEffect(() => {
    setSaveError(null)
    setOpenError(null)
    setLinkError(null)
  }, [path])

  useEffect(() => {
    setHeadingReveal(null)
  }, [docPath])

  useEffect(() => {
    if (!docPath) {
      setHeadingReveal(null)
      return
    }
    if (document?.status !== 'ready') return
    const pending = consumePendingHeadingReveal(docPath)
    if (pending) revealHeading(pending)
    return subscribeHeadingReveal((reveal) => {
      if (reveal.path === docPath) revealHeading(reveal.fragment)
    })
  }, [docPath, document?.status, revealHeading])

  const save = async () => {
    if (!path || !document || document.status !== 'ready' || savingRef.current) return
    if (!isDocumentDirty(document)) return
    const contentAtSave = document.content
    savingRef.current = true
    setSaving(true)
    setSaveError(null)
    try {
      await workbenchApi.writeFile(path, contentAtSave)
      dispatch({
        type: 'docSaved',
        path,
        savedContent: contentAtSave,
        savedAt: Date.now(),
      })
    } catch (error) {
      setSaveError(messageOf(error))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  if (!path) {
    return (
      <div className="placeholder-panel editor-empty" data-testid="editor-empty">
        <div className="placeholder-icon">
          <FileText size={25} strokeWidth={1.4} />
        </div>
        <h3>文本编辑器</h3>
        <p>从「文件目录」窗格里单击一个文本文件，它就会在这里打开。</p>
        <span className="placeholder-hint">支持 Markdown、纯文本、代码与配置文件</span>
      </div>
    )
  }

  if (!document) {
    return (
      <div className="placeholder-panel">
        <AlertTriangle size={22} />
        <p>这个窗格还没有与文档缓冲区关联。</p>
      </div>
    )
  }

  if (document.status === 'loading') {
    return (
      <div className="placeholder-panel compact" data-testid="editor-loading">
        <LoaderCircle size={21} className="spin" aria-hidden="true" />
        <p>正在读取 {document.name} …</p>
      </div>
    )
  }

  if (document.status === 'error') {
    return (
      <div className="placeholder-panel" data-testid="editor-error">
        <AlertTriangle size={23} color="#ee8c8c" aria-hidden="true" />
        <h3>无法读取这个文件</h3>
        <p className="error-text">{document.error ?? '未知错误'}</p>
        <button
          type="button"
          className="primary-button"
          onClick={() => dispatch({ type: 'docRetry', path: document.path })}
        >
          <RefreshCw size={13} /> 重新读取
        </button>
      </div>
    )
  }

  const dirty = isDocumentDirty(document)
  const setMode = (nextMode: MarkdownViewMode) => {
    if (!app || app.kind !== 'editor' || mode === nextMode) return
    dispatch({ type: 'setMarkdownViewMode', paneId, mode: nextMode })
  }
  return (
    <div
      className={`editor-shell ${markdown ? 'editor-markdown-shell' : ''} ${
        editorSettings.lineNumbers ? '' : 'editor-hide-gutters'
      }`}
      data-testid="editor-shell"
      style={editorTypographyStyle(editorSettings)}
    >
      <div className="editor-toolbar">
        <div className="editor-file-meta">
          <span className="editor-file-name">{document.name}</span>
          <span className="editor-file-path" title={document.path}>
            {document.path}
          </span>
        </div>
        <div
          className={`editor-save-status ${dirty ? 'is-dirty' : 'is-saved'}`}
          data-testid="editor-save-status"
          aria-live="polite"
        >
          <span className="status-dot" aria-hidden="true" />
          {saving ? '保存中…' : dirty ? '未保存更改' : '已保存'}
        </div>
        {markdown && (
          <div
            className="editor-mode-switch"
            role="group"
            aria-label="Markdown 查看模式"
          >
            {MARKDOWN_MODES.map(({ id, label, title, Icon }) => (
              <button
                key={id}
                type="button"
                className={`editor-mode-button ${mode === id ? 'is-active' : ''}`}
                title={title}
                aria-pressed={mode === id}
                data-testid={`markdown-mode-${id}`}
                onClick={() => setMode(id)}
              >
                <Icon size={12} strokeWidth={1.8} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        )}
        <EditorSettingsButton />
        <DefaultAppButton path={path} onError={setOpenError} />
        <button
          type="button"
          className="editor-save-button"
          disabled={!dirty || saving}
          onClick={() => void save()}
          title="保存（⌘/Ctrl+S）"
          data-testid="save-document"
        >
          {saving ? <LoaderCircle size={13} className="spin" /> : <Save size={13} />}
          保存
        </button>
      </div>
      {saveError && (
        <div className="editor-save-error" role="alert">
          <AlertTriangle size={13} aria-hidden="true" /> 保存失败：{saveError}
        </div>
      )}
      {openError && (
        <div className="editor-save-error" role="alert">
          <AlertTriangle size={13} aria-hidden="true" /> 无法用默认应用打开：{openError}
        </div>
      )}
      {linkError && (
        <div className="editor-save-error" role="alert">
          <AlertTriangle size={13} aria-hidden="true" /> {linkError}
        </div>
      )}
      <div className="editor-content">
        <div className="editor-source-layer" hidden={markdown && mode === 'read'}>
          <CodeEditor
            key={document.path}
            path={document.path}
            value={document.content}
            mode={mode}
            settings={editorSettings}
            home={home}
            onChange={(content) => dispatch({ type: 'docChange', path: document.path, content })}
            onSave={() => void save()}
            onOpenPath={openLinkedPath}
            onOpenFragment={openFragment}
            onLinkError={setLinkError}
            workspaceRoot={workspaceRoot}
            revealRequest={headingReveal}
            initialView={restoredView}
            onSelectionChange={rememberSelection}
            onScrollChange={rememberScroll}
          />
        </div>
        {markdown && mode === 'read' && (
          <MarkdownView
            content={document.content}
            documentPath={document.path}
            home={home}
            workspaceRoot={workspaceRoot}
            onOpenPath={openLinkedPath}
            onOpenFragment={openFragment}
            onLinkError={setLinkError}
            revealRequest={headingReveal}
            initialScrollTop={uiMatchesDocument ? paneUi.editorReadScrollTop : undefined}
            onScrollChange={rememberReadScroll}
          />
        )}
      </div>
    </div>
  )
})
