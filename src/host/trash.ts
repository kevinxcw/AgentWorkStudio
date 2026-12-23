import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { collisionCandidateName, type FileNamingConvention } from './fileNaming.js'

export type TrashHandler = (sourcePath: string) => Promise<void>

async function missing(path: string): Promise<boolean> {
  try {
    await fs.lstat(path)
    return false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw error
  }
}

async function run(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: env ?? process.env,
    })
    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8')
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(stderr.trim() || `${command} 退出码 ${code ?? '未知'}`))
    })
  })
}

/**
 * Put one item in the user's real OS trash without using a shell, Finder
 * automation, or a destructive fallback. If the platform trash cannot be
 * reached, deletion fails and the item is left exactly where it was.
 */
export function defaultTrashHandler(
  home: string,
  convention: FileNamingConvention,
): TrashHandler {
  return async (sourcePath) => {
    if (convention.platform === 'macos') {
      const trashDir = join(home, '.Trash')
      if (sourcePath === trashDir || trashDir.startsWith(`${sourcePath}/`)) {
        throw new Error('不能删除废纸篓目录本身。')
      }
      await fs.mkdir(trashDir, { recursive: true })
      const name = sourcePath.slice(sourcePath.lastIndexOf('/') + 1)
      const kind = (await fs.lstat(sourcePath)).isDirectory() ? 'directory' : 'file'
      for (let attempt = 0; attempt < 10_000; attempt++) {
        const candidate = join(
          trashDir,
          attempt === 0
            ? name
            : collisionCandidateName(name, kind, convention, 'trash', attempt - 1),
        )
        if (!(await missing(candidate))) continue
        await fs.rename(sourcePath, candidate)
        return
      }
      throw new Error('废纸篓里已经有太多同名项目，无法移入。')
    }
    if (convention.platform === 'windows') {
      const kind = (await fs.lstat(sourcePath)).isDirectory() ? 'directory' : 'file'
      const method = kind === 'directory' ? 'DeleteDirectory' : 'DeleteFile'
      const script = [
        'Add-Type -AssemblyName Microsoft.VisualBasic',
        `$path = [Environment]::GetEnvironmentVariable('AWS_TRASH_PATH')`,
        `[Microsoft.VisualBasic.FileIO.FileSystem]::${method}($path, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)`,
      ].join('; ')
      await run(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
        { ...process.env, AWS_TRASH_PATH: sourcePath },
      )
      return
    }
    // freedesktop.org trash via GLib when available; never fall back to rm.
    try {
      await run('gio', ['trash', '--', sourcePath])
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`无法将项目移到系统废纸篓：${detail}`)
    }
  }
}
