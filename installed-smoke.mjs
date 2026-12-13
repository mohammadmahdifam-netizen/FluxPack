// Run from check.sh with its temporary HOME and test certificates.
import {spawn} from 'node:child_process'
import {join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {once} from 'node:events'

const root=join(homedir(),'.local/share/fluxpack')
const state=resolve('../state')
mkdirSync(state,{mode:0o700})
const origin='https://127.0.0.1:8443'
const start=(role,file,...args)=>spawn(process.execPath,[join(root,role,file),...args],
 {env:{...process.env,BIND:'127.0.0.1',FLUX_LINK:'',FLUX_CHAT:'',FLUX_BOT:''},stdio:['ignore','ignore','inherit']})
async function stop(p){
 if(!p||p.exitCode!==null||p.signalCode)return
 const exit=once(p,'exit')
 p.kill('SIGTERM')
 const timer=setTimeout(()=>p.kill('SIGKILL'),5000)
 try{await exit}finally{clearTimeout(timer)}
}
async function wait(p,fn){
 for(let i=0;i<120;i++){
  if(p.exitCode!==null||p.signalCode)throw Error('Installed process exited')
  try{if(await fn())return}catch{}
  await delay(150)
 }
 throw Error('Installed process did not become ready')
}
const owner=join(state,'owner.token')
async function request(path,data){
 const auth=Buffer.from('owner:'+readFileSync(owner,'utf8').trim()).toString('base64')
 const response=await fetch(origin+path,{method:data?'POST':'GET',headers:{Authorization:'Basic '+auth,'Content-Type':'application/json','X-Flux':'panel'},body:JSON.stringify(data),signal:AbortSignal.timeout(2000)})
 if(!response.ok)throw Error('Panel status '+response.status)
 return response.json()
}
const panel=start('panel','server.mjs',resolve('../test.crt'),resolve('../test.key'),state)
let agent
try{
 await wait(panel,async()=>existsSync(owner)&&(await request('/health')).core.ok)
 const {token}=await request('/add',{name:'loopback'})
 const file=resolve('../agent.token')
 writeFileSync(file,token,{mode:0o600,flag:'wx'})
 agent=start('agent','agent.mjs',origin,'lo',file,'--enroll')
 await wait(agent,async()=>(await request('/state'))[0]?.archive===true)
 const first=(await request('/state'))[0]
 assert.equal(first.device,'lo')
 assert.match(first.os,/^linux-/)
 assert.notEqual(readFileSync(file,'utf8').trim(),token)
 await stop(agent)
 agent=start('agent','agent.mjs',origin,'lo',file)
 await wait(agent,async()=>(await request('/state'))[0].at>first.at)
 console.log('Installed panel and Linux agent passed enrollment, counters and restart')
}finally{
 await stop(agent)
 await stop(panel)
}
