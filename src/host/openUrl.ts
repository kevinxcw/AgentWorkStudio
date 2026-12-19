import { spawn } from 'node:child_process'
import { parseBrowserAddress } from '../shared/browserAddress.js'

export type BrowserHandoffTarget = 'default' | 'edge'

export interface UrlLaunchCommand {
  command: string
  args: string[]
}

/**
 * Build a no-shell command that hands an HTTP(S) page to the system browser.
 * The address is revalidated here so the Host route can never become a
 * general-purpose launcher for local files, custom schemes or typed commands.
 */
export function browserHandoffCommand(
  url: string,
  target: BrowserHandoffTarget,
  platform: NodeJS.Platform = process.platform,
): UrlLaunchCommand {
  const parsed = parseBrowserAddress(url)
  if (!parsed.ok || parsed.url !== url) throw new Error('只能把已规范化的 HTTP(S) 网址交给系统浏览器。')
  if (target === 'edge') {
    if (platform === 'darwin') {
      return { command: '/usr/bin/open', args: ['-a', 'Microsoft Edge', url] }
    }
    if (platform === 'win32') return { command: 'msedge.exe', args: [url] }
    return { command: 'microsoft-edge', args: [url] }
  }
  if (platform === 'darwin') return { command: '/usr/bin/open', args: [url] }
  if (platform === 'win32') return { command: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] }
  return { command: 'xdg-open', args: [url] }
}

export type UrlLaunch = (
  command: string,
  args: string[],
  options: { detached: true; stdio: 'ignore'; windowsHide: true },
) => ReturnType<typeof spawn>

/** Open a validated URL outside DSH. This only hands over a URL; it reads no browser profile data. */
export function openBrowserHandoff(
  url: string,
  target: BrowserHandoffTarget,
  platform: NodeJS.Platform = process.platform,
  launch: UrlLaunch = spawn,
): Promise<void> {
  const { command, args } = browserHandoffCommand(url, target, platform)
  return new Promise((resolve, reject) => {
    let settled = false
    const child = launch(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      if (error) {
        reject(new Error(
          target === 'edge'
            ? `无法在 Edge 打开：${error.message}。可以改用默认浏览器打开。`
            : `无法交给系统浏览器：${error.message}`,
        ))
      } else {
        resolve()
      }
    }
    child.once('error', finish)
    child.once('spawn', () => {
      child.unref()
      finish()
    })
  })
}
