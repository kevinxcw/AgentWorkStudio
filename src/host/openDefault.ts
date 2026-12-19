import { spawn } from 'node:child_process'

export interface LaunchCommand {
  command: string
  args: string[]
}

/** Platform command for handing a verified local file to the OS default app. */
export function defaultAppCommand(path: string, platform: NodeJS.Platform = process.platform): LaunchCommand {
  if (platform === 'darwin') return { command: '/usr/bin/open', args: [path] }
  if (platform === 'win32') return { command: 'explorer.exe', args: [path] }
  return { command: 'xdg-open', args: [path] }
}

export type LaunchProcess = (
  command: string,
  args: string[],
  options: { detached: boolean; stdio: 'ignore'; windowsHide: boolean },
) => ReturnType<typeof spawn>

/**
 * Launch outside the DSH renderer. Paths are passed as argv entries, never
 * through a shell; WorkbenchDocuments verifies an existing regular file first.
 */
export function openWithDefaultApplication(
  path: string,
  platform: NodeJS.Platform = process.platform,
  launch: LaunchProcess = spawn,
): Promise<void> {
  const { command, args } = defaultAppCommand(path, platform)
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
      if (error) reject(error)
      else resolve()
    }
    child.once('error', (error) => finish(new Error(`无法调用默认应用：${error.message}`)))
    child.once('spawn', () => {
      child.unref()
      finish()
    })
  })
}
