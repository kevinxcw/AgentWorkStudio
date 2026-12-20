import { useLayoutEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import type { BlankTailTarget } from '../../../shared/types'

/**
 * Usable blank space below a rolled-up title bar when its vertical column has
 * no expanded window left. It is always a drag-and-drop target; once it has
 * enough room it also offers a keyboard-accessible create action. Zero-height
 * tails inside a fixed title-bar track never expose a focus stop.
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
  const ref = useRef<HTMLDivElement>(null)
  const [roomy, setRoomy] = useState(false)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const update = () => {
      setRoomy(element.getBoundingClientRect().height >= 48)
    }
    update()
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(update)
      observer.observe(element)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  return (
    <div
      ref={ref}
      className={`pane-blank-tail ${roomy ? 'is-roomy' : ''}`}
      data-blank-tail-kind={target.kind}
      data-blank-tail-id={target.id}
      onClick={(event) => {
        if (!roomy) return
        event.stopPropagation()
        onOpen()
      }}
    >
      {roomy && (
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
      )}
    </div>
  )
}
