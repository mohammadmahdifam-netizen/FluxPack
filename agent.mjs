export async function register(url,key,path){
    const next=randomBytes(32).toString('base64url'),pending=path+'.pending'
    writeFileSync(pending,next+'\n',{flag:'wx',mode:0o600})
    if(await enroll(url,key,next)!==200)throw Error('Enrollment failed. Check pending file and rotate invitation.')
    renameSync(pending,path)
    return next
}
import {randomBytes} from 'node:crypto'
import {statfsSync,writeFileSync,renameSync} from 'node:fs'
import os from 'node:os'
export async function enroll(url,key,next){
 const base=new URL(url)
 if(base.protocol!=='https:'||base.pathname!=='/'||base.username||base.password||base.search||base.hash)throw Error('HTTPS origin required')
 const response=await fetch(new URL('/enroll',base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({key:next})})
 await response.body?.cancel()
 return response.status
}
function cpuTime(){
 return os.cpus().reduce(([idle,total],{times})=>[idle+times.idle,total+Object.values(times).reduce((a,b)=>a+b,0)],[0,0])
}
let previous=cpuTime()
export function resources(){
 const [i,t]=cpuTime(),[pi,pt]=previous
 previous=[i,t]
 const {blocks,bfree}=statfsSync('/')
 return {cpu:t>pt?Math.max(0,Math.min(100,100*(1-(i-pi)/(t-pt)))):null,ram:100*(1-os.freemem()/os.totalmem()),disk:blocks?100*(1-bfree/blocks):null,os:os.platform()+'-'+os.arch(),uptime:Math.floor(os.uptime()),version:'1.0.0-dev.3'}
}
import {selfTest as testCore} from './fluxpack.mjs'
export function selfTest(){
  try{
    return testCore().ok
  }catch{return false}
}
import {readFileSync as read,statSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'

export async function publish(url,key,device,rx,tx,archive,metrics={},manager){
  const base=new URL(url)
  if(base.protocol!=='https:'||base.pathname!=='/'||base.username||base.password||base.search||base.hash)throw Error('HTTPS origin required')
  const response=await fetch(new URL('/reading',base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({device,rx,tx,archive,...metrics})})
  if(manager&&response.status===200){
   const {desired,probe}=await response.json()
   await manager.set(desired??null)
   if(probe)manager.measure()
  }
  else await response.body?.cancel()
  return response.status
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [url,device,path]=process.argv.slice(2)
  if(!path||!device||!/^[a-zA-Z0-9_.-]{1,48}$/.test(device)||['.','..'].includes(device)||statSync(path).mode&63)throw Error('agent.mjs HTTPS_ORIGIN INTERFACE PRIVATE_TOKEN_FILE (mode 600)')
  let key=read(path,'utf8').trim()
  if(!/^[a-zA-Z0-9_-]{43}$/.test(key))throw Error('Invalid token')
  const counter=n=>Number(read('/sys/class/net/'+device+'/statistics/'+n+'_bytes','utf8'))
  const archive=selfTest()
  if(process.argv[5]==='--enroll'){
    key=await register(url,key,path)
  }
  const manager=process.env.FLUX_LINK?await (await import('./controller.mjs')).fromFile(process.env.FLUX_LINK):null
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,async()=>{await manager?.close();process.exit(0)})
  let failures=0
  for(;;){
    try{
      const status=await publish(url,key,device,counter('rx'),counter('tx'),archive,{...resources(),link:manager?.info()},manager)
      if(status===403){console.error('Token rejected');await manager?.close();process.exitCode=3;break}
      if(status!==200)throw Error()
      failures=0
    }catch{failures++;console.error('Local counters or reporting unavailable')}
    await wait(Math.min(60000,5000*2**Math.min(4,failures)))
  }
}
