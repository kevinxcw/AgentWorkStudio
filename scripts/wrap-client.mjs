import { readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const id = '@local/agent-work-studio'
const input = resolve('out/client/client.cjs')
const output = resolve('out/client/client.js')
const body = await readFile(input, 'utf8')
const wrapped = [
  `window.__ModuleLoader__.load({id:${JSON.stringify(id)},factory:require=>{var module={exports:{}};var exports=module.exports;`,
  body,
  '\nreturn module.exports;}});\n',
].join('')
await writeFile(output, wrapped, 'utf8')
await rm(input, { force: true })
console.log(`Wrapped ${output}`)
