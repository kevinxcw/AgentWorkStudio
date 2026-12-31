import rawStyles from './ui/styles.css?raw'
import xtermStyles from '@xterm/xterm/css/xterm.css?raw'
import { PANEL_KEY, SESSION_SLOT } from './constants'
import { installNativeBridge } from './nativeBridge'
import { installSidebarRightBridge } from './sidebarRightBridge'
import { WorkbenchController } from './workbenchController'
import { WorkbenchPanel } from './ui/WorkbenchPanel'
import { WorkbenchModeToggle } from './ui/components/WorkbenchModeToggle'
import { SessionConversationView } from './ui/windows/SessionConversationView'
import { readService } from './services'

export const inject = ['slots', 'layout', 'sessions', 'uiWorkspace', 'workspaces']

export function apply(ctx: any): void {
  const controller = new WorkbenchController(ctx)
  const slots = readService<any>(ctx, 'slots')

  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = 'dsh-agent-work-studio'
    style.textContent = `${xtermStyles}\n${rawStyles}`
    document.head.append(style)
    controller.start()
    const disposeBridge = installNativeBridge(ctx, controller)
    const disposeSidebarBridge = installSidebarRightBridge(ctx, controller)
    return () => {
      disposeSidebarBridge()
      disposeBridge()
      style.remove()
      controller.dispose()
    }
  }, 'agent-work-studio: mode, native bridge and styles')

  if (!slots) throw new Error('[agent-work-studio] slots service is unavailable')

  slots.inject('sidebar.footer.action', () =>
    slots.register(
      {
        name: 'sidebar.footer.action',
        id: 'agent-work-studio.mode',
        order: -100,
        label: '工作台模式',
      },
      (props: any) => <WorkbenchModeToggle controller={controller} wide={props.wide} />,
    ),
  )

  slots.inject('main', () => {
    const disposeMain = slots.register(
      {
        name: 'main',
        key: PANEL_KEY,
        children: {
          [SESSION_SLOT]: { kind: 'single', scope: 'session' },
        },
      },
      (props: any) => <WorkbenchPanel controller={controller} dsh={props} />,
    )
    const disposeSession = slots.register(
      { name: SESSION_SLOT },
      (props: any) => (
        <SessionConversationView
          {...props}
          openWorkspace={(workspaceId: string, adopt?: (sessionId: string) => void) =>
            readService<any>(ctx, 'uiWorkspace')?.openWorkspace?.(workspaceId, adopt)
          }
        />
      ),
    )
    return () => {
      disposeSession()
      disposeMain()
    }
  })
}
