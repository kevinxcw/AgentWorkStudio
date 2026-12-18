declare module '*.css?raw' {
  const content: string
  export default content
}

declare module '*.wasm?url' {
  const dataUrl: string
  export default dataUrl
}
