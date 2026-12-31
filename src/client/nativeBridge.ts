import { createElement, useEffect, useSyncExternalStore } from 'react'
import { PANEL_KEY } from './constants'
import type { WorkbenchController } from './workbenchController'
import { createServiceContext } from './services'

interface BridgeRecord {
  original: (props: any) => any
  wrapped: (props: any) => any
}

function activeSessionId(state: any): string | null {
  for (const id of state?.ids ?? []) {
    if ((state?.byId?.[id]?.retainedBy?.mainView ?? 0) > 0) return id
  }
  return null
}

/**
 * DSH has no public API for mounting one of its own `main` occupants inside
 * another surface. We therefore wrap the existing slot entries without
 * replacing their registration:
 *
 * - while workbench mode is off, the original component receives its original
 *   props untouched;
 * - when DSH selects a native panel or a Session, the bridge captures that
 *   render's real props (including its authorized child-slot renderers) and
 *   asks the controller to open the corresponding workbench window.
 *
 * The capture is live React component + props, never a screenshot or iframe.
 * On plugin disposal every wrapped component is restored.
 */
export function installNativeBridge(
  ctx: any,
  controller: WorkbenchController,
): () => void {
  const records = new Map<any, BridgeRecord>()
  const services = createServiceContext(ctx)

  const wrapEntry = (entry: any): void => {
    const panelId = entry?.options?.key
    if (typeof panelId !== 'string' || panelId === PANEL_KEY || records.has(entry)) return
    const original = entry.component
    if (typeof original !== 'function') return

    let wrapped: (props: any) => any
    if (panelId === 'conversation') {
      wrapped = function WorkbenchConversationBridge(props: any) {
        const enabled = useSyncExternalStore(controller.subscribe, controller.isEnabled, controller.isEnabled)
        controller.captureNative(panelId, original, props)
        const currentId = props.useSessions(activeSessionId)
        useEffect(() => {
          if (enabled) controller.openSessionFromMain(currentId)
        }, [enabled, currentId])
        if (enabled) return null
        return createElement(original, props)
      }
    } else {
      wrapped = function WorkbenchNativePanelBridge(props: any) {
        const enabled = useSyncExternalStore(controller.subscribe, controller.isEnabled, controller.isEnabled)
        controller.captureNative(panelId, original, props)
        useEffect(() => {
          if (enabled) controller.openNativeFromMain(panelId)
        }, [enabled, panelId])
        if (enabled) return null
        return createElement(original, props)
      }
    }
    ;(wrapped as any).displayName = `WorkbenchBridge(${panelId})`
    try {
      entry.component = wrapped
      records.set(entry, { original, wrapped })
    } catch (error) {
      console.warn('[agent-work-studio] could not bridge main panel:', panelId, error)
    }
  }

  const wrapActiveEntries = (): void => {
    const entries =
      typeof services.slots.entriesOfSlot === 'function'
        ? services.slots.entriesOfSlot('main')
        : services.slots.entries('main')
    for (const entry of entries) wrapEntry(entry)
  }

  wrapActiveEntries()
  const unsubscribe = services.slots.subscribe('main', () => wrapActiveEntries())
  return () => {
    unsubscribe?.()
    for (const [entry, record] of records) {
      if (entry.component === record.wrapped) entry.component = record.original
    }
    records.clear()
  }
}
