import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {launch,modes} from './carriers.mjs'
const read=ext=>readFileSync((process.env.FLUX_TEST_DIR||'..')+'/test.'+ext)
const credentials={key:read('key'),cert:read('crt'),ca:read('crt')}
function pair(role){
 const get=name=>readFileSync((process.env.FLUX_TEST_DIR||'..')+'/'+name)
 return {key:get(role+'.key'),cert:get(role+'.crt'),ca:get('ca.crt')}
}
const host='127.0.0.1'
async function listen(fn){
 const s=net.createServer(fn).listen(0,host)
 await once(s,'listening')
 return s
}
async function available(kind='TCP',exclude=0){
 if(['QUIC','KCP','both'].includes(kind)){
  // Windows can reserve different ephemeral ranges for UDP and TCP.
  for(let i=0;i<32;i++){
   const udp=dgram.createSocket('udp4')
   let tcp
   try{
    await once(udp.bind(0,host),'listening')
    const p=udp.address().port
    if(p===exclude)continue
    if(kind==='both'){
     tcp=net.createServer().listen(p,host)
     await once(tcp,'listening')
    }
    return p
   }catch(e){if(!['EACCES','EADDRINUSE'].includes(e.code))throw e}
   finally{
    if(tcp?.listening)await new Promise(r=>tcp.close(r))
    udp.close()
   }
  }
  throw Error('Cannot reserve a compatible local test port')
 }
 const s=await listen(),p=s.address().port
 await new Promise(r=>s.close(r))
 return p
}
async function roundtrip(port){
 const bytes=randomBytes(70001)
 const s=net.connect(port,host)
 try{
  s.write(bytes)
  const parts=[]
  let total=0
  s.setTimeout(11000,()=>s.destroy(Error('timeout')))
  for await(const buf of s){
   parts.push(buf);total+=buf.length
   if(total>=bytes.length)break
  }
  assert.equal(total,bytes.length)
  assert.deepEqual(Buffer.concat(parts),bytes)
 }finally{s.destroy()}
}
for(const mode of modes)test(mode+' two concurrent binary streams',async t=>{
 const echo=await listen(s=>{s.on('error',()=>{});s.pipe(s)})
 let entry,service
 t.after(async()=>{await entry?.stop();await service?.stop();echo.close()})
 const port=await available(mode)
 service=await launch({side:'service',host,port,localPort:echo.address().port,credentials:pair('service')},mode)
 const localPort=await available()
 entry=await launch({side:'entry',host,port,localPort,credentials:pair('entry')},mode)
 try{
  await Promise.all([roundtrip(localPort),roundtrip(localPort)])
  const result=await entry.probe()
  assert(result.ping>0&&result.upload>0&&result.download>0)
  assert.equal(entry.stats.tx,140002)
  assert.equal(entry.stats.rx,140002)
 }catch(e){console.error(entry.stats,service.stats);throw e}
})

import {controller} from './controller.mjs'
import {createPanel} from './server.mjs'
import {enroll,publish} from './agent.mjs'
import {token} from './store.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

