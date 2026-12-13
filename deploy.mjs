import {join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {existsSync,renameSync,mkdirSync,copyFileSync,chmodSync,readFileSync,readdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {snapshot} from './backup.mjs'
import './check-core.mjs'
const files={
 panel:'policy.mjs server.mjs index.html FONT-LICENSE.txt store.mjs fluxpack.mjs check-core.mjs operations.mjs backup.mjs integrations.mjs bench.mjs',
 agent:'engines.mjs local-udp.mjs agent.mjs fluxpack.mjs carriers.mjs datagrams.mjs controller.mjs policy.mjs package.json package-lock.json',archive:'fluxpack.mjs'
}
const root=fileURLToPath(new URL('.',import.meta.url))
export async function deploy(role,action='install',base=join(homedir(),'.local/share/fluxpack')){
 if(!Object.hasOwn(files,role))throw Error('panel | agent | archive')
 const dest=join(base,role),previous=dest+'.previous',stage=dest+'.staging'
 const move=(a,b)=>{if(existsSync(b))throw Error('Destination exists: '+b);renameSync(a,b)}
 if(action==='uninstall')return move(dest,dest+'.disabled')
 if(action==='rollback'){
  if(!existsSync(previous))throw Error('Missing previous version')
  move(dest,stage)
  try{move(previous,dest)}catch(e){move(stage,dest);throw e}
  move(stage,previous)
  return
 }
 if(!['install','update'].includes(action)||existsSync(dest)!==(action==='update'))throw Error('Check installation state')
 if(action==='update'){
  if(existsSync(previous))throw Error('Archive previous installation first')
  if(readdirSync(dest).some(f=>!(role==='agent'&&f==='node_modules')&&!files[role].split(' ').includes(f)))throw Error('Move state, tokens and custom files outside installation before update')
  if(role==='panel'){
   if(!process.env.FLUX_STATE)throw Error('Set FLUX_STATE to private state directory')
   await snapshot('backup',resolve(process.env.FLUX_STATE),join(base,'before-update-'+Date.now()))
  }
 }
 mkdirSync(base,{recursive:true,mode:0o700})
 mkdirSync(stage,{mode:0o700})
 for(const f of files[role].split(' ')){
  const path=join(stage,f)
  copyFileSync(join(root,f),path)
  chmodSync(path,0o600)
  if(f.endsWith('.mjs'))execFileSync(process.execPath,['--check',path])
 }
 if(role==='agent'){
  const win=process.platform==='win32'
  const npm=win?process.execPath:'npm'
  const prefix=win?[join(process.execPath,'..','node_modules/npm/bin/npm-cli.js')]:[]
  execFileSync(npm,[...prefix,'ci','--ignore-scripts','--no-fund','--no-audit'],{cwd:stage,timeout:120000})
  execFileSync(process.execPath,['-e',"import('./controller.mjs')"],{cwd:stage})
 }
 if(!readFileSync(join(root,'fluxpack.mjs')).equals(readFileSync(join(stage,'fluxpack.mjs'))))throw Error('Core copy failed')
 execFileSync(process.execPath,[join(stage,'fluxpack.mjs'),'selftest'])
 if(action==='update')move(dest,previous)
 try{move(stage,dest)}catch(e){if(action==='update')move(previous,dest);throw e}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 process.umask(0o077)
 const [role,action]=process.argv.slice(2)
 await deploy(role,action)
 console.log(role,action||'install','OK')
}
