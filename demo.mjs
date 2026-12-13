import './check-core.mjs'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
const {processFileAsync}=await import('./fluxpack.mjs')
const folder=mkdtempSync(join(tmpdir(),'fluxpack-demo-'))
try{
 const results=[]
 const text=readFileSync(new URL('./CORE-FA.md',import.meta.url))
 const block=randomBytes(262144)
 for(const [sample,data] of [['Guide',text],['Random',block],['Repeated',Buffer.concat(Array(8).fill(block))]]){
   const src=join(folder,sample)
   writeFileSync(src,data)
   for(const profile of ['fast','balanced','dense']){
     const dst=src+'.'+profile+'.flx',output=dst+'.out'
     const packed=await processFileAsync('pack',src,dst,{profile})
     const restored=await processFileAsync('unpack',dst,output)
     assert.equal(restored.sha256,packed.sha256)
     assert.deepEqual(readFileSync(output),data)
     results.push({sample,profile,source:data.length,archive:packed.archiveBytes,saved:packed.savedPercent+'%',identical:true})
   }
 }
 console.table(results)
 console.log('PASS | 9/9 files restored byte for byte')
}finally{rmSync(folder,{recursive:true,force:true})}
