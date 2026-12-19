import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { PersistedWorkbenchState } from '../shared/types.js'
import { isValidPersistedState, migratePersistedState } from '../shared/validateState.js'

/** Atomic on-disk persistence for the Workbench-owned canvas state. */
export class StateStore {
  readonly directory: string
  readonly file: string

  constructor(directory: string) {
    this.directory = directory
    this.file = join(directory, 'workbench-state.json')
  }

  async load(): Promise<PersistedWorkbenchState | null> {
    try {
      const text = await fs.readFile(this.file, 'utf8')
      const parsed: unknown = JSON.parse(text)
      return migratePersistedState(parsed)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      console.warn('[agent-work-studio] Could not read state:', (error as Error).message)
      return null
    }
  }

  async save(value: unknown): Promise<void> {
    if (!isValidPersistedState(value)) throw new Error('状态结构无效，已拒绝保存。')
    await fs.mkdir(this.directory, { recursive: true })
    const temporary = `${this.file}.${process.pid}.${Date.now()}.tmp`
    try {
      await fs.writeFile(temporary, JSON.stringify(value, null, 2), 'utf8')
      await fs.rename(temporary, this.file)
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => undefined)
    }
  }
}
