import { Cable, LoaderCircle } from 'lucide-react'
import { useWorkbench } from '../components/WorkbenchContext'

export function DshConnectPlaceholder({ detail }: { detail?: string }) {
  const { openDshDialog, dshConnection } = useWorkbench()
  const starting = dshConnection.phase === 'starting'
  const checking = dshConnection.phase === 'checking'
  const error = dshConnection.phase === 'error'
  const heading = starting
    ? '正在启动本机 DSH Web'
    : checking
      ? '正在检测 DSH 连接'
      : error
        ? 'DSH Web 没有启动成功'
        : '连接 DeepSeek Harness'
  return (
    <div className="placeholder-panel dsh-placeholder" data-testid="dsh-connect-placeholder">
      <div className="placeholder-icon">
        {starting || checking ? (
          <LoaderCircle size={24} strokeWidth={1.5} className="spin" aria-hidden="true" />
        ) : (
          <Cable size={24} strokeWidth={1.5} />
        )}
      </div>
      <h3>{heading}</h3>
      <p>
        {error
          ? (dshConnection.message ?? '请打开连接设置查看原因，或手动填写 DSH Web 地址。')
          : starting || checking
            ? (dshConnection.message ?? '正在准备 DSH 页面，就绪后会自动显示在这里。')
            : (detail ?? '连接一个正在运行的 DSH Web 地址后，这里会直接显示 DSH 现有的页面。')}
      </p>
      <button type="button" className="primary-button" onClick={openDshDialog}>
        {error ? '查看连接设置' : '连接 DSH'}
      </button>
    </div>
  )
}
