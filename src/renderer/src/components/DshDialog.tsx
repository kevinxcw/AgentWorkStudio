import { useEffect, useRef, useState } from 'react'
import { Link2, LoaderCircle, Play, Search, Square, TriangleAlert, X } from 'lucide-react'
import type { DshProbeResult } from '../../../shared/types'
import { isLoopbackDshUrl } from '../panes/dshEmbed'
import { useWorkbench, type DshConnectionPhase } from './WorkbenchContext'

type Busy = 'saving' | 'detecting' | 'starting' | 'stopping' | null
type Notice = { tone: 'info' | 'success' | 'error'; text: string }

const PHASE_LABEL: Record<DshConnectionPhase, string> = {
  idle: '尚未连接 DSH',
  checking: '正在检测 DSH 连接',
  starting: '正在启动本机 DSH Web',
  connected: '已连接 DSH Web',
  'needs-auth': 'DSH Web 可达，但需要登录',
  offline: '当前 DSH 地址无法连接',
  error: 'DSH Web 启动失败',
}

function displayUrl(value: string): string {
  try {
    const url = new URL(value)
    return `${url.protocol}//${url.host}${url.pathname}`
  } catch {
    return value.split('?')[0]
  }
}

function probeLabel(result: DshProbeResult): string {
  switch (result.kind) {
    case 'ready':
      return '可用'
    case 'needs-auth':
      return '需要登录'
    case 'unavailable':
      return '未发现服务'
    default:
      return '不是 DSH Web'
  }
}

