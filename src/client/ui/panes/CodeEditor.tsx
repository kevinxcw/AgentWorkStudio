import { useEffect, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { Compartment, EditorSelection, EditorState, Transaction, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { markdown } from '@codemirror/lang-markdown'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { python } from '@codemirror/lang-python'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { isMarkdownPath } from '../../../shared/fileKinds'
import type { MarkdownViewMode } from '../../../shared/types'
import type { EditorSettings } from '../../../shared/editorSettings'
import { markdownLivePreview } from './markdownLivePreview'
import { findHeadingOffset } from '../../markdown/headings'
import { usePaneEditFocus } from '../runtime/usePaneEditFocus'
import { parkEditorState, restoreParkedEditorState } from '../runtime/editorPark'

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
      fontSize: 'var(--aws-editor-font-size, 14px)',
      backgroundColor: 'var(--dsw-alias-bg-base)',
      color: 'var(--dsw-alias-label-primary)',
    },
    '.cm-scroller': {
      fontFamily: 'var(--aws-editor-code-font-family, var(--aws-mono))',
      lineHeight: 'var(--aws-editor-line-height, 1.75)',
    },
    '.cm-content': { padding: '12px 0', caretColor: 'var(--dsw-alias-brand-primary)' },
    '.cm-gutters': {
      backgroundColor: 'var(--dsw-alias-bg-base)',
      color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
      border: 'none',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'var(--dsw-alias-interactive-bg-hover)',
      color: 'var(--dsw-alias-label-secondary)',
    },
    '.cm-activeLine': {
      backgroundColor: 'color-mix(in srgb, var(--dsw-alias-interactive-bg-hover) 55%, transparent)',
    },
    '.cm-cursor': { borderLeftColor: 'var(--dsw-alias-brand-primary)' },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--dsw-alias-interactive-bg-hover)',
      borderColor: 'var(--dsw-alias-border-l2)',
      color: 'var(--dsw-alias-label-secondary)',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
      backgroundColor: 'var(--dsw-alias-bg-document-selection) !important',
    },
  },
)

const workbenchHighlight = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.operatorKeyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.tagName,
    ],
    color: 'var(--dsw-alias-link, var(--dsw-alias-brand-primary))',
    fontWeight: '550',
  },
  { tag: [tags.string, tags.regexp, tags.special(tags.string), tags.attributeValue], color: 'var(--dsw-alias-state-success-primary)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--dsw-alias-state-business-primary, var(--dsw-alias-link))' },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
    fontStyle: 'italic',
  },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--dsw-alias-state-business-primary, var(--dsw-alias-link))' },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: 'var(--dsw-alias-label-primary)' },
  { tag: [tags.propertyName, tags.attributeName, tags.definition(tags.propertyName)], color: 'var(--dsw-alias-label-secondary)' },
  { tag: [tags.heading, tags.strong], color: 'var(--dsw-alias-label-primary)', fontWeight: '650' },
  { tag: [tags.emphasis, tags.quote], fontStyle: 'italic' },
  { tag: [tags.link, tags.url], color: 'var(--dsw-alias-link)', textDecoration: 'underline' },
  { tag: tags.meta, color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))' },
  { tag: tags.invalid, color: 'var(--dsw-alias-state-error-primary)' },
])

interface CodeEditorProps {
  /** Stable workbench pane identity for in-memory EditorState parking. */
  paneId: string
  path: string
  value: string
  /** Markdown view mode. Non-Markdown editors always pass `source`. */
  mode?: MarkdownViewMode
  settings: EditorSettings
  home?: string
  onChange: (value: string) => void
  onSave: () => void
  workspaceRoot?: string
  onOpenPath?: (path: string, fragment?: string) => void
  onOpenFragment?: (fragment: string) => void
  onLinkError?: (message: string) => void
  revealRequest?: { fragment: string; nonce: number } | null
  /** Restored CodeMirror selection/scroll for this exact document, if any. */
  initialView?: { anchor: number; head: number; scrollTop: number } | null
  /** Only the close/delete path retires parked undo history. */
  isPaneLive?: () => boolean
  onSelectionChange?: (anchor: number, head: number) => void
  onScrollChange?: (scrollTop: number) => void
}

