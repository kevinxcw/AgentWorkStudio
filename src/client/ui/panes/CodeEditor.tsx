import { useEffect, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { oneDark } from '@codemirror/theme-one-dark'
import { markdown } from '@codemirror/lang-markdown'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { python } from '@codemirror/lang-python'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'

function languageExtension(path: string): Extension[] {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  switch (extension) {
    case 'md':
    case 'mdx':
      return [markdown()]
    case 'js':
    case 'mjs':
    case 'cjs':
      return [javascript()]
    case 'jsx':
      return [javascript({ jsx: true })]
    case 'ts':
      return [javascript({ typescript: true })]
    case 'tsx':
      return [javascript({ typescript: true, jsx: true })]
    case 'json':
    case 'jsonc':
      return [json()]
    case 'py':
      return [python()]
    case 'css':
      return [css()]
    case 'html':
    case 'htm':
      return [html()]
    default:
      return []
  }
}

const workbenchTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      fontSize: '13px',
      backgroundColor: '#0d1117',
      color: '#dbe7f6',
    },
    '.cm-scroller': {
      fontFamily: '"SFMono-Regular", "JetBrains Mono", Menlo, Consolas, monospace',
      lineHeight: '1.62',
    },
    '.cm-content': { padding: '12px 0', caretColor: '#f5b971' },
    '.cm-gutters': { backgroundColor: '#0d1117', color: '#516176', border: 'none' },
    '.cm-activeLineGutter': { backgroundColor: 'rgba(255,255,255,.04)', color: '#9eb1c8' },
    '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.025)' },
    '.cm-cursor': { borderLeftColor: '#f5b971' },
    '&.cm-focused': { outline: 'none' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
      backgroundColor: 'rgba(107,155,255,.25) !important',
    },
  },
  { dark: true },
)

interface CodeEditorProps {
  path: string
  value: string
  onChange: (value: string) => void
  onSave: () => void
}

export function CodeEditor({ path, value, onChange, onSave }: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)

  useEffect(() => {
    onChangeRef.current = onChange
    onSaveRef.current = onSave
  }, [onChange, onSave])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const saveKeymap = keymap.of([
      {
        key: 'Mod-s',
        preventDefault: true,
        run: () => {
          onSaveRef.current()
          return true
        },
      },
    ])
    const state = EditorState.create({
      doc: value,
      extensions: [
        saveKeymap,
        basicSetup,
        ...languageExtension(path),
        workbenchTheme,
        oneDark,
        EditorView.contentAttributes.of({
          'aria-label': '文档内容编辑器',
          spellcheck: 'false',
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString())
        }),
      ],
    })
    const view = new EditorView({ state, parent: host })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // This editor is mounted one document at a time; EditorPane keys it by path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return
    view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
  }, [value])

  return <div ref={hostRef} className="editor-code" data-testid="code-editor" />
}
