import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash, randomBytes} from 'node:crypto'
import {gzipSync, brotliCompressSync} from 'node:zlib'
import {pack, unpack, processFile, selfTest} from './fluxpack.mjs'

const block = 262144
const sha = data => createHash('sha256').update(data).digest()
function fixture(t) {
  const d = fs.mkdtempSync('./flux-test-')
  t.after(() => fs.rmSync(d,{recursive:true,force:true}))
  return name => join(d,name)
}
function legacy(b, method) {
  const head = Buffer.alloc(9)
  head.write('FLX1')
  head[4] = method
  head.writeUInt32BE(b.length,5)
  const payload = Buffer.concat([head,[v=>v,gzipSync,brotliCompressSync][method](b)])
  return Buffer.concat([payload,sha(payload),sha(b)])
}
test('legacy raw, gzip and Brotli formats',()=>{
  const text=Buffer.from('تست بازیابی فایل قدیمی '.repeat(100))
  for (const id of [0,1,2]) {
    const encoded=legacy(text,id)
    assert.deepEqual(unpack(encoded),text)
    encoded[8]^=1
    assert.throws(()=>unpack(encoded))
  }
})
test('all profiles: empty, block boundaries, raw data, references and partial tail',()=>{
  const raw=randomBytes(block)
  for(const mode of ['fast','balanced','dense']){
    for(const input of [Buffer.alloc(0),Buffer.from('a'),raw.subarray(0,-1),raw,Buffer.concat([raw,raw,Buffer.from('پایان')])]){
      const packed=pack(input,mode)
      assert.equal(packed.toString('latin1',0,4),'FLX2')
      assert.deepEqual(unpack(packed),input)
    }
  }
  assert.throws(()=>pack(raw,'bad'))
  assert(selfTest().ok)
})
test('damaged blocks, invalid references, surplus data and truncation fail',()=>{
  const b=pack(Buffer.from('hello'))
  for(let i=0;i<b.length;i++){
    const damaged=Buffer.from(b)
    damaged[i]^=1
    assert.throws(()=>unpack(damaged))
    assert.throws(()=>unpack(b.subarray(0,i)))
  }
  assert.throws(()=>unpack(Buffer.concat([b,Buffer.alloc(1)])))
  const ref=pack(Buffer.from('a'))
  ref[12]=3
  assert.throws(()=>unpack(ref),/reference/)
  const size=pack(Buffer.from('b'))
  size.writeBigUInt64BE(1n<<62n,4)
  assert.throws(()=>unpack(size),/limit/)
})
test('no overwrite, no partial output, verify without extraction and output limits',t=>{
  const p=fixture(t), src=p('فایل اولیه'), arc=p('test.flx'), out=p('result')
  const data=randomBytes(block)
  fs.writeFileSync(src,Buffer.concat([data,data]))
  const info=processFile('pack',src,arc)
  assert.equal(info.blocks.reference,1)
  assert.equal(info.blocks.raw,1)
  assert.equal(processFile('verify',arc).sha256,info.sha256)
  assert.throws(()=>processFile('unpack',arc,out,{maxBytes:1}),/limit/)
  assert(!fs.existsSync(out))
  assert.throws(()=>processFile('unpack',arc,src),/exists/)
  assert.throws(()=>processFile('pack',src,src),/exists/)
  const bad=fs.readFileSync(arc)
  bad[bad.length-1]^=1
  fs.writeFileSync(arc,bad)
  assert.throws(()=>processFile('unpack',arc,out),/SHA-256/)
  assert(!fs.existsSync(out))
  assert.equal(fs.readdirSync(p('.')).length,2)
})
test('CLI round trip above legacy cap with bounded working set',t=>{
  const p=fixture(t), src=p('large.bin'), arc=p('large.flx'), out=p('restored.bin')
  const cli=fileURLToPath(new URL('./fluxpack.mjs',import.meta.url))
  const run=(...args)=>{
    const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8'})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  const b=randomBytes(block), input=fs.openSync(src,'wx')
  const h=createHash('sha256')
  try {
    for(let i=0;i<400;i++){
      const part=i%4===0?b:Buffer.alloc(block,i%91)
      fs.writeFileSync(input,part)
      h.update(part)
    }
  }finally{fs.closeSync(input)}
  const packed=run('pack',src,arc)
  assert.equal(packed.originalBytes,104857600)
  assert.equal(packed.sha256,h.digest('hex'))
  assert.equal(run('verify',arc).sha256,packed.sha256)
  assert.equal(run('unpack',arc,out).sha256,packed.sha256)
  const fd=fs.openSync(out,'r'), result=createHash('sha256')
  try{
    const chunk=Buffer.alloc(block)
    let n
    while((n=fs.readSync(fd,chunk))>0)result.update(chunk.subarray(0,n))
  }finally{fs.closeSync(fd)}
  assert.equal(result.digest('hex'),packed.sha256)
  console.log('Synthetic 100 MiB check',JSON.stringify(packed))
})
test('window rollover: near and expired references',t=>{
 const p=fixture(t)
 const data=randomBytes(block)
 const filler=Buffer.alloc(block)
 const source=Buffer.concat([data,...Array(63).fill(filler),data,...Array(64).fill(filler),data])
 fs.writeFileSync(p('a'),source)
 const summary=processFile('pack',p('a'),p('b'),{profile:'fast'})
 assert.equal(summary.blocks.raw,2)
 assert.equal(summary.blocks.reference,127)
 processFile('unpack',p('b'),p('c'))
 assert.deepEqual(fs.readFileSync(p('c')),source)
})

import {processFileAsync,VERSION} from './fluxpack.mjs'
test('worker progress, read-back and extraction limit',async t=>{
  const p=fixture(t), phases=new Set()
  fs.writeFileSync(p('file'),randomBytes(block+7))
  const result=await processFileAsync('pack',p('file'),p('stored'),{
    onProgress: e=>phases.add(e.phase)
  })
  assert.equal(result.verified,true)
  assert.equal(result.version,VERSION)
  assert.deepEqual([...phases],['pack','verify'])
  await assert.rejects(processFileAsync('unpack',p('stored'),p('restored'),{maxBytes:1}),/limit/)
  assert(!fs.existsSync(p('restored')))
  await processFileAsync('unpack',p('stored'),p('restored'))
  assert.deepEqual(fs.readFileSync(p('file')),fs.readFileSync(p('restored')))
})
test('worker cancellation removes private staging files',async t=>{
  const p=fixture(t), abort=new AbortController()
  fs.writeFileSync(p('input'),randomBytes(4*block))
  await assert.rejects(processFileAsync('pack',p('input'),p('output'),{
    profile:'dense',signal:abort.signal,onProgress:()=>abort.abort()
  }),/cancelled/)
  assert.deepEqual(fs.readdirSync(p('.')),['input'])
  await assert.rejects(processFileAsync('pack',p('input'),p('output'),{signal:abort.signal}),/cancelled/)
})
test('mid-job changes to the input fail before publication',t=>{
  const p=fixture(t)
  fs.writeFileSync(p('input'),Buffer.alloc(block+1))
  let changed=false
  assert.throws(()=>processFile('pack',p('input'),p('output'),{
    onProgress:()=>{if(!changed){fs.appendFileSync(p('input'),'x');changed=true}}
  }),/changed/)
  assert.deepEqual(fs.readdirSync(p('.')),['input'])
})
test('an output created during compression is never overwritten',t=>{
  const p=fixture(t)
  fs.writeFileSync(p('input'),Buffer.from('data'))
  assert.throws(()=>processFile('pack',p('input'),p('output'),{
    onProgress:({phase})=>{if(phase==='pack')fs.writeFileSync(p('output'),'winner')}
  }),/EEXIST/)
  assert.equal(fs.readFileSync(p('output'),'utf8'),'winner')
  assert.equal(fs.readdirSync(p('.')).length,2)
})
test('dense takes the smallest representation among all three profiles',()=>{
  const examples=[randomBytes(123456), Buffer.alloc(800000),Buffer.from('پیام تست ۱۲۳ '.repeat(35000))]
  for (const raw of examples){
    const dense=pack(raw,'dense')
    assert(dense.length<=pack(raw,'fast').length)
    assert(dense.length<=pack(raw,'balanced').length)
    assert.deepEqual(unpack(dense),raw)
  }
})
test('no output on damaged staging file',t=>{
  const p=fixture(t)
  fs.writeFileSync(p('in'),Buffer.from('test'))
  let damaged=false
  assert.throws(()=>processFile('pack',p('in'),p('out'),{
    onProgress:({phase})=>{
      if(phase==='verify'&&!damaged){
        const part=fs.readdirSync(p('.')).find(name=>name.endsWith('.part'))
        fs.truncateSync(p(part),5)
        damaged=true
      }
    }
  }),/changed|truncated/i)
  assert(damaged)
  assert.deepEqual(fs.readdirSync(p('.')),['in'])
})