export function CodeEditor({
  paneId,
  path,
  value,
  mode = 'source',
  settings,
  home = '/',
  onChange,
  onSave,
  workspaceRoot,
  onOpenPath,
  onOpenFragment,
  onLinkError,
  revealRequest,
  initialView,
  isPaneLive,
  onSelectionChange,
  onScrollChange,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onOpenPathRef = useRef(onOpenPath)
  const onOpenFragmentRef = useRef(onOpenFragment)
  const onLinkErrorRef = useRef(onLinkError)
  const onSelectionChangeRef = useRef(onSelectionChange)
  const onScrollChangeRef = useRef(onScrollChange)
  const isPaneLiveRef = useRef(isPaneLive)
  isPaneLiveRef.current = isPaneLive
  const homeRef = useRef(home)
  const lastValueRef = useRef(value)
  const applyingExternalRef = useRef(false)
  const editableCompartmentRef = useRef<Compartment | null>(null)
  const previewCompartmentRef = useRef<Compartment | null>(null)
  const wrapCompartmentRef = useRef<Compartment | null>(null)
  const tabCompartmentRef = useRef<Compartment | null>(null)
  const modeRef = useRef(mode)
  modeRef.current = mode
  if (!editableCompartmentRef.current) editableCompartmentRef.current = new Compartment()
  if (!previewCompartmentRef.current) previewCompartmentRef.current = new Compartment()
  if (!wrapCompartmentRef.current) wrapCompartmentRef.current = new Compartment()
  if (!tabCompartmentRef.current) tabCompartmentRef.current = new Compartment()
  const editableCompartment = editableCompartmentRef.current
  const previewCompartment = previewCompartmentRef.current
  const wrapCompartment = wrapCompartmentRef.current
  const tabCompartment = tabCompartmentRef.current
  const markdown = isMarkdownPath(path)

  useEffect(() => {
    onChangeRef.current = onChange
    onSaveRef.current = onSave
    onOpenPathRef.current = onOpenPath
    onOpenFragmentRef.current = onOpenFragment
    onLinkErrorRef.current = onLinkError
    homeRef.current = home
    onSelectionChangeRef.current = onSelectionChange
    onScrollChangeRef.current = onScrollChange
  }, [home, onChange, onOpenPath, onOpenFragment, onLinkError, onSave, onSelectionChange, onScrollChange])

  const previewFor = (nextMode: MarkdownViewMode): Extension =>
    markdown && nextMode === 'edit'
      ? markdownLivePreview({
          documentPath: path,
          home: homeRef.current,
          workspaceRoot,
          onOpenPath: (target, fragment) => onOpenPathRef.current?.(target, fragment),
          onOpenFragment: (fragment) => onOpenFragmentRef.current?.(fragment),
          onLinkError: (message) => onLinkErrorRef.current?.(message),
        })
      : []

  const editableFor = (nextMode: MarkdownViewMode): Extension => [
    EditorView.editable.of(nextMode !== 'read'),
    EditorState.readOnly.of(nextMode === 'read'),
  ]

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
    const docLength = value.length
    const initialAnchor = Math.max(0, Math.min(docLength, initialView?.anchor ?? 0))
    const initialHead = Math.max(0, Math.min(docLength, initialView?.head ?? initialAnchor))
    const extensions: Extension[] = [
        saveKeymap,
        basicSetup,
        ...languageExtension(path),
        wrapCompartment.of(settings.wordWrap ? EditorView.lineWrapping : []),
        tabCompartment.of([
          EditorState.tabSize.of(settings.tabSize),
          indentUnit.of(' '.repeat(settings.tabSize)),
        ]),
        workbenchTheme,
        syntaxHighlighting(workbenchHighlight),
        editableCompartment.of(editableFor(mode)),
        previewCompartment.of(previewFor(mode)),
        EditorView.contentAttributes.of({
          'aria-label': '文档内容编辑器',
          spellcheck: 'false',
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !applyingExternalRef.current) {
            const next = update.state.doc.toString()
            lastValueRef.current = next
            onChangeRef.current(next)
          }
          if (update.selectionSet) {
            const selection = update.state.selection.main
            if (selectionTimer) clearTimeout(selectionTimer)
            selectionTimer = setTimeout(() => {
              selectionTimer = undefined
              onSelectionChangeRef.current?.(selection.anchor, selection.head)
            }, 120)
          }
        }),
      ]
    const restored = restoreParkedEditorState(paneId, path, extensions)
    let state: EditorState
    if (restored) {
      state = restored.state
      const restoredContent = state.doc.toString()
      if (restoredContent !== value) {
        state = state.update({
          changes: { from: 0, to: restoredContent.length, insert: value },
          annotations: Transaction.addToHistory.of(false),
        }).state
      }
      lastValueRef.current = value
    } else {
      state = EditorState.create({
        doc: value,
        selection: EditorSelection.single(initialAnchor, initialHead),
        extensions,
      })
    }
    const view = new EditorView({ state, parent: host })
    viewRef.current = view
    let scrollTimer: ReturnType<typeof setTimeout> | undefined
    let selectionTimer: ReturnType<typeof setTimeout> | undefined
    const reportScroll = () => {
      if (scrollTimer) clearTimeout(scrollTimer)
      scrollTimer = setTimeout(() => {
        onScrollChangeRef.current?.(Math.max(0, Math.round(view.scrollDOM.scrollTop)))
      }, 140)
    }
    view.scrollDOM.addEventListener('scroll', reportScroll, { passive: true })
    const restoreFrame = requestAnimationFrame(() => {
      view.scrollDOM.scrollTop = Math.max(0, restored?.scrollTop ?? initialView?.scrollTop ?? 0)
      view.requestMeasure()
      const selection = view.state.selection.main
      onSelectionChangeRef.current?.(selection.anchor, selection.head)
    })
    return () => {
      cancelAnimationFrame(restoreFrame)
      if (scrollTimer) clearTimeout(scrollTimer)
      if (selectionTimer) clearTimeout(selectionTimer)
      view.scrollDOM.removeEventListener('scroll', reportScroll)
      if (!isPaneLiveRef.current || isPaneLiveRef.current()) {
        parkEditorState(paneId, path, view.state, view.scrollDOM.scrollTop)
      }
      view.destroy()
      viewRef.current = null
    }
    // This editor is mounted one document at a time; EditorPane keys it by path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: [
        editableCompartment.reconfigure(editableFor(mode)),
        previewCompartment.reconfigure(previewFor(mode)),
      ],
    })
    if (mode === 'read') view.contentDOM.blur()
    else view.requestMeasure()
    // The path/home values are fixed for this mounted document; mode changes
    // reconfigure the existing editor so undo history and selection remain.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !revealRequest || mode === 'read') return
    const offset = findHeadingOffset(view.state.doc.toString(), revealRequest.fragment)
    if (offset === null) return
    view.dispatch({
      selection: { anchor: offset },
      effects: EditorView.scrollIntoView(offset, { y: 'center' }),
    })
    view.focus()
  }, [mode, revealRequest?.fragment, revealRequest?.nonce])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: [
        wrapCompartment.reconfigure(settings.wordWrap ? EditorView.lineWrapping : []),
        tabCompartment.reconfigure([
          EditorState.tabSize.of(settings.tabSize),
          indentUnit.of(' '.repeat(settings.tabSize)),
        ]),
      ],
    })
    // Only these fields require CodeMirror reconfiguration. Typography is
    // inherited live through CSS custom properties from the editor shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.wordWrap, settings.tabSize])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (lastValueRef.current === value) return
    const current = view.state.doc.toString()
    if (current === value) return
    lastValueRef.current = value
    applyingExternalRef.current = true
    try {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
    } finally {
      applyingExternalRef.current = false
    }
  }, [value])

  usePaneEditFocus(paneId, () => {
    const view = viewRef.current
    if (!view) return false
    if (modeRef.current === 'read') return false
    view.focus()
    return document.activeElement === view.contentDOM
  })

  return <div ref={hostRef} className="editor-code" data-testid="code-editor" />
}
