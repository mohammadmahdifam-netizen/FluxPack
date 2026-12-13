import {enroll,resources} from './agent.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync as read, mkdtempSync, rmSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {createPanel} from './server.mjs'
import {publish,selfTest} from './agent.mjs'
import {validate,rank} from './bench.mjs'
import {ready,alertBot,latest} from './integrations.mjs'
const sample=[{method:'TCP',ok:true,ping:50,upload:20,loss:0},{method:'WSS',ok:true,ping:100,upload:40,loss:0},{method:'KCP',ok:false}]
test('benchmark: weights, failures, validation and missing data',()=>{
 assert.equal(rank(sample,100)[0].method,'TCP')
 assert.equal(rank(sample,0)[0].method,'WSS')
 assert.equal(rank(sample).length,9)
 assert.equal(rank(sample).find(x=>x.method==='KCP').status,'failed')
 assert(rank([]).every(r=>r.score===null))
 assert.throws(()=>validate([sample[0],sample[0]]))
 assert.throws(()=>validate([{...sample[0],ping:0}]))
 assert.throws(()=>rank(sample,101))
 assert.throws(()=>validate([{method:'other',ok:false}]))
 assert.equal(rank([{...sample[0],loss:99},sample[1]])[0].method,'WSS')
 assert(read('index.html','utf8').includes(read('bench.mjs','utf8').trim().replaceAll('export ','')))
})
test('mocked releases and Telegram, network disabled',async()=>{
 const env={FLUX_REPO:'Example/Project',FLUX_BOT:'123:'+'x'.repeat(28),FLUX_CHAT:'-42'}
 assert(!ready({FLUX_REPO:'https://example.org'}).repo)
 assert(ready(env).bot)
 await alertBot(env,'test',async (u,o)=>{
  assert.equal(new URL(u).hostname,'api.telegram.org')
  assert.equal(JSON.parse(o.body).chat_id,'-42')
  return Response.json({ok:true})
 })
 assert.equal((await latest(env,async()=>Response.json({tag_name:'v0.3.0'}))).tag,'v0.3.0')
 await assert.rejects(latest(env,async()=>Response.json({tag_name:'bad'})))
 await assert.rejects(alertBot({},'test'))
})
import {pack,unpack} from './fluxpack.mjs'

test('FLX2: lossless recovery and corruption rejection',()=>{
 for(const src of [Buffer.alloc(0),randomBytes(65536),Buffer.alloc(1048576,7),Buffer.from('آزمون')]){
  const stored=pack(src)
  assert.deepEqual(unpack(stored),src)
  assert.throws(()=>unpack(stored.subarray(1)))
  stored[10]^=1
  assert.throws(()=>unpack(stored))
 }
})
test('browser code parses',()=>{new Function(read('index.html','utf8').split('<script>')[1].split('</script>')[0])})
test('TLS: enrollment, isolation, two agents, deltas, reload and revocation',async()=>{
 const dir=mkdtempSync('./state-test-')
 const creds={key:read((process.env.FLUX_TEST_DIR||'..')+'/test.key'),cert:read((process.env.FLUX_TEST_DIR||'..')+'/test.crt')}
 let s=createPanel(dir,creds)
 async function start(){
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
  return 'https://127.0.0.1:'+s.address().port
 }
 try{
 let url=await start()
 const auth='Basic '+Buffer.from('owner:'+read(dir+'/owner.token','utf8').trim()).toString('base64')
 const req=(path,name)=>fetch(url+path,{method:name?'POST':'GET',headers:{Authorization:auth,'X-Flux':'panel','Content-Type':'application/json'},body:name?JSON.stringify({name}):undefined})
 assert.equal((await fetch(url)).status,401)
 assert.match(await (await req('/')).text(),/FluxPack/)
 assert.equal((await req('/add','<b>')).status,400)
 const {token:inviteA}=await (await req('/add','DE')).json()
 const {token:inviteB}=await (await req('/add','SE')).json()
 assert.equal((await req('/add','DE')).status,409)
 assert.equal((await fetch(url+'/state',{headers:{authorization:'Bearer '+inviteA}})).status,401)
 assert.equal(await publish(url,'bad','eth0',1,1),403)
 const a=randomBytes(32).toString('base64url'),b=randomBytes(32).toString('base64url')
 assert.equal(await publish(url,inviteA,'eth0',1,1),403)
 assert.equal(await enroll(url,inviteA,a),200)
 assert.equal(await enroll(url,inviteA,b),403)
 assert.equal(await enroll(url,inviteB,b),200)
 assert.equal(await publish(url,a,'eth0',-1,1),400)
 assert.equal(await publish(url,a,'eth0',1,2),200)
 assert(selfTest())
 assert.equal(await publish(url,b,'eth0',10,20,selfTest()),200)
 const bench=rows=>fetch(url+'/bench',{method:'POST',headers:{Authorization:auth,'X-Flux':'panel','Content-Type':'application/json'},body:JSON.stringify({name:'SE',rows})})
 assert.equal((await bench(sample)).status,200)
 assert.equal((await bench([])).status,400)
 await new Promise(resolve=>setTimeout(resolve,1100))
 assert.equal(await publish(url,a,'eth0',501,702),200)
 const rows=await (await req('/state')).json()
 assert.equal(rows[0].total,1200)
 assert.equal(rows[1].total,0)
 assert.equal(rows[1].archive,true)
 assert(!read(dir+'/flux.db-wal','latin1').includes(a))
 assert.equal((await req('/revoke','DE')).status,200)
 s.closeAllConnections();await new Promise(r=>s.close(r))
 s=createPanel(dir,creds);url=await start()
 const info=await (await req('/console')).json()
 assert.deepEqual(info.results.SE.rows,sample)
 assert(info.events.some(x=>x.text.includes('DE')&&x.kind==='warn'))
 assert(!JSON.stringify(info).includes(b))
 assert.equal(await publish(url,a,'eth0',1,1),403)
 assert.equal((await (await req('/state')).json())[0].rx,10)
 await new Promise(resolve=>setTimeout(resolve,1050))
 assert.equal(await publish(url,b,'eth0',1,1),200)
 }finally{s.closeAllConnections();await new Promise(r=>s.close(r));rmSync(dir,{recursive:true,force:true})}
})

