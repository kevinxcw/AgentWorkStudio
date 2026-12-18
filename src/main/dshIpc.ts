import { BrowserWindow, ipcMain } from 'electron'
import type { DshProbeResult, DshRuntimeStatus } from '../shared/types'
import { DshManager } from './dshManager'
import { DshHostClient } from './dshClient'
import { detectDsh, probeDshUrl } from './dshProbe'

let manager: DshManager | null = null
let client: DshHostClient | null = null

function getClient(): DshHostClient {
  client ??= new DshHostClient()
  return client
}

function getManager(): DshManager {
  if (!manager) {
    manager = new DshManager((status: DshRuntimeStatus) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('dsh:status', status)
      }
    })
  }
  return manager
}

export function attachDshIpc(): void {
  if (manager) return
  const dsh = getManager()

  ipcMain.handle('dsh:get-status', () => dsh.getStatus())
  ipcMain.handle('dsh:start', () => dsh.start())
  ipcMain.handle('dsh:stop', () => dsh.stop())
  ipcMain.handle('dsh:probe', (_event, url: unknown): Promise<DshProbeResult> => {
    if (typeof url !== 'string') {
      return Promise.resolve({ url: '', kind: 'not-dsh', message: 'DSH 地址必须是字符串。' })
    }
    return probeDshUrl(url)
  })
  ipcMain.handle('dsh:detect', (_event, savedUrl: unknown): Promise<DshProbeResult[]> => {
    const saved = typeof savedUrl === 'string' ? savedUrl : null
    return detectDsh(saved)
  })
  ipcMain.handle('dsh:catalog', (_event, url: unknown) => {
    if (typeof url !== 'string') return Promise.reject(new Error('DSH 地址必须是字符串。'))
    return getClient().catalog(url)
  })
  ipcMain.handle('dsh:read-skill', (_event, path: unknown) => {
    if (typeof path !== 'string') return Promise.reject(new Error('技能路径必须是字符串。'))
    return getClient().readSkill(path)
  })
  ipcMain.handle('dsh:set-plugin-enabled', (_event, url: unknown, id: unknown, enabled: unknown) => {
    if (typeof url !== 'string' || typeof id !== 'string' || typeof enabled !== 'boolean') {
      return Promise.reject(new Error('插件切换参数无效。'))
    }
    return getClient().setPluginEnabled(url, id, enabled)
  })
  ipcMain.handle('dsh:set-bundle-enabled', (_event, url: unknown, name: unknown, enabled: unknown) => {
    if (typeof url !== 'string' || typeof name !== 'string' || typeof enabled !== 'boolean') {
      return Promise.reject(new Error('插件包切换参数无效。'))
    }
    return getClient().setBundleEnabled(url, name, enabled)
  })
}

export function disposeDshManager(): void {
  manager?.dispose()
}
