/// <reference types="vite/client" />

import type { WorkbenchApi } from '../../shared/types'

declare global {
  interface Window {
    workbench: WorkbenchApi
  }

  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string
        partition?: string
        useragent?: string
      }
    }
  }
}

export {}
