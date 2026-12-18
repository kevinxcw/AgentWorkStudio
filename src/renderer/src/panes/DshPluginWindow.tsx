import { useMemo, useState } from 'react'
import { AlertTriangle, Blocks, LoaderCircle, Plug, RefreshCw } from 'lucide-react'
import { useWorkbench } from '../components/WorkbenchContext'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * A live plugin bundle page backed by the DSH Host. Enabling/disabling calls
 * DSH's own plugin manager over the same authenticated RPC session as DSH
 * clients, then re-reads the shared catalog so every surface reflects it.
 */
export function DshPluginWindow({ name }: { name: string }) {
  const { catalog, dshUrl, refreshCatalog, catalogLoading } = useWorkbench()
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const bundle = useMemo(
    () => catalog?.bundles.find((candidate) => candidate.name === name),
    [catalog, name],
  )
  const rows = useMemo(() => {
    if (!catalog || !bundle) return []
    const ids = new Set(bundle.pluginIds)
    return catalog.plugins.filter(
      (plugin) =>
        ids.has(plugin.entryId) ||
        plugin.moduleName === bundle.name ||
        plugin.moduleName.startsWith(`${bundle.name}/`),
    )
  }, [catalog, bundle])

  const toggleBundle = async (enabled: boolean) => {
    if (!dshUrl || !bundle) return
    setPending('bundle')
    setError(null)
    try {
      await window.workbench.dsh.setBundleEnabled(dshUrl, bundle.name, enabled)
      refreshCatalog()
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setPending(null)
    }
  }

  const toggleRow = async (entryId: string, enabled: boolean) => {
    if (!dshUrl) return
    setPending(entryId)
    setError(null)
    try {
      await window.workbench.dsh.setPluginEnabled(dshUrl, entryId, enabled)
      refreshCatalog()
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setPending(null)
    }
  }

  if (!bundle) {
    return (
      <section className="dsh-info-window" data-testid="dsh-plugin-window" data-plugin-name={name}>
        <div className="info-window-empty">
          {catalogLoading ? <LoaderCircle size={18} className="spin" /> : <AlertTriangle size={20} />}
          <p>{catalogLoading ? '正在读取 DSH 插件状态…' : `当前 DSH Host 没有插件包 ${name}。`}</p>
        </div>
      </section>
    )
  }

  return (
    <section className="dsh-info-window" data-testid="dsh-plugin-window" data-plugin-name={bundle.name}>
      <header className="info-window-hero">
        <div className="info-window-icon">
          <Plug size={23} strokeWidth={1.5} />
        </div>
        <div className="info-window-copy">
          <span className="info-window-eyebrow">DSH 插件</span>
          <h1>{bundle.title}</h1>
          <code>{bundle.name}</code>
          <p>{bundle.description || '这个插件包没有提供说明文档。'}</p>
        </div>
        <div className="info-window-actions">
          <button
            type="button"
            className="ghost-button"
            onClick={refreshCatalog}
            disabled={catalogLoading}
            title="从 DSH Host 重新读取插件状态"
          >
            <RefreshCw size={13} className={catalogLoading ? 'spin' : ''} /> 同步状态
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={bundle.enabled}
            className={`plugin-enable-button ${bundle.enabled ? 'is-enabled' : ''}`}
            data-testid="plugin-bundle-toggle"
            disabled={pending === 'bundle' || Boolean(bundle.readOnlyReason)}
            title={bundle.readOnlyReason ? `DSH 不允许在这里修改：${bundle.readOnlyReason}` : undefined}
            onClick={() => void toggleBundle(!bundle.enabled)}
          >
            {pending === 'bundle' ? <LoaderCircle size={13} className="spin" /> : <Blocks size={13} />}
            {bundle.enabled ? '已激活' : '已停用'}
          </button>
        </div>
      </header>

      <div className="info-window-badges">
        <span className={`status-pill ${bundle.enabled ? 'is-good' : 'is-muted'}`}>
          {bundle.enabled ? '组合包已启用' : '组合包未启用'}
        </span>
        {bundle.installed && <span className="status-pill">已安装</span>}
        {bundle.official && <span className="status-pill">官方提供</span>}
        <span className="status-pill">来源：{bundle.availability}</span>
        {bundle.readOnlyReason && <span className="status-pill">只读：{bundle.readOnlyReason}</span>}
      </div>

      {error && (
        <div className="info-window-error" role="alert" data-testid="plugin-window-error">
          <AlertTriangle size={15} aria-hidden="true" /> {error}
        </div>
      )}

      <div className="plugin-rows-heading">
        <div>
          <h2>插件条目</h2>
          <p>下面显示这个组合包在当前 DSH Host 中的真实启用和运行状态。</p>
        </div>
        <span className="sidebar-count">{rows.filter((row) => row.active).length} 个运行中</span>
      </div>

      {rows.length === 0 ? (
        <p className="sidebar-note">这个组合包直接由 Host 合成，没有单独列出的客户端条目。</p>
      ) : (
        <div className="plugin-row-list">
          {rows.map((row) => (
            <article key={row.entryId} className="plugin-row" data-testid={`plugin-row-${row.entryId}`}>
              <span
                className={`item-state ${row.active ? 'is-enabled' : row.enabled ? 'is-pending' : ''}`}
                aria-hidden="true"
              />
              <div className="plugin-row-copy">
                <strong>{row.title}</strong>
                <code>{row.moduleName || row.entryId}</code>
                {row.description && <p>{row.description}</p>}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={row.enabled}
                aria-label={`${row.enabled ? '停用' : '启用'} ${row.title}`}
                className={`plugin-row-toggle ${row.enabled ? 'is-enabled' : ''}`}
                disabled={pending === row.entryId || Boolean(row.readOnlyReason) || Boolean(bundle.readOnlyReason)}
                title={row.readOnlyReason ?? (row.enabled ? '停用这个插件条目' : '启用这个插件条目')}
                onClick={() => void toggleRow(row.entryId, !row.enabled)}
              >
                {pending === row.entryId ? <LoaderCircle size={12} className="spin" /> : null}
                {row.enabled ? '已启用' : '已停用'}
              </button>
              {row.readOnlyReason && <span className="plugin-row-readonly">{row.readOnlyReason}</span>}
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
