import {localEngine} from './engines.mjs'
import {loadQuic} from './datagrams.mjs'
import {launch} from './carriers.mjs'
import {internal,external,validLink} from './policy.mjs'
import {readFileSync as read} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const run=promisify(execFile)
const units={Backhaul:'fluxpack-backhaul.service',Paqet:'fluxpack-paqet.service'}
async function manage(action,mode){
 await run('/usr/bin/systemctl',['--user',action,units[mode]],{timeout:8000,maxBuffer:16384})
}
export async function fromFile(path){
 const profile=JSON.parse(read(path,'utf8'))
 const {key,cert,ca,side,port,host,localPort,allowed}=profile
 const credentials=allowed.some(k=>internal.includes(k))?{key:read(key),cert:read(cert),ca:read(ca)}:null
 const local=new Map()
 const system=(action,mode)=>local.has(mode)?local.get(mode)(action):manage(action,mode)
 const supported=[]
 for(const k of allowed){
  if(k==='Paqet')continue // Pending end-to-end verification
  try{
   if(k==='QUIC')await loadQuic()
   if(k==='KCP')await WebAssembly.compile(read(new URL(import.meta.resolve('kcp-wasm/kcp.wasm'))))
   if(external.includes(k)){
    if(profile.engines&&Object.hasOwn(profile.engines,k))local.set(k,localEngine(k,profile.engines[k]))
    await system('cat',k)
   }
   supported.push(k)
  }catch{console.error('Unavailable carrier',internal.includes(k)||external.includes(k)?k:'invalid')}
 }
 return controller({credentials,host,side,port,localPort,allowed:supported,protocol:profile.protocol,ports:profile.ports},system)
}
export function controller(profile,system=manage,lease=30000){
 const {side,port,localPort,allowed}=profile
 const ports=profile.ports??[{port,localPort,protocol:profile.protocol??'tcp'}]
 const blank={ports,side,port:ports[0]?.port,localPort:ports[0]?.localPort,allowed,mode:null,active:0,opened:0,errors:0,rx:0,tx:0}
 let measurement=null,busy=false
 let state='off',live,timer,queue=Promise.resolve()
 function info(){return {...blank,...live?.stats,state,measurement,busy}}
 if(!validLink(info()))throw Error('Invalid local profile')
 async function apply(mode){
  if(mode!==null&&!allowed.includes(mode)){await apply(null);throw Error('Not allowed locally')}
  if(live?.stats.mode===mode&&state!=='failed'){
   if(external.includes(mode))await system('is-active',mode)
   return
  }
  await live?.stop()
  measurement=null
  live=null
  state='off'
  if(mode===null)return
  if(external.includes(mode)){
   live={stats:{mode},stop:()=>system('stop',mode)}
   await system('start',mode)
   await system('is-active',mode)
   state='external'
  }else{
   const group=[]
   const stop=async()=>{await Promise.all(group.map(g=>g.stop()))}
   try{
    for(const mapping of ports){
     const {port,localPort,protocol}=mapping
     group.push(await launch({...profile,port,localPort,protocol},mode))
    }
   }catch(e){await stop();throw e}
   live={stop,probe:group[0].probe,get stats(){
    const total={mode}
    for(const key of ['errors','opened','active','rx','tx'])total[key]=group.reduce((sum,g)=>sum+g.stats[key],0)
    return total
   }}
   state='ready'
  }
 }
 function set(mode){
  clearTimeout(timer)
  if(mode!==null)timer=setTimeout(()=>set(null),lease).unref()
  queue=queue.then(()=>apply(mode)).catch(()=>{
   state='failed'
   if(mode===null)timer=setTimeout(()=>set(null),5000).unref()
  })
  return queue
 }
 function measure(){
  if(!live?.probe||busy||side!=='entry')return
  const instance=live
  busy=true
  instance.probe().then(r=>{
   if(instance===live)measurement={...r,at:Date.now()}
  },()=>{if(instance===live)measurement={at:Date.now(),failed:true}}).finally(()=>{busy=false})
 }
 return {info,set,measure,close:()=>set(null)}
}
