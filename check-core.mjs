import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const expected='89cd9093dbbf54ffa6064ec6b0af3ebe0d7cbbc976c5c6ac55c7e55359ce7695'
const current=createHash('sha256').update(readFileSync(new URL('./fluxpack.mjs',import.meta.url))).digest('hex')
if(current!==expected)throw Error('Core differs from FluxPack Core 1.0.0')
console.log('FluxPack Core 1.0.0 SHA-256 OK',current)
