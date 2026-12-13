import {DatabaseSync,backup} from 'node:sqlite'
import {join} from 'node:path'
import {mkdirSync,readFileSync as read,writeFileSync as write,copyFileSync} from 'node:fs'
import {hash} from './store.mjs'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {pathToFileURL} from 'node:url'

async function checksum(path){
 const h=createHash('sha256')
 for await(const b of createReadStream(path))h.update(b)
 return h.digest('hex')
}
function inspect(path){
 const db=new DatabaseSync(path,{readOnly:true})
 try{
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||
     db.prepare('PRAGMA user_version').get().user_version!==1||
     db.prepare('PRAGMA foreign_key_check').get())throw Error('Invalid DB')
  db.prepare('SELECT digest FROM agents LIMIT 1').get()
 }finally{db.close()}
}
export async function snapshot(action,src,dst){
 const from=join(src,'flux.db'),owner=join(src,'owner.token')
 if(!['backup','verify','restore'].includes(action))throw Error('backup | verify | restore')
 if(!/^[-_a-zA-Z0-9]{43}$/.test(read(owner,'utf8').trim()))throw Error('Invalid owner')
 inspect(from)
 if(action!=='backup'){
  const sums=JSON.parse(read(join(src,'checksums.json'),'utf8'))
  if(sums.db!==await checksum(from)||sums.owner!==hash(read(owner)))throw Error('Checksum mismatch')
  if(action==='verify')return
 }
 mkdirSync(dst,{mode:0o700})
 const target=join(dst,'flux.db')
 copyFileSync(owner,join(dst,'owner.token'))
 if(action==='backup'){
  const source=new DatabaseSync(from,{readOnly:true})
  try{await backup(source,target)}finally{source.close()}
  inspect(target)
  write(join(dst,'checksums.json'),JSON.stringify({db:await checksum(target),owner:hash(read(join(dst,'owner.token')))}),{mode:0o600})
 }else{
  copyFileSync(from,target)
  inspect(target)
 }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 process.umask(0o077)
 const [action,src,dst]=process.argv.slice(2)
 if(action==='scheduled')await snapshot('backup',src,join(dst,'snapshot-'+Date.now()))
 else await snapshot(action,src,dst)
 console.log('OK')
}
