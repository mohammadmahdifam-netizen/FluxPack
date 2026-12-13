import {validLink} from './policy.mjs'
import {validate} from './bench.mjs'
import {ready,alertBot,latest} from './integrations.mjs'
import {createServer} from 'node:https'
import {timingSafeEqual} from 'node:crypto'
import {readFileSync as read, writeFileSync as write,existsSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {open,valid,token,hash,version} from './store.mjs'
import './check-core.mjs'
import {VERSION,selfTest} from './fluxpack.mjs'

const day=86400000
export function createPanel(dir,credentials,now=Date.now){
 const admin=join(dir,'owner.token')
 if(!existsSync(admin))write(admin,token()+'\n',{mode:0o600,flag:'wx'})
 const owner=read(admin,'utf8').trim()
 if(!/^[A-Za-z0-9_-]{43}$/.test(owner))throw Error('Invalid owner token')
 const {db,q,log,prune,tx}=open(dir)
 const html=read(new URL('index.html',import.meta.url))
 const desired=name=>q('SELECT mode FROM links WHERE name=?').get(name)?.mode??null
 const config=()=>q('SELECT * FROM config').get()
 const probes=new Map()
 const failures=new Map()
 let lastTest=0,core=selfTest(),lastClean=now()
 function notify(text){
  if(config().alerts&&ready(process.env).bot)alertBot(process.env,text).catch(()=>{if(db.isOpen)log('warn','Telegram delivery failed')})
 }
 function authenticate(header){
  if(!header.startsWith('Basic '))return
  const [login,pw,...extra]=Buffer.from(header.slice(6),'base64').toString().split(':')
  if(!valid(login)||!pw||extra.length)return
  const u=login==='owner'?{role:'Administrator',digest:hash(owner)}:q('SELECT role,digest FROM users WHERE login=?').get(login)
  if(u&&timingSafeEqual(Buffer.from(hash(pw)),Buffer.from(u.digest)))return {login,role:u.role}
 }
 function reading(agent,input,send){
  const {name,sample,stale}=agent
  const {device,rx,tx:sent,archive,cpu,ram,disk,os,version:build,uptime}=input
  if((input.link!==undefined&&!validLink(input.link))||!valid(device)||![rx,sent].every(n=>Number.isSafeInteger(n)&&n>=0)||
    Object.keys(input).some(k=>!['device','rx','tx','archive','cpu','ram','disk','os','version','uptime','link'].includes(k))||
    [cpu,ram,disk].some(v=>v!=null&&(!Number.isFinite(v)||v<0||v>100))||
    [os,build].some(v=>v!==undefined&&!valid(v))||
    (uptime!==undefined&&(!Number.isSafeInteger(uptime)||uptime<0))||
    (archive!==undefined&&typeof archive!=='boolean'))return send(400,{})
  const p=JSON.parse(sample),at=now(),dt=p?at-p.at:0
  if(p&&dt>=0&&dt<1000)return send(429,{})
  const continuous=p&&dt>0&&p.device===device&&rx>=p.rx&&sent>=p.tx&&!(uptime<p.uptime)
  const down=continuous?(rx-p.rx)*.008/dt:0,up=continuous?(sent-p.tx)*.008/dt:0
  const delta=continuous?(rx-p.rx)+(sent-p.tx):0
  const append=(key,n)=>[...(p?.[key]||[]),n].slice(-60)
  const value={...input,at,down,up,total:(p?.total||0)+delta,downSeries:append('downSeries',down),upSeries:append('upSeries',up),history:append('history',down+up)}
  const high=[cpu,ram,disk].some(n=>n>=90)&&![p?.cpu,p?.ram,p?.disk].some(n=>n>=90)
  const bad=archive===false&&p?.archive!==false
  tx(()=>{
    q('UPDATE agents SET sample=?,stale=0 WHERE name=?').run(JSON.stringify(value),name)
    q('INSERT INTO daily VALUES(?,?,?) ON CONFLICT(name,day) DO UPDATE SET bytes=bytes+excluded.bytes').run(name,Math.floor(at/day),delta)
    if(continuous)q('INSERT INTO traffic VALUES(?,?,?,?) ON CONFLICT(name,minute) DO UPDATE SET rx=rx+excluded.rx,tx=tx+excluded.tx').run(name,Math.floor(at/60000),rx-p.rx,sent-p.tx)
    const result=input.link?.measurement
    if(result&&result.at!==p?.link?.measurement?.at&&input.link.mode)
     q('INSERT INTO measurements VALUES(?,?,?,?)').run(name,at,input.link.mode,JSON.stringify(result))
    if(input.link&&input.link.state!==p?.link?.state)log(input.link.state==='failed'?'error':'info',name+' · '+input.link.state+' '+(input.link.mode||''),name)
    if(!p||Math.floor(p.at/60000)!==Math.floor(at/60000))
     q('INSERT INTO health VALUES(?,?,?,?,?,?)').run(name,at,cpu??null,ram??null,disk??null,archive==null?null:+archive)
    if(!p||stale)log('ok',name+(!p?' · connected':' · recovered'),name)
    if(p&&!continuous)log('warn',name+' · counter reset',name)
    if(high)log('warn',name+' · resource ≥90%',name)
    if(bad)log('error',name+' · Core self-test failed',name)
  })
  if(stale||high||bad)notify(name+[stale?' recovered':'',high?' high usage':'',bad?' Core error':''].join(''))
  const schedule=q('SELECT * FROM schedules WHERE name=?').get(name)
  if(schedule&&schedule.due<=at&&input.link?.side==='entry'&&input.link.state==='ready'&&
    !input.link.busy&&input.link.mode===desired(name)&&!(probes.get(name)?.until>at)){
   q('UPDATE schedules SET due=? WHERE name=?').run(at+schedule.minutes*60000,name)
   probes.set(name,{until:at+30000,mode:input.link.mode})
   log('info',name+' · scheduled throughput test',name)
  }
  const pending=probes.get(name)
  const probe=!!pending&&pending.until>at&&!pending.sent&&pending.mode===input.link?.mode
  if(probe)pending.sent=true
  send(200,{ok:true,desired:desired(name),probe})
 }
 function tick(){
  const at=now()
  for(const a of q('SELECT name,sample FROM agents WHERE stale=0 AND sample IS NOT NULL').all()){
    if(at-JSON.parse(a.sample).at<20000)continue
    q('UPDATE agents SET stale=1 WHERE name=?').run(a.name)
    log('warn',a.name+' · missing reports',a.name)
    notify(a.name+' missing reports')
  }
  if(at-lastClean>=3600000){prune(at);lastClean=at}
  for(const [k,v] of failures)if(v.until<=at)failures.delete(k)
 }
 prune(now())
 log('info','Panel started')
 const server=createServer({...credentials,minVersion:'TLSv1.3',maxHeaderSize:8192},async(req,res)=>{
  const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj))}
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  const route=req.method+' '+req.url,a=req.headers.authorization||''
  const ingest=['POST /reading','POST /enroll'].includes(route)
  const id=ingest&&a.startsWith('Bearer ')?hash(a.slice(7)):''
  const ip=req.socket.remoteAddress
  try{
   let user
   if(ingest){
    if(!q('SELECT 1 FROM agents WHERE digest=?').get(id))return send(403,{})
   }else{
    const f=failures.get(ip)
    if(f?.count>=10&&f.until>now())return send(429,{})
    user=authenticate(a)
    if(!user){
      if(a&&failures.size<4096)failures.set(ip,f?.until>now()?{...f,count:f.count+1}:{count:1,until:now()+60000})
      res.setHeader('WWW-Authenticate','Basic realm="FluxPack"')
      return send(401,{})
    }
    if(req.method!=='GET'&&user.role!=='Administrator'&&!(user.role==='Operator'&&route==='POST /bench'))return send(403,{})
   }
   if(route==='GET /'){res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});return res.end(html)}
   if(route==='GET /health')return send(core.ok?200:503,{core,version,db:q('SELECT 1 ok').get().ok})
   if(route==='GET /state'){
    const d=Math.floor(now()/day),month=Math.floor(new Date(new Date(now()).toISOString().slice(0,7)+'-01').getTime()/day)
    const totals=q('SELECT sum(CASE WHEN day=? THEN bytes ELSE 0 END) today,sum(CASE WHEN day>=? THEN bytes ELSE 0 END) week,sum(CASE WHEN day>=? THEN bytes ELSE 0 END) month FROM daily WHERE name=?')
    return send(200,q('SELECT name,country,category,sample,expiry FROM agents').all().map(({sample,...a})=>{
     const p=JSON.parse(sample)
     return {...a,...p,schedule:q('SELECT minutes,due FROM schedules WHERE name=?').get(a.name),desired:desired(a.name),...totals.get(d,d-6,month,a.name),age:p?Math.floor((now()-p.at)/1000):null}
    }))
   }
   if(route.startsWith('GET /traffic/')){
    const [, ,name,range]=req.url.split('/')
    const width=new Map([['1h',1],['24h',15],['7d',120],['30d',360]]).get(range)
    if(!valid(name)||!width)return send(400,{})
    const end=Math.floor(now()/60000),start=end-({'1h':60,'24h':1440,'7d':10080,'30d':43200}[range])+1
    const points=q('SELECT (minute-?)/? AS slot,sum(rx) AS rx,sum(tx) AS tx FROM traffic WHERE name=? AND minute BETWEEN ? AND ? GROUP BY slot ORDER BY slot').all(start,width,name,start,end)
    return send(200,{start,width,points})
   }
   if(route.startsWith('GET /measurements/')){
    const name=req.url.slice('/measurements/'.length)
    if(!valid(name))return send(400,{})
    return send(200,q('SELECT at,mode,result FROM measurements WHERE name=? ORDER BY at DESC LIMIT 200').all(name).map(r=>({...r,result:JSON.parse(r.result)})))
   }
   if(route.startsWith('GET /history/')){
    const name=route.slice(13)
    if(!valid(name))return send(400,{})
    return send(200,q('SELECT * FROM health WHERE name=? ORDER BY at DESC LIMIT 1440').all(name))
   }
   if(route==='GET /console'){
    const reports=q('SELECT rowid id,* FROM reports ORDER BY rowid DESC LIMIT 100').all().map(({payload,...r})=>({...r,rows:JSON.parse(payload)}))
    const results=Object.create(null)
    for(const {name} of q('SELECT name FROM agents').all()){
     const r=q('SELECT rowid id,at,payload FROM reports WHERE name=? ORDER BY at DESC,rowid DESC LIMIT 1').get(name)
     if(r)results[name]={id:r.id,at:r.at,rows:JSON.parse(r.payload)}
    }
    return send(200,{events:q('SELECT * FROM events ORDER BY at DESC,rowid DESC LIMIT 300').all(),...config(),...ready(process.env),results,reports,role:user.role,core,version,coreVersion:VERSION,uptime:Math.floor(process.uptime()),operations:q('SELECT * FROM operations ORDER BY rowid DESC LIMIT 30').all().map(r=>({at:r.at,...JSON.parse(r.payload)}))})
   }
   if(req.headers['content-type']!=='application/json'||(!ingest&&req.headers['x-flux']!=='panel'))return send(400,{})
   let size=0,parts=[]
   for await(const b of req){size+=b.length;if(size>(ingest?2048:16384))return send(413,{});parts.push(b)}
   const data=JSON.parse(Buffer.concat(parts).toString())
   if(!data||typeof data!=='object')return send(400,{})
   if(ingest){
    const agent=q('SELECT * FROM agents WHERE digest=?').get(id)
    if(!agent)return send(403,{})
    if(route==='POST /enroll'){
     if(!agent.expiry||agent.expiry<=now()||typeof data.key!=='string'||!/^[-_a-zA-Z0-9]{43}$/.test(data.key)||hash(data.key)===id)return send(403,{})
     tx(()=>{
      q('UPDATE agents SET digest=?,expiry=NULL WHERE digest=?').run(hash(data.key),id)
      log('ok',agent.name+' enrolled',agent.name)
     })
     return send(200,{ok:true})
    }
    return agent.expiry?send(403,{}):reading(agent,data,send)
   }
   if(!ingest&&authenticate(a)?.role!==user.role)return send(401,{})
   const {name}=data
   const audit=(text,kind='info')=>log(kind,text,valid(name)?name:null,user.login)
   if(route==='POST /selftest'){core=selfTest();audit('Core self-test');return send(200,core)}
   if(route==='POST /alerts'){
    if(typeof data.enabled!=='boolean'||(data.enabled&&!ready(process.env).bot))return send(400,{})
    tx(()=>{q('UPDATE config SET alerts=?').run(+data.enabled);audit('Alerts '+data.enabled)})
    return send(200,{ok:true})
   }
   if(route==='POST /retention'){
    if(!Number.isInteger(data.days)||data.days<1||data.days>365)return send(400,{})
    tx(()=>{q('UPDATE config SET days=?').run(data.days);prune(now());audit('Retention '+data.days)})
    return send(200,{ok:true})
   }
   if(route==='POST /bot-test'||route==='POST /release'){
    if(now()-lastTest<3000)return send(429,{})
    lastTest=now()
    try{
     if(route==='POST /release')return send(200,await latest(process.env))
     await alertBot(process.env,'Test notification')
     audit('Telegram test sent')
     return send(200,{ok:true})
    }catch{return send(502,{})}
   }
   if(!valid(name))return send(400,{})
   const found=q('SELECT name FROM agents WHERE name=?').get(name)
   if(route==='POST /add'||(route==='POST /rotate'&&found)){
    const add=route==='POST /add'
    if(add&&(found||q('SELECT count(*) n FROM agents').get().n>=64))return send(409,{})
    const t=token(),expiry=now()+900000
    tx(()=>{
     q(add?'INSERT INTO agents(digest,expiry,name) VALUES(?,?,?)':'UPDATE agents SET digest=?,expiry=?,sample=NULL,stale=0 WHERE name=?').run(hash(t),expiry,name)
     probes.delete(name)
     if(!add)q('DELETE FROM schedules WHERE name=?').run(name)
     if(!add)q('DELETE FROM links WHERE name=?').run(name)
     audit(name+(add?' added':' rotated'))
    })
    return send(201,{token:t,expiry})
   }
   if(!found)return send(404,{})
   if(route==='POST /schedule'){
    const last=JSON.parse(q('SELECT sample FROM agents WHERE name=?').get(name).sample)
    if(![0,15,60,360,1440].includes(data.minutes))return send(400,{})
    if(data.minutes&&last?.link?.side!=='entry')return send(409,{})
    tx(()=>{
     if(data.minutes)q('INSERT OR REPLACE INTO schedules VALUES(?,?,?)').run(name,data.minutes,now()+data.minutes*60000)
     else q('DELETE FROM schedules WHERE name=?').run(name)
     audit(name+' · probe interval minutes '+data.minutes)
    })
   }else if(route==='POST /probe'){
    const last=JSON.parse(q('SELECT sample FROM agents WHERE name=?').get(name).sample)
    if(!last?.link||last.link.side!=='entry'||last.link.state!=='ready'||last.link.busy||now()-last.at>=20000||desired(name)!==last.link.mode)return send(409,{})
    if(probes.get(name)?.until>now())return send(429,{})
    probes.set(name,{until:now()+30000,mode:last.link.mode})
    audit(name+' · throughput test')
   }else if(route==='POST /link'){
    const names=[name]
    if(data.peer!=null){
     if(!valid(data.peer)||data.peer===name)return send(400,{})
     names.push(data.peer)
    }
    const rows=names.map(n=>q('SELECT sample FROM agents WHERE name=?').get(n))
    if(rows.some(r=>!r))return send(404,{})
    const readings=rows.map(r=>JSON.parse(r.sample))
    if(data.mode!==null){
     if(data.mode==='Paqet')return send(409,{})
     if(readings.some(p=>!p?.link?.allowed.includes(data.mode)||now()-p.at>=20000))return send(409,{})
     if(readings.length===2){
      const [a,b]=readings.map(p=>p.link)
      const ports=s=>JSON.stringify((s.ports||[{port:s.port,protocol:'tcp'}]).map(p=>[p.port,p.protocol]).sort())
      if(a.side===b.side||ports(a)!==ports(b))return send(409,{})
     }
    }
    tx(()=>{
     for(const n of names){
      q('INSERT OR REPLACE INTO links VALUES(?,?)').run(n,data.mode)
      log('info',n+' · requested '+(data.mode||'off'),n,user.login)
     }
    })
    for(const n of names)probes.delete(n)
   }else if(route==='POST /bench'){
    let rows
    try{rows=validate(data.rows)}catch{return send(400,{})}
    tx(()=>{q('INSERT INTO reports VALUES(?,?,?)').run(name,now(),JSON.stringify(rows));audit(name+' benchmark')})
   }else if(route==='POST /edit'){
    if(!/^[A-Z]{2}$/.test(data.country)||!valid(data.category))return send(400,{})
    tx(()=>{q('UPDATE agents SET country=?,category=? WHERE name=?').run(data.country,data.category,name);audit(name+' metadata')})
   }else if(route==='POST /revoke'){
    probes.delete(name)
    tx(()=>{q('DELETE FROM agents WHERE name=?').run(name);audit(name+' revoked','warn')})
   }else return send(404,{})
   send(200,{ok:true})
  }catch(e){if(!res.headersSent)send(e instanceof SyntaxError?400:500,{})}
 })
 const timer=setInterval(()=>{try{tick()}catch{console.error('Maintenance failed')}},5000)
 timer.unref()
 server.tick=tick
 server.once('close',()=>{clearInterval(timer);db.close()})
 server.requestTimeout=10000
 server.headersTimeout=8000
 server.setTimeout(15000,s=>s.destroy())
 return server
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 process.umask(0o077)
 const [cert,key,dir]=process.argv.slice(2)
 if(!dir)throw Error('node server.mjs CERT KEY PRIVATE_DIRECTORY')
 const s=createPanel(dir,{cert:read(cert),key:read(key)}).listen(8443,process.env.BIND||'127.0.0.1',()=>console.log('FluxPack • HTTPS 8443 • owner.token'))
 for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>s.close())
}
