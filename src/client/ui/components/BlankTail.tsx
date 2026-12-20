import { Plus } from 'lucide-react'
import type { BlankTailTarget } from '../../../shared/types'

/**
 * Usable blank space below a rolled-up title bar when its vertical column has
 * no expanded window left. It is always a drag-and-drop target. Whether it is
 * tall enough for the creation action is decided by a CSS size container, so
 * mounting/unmounting a tail never forces a synchronous layout read.
 */
export function BlankTail({
  target,
  label,
  onOpen,
}: {
  target: BlankTailTarget
  label: string
  onOpen: () => void
}) {
  return (
    <div
      className="pane-blank-tail"
      data-blank-tail-kind={target.kind}
      data-blank-tail-id={target.id}
      onClick={(event) => {
        // Only a purposeful click on a genuinely roomy tail opens creation.
        if (event.target !== event.currentTarget || event.currentTarget.clientHeight < 48) return
        event.stopPropagation()
        onOpen()
      }}
    >
      <button
        type="button"
        className="pane-blank-tail-action"
        aria-label={label}
        title={label}
        data-testid={`blank-tail-new-${target.kind}-${target.id}`}
        onClick={(event) => {
          event.stopPropagation()
          onOpen()
        }}
      >
        <Plus size={14} aria-hidden="true" />
        <span>新建窗口到此处</span>
      </button>
    </div>
  )
}
