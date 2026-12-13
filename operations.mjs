import {open,valid,token,hash} from './store.mjs'
import {processFileAsync} from './fluxpack.mjs'
import './check-core.mjs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync} from 'node:fs'
process.umask(0o077)
const [dir,action,src,dst,profile='balanced']=process.argv.slice(2)
if(!dir)throw Error('operations.mjs STATE ACTION ...')
const {db,q,tx,log}=open(dir)
async function record(action,src,dst,profile){
 const cpu=process.cpuUsage()
 try{
  const {sha256,...result}=await processFileAsync(action,src,dst,{profile})
  const used=process.cpuUsage(cpu)
  const summary={...result,cpuMs:(used.user+used.system)/1000,peakKiB:process.resourceUsage().maxRSS}
  q('INSERT INTO operations VALUES(?,?)').run(Date.now(),JSON.stringify(summary))
  console.log(JSON.stringify({...summary,sha256}))
 }catch(e){
  log('error','Core '+action+' failed')
  throw e
 }
}
try{
 if(action==='user'){
  if(!valid(src)||src==='owner'||!['Administrator','Operator','Viewer','remove'].includes(dst))throw Error('Invalid account')
  const password=token()
  tx(()=>{
    if(dst==='remove')q('DELETE FROM users WHERE login=?').run(src)
    else q('INSERT OR REPLACE INTO users VALUES(?,?,?)').run(src,dst,hash(password))
    log('info','Account '+src+' → '+dst,null,'local')
  })
  if(dst!=='remove')console.log(password)
 }else if(action==='compare'){
  const tmp=mkdtempSync(join(tmpdir(),'flux-'))
  try{for(const p of ['fast','balanced','dense'])await record('pack',src,join(tmp,p),p)}
  finally{rmSync(tmp,{force:true,recursive:true})}
 }else if(['pack','verify','unpack'].includes(action))await record(action,src,dst,profile)
 else throw Error('Expected pack, unpack, verify, compare or user')
}finally{db.close()}
