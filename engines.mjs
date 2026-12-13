import {createHash} from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import {chmodSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {basename,join,isAbsolute} from 'node:path'
import {homedir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'

const pins={
 Backhaul:{repo:'Musixal/Backhaul',version:'v0.7.2',
  x64:'57bf95c2eabeddb1152d2e94ac42f4310883ce0fb909ee2a57bd53503b2dabbc',
  arm64:'9a424c97ff16fc3f682e8314c418790d2b5bf3136e008edbb6cd402ea00999f6'},
 Paqet:{repo:'hanselime/paqet',version:'v1.0.0-alpha.21',
  x64:'4f2f69e0493746726598485ef18df43372470a1514f8021594137e522f0f4fc7',
  arm64:'be5c7b35a0a93832063e1dc7fddeb76d4597fb9de76abdfdf7b8574b775e3885'}
}
function release(mode){
 if(!Object.hasOwn(pins,mode)||process.platform!=='linux'||!['x64','arm64'].includes(process.arch))throw Error('Unsupported engine or platform')
 const {repo,version}=pins[mode]
 const arch=process.arch==='x64'?'amd64':'arm64'
 const file=mode==='Backhaul'?'backhaul_linux_'+arch+'.tar.gz':'paqet-linux-'+arch+'-'+version+'.tar.gz'
 const dir=join(homedir(),'.local/share/fluxpack/engines',mode+'-'+version)
 return {dir,arch,digest:pins[mode][process.arch],url:'https://github.com/'+repo+'/releases/download/'+version+'/'+file}
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
function extract(mode,archive){
 const {arch,digest:expected}=release(mode)
 const bytes=readFileSync(archive)
 if(digest(bytes)!==expected)throw Error('Archive SHA-256 mismatch')
 const tar=args=>execFileSync('/usr/bin/tar',args,{input:bytes,maxBuffer:64000000})
 const names=tar(['-tzf','-']).toString().split('\n')
 const wanted=mode==='Backhaul'?['backhaul']:['paqet','paqet_linux_'+arch,'paqet-linux-'+arch]
 const entries=names.filter(name=>wanted.includes(basename(name))&&!name.endsWith('/'))
 if(entries.length!==1)throw Error('Unexpected package layout')
 const binary=tar(['-xOzf','-','--',entries[0]])
 if(binary.readUInt32BE(0)!==0x7f454c46)throw Error('Expected ELF')
 return binary
}
export function binaryPath(mode){
 const {dir}=release(mode),path=join(dir,'engine')
 const expected=extract(mode,join(dir,'archive.tar.gz'))
 if(!lstatSync(path).isFile()||!expected.equals(readFileSync(path)))throw Error('Binary verification failed')
 return path
}
export function installEngine(mode){
 const {dir,url}=release(mode)
 if(existsSync(dir))return binaryPath(mode)
 const base=join(dir,'..')
 mkdirSync(base,{recursive:true,mode:0o700})
 const stage=mkdtempSync(join(base,'.stage-'))
 try{
  const archive=join(stage,'archive.tar.gz')
  execFileSync('/usr/bin/curl',['--proto','=https','--proto-redir','=https','-fsSL','--retry','2','--max-time','90','--max-filesize','64000000','-o',archive,url])
  const binary=extract(mode,archive)
  const path=join(stage,'engine')
  writeFileSync(path,binary,{mode:0o500,flag:'wx'})
  chmodSync(path,0o500)
  renameSync(stage,dir)
  return join(dir,'engine')
 }finally{if(existsSync(stage))rmSync(stage,{recursive:true,force:true})}
}

// The panel never supplies paths, arguments, executable content or configuration.
export function localEngine(mode,file){
 if(!isAbsolute(file)||process.getuid?.()===0)throw Error('Use an unprivileged agent and an absolute configuration path')
 const check=()=>{
  const st=lstatSync(file)
  if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)!==0)throw Error('Private configuration required')
 }
 let child
 const alive=()=>child&&child.exitCode===null&&child.signalCode===null
 return async action=>{
  if(action==='stop'){
   if(!alive())return
   const exited=once(child,'exit')
   child.kill('SIGTERM')
   const timer=setTimeout(()=>{if(alive())child.kill('SIGKILL')},4000)
   try{await exited}finally{clearTimeout(timer)}
   return
  }
  if(action==='is-active'){
   if(!alive())throw Error('Engine stopped')
   return
  }
  check()
  const exe=binaryPath(mode)
  if(action==='cat')return
  if(action!=='start'||alive())throw Error('Invalid lifecycle')
  const args=mode==='Backhaul'?['-c',file]:['run','-c',file]
  child=spawn(exe,args,{stdio:'ignore',env:{HOME:homedir(),PATH:'/usr/bin:/bin',LANG:'C'}})
  child.on('error',()=>{})
  await once(child,'spawn')
  await delay(800)
  if(!alive())throw Error('Engine exited at startup')
 }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 process.umask(0o077)
 console.log('Verified',installEngine(process.argv[2]))
}