test('legacy labels, duplicates and extreme rates',()=>{
 const legacy={...sample[0],method:['CP','Tunnel'].join('-')}
 assert.equal(rank([legacy])[0].method,'FluxSplit')
 assert.throws(()=>validate([legacy,{...sample[0],method:'FluxSplit'}]))
 assert.equal(rank([{...sample[0],upload:Number.MIN_VALUE,ping:Number.MIN_VALUE}],25)[0].score,100)
 assert.equal(validate(JSON.parse(read('bench-example.json','utf8'))).at(-1).method,'FluxSplit')
})
import {register} from './agent.mjs'
import {open,hash,token} from './store.mjs'
import {snapshot} from './backup.mjs'
import {weighted} from './bench.mjs'
import {writeFileSync as write} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('weighted results require all requested measurements',()=>{
 const rows=weighted([{...sample[0],jitter:0},sample[1]],{jitter:1})
 assert.equal(rows[0].score,100)
 assert.equal(rows[1].score,null)
 assert.throws(()=>validate([{...sample[0],cpu:101}]))
})
test('0.4 migration, backup integrity, restore and retention',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'flux-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const id=hash(token())
 write(dir+'/agents.json',JSON.stringify([[id,'A']]))
 write(dir+'/owner.token',token())
 write(dir+'/console.json',JSON.stringify({results:{[id]:{at:Date.now(),rows:sample}}}))
 const {db,q,log,prune}=open(dir)
 try{
  assert.equal(q('select digest from agents').get().digest,id)
  log('info','old',null,'admin',0)
  prune()
  assert.equal(q('select count(*) n from events').get().n,0)
  await snapshot('backup',dir,dir+'/copy')
  await snapshot('verify',dir+'/copy')
  await snapshot('restore',dir+'/copy',dir+'/new')
  await assert.rejects(snapshot('restore',dir+'/copy',dir+'/new'))
  const restored=open(dir+'/new')
  try{assert.deepEqual(JSON.parse(restored.q('select payload from reports').get().payload),sample)}finally{restored.db.close()}
  write(dir+'/copy/owner.token',token())
  await assert.rejects(snapshot('verify',dir+'/copy'),/Checksum/)
 }finally{db.close()}
})
test('invitation expiration, rotation, reconnect, RBAC and simultaneous telemetry',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'flux-'))
 let clock=Date.now()
 const file=process.env.FLUX_TEST_DIR||'..'
 const server=createPanel(dir,{cert:read(file+'/test.crt'),key:read(file+'/test.key')},()=>clock)
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const url='https://127.0.0.1:'+server.address().port
 const {db,q}=open(dir)
 t.after(async()=>{db.close();server.closeAllConnections();await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})})
 const viewer=token()
 q('INSERT INTO users VALUES(?,?,?)').run('view','Viewer',hash(viewer))
 const req=(route,data,user='owner:'+read(dir+'/owner.token','utf8').trim())=>fetch(url+route,{method:data?'POST':'GET',headers:{Authorization:'Basic '+Buffer.from(user).toString('base64'),'X-Flux':'panel','Content-Type':'application/json'},body:JSON.stringify(data)})
 assert.equal((await req('/add',{name:'forbidden'},'view:'+viewer)).status,403)
 assert.equal((await req('/state',undefined,'view:'+viewer)).status,200)
 const issue=async(route,name)=>(await (await req(route,{name})).json()).token
 const expired=await issue('/add','A')
 clock+=901000
 assert.equal(await enroll(url,expired,token()),403)
 const inv=await issue('/rotate','A')
 write(dir+'/agent.token',inv)
 const active=await register(url,inv,dir+'/agent.token')
 assert.equal(read(dir+'/agent.token','utf8').trim(),active)
 const keys=await Promise.all(Array.from({length:8},async(_,i)=>{
  const k=token()
  assert.equal(await enroll(url,await issue('/add','N'+i),k),200)
  return k
 }))
 keys.push(active)
 const start=performance.now()
 for(let i=0;i<5;i++){
  clock+=5000
  await Promise.all(keys.map(async k=>assert.equal(await publish(url,k,'eth0',i,i,true,resources()),200)))
 }
 console.log('45 reports ms',Math.round(performance.now()-start),'RSS MiB',Math.round(process.memoryUsage().rss/1048576))
 assert((await (await req('/history/A')).json()).length)
 clock+=21000
 server.tick()
 assert.equal(await publish(url,active,'eth0',10,11,true),200)
 const result=await (await req('/console')).json()
 assert(result.events.some(e=>e.text.includes('recovered')))
 await issue('/rotate','A')
 assert.equal(await publish(url,active,'eth0',20,21),403)
 for(let i=0;i<10;i++)assert.equal((await req('/state',undefined,'view:wrong')).status,401)
 assert.equal((await req('/state')).status,429)
 clock+=61000
 assert.equal((await req('/health')).status,200)
})


