import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, type LucideIcon } from 'lucide-react'

export interface ContextMenuItem {
  id: string
  label: string
  icon?: LucideIcon
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  separatorBefore?: boolean
  onSelect: () => void
}

export interface ContextMenuProps {
  x: number
  y: number
  label: string
  items: ContextMenuItem[]
  onClose: () => void
}

/** Small accessible popup menu shared by window titles, workspace tabs and the file tree. */
export function ContextMenu({ x, y, label, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ x, y })

  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const rect = menu.getBoundingClientRect()
    const margin = 8
    setPosition({
      x: Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin)),
      y: Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin)),
    })
  }, [items.length, x, y])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  return (
    <div
      className="aws-menu-layer"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div
        ref={ref}
        className="aws-context-menu"
        role="menu"
        aria-label={label}
        style={{ left: position.x, top: position.y }}
        onPointerDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {items.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              className={`aws-context-menu-item ${item.danger ? 'is-danger' : ''} ${
                item.separatorBefore ? 'has-separator' : ''
              }`}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={item.checked}
              disabled={item.disabled}
              onClick={() => {
                onClose()
                item.onSelect()
              }}
            >
              <span className="aws-context-menu-icon" aria-hidden="true">
                {item.checked ? <Check size={13} /> : Icon ? <Icon size={13} /> : null}
              </span>
              <span>{item.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export type ContextMenuIcon = ReactNode

