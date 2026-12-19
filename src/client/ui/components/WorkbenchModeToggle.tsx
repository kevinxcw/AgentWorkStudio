import { useSyncExternalStore } from 'react'
import { LoaderCircle, PanelsTopLeft } from 'lucide-react'
import type { WorkbenchController } from '../../workbenchController'

export function WorkbenchModeToggle({
  controller,
  wide = true,
}: {
  controller: WorkbenchController
  wide?: boolean
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const enabled = snapshot.state?.modeEnabled === true
  const unavailable = snapshot.booting || snapshot.state === null
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label="工作台模式"
      title={
        unavailable
          ? '工作台正在加载'
          : enabled
            ? '关闭工作台模式，回到 DSH 原生主区域'
            : '开启工作台模式，右侧由工作台接管'
      }
      className={`aws-mode-toggle ${wide ? 'is-wide' : 'is-narrow'} ${enabled ? 'is-on' : ''}`}
      disabled={unavailable}
      onClick={() => controller.toggleMode()}
      data-testid="workbench-mode-toggle"
    >
      {snapshot.booting ? (
        <LoaderCircle size={15} className="spin" aria-hidden="true" />
      ) : (
        <PanelsTopLeft size={15} strokeWidth={1.8} aria-hidden="true" />
      )}
      {wide && <span className="aws-mode-toggle-label">工作台模式</span>}
      <span className="aws-mode-toggle-track" aria-hidden="true">
        <span className="aws-mode-toggle-thumb" />
      </span>
    </button>
  )
}