test('HTTPS controller → two agents → transfer → probe → stop',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'fp-system-'))
 let at=Date.now()
 const panel=createPanel(dir,credentials,()=>at).listen(0,host)
 await once(panel,'listening')
 const url='https://'+host+':'+panel.address().port
 const auth='Basic '+Buffer.from('owner:'+readFileSync(dir+'/owner.token','utf8').trim()).toString('base64')
 const req=(path,body)=>fetch(url+path,{method:body?'POST':'GET',headers:{Authorization:auth,'Content-Type':'application/json','X-Flux':'panel'},body:JSON.stringify(body)})
 const echo=await listen(s=>{s.on('error',()=>{});s.pipe(s)})
 const port=await available(),localPort=await available(),agents=[]
 t.after(async()=>{
  for(const a of agents)await a.manager.close()
  echo.close()
  panel.closeAllConnections()
  await new Promise(r=>panel.close(r))
  rmSync(dir,{recursive:true,force:true})
 })
 const poll=async()=>{
  at+=5000
  for(const {manager,key} of agents)assert.equal(await publish(url,key,'eth0',at,at,true,{link:manager.info()},manager),200)
 }
 for(const side of ['service','entry']){
  const key=token(),invite=(await (await req('/add',{name:side})).json()).token
  assert.equal(await enroll(url,invite,key),200)
  agents.push({key,manager:controller({side,host,port,localPort:side==='entry'?localPort:echo.address().port,credentials:pair(side),allowed:['TCP']})})
 }
 await poll()
 assert.equal((await req('/link',{name:'entry',mode:'QUIC'})).status,409)
 assert.equal((await req('/link',{name:'entry',peer:'entry',mode:'TCP'})).status,400)
 assert.equal((await req('/link',{name:'entry',peer:'missing',mode:'TCP'})).status,404)
 assert.equal((await req('/link',{name:'entry',peer:'service',mode:'TCP'})).status,200)
 await poll()
 await roundtrip(localPort)
 await poll()
 assert.equal((await req('/probe',{name:'entry'})).status,200)
 await poll()
 for(let n=0;n<100&&agents[1].manager.info().busy;n++)await delay(20)
 await poll()
 const rows=await (await req('/state')).json()
 assert(rows.find(n=>n.name==='entry').link.measurement.download>0)
 assert((await (await req('/traffic/entry/1h')).json()).points.length)
 assert.equal((await (await req('/measurements/entry')).json()).length,1)
 assert.equal((await req('/schedule',{name:'service',minutes:15})).status,409)
 assert.equal((await req('/schedule',{name:'entry',minutes:15})).status,200)
 at+=900000
 await poll()
 for(let n=0;n<100&&agents[1].manager.info().busy;n++)await delay(20)
 await poll()
 assert.equal((await (await req('/measurements/entry')).json()).length,2)
 assert.equal((await req('/schedule',{name:'entry',minutes:0})).status,200)
 assert.equal((await req('/link',{name:'entry',peer:'service',mode:null})).status,200)
 await poll()
 assert(agents.every(a=>a.manager.info().state==='off'))
})
test('lease expiration stops allow-listed external unit (mock)',async()=>{
 const actions=[]
 const c=controller({side:'entry',port:12345,localPort:12346,allowed:['Backhaul','Paqet']},async(a,m)=>actions.push([a,m]),60)
 for(const k of ['Backhaul','Paqet']){
  await c.set(k)
  assert.equal(c.info().state,'external')
  await delay(110)
  assert.equal(c.info().state,'off')
  assert.deepEqual(actions.at(-1),['stop',k])
 }
})


test('untrusted entry certificate cannot reach service',async t=>{
 let accepted=0
 const echo=await listen(s=>{accepted++;s.destroy()})
 const port=await available(),localPort=await available()
 const service=await launch({side:'service',host,port,localPort:echo.address().port,credentials:pair('service')},'TCP')
 const entry=await launch({side:'entry',host,port,localPort,credentials:pair('invalid')},'TCP')
 t.after(async()=>{await entry.stop();await service.stop();echo.close()})
 await assert.rejects(roundtrip(localPort))
 assert.equal(accepted,0)
})

import dgram from 'node:dgram'
for(const mode of modes)test(mode+' fixed UDP mapping and message boundaries',async t=>{
 const echo=dgram.createSocket('udp4'),client=dgram.createSocket('udp4')
 await once(echo.bind(0,host),'listening')
 echo.on('message',(msg,r)=>echo.send(msg,r.port,r.address))
 const port=await available(mode),localPort=await available('both',port)
 let entry,service
 t.after(async()=>{client.close();echo.close();await entry?.stop();await service?.stop()})
 service=await launch({side:'service',host,port,localPort:echo.address().port,credentials:pair('service'),protocol:'both'},mode)
 entry=await launch({side:'entry',host,port,localPort,credentials:pair('entry'),protocol:'both'},mode)
 for(const size of [41,0,35000]){
  const msg=randomBytes(size)
  const wait=once(client,'message',{signal:AbortSignal.timeout(7000)})
  client.send(msg,localPort,host)
  const [reply]=await wait
  assert.deepEqual(reply,msg)
 }
})
test('multiport applies both services and cleans up on a partial bind failure',async t=>{
 const echo=await listen(s=>{s.on('error',()=>{});s.pipe(s)})
 const ports=[{port:await available(),localPort:await available(),protocol:'tcp'},{port:await available(),localPort:await available(),protocol:'tcp'}]
 const base={host,allowed:['TCP']}
 const a=controller({...base,ports,side:'entry',credentials:pair('entry')})
 const b=controller({...base,ports:ports.map(p=>({...p,localPort:echo.address().port})),side:'service',credentials:pair('service')})
 t.after(async()=>{await a.close();await b.close();echo.close()})
 await b.set('TCP');await a.set('TCP')
 await Promise.all(ports.map(p=>roundtrip(p.localPort)))
 await a.close()
 const blocker=net.createServer().listen(ports[1].localPort,host)
 await once(blocker,'listening')
 try{
  await a.set('TCP')
  assert.equal(a.info().state,'failed')
  const first=net.createServer().listen(ports[0].localPort,host)
  await once(first,'listening')
  first.close()
 }finally{blocker.close()}
})