import {deploy} from './deploy.mjs'
import {existsSync} from 'node:fs'
test('separate installs, update, rollback and non-destructive uninstall',async t=>{
 const base=mkdtempSync(join(tmpdir(),'flux-install-'))
 t.after(()=>rmSync(base,{recursive:true,force:true}))
 for(const role of ['panel','agent','archive'])await deploy(role,'install',base)
 assert(!existsSync(base+'/agent/index.html'))
 assert(existsSync(base+'/panel/index.html'))
 await assert.rejects(deploy('agent','install',base))
 write(base+'/agent/agent.mjs','// prior version')
 await deploy('agent','update',base)
 assert.equal(read(base+'/agent/agent.mjs','utf8'),read('agent.mjs','utf8'))
 await deploy('agent','rollback',base)
 assert.equal(read(base+'/agent/agent.mjs','utf8'),'// prior version')
 await deploy('agent','uninstall',base)
 assert(existsSync(base+'/agent.disabled/agent.mjs'))
})

test('panel only offers verified common modes on compatible online peers',()=>{
 const html=read(new URL('./index.html',import.meta.url),'utf8')
 const script=html.match(/<script>([\s\S]*?)<\/script>/)[1]
 new Function(script)
 const modes=new Function('methods','online',script.slice(script.indexOf('function availableModes('),script.indexOf('function drawFleet('))+';return availableModes')(['TCP','Backhaul','Paqet'],n=>n.age<20)
 const a={age:1,link:{allowed:['TCP','Backhaul','Paqet'],port:443,side:'entry'}}
 const b={age:2,link:{allowed:['Backhaul','Paqet'],port:443,side:'service'}}
 assert.deepEqual(modes(a),['TCP','Backhaul'])
 assert.deepEqual(modes(a,b),['Backhaul'])
 assert.deepEqual(modes(a,a),[])
 assert.deepEqual(modes(a,{...b,age:20}),[])
 b.link.port=444
 assert.deepEqual(modes(a,b),[])
 assert.deepEqual(modes({age:1}),[])
})
