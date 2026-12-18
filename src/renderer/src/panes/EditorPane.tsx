import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, FileText, LoaderCircle, RefreshCw, Save } from 'lucide-react'
import { CodeEditor } from './CodeEditor'
import { useWorkbench } from '../components/WorkbenchContext'
import { isDocumentDirty } from '../state/workbench'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function EditorPane({ appId }: { appId: string; paneId: string }) {
  const { state, dispatch } = useWorkbench()
  const app = state.apps[appId]
  const path = app?.kind === 'editor' ? app.filePath : undefined
  const document = path ? state.documents[path] : undefined
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const savingRef = useRef(false)

  useEffect(() => {
    if (!path || !document || document.status !== 'loading') return
    let cancelled = false
    void (async () => {
      try {
        const result = await window.workbench.workspace.readFile(path)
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
  }, [path])

  const save = async () => {
    if (!path || !document || document.status !== 'ready' || savingRef.current) return
    if (!isDocumentDirty(document)) return
    const contentAtSave = document.content
    savingRef.current = true
    setSaving(true)
    setSaveError(null)
    try {
      await window.workbench.workspace.writeFile(path, contentAtSave)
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
  return (
    <div className="editor-shell" data-testid="editor-shell">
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
      <CodeEditor
        key={document.path}
        path={document.path}
        value={document.content}
        onChange={(content) => dispatch({ type: 'docChange', path: document.path, content })}
        onSave={() => void save()}
      />
    </div>
  )
}
