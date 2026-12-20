import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  History,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import {
  browserCredentialOrigin,
  type BrowserCredentialSummary,
  type BrowserHistoryEntry,
} from '../../../shared/browserData'
import { errorMessage, workbenchApi } from '../../api'

export type BrowserDataTab = 'history' | 'passwords'

interface BrowserDataDialogProps {
  currentUrl: string
  initialTab: BrowserDataTab
  onClose: () => void
  onNavigate: (url: string) => void
  onFillCredential: (entry: BrowserCredentialSummary) => Promise<void>
}

function timeText(value: number): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

/**
 * Workbench-owned history and encrypted password vault. Password list rows
 * never include secrets; revealing, editing and filling are explicit actions.
 */
export function BrowserDataDialog({
  currentUrl,
  initialTab,
  onClose,
  onNavigate,
  onFillCredential,
}: BrowserDataDialogProps) {
  const [tab, setTab] = useState<BrowserDataTab>(initialTab)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const [historyEntries, setHistoryEntries] = useState<BrowserHistoryEntry[] | null>(null)
  const [historyQuery, setHistoryQuery] = useState('')

  const [passwords, setPasswords] = useState<BrowserCredentialSummary[] | null>(null)
  const [revealed, setRevealed] = useState<Record<string, string>>({})
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | undefined>()
  const [formOrigin, setFormOrigin] = useState('')
  const [formUsername, setFormUsername] = useState('')
  const [formPassword, setFormPassword] = useState('')

  const currentOrigin = currentUrl ? browserCredentialOrigin(currentUrl) : null

  const loadHistory = useCallback(async (query = historyQuery): Promise<void> => {
    setBusy('history')
    setError(null)
    try {
      setHistoryEntries(await workbenchApi.browserHistory(query))
    } catch (problem) {
      setError(errorMessage(problem))
    } finally {
      setBusy(null)
    }
  }, [historyQuery])

  const loadPasswords = useCallback(async (): Promise<void> => {
    setBusy('passwords')
    setError(null)
    try {
      setPasswords(await workbenchApi.browserPasswords())
    } catch (problem) {
      setError(errorMessage(problem))
    } finally {
      setBusy(null)
    }
  }, [])

  useEffect(() => {
    if (tab === 'history') void loadHistory()
    else void loadPasswords()
  }, [loadHistory, loadPasswords, tab])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const openTab = (next: BrowserDataTab): void => {
    setTab(next)
    setError(null)
    setNotice(null)
  }

  const run = async (label: string, action: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(label)
    setError(null)
    setNotice(null)
    try {
      await action()
    } catch (problem) {
      setError(errorMessage(problem))
    } finally {
      setBusy(null)
    }
  }

  const closeForm = (): void => {
    setFormOpen(false)
    setEditingId(undefined)
    setFormPassword('')
  }

  const openNewForm = (): void => {
    setEditingId(undefined)
    setFormOrigin(currentOrigin ?? '')
    setFormUsername('')
    setFormPassword('')
    setFormOpen(true)
  }

  const startEdit = (entry: BrowserCredentialSummary): void => {
    void run('password-edit', async () => {
      const secret = await workbenchApi.browserPasswordReveal(entry.id)
      if (!secret) throw new Error('找不到这条密码记录。')
      setEditingId(entry.id)
      setFormOrigin(secret.origin)
      setFormUsername(secret.username)
      setFormPassword(secret.password)
      setFormOpen(true)
    })
  }

  const saveForm = (event: FormEvent): void => {
    event.preventDefault()
    void run('password-save', async () => {
      const origin = browserCredentialOrigin(formOrigin)
      if (!origin) {
        throw new Error('请填写 HTTPS 或 localhost HTTP 的网站来源，例如 https://example.com。')
      }
      if (!formPassword) throw new Error('密码不能为空。')
      await workbenchApi.browserPasswordSave({
        ...(editingId ? { id: editingId } : {}),
        origin,
        username: formUsername,
        password: formPassword,
      })
      closeForm()
      setNotice('登录信息已加密保存。')
      await loadPasswords()
    })
  }

  const deletePassword = (entry: BrowserCredentialSummary): void => {
    if (!window.confirm(`删除 ${entry.origin} 的登录信息（${entry.username || '无用户名'}）？`)) return
    void run('password-delete', async () => {
      await workbenchApi.browserPasswordDelete(entry.id)
      setRevealed((previous) => {
        const next = { ...previous }
        delete next[entry.id]
        return next
      })
      setNotice('已删除登录信息。')
      await loadPasswords()
    })
  }

  const toggleReveal = (id: string): void => {
    if (revealed[id] !== undefined) {
      setRevealed((previous) => {
        const next = { ...previous }
        delete next[id]
        return next
      })
      return
    }
    void run('password-reveal', async () => {
      const secret = await workbenchApi.browserPasswordReveal(id)
      if (!secret) throw new Error('找不到这条密码记录。')
      setRevealed((previous) => ({ ...previous, [id]: secret.password }))
    })
  }

  const fillPassword = (entry: BrowserCredentialSummary): void => {
    void run('password-fill', async () => {
      await onFillCredential(entry)
      setNotice(`已把 ${entry.username || '保存的登录'} 的登录信息填入当前页面；请确认后自己点击登录。`)
    })
  }

  const deleteHistory = (entry: BrowserHistoryEntry): void => {
    void run('history-delete', async () => {
      await workbenchApi.browserHistoryDelete(entry.id)
      await loadHistory()
    })
  }

  const clearHistory = (): void => {
    if (!window.confirm('清空全部本地浏览历史？这不会删除保存的登录信息。')) return
    void run('history-clear', async () => {
      await workbenchApi.browserHistoryClear()
      setNotice('浏览历史已清空。')
      await loadHistory()
    })
  }

  return (
    <div className="browser-data-layer" role="presentation" onMouseDown={onClose}>
      <section
        className="browser-data-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="浏览历史与本地密码"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="browser-data-head">
          <div className="browser-data-tabs" role="tablist" aria-label="浏览器数据类别">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'history'}
              className={`browser-data-tab${tab === 'history' ? ' is-active' : ''}`}
              onClick={() => openTab('history')}
            >
              <History size={14} aria-hidden="true" /> 历史记录
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'passwords'}
              className={`browser-data-tab${tab === 'passwords' ? ' is-active' : ''}`}
              onClick={() => openTab('passwords')}
            >
              <KeyRound size={14} aria-hidden="true" /> 密码
            </button>
          </div>
          <button type="button" className="browser-data-close" aria-label="关闭" title="关闭" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        {error && (
          <div className="browser-data-banner is-error" role="alert">
            <AlertTriangle size={13} aria-hidden="true" /> {error}
          </div>
        )}
        {notice && (
          <div className="browser-data-banner is-notice" role="status">
            <Check size={13} aria-hidden="true" /> {notice}
          </div>
        )}

        <div className="browser-data-body">
          {tab === 'history' && (
            <div className="browser-data-panel" role="tabpanel" aria-label="历史记录">
              <div className="browser-data-actions">
                <form
                  className="browser-data-search"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void loadHistory(historyQuery)
                  }}
                >
                  <Search size={13} aria-hidden="true" />
                  <input
                    aria-label="搜索历史记录"
                    placeholder="按标题或网址搜索"
                    value={historyQuery}
                    onChange={(event) => setHistoryQuery(event.target.value)}
                  />
                  <button type="submit">搜索</button>
                </form>
                <button
                  type="button"
                  className="browser-data-danger"
                  onClick={clearHistory}
                  disabled={Boolean(busy) || !historyEntries?.length}
                >
                  <Trash2 size={13} aria-hidden="true" /> 清空历史
                </button>
              </div>
              <p className="browser-helper">
                只记录这个工作台里的浏览器访问过的顶层 HTTP(S) 页面和标题；不记录 Cookie、表单内容或密码。
                历史只保存在本机，跨 DSH 重启保留；点击历史项只重新打开网址，不恢复登录状态。
              </p>
              {historyEntries === null ? (
                <div className="browser-data-empty"><LoaderCircle size={16} className="spin" aria-hidden="true" /> 正在读取历史…</div>
              ) : historyEntries.length === 0 ? (
                <div className="browser-data-empty">还没有浏览历史。</div>
              ) : (
                <ul className="browser-history-list">
                  {historyEntries.map((entry) => (
                    <li key={entry.id} className="browser-history-row">
                      <button
                        type="button"
                        className="browser-history-main"
                        title={entry.url}
                        onClick={() => {
                          onNavigate(entry.url)
                          onClose()
                        }}
                      >
                        <strong>{entry.title || new URL(entry.url).hostname}</strong>
                        <span>{entry.url}</span>
                        <time>{timeText(entry.visitedAt)}</time>
                      </button>
                      <button
                        type="button"
                        className="browser-icon-action"
                        aria-label="删除这条历史记录"
                        title="删除"
                        onClick={() => deleteHistory(entry)}
                        disabled={Boolean(busy)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'passwords' && (
            <div className="browser-data-panel" role="tabpanel" aria-label="密码">
              <div className="browser-data-actions">
                <button type="button" className="browser-data-primary" onClick={openNewForm} disabled={Boolean(busy)}>
                  <Plus size={13} aria-hidden="true" /> 新增登录
                </button>
                <span className="browser-data-spacer" />
                <span className="browser-helper-inline">
                  当前网站：{currentOrigin ?? '不适用（仅 HTTPS 或 localhost）'}
                </span>
              </div>
              <p className="browser-helper">
                密码用本机系统密钥保护后加密保存，只保存在这台电脑。这里只显示站点与用户名；查看或编辑需逐条操作。
                「填入」只匹配当前顶层页面完全相同的 HTTPS（或 localhost）来源，不自动提交登录。
              </p>
              {formOpen && (
                <form className="browser-password-form" onSubmit={saveForm}>
                  <strong>{editingId ? '编辑登录信息' : '新增登录信息'}</strong>
                  <label>
                    网站来源
                    <input
                      value={formOrigin}
                      onChange={(event) => setFormOrigin(event.target.value)}
                      placeholder="https://example.com"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                    />
                  </label>
                  <label>
                    用户名
                    <input value={formUsername} onChange={(event) => setFormUsername(event.target.value)} autoCapitalize="off" autoCorrect="off" />
                  </label>
                  <label>
                    密码
                    <input type="password" value={formPassword} onChange={(event) => setFormPassword(event.target.value)} autoComplete="new-password" />
                  </label>
                  <div className="browser-form-actions">
                    <button type="submit" className="browser-data-primary" disabled={Boolean(busy)}>保存</button>
                    <button type="button" onClick={closeForm} disabled={Boolean(busy)}>取消</button>
                  </div>
                </form>
              )}
              {passwords === null ? (
                <div className="browser-data-empty"><LoaderCircle size={16} className="spin" aria-hidden="true" /> 正在读取密码库…</div>
              ) : passwords.length === 0 ? (
                <div className="browser-data-empty">还没有保存的登录信息。</div>
              ) : (
                <ul className="browser-password-list">
                  {passwords.map((entry) => {
                    const matches = Boolean(currentOrigin && entry.origin === currentOrigin)
                    return (
                      <li key={entry.id} className="browser-password-row">
                        <div className="browser-password-main">
                          <strong>{entry.origin}</strong>
                          <span>{entry.username || '（无用户名）'}</span>
                          {revealed[entry.id] !== undefined && <code>{revealed[entry.id]}</code>}
                          <time>更新于 {timeText(entry.updatedAt)}</time>
                        </div>
                        <div className="browser-password-actions">
                          <button type="button" onClick={() => toggleReveal(entry.id)} disabled={Boolean(busy)} aria-label={revealed[entry.id] === undefined ? '显示密码' : '隐藏密码'}>
                            {revealed[entry.id] === undefined ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />}
                          </button>
                          <button type="button" onClick={() => startEdit(entry)} disabled={Boolean(busy)} aria-label="编辑登录信息" title="编辑">
                            <Pencil size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="browser-fill-button"
                            disabled={Boolean(busy) || !matches}
                            title={matches ? '填入当前页面' : '当前顶层页面与这条记录的来源不一致'}
                            onClick={() => fillPassword(entry)}
                          >
                            填入
                          </button>
                          <button type="button" onClick={() => deletePassword(entry)} disabled={Boolean(busy)} aria-label="删除登录信息" title="删除">
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