export function DshDialog({ onClose }: { onClose: () => void }) {
  const { state, dispatch, dshUrl, dshConnection } = useWorkbench()
  const [value, setValue] = useState(dshUrl ?? '')
  const [validationError, setValidationError] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [detections, setDetections] = useState<DshProbeResult[] | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const dirtyRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    inputRef.current?.focus()
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!dirtyRef.current) setValue(dshUrl ?? '')
  }, [dshUrl])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
  const managedRunning =
    dshConnection.source === 'managed' &&
    (dshConnection.phase === 'connected' || dshConnection.phase === 'starting')
  const pending = busy !== null
  const envManaged = dshConnection.source === 'env'

  const sourceLabel =
    dshConnection.source === 'managed'
      ? '由工作台启动'
      : dshConnection.source === 'env'
        ? '来自 WORKBENCH_DSH_URL'
        : dshConnection.source === 'manual'
          ? '来自已保存地址'
          : null

  const detect = async () => {
    if (pending || dshConnection.phase === 'starting') return
    const typed = value.trim()
    if (typed && !isLoopbackDshUrl(typed)) {
      setValidationError('只允许本机 DSH Web 地址（127.0.0.1、localhost 或 ::1）。')
      return
    }
    setValidationError(null)
    setNotice(null)
    setDetections(null)
    setBusy('detecting')
    try {
      const results = await window.workbench.dsh.detect(typed || state.dsh.url)
      if (!mountedRef.current) return
      setDetections(results)
      const ready = results.find((result) => result.kind === 'ready')
      if (ready) {
        if (dshUrl === ready.url && dshConnection.phase === 'connected') {
          setNotice({ tone: 'success', text: '检测到当前 DSH Web 可用，连接正常。' })
          return
        }
        if (dshConnection.source === 'managed' || state.dsh.source === 'managed') {
          await window.workbench.dsh.stop()
          if (!mountedRef.current) return
        }
        dispatch({ type: 'setDshUrl', url: ready.url, source: 'manual' })
        onClose()
        return
      }
      const hasAuthCandidate = results.some((result) => result.kind === 'needs-auth')
      const summary = results
        .map((result) => `${displayUrl(result.url)}（${probeLabel(result)}）`)
        .join('；')
      setNotice({
        tone: hasAuthCandidate ? 'info' : 'error',
        text: `没有检测到可直接使用的 DSH Web。${summary ? `${summary}。` : ''}可以点击“启动 DSH Web”，由工作台启动一个本机实例。`,
      })
    } catch (error) {
      if (mountedRef.current) setNotice({ tone: 'error', text: `自动检测失败：${messageOf(error)}` })
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const startManaged = async () => {
    if (pending || dshConnection.phase === 'starting') return
    setValidationError(null)
    setNotice(null)
    setBusy('starting')
    try {
      const result = await window.workbench.dsh.start()
      if (!mountedRef.current) return
      if (result.state === 'running') {
        dirtyRef.current = false
        onClose()
      } else {
        setNotice({ tone: 'error', text: result.message ?? 'DSH Web 启动失败。' })
      }
    } catch (error) {
      if (mountedRef.current) setNotice({ tone: 'error', text: `启动 DSH Web 失败：${messageOf(error)}` })
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const stopManaged = async () => {
    if (pending) return
    setNotice(null)
    setBusy('stopping')
    try {
      await window.workbench.dsh.stop()
      if (!mountedRef.current) return
      dirtyRef.current = false
      setValue('')
      setNotice({ tone: 'info', text: '已停止由工作台启动的 DSH Web。' })
    } catch (error) {
      if (mountedRef.current) setNotice({ tone: 'error', text: `停止 DSH Web 失败：${messageOf(error)}` })
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const submit = async () => {
    if (pending) return
    const trimmed = value.trim()
    if (trimmed && !isLoopbackDshUrl(trimmed)) {
      setValidationError('只允许本机 DSH Web 地址（127.0.0.1、localhost 或 ::1）。')
      return
    }
    // Saving the unchanged URL of our live managed child should keep owning it.
    if (
      trimmed &&
      trimmed === dshUrl &&
      state.dsh.source === 'managed' &&
      dshConnection.phase === 'connected'
    ) {
      onClose()
      return
    }
    setBusy('saving')
    setValidationError(null)
    try {
      if (dshConnection.source === 'managed' || state.dsh.source === 'managed') {
        await window.workbench.dsh.stop()
        if (!mountedRef.current) return
      }
      dispatch({ type: 'setDshUrl', url: trimmed || null, source: trimmed ? 'manual' : null })
      onClose()
    } catch (error) {
      if (mountedRef.current) setNotice({ tone: 'error', text: `保存连接失败：${messageOf(error)}` })
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="modal dsh-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dsh-dialog-title"
        data-testid="dsh-dialog"
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <span className="modal-icon">
              <Link2 size={18} />
            </span>
            <div>
              <h2 id="dsh-dialog-title">工作台设置</h2>
              <p>连接作为唯一状态来源的 DSH Host，编辑连接与启动方式。</p>
            </div>
          </div>
          <button className="icon-button" type="button" aria-label="关闭" title="关闭" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          <div
            className={`dsh-connection-state is-${dshConnection.phase}`}
            data-testid="dsh-connection-state"
            data-phase={dshConnection.phase}
            role="status"
          >
            <span className="dsh-state-dot" aria-hidden="true" />
            <div className="dsh-state-copy">
              <strong>
                {PHASE_LABEL[dshConnection.phase]}
                {sourceLabel && <span className="dsh-state-source"> · {sourceLabel}</span>}
              </strong>
              {dshConnection.message && <p>{dshConnection.message}</p>}
            </div>
          </div>

          <label htmlFor="dsh-url-input" className="field-label">
            DSH Web 地址或登录链接
          </label>
          <input
            ref={inputRef}
            id="dsh-url-input"
            className="text-input"
            type="text"
            spellCheck={false}
            autoComplete="off"
            placeholder="http://127.0.0.1:8080/?token=…"
            value={value}
            onChange={(event) => {
              dirtyRef.current = true
              setValue(event.target.value)
              setValidationError(null)
              setNotice(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit()
            }}
            data-testid="dsh-url-input"
          />
          {validationError && (
            <p className="field-error" role="alert">
              {validationError}
            </p>
          )}

          <div className="dsh-dialog-tools">
            <button
              type="button"
              className="ghost-button"
              onClick={() => void detect()}
              disabled={pending || dshConnection.phase === 'starting'}
              data-testid="dsh-detect-button"
            >
              {busy === 'detecting' ? (
                <LoaderCircle size={13} className="spin" aria-hidden="true" />
              ) : (
                <Search size={13} aria-hidden="true" />
              )}
              {busy === 'detecting' ? '检测中…' : '自动检测本机 DSH'}
            </button>
            {managedRunning ? (
              <button
                type="button"
                className="ghost-button"
                onClick={() => void stopManaged()}
                disabled={pending}
                data-testid="dsh-stop-button"
              >
                {busy === 'stopping' ? (
                  <LoaderCircle size={13} className="spin" aria-hidden="true" />
                ) : (
                  <Square size={12} aria-hidden="true" />
                )}
                {busy === 'stopping' ? '停止中…' : '停止由工作台启动的 DSH'}
              </button>
            ) : !envManaged ? (
              <button
                type="button"
                className="ghost-button"
                onClick={() => void startManaged()}
                disabled={pending || dshConnection.phase === 'starting'}
                data-testid="dsh-start-button"
              >
                {busy === 'starting' ? (
                  <LoaderCircle size={13} className="spin" aria-hidden="true" />
                ) : (
                  <Play size={12} aria-hidden="true" />
                )}
                {busy === 'starting' ? '启动中…' : '启动 DSH Web'}
              </button>
            ) : null}
          </div>

          {notice && (
            <p
              className={`dsh-dialog-notice is-${notice.tone}`}
              role={notice.tone === 'error' ? 'alert' : 'status'}
              data-testid="dsh-dialog-notice"
              data-tone={notice.tone}
            >
              {notice.tone === 'error' && <TriangleAlert size={13} aria-hidden="true" />}
              <span>{notice.text}</span>
            </p>
          )}

          {detections && detections.length > 0 && (
            <ul className="dsh-detection-list" aria-label="自动检测结果" data-testid="dsh-detection-results">
              {detections.map((result) => (
                <li key={result.url} data-probe-kind={result.kind}>
                  <span className="dsh-probe-url">{displayUrl(result.url)}</span>
                  <span className={`dsh-probe-kind is-${result.kind}`}>{probeLabel(result)}</span>
                </li>
              ))}
            </ul>
          )}

          <p className="field-help">
            “自动检测”会检查当前地址、本机 DSH Web 默认端口 3080 以及 DSH_WEB_URL。没有可用连接时，可以点“启动
            DSH Web”，由工作台用已安装的 dsh 命令启动一个独立的本机实例并自动填入登录链接。要让会话、插件和设置在
            DSH Desktop 之间实时共享，需要连接与它相同的 Host（第二个已认证客户端）；Desktop 的私有凭据不会被读取。
          </p>

          <label className="dsh-autostart-toggle">
            <input
              type="checkbox"
              checked={state.dsh.autoStart !== false}
              onChange={(event) => dispatch({ type: 'setDshAutoStart', enabled: event.target.checked })}
              data-testid="dsh-autostart-toggle"
            />
            <span>
              <strong>启动工作台时自动准备 DSH</strong>
              <small>没有可复用的连接时自动启动由工作台管理的 DSH Web；它会在工作台退出时停止。</small>
            </span>
          </label>

          <p className="field-help subtle">
            也可以在“设置 → 远程连接”复制登录链接并粘贴到上方。带 token
            的链接只保存在本机工作台状态中，不会写入项目文档。环境变量 <code>WORKBENCH_DSH_URL</code>{' '}
            或 <code>WORKBENCH_DSH_BIN</code> 分别覆盖默认地址与 dsh 可执行文件。
          </p>
        </div>

        <div className="modal-actions">
          <button type="button" className="ghost-button" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => void submit()}
            disabled={pending}
            data-testid="dsh-url-save"
          >
            {busy === 'saving' ? '保存中…' : value.trim() ? '保存并连接' : '断开连接'}
          </button>
        </div>
      </div>
    </div>
  )
}
