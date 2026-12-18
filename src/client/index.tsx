import { PanelsTopLeft } from 'lucide-react'
import { WorkbenchPanel } from './ui/WorkbenchPanel'

export const inject = ['slots']

export const PANEL_KEY = 'agent-work-studio'

interface SidebarPanelIconProps {
  size?: number
  active?: boolean
}

export function WorkbenchIcon({ size = 18, active = false }: SidebarPanelIconProps) {
  return (
    <PanelsTopLeft
      size={size}
      strokeWidth={1.8}
      aria-hidden="true"
      style={{ color: active ? 'var(--dsw-alias-label-primary)' : 'currentColor' }}
    />
  )
}

export function apply(ctx: any): void {
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_KEY,
        order: 1,
        label: '工作台',
      },
      WorkbenchIcon,
    ),
  )
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_KEY,
      },
      WorkbenchPanel,
    ),
  )
}
