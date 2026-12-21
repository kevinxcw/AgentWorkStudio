declare module '*.css?raw' {
  const content: string
  export default content
}

declare module '*.wasm?url' {
  const dataUrl: string
  export default dataUrl
}

declare module 'react-dom' {
  import type { ReactNode, ReactPortal } from 'react'
  export function createPortal(
    children: ReactNode,
    container: Element | DocumentFragment,
    key?: string | null,
  ): ReactPortal
}
