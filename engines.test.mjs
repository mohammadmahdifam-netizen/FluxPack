import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer,connect} from 'node:net'
import {writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {installEngine,binaryPath} from './engines.mjs'
import {fromFile} from './controller.mjs'
const integration=process.env.FLUX_ENGINE_TEST==='1'?test:test.skip
const host='127.0.0.1'
async function unused(){
 const s=createServer().listen(0,host)
 await once(s,'listening')
 const p=s.address().port
 await new Promise(r=>s.close(r))
 return p
}
integration('Backhaul release: private profiles, two managed processes, binary round trip and stop',async t=>{
 installEngine('Backhaul')
 const folder=mkdtempSync(join(tmpdir(),'fp-bh-'))
 let a,b
 const echo=createServer(s=>{s.on('error',()=>{});s.pipe(s)}).listen(0,host)
 t.after(async()=>{await a?.close();await b?.close();echo.close();rmSync(folder,{recursive:true,force:true})})
 await once(echo,'listening')
 const port=await unused(),input=await unused(),output=echo.address().port
 const token=randomBytes(32).toString('hex')
 function endpoint(side,text,localPort){
  const cfg=join(folder,side+'.toml'),profile=join(folder,side+'.json')
  writeFileSync(cfg,text+'\ntransport = "tcp"\ntoken = "'+token+'"\n',{mode:0o600})
  writeFileSync(profile,JSON.stringify({host,side,port,localPort,allowed:['Backhaul'],engines:{Backhaul:cfg}}),{mode:0o600})
  return fromFile(profile)
 }
 a=await endpoint('entry','[server]\nbind_addr = "127.0.0.1:'+port+'"\nports = ["127.0.0.1:'+input+'=127.0.0.1:'+output+'"]',input)
 b=await endpoint('service','[client]\nremote_addr = "127.0.0.1:'+port+'"',output)
 for(const c of [a,b]){
  assert.deepEqual(c.info().allowed,['Backhaul'])
  await c.set('Backhaul')
  assert.equal(c.info().state,'external')
 }
 const bytes=randomBytes(65536)
 let ok=false
 for(let i=0;i<10&&!ok;i++){
  const socket=connect(input,host)
  socket.setTimeout(1500,()=>socket.destroy())
  const chunks=[]
  try{
   socket.write(bytes)
   let length=0
   for await(const data of socket){chunks.push(data);length+=data.length;if(length>=bytes.length)break}
   ok=bytes.equals(Buffer.concat(chunks))
  }catch{}finally{socket.destroy()}
  if(!ok)await delay(250)
 }
 assert(ok,'Echo did not return intact')
 await b.close();await a.close()
 assert.equal(a.info().state,'off')
 assert.equal(b.info().state,'off')
})
integration('Paqet release: pinned digest, architecture and version command only',()=>{
 installEngine('Paqet')
 const out=execFileSync(binaryPath('Paqet'),['version'],{timeout:10000,encoding:'utf8'})
 assert.match(out,/paqet|alpha|1\.0/i)
})
