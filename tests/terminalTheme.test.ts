import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { readTerminalThemeFromSystem } from '../src/host/terminalConfigTheme'
import { WorkbenchHost } from '../src/host/workbenchHost'

const cleanup: string[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function tempHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'agent-work-studio-terminal-theme-'))
  cleanup.push(home)
  return home
}

async function write(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content, 'utf8')
}

describe('system terminal color configuration', () => {
  it('reads Ghostty background, cursor, selection, and ANSI palette settings', async () => {
    const home = await tempHome()
    await write(join(home, '.config', 'ghostty', 'config'), [
      'background = #101112',
      'foreground = #E0E0E0',
      'cursor-color = #ffcc00',
      'cursor-text = #101112',
      'selection-background = #334455',
      'selection-foreground = #f8f8f8',
      'palette = 0=#111213',
      'palette = 15=#FEFEFE',
      'font-size = 14',
    ].join('\n'))
    expect(readTerminalThemeFromSystem({ home, env: {}, platform: 'linux' })).toEqual({
      source: 'Ghostty',
      palette: {
        background: '#101112',
        foreground: '#e0e0e0',
        cursor: '#ffcc00',
        cursorAccent: '#101112',
        selectionBackground: '#334455',
        selectionForeground: '#f8f8f8',
        black: '#111213',
        brightWhite: '#fefefe',
      },
    })
  })

  it('loads the configured installed theme and honors light/dark selection', async () => {
    const home = await tempHome()
    await write(join(home, '.config', 'ghostty', 'themes', 'My Light'), [
      'background = #fafafa',
      'foreground = #202020',
      'palette = 1=#aa0000',
    ].join('\n'))
    await write(join(home, '.config', 'ghostty', 'themes', 'My Dark'), [
      'background = #1e1e2e',
      'foreground = #cdd6f4',
      'cursor-color = #f5e0dc',
      'palette = 1=#f38ba8',
      'palette = 4=#89b4fa',
    ].join('\n'))
    await write(join(home, '.config', 'ghostty', 'extra.conf'), 'foreground = #eeeeee\n')
    await write(join(home, '.config', 'ghostty', 'config'), [
      'config-file = ?missing.conf',
      'config-file = extra.conf',
      'theme = light:My Light , dark:My Dark',
      'selection-background = #45475a',
    ].join('\n'))

    const light = readTerminalThemeFromSystem({ home, env: {}, platform: 'linux', dark: false })
    expect(light).toEqual({
      source: 'Ghostty · My Light',
      palette: {
        background: '#fafafa',
        foreground: '#202020',
        selectionBackground: '#45475a',
        red: '#aa0000',
      },
    })
    const dark = readTerminalThemeFromSystem({ home, env: {}, platform: 'linux', dark: true })
    expect(dark).toEqual({
      source: 'Ghostty · My Dark',
      palette: {
        background: '#1e1e2e',
        foreground: '#cdd6f4',
        cursor: '#f5e0dc',
        selectionBackground: '#45475a',
        red: '#f38ba8',
        blue: '#89b4fa',
      },
    })
  })

  it('reads bundled theme resources through GHOSTTY_RESOURCES_DIR', async () => {
    const home = await tempHome()
    const resources = join(home, 'ghostty-resources')
    await write(join(resources, 'themes', 'Catppuccin Mocha'), [
      'background = #1e1e2e',
      'foreground = #cdd6f4',
      'palette = 0=#45475a',
    ].join('\n'))
    await write(join(home, '.config', 'ghostty', 'config'), 'theme = Catppuccin Mocha\n')
    expect(readTerminalThemeFromSystem({
      home,
      env: { GHOSTTY_RESOURCES_DIR: resources },
      platform: 'linux',
    })).toEqual({
      source: 'Ghostty · Catppuccin Mocha',
      palette: { background: '#1e1e2e', foreground: '#cdd6f4', black: '#45475a' },
    })
  })

  it('does not invent colors when no readable terminal configuration exists', async () => {
    const home = await tempHome()
    expect(readTerminalThemeFromSystem({ home, env: {}, platform: 'linux' })).toBeNull()
  })

  it('serves the resolved palette through the Host terminal/theme route', async () => {
    const home = await tempHome()
    await write(join(home, '.config', 'ghostty', 'config'), [
      'background = #010203',
      'foreground = #f4f5f6',
      'palette = 2=#00ff00',
    ].join('\n'))
    const host = new WorkbenchHost({
      root: home,
      home,
      stateDir: join(home, 'state'),
      terminal: { shell: '/bin/zsh' },
    })
    try {
      expect(await host.handle('terminal/theme', { dark: true })).toEqual({
        source: 'Ghostty',
        palette: { background: '#010203', foreground: '#f4f5f6', green: '#00ff00' },
      })
    } finally {
      host.dispose()
    }
  })
})
