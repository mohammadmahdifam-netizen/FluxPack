import {localSource,localTarget} from './local-udp.mjs'
import net from 'node:net'
import tls from 'node:tls'
import http from 'node:http'
import https from 'node:https'
import h2 from 'node:http2'
import {Duplex} from 'node:stream'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {WebSocketServer,WebSocket,createWebSocketStream} from 'ws'
import {datagrams} from './datagrams.mjs'

export const modes=['TCP','TCPMux','WebSocket','WSS','QUIC','KCP','FluxSplit']
const waitFor=async(s,event)=>{
 try{await once(s,event,{signal:AbortSignal.timeout(9000)});return s}
 catch(e){s.destroy?.();s.terminate?.();throw e}
}
export async function launch(config,mode){
 const {side,host,port,localPort,credentials}=config
 if(!modes.includes(mode)||!['entry','service'].includes(side)||!net.isIPv4(host)||
    ![port,localPort].every(v=>Number.isInteger(v)&&v>0&&v<=65535)||
    !credentials?.ca||!credentials.cert||!credentials.key)throw Error('Invalid local profile')
 const protocol=config.protocol??'tcp'
 if(!['tcp','udp','both'].includes(protocol))throw Error('Invalid protocol')
 const service=side==='service'
 const opts={...credentials,minVersion:'TLSv1.3',rejectUnauthorized:true,requestCert:true,handshakeTimeout:8000}
 const target={host,port,...opts}
 const address='https://'+host+':'+port
 const local={host:'127.0.0.1',port:localPort}
 const stats={mode,side,port,localPort,active:0,opened:0,errors:0,rx:0,tx:0}
 const handles=new Set(),cleanup=[]
 let stopped=false,listener
 function track(s){
  if(stopped){s.destroy();return s}
  if(handles.has(s))return s
  handles.add(s)
  s.on('error',()=>{stats.errors++;s.destroy()})
  s.once('close',()=>handles.delete(s))
  return s
 }
 function bridge(a,b){
  if(stopped||a.destroyed||b.destroyed){a.destroy();b.destroy();return}
  stats.opened++;stats.active++
  let done=false
  const end=()=>{if(done)return;done=true;stats.active--;a.destroy();b.destroy()}
  a.once('close',end);b.once('close',end)
  a.on('data',d=>stats.tx+=d.length)
  b.on('data',d=>stats.rx+=d.length)
  a.pipe(b);b.pipe(a)
 }
 function deliver(remote){
  if(stopped||stats.active>=64||handles.size>300){remote.destroy();return}
  const timer=setTimeout(()=>remote.destroy(),10000)
  remote.once('close',()=>clearTimeout(timer))
  remote.once('data',chunk=>{
   clearTimeout(timer)
   remote.pause()
   if(chunk[0]===2){
    if(chunk.length!==1){remote.destroy();return}
    const guard=setTimeout(()=>remote.destroy(),15000)
    remote.once('close',()=>clearTimeout(guard))
    remote.write(Buffer.of(2))
    let count=0
    remote.on('data',b=>{
     if(count===262144&&b.length===1&&b[0]===4){count++;remote.write(randomBytes(262144));return}
     count+=b.length
     if(count>262144){remote.destroy();return}
     if(count===262144){remote.write(Buffer.of(3))}
    })
    remote.resume()
    return
   }
   if(chunk[0]===3&&protocol!=='tcp'){
    if(chunk.length>1)remote.unshift(chunk.subarray(1))
    localTarget(remote,localPort,stats)
    return
   }
   if(chunk[0]!==1||protocol==='udp'){remote.destroy();return}
   if(chunk.length>1)remote.unshift(chunk.subarray(1))
   forward(remote)
  })
 }
 function forward(remote){
  const dest=track(net.connect(local))
  dest.setTimeout(8000,()=>dest.destroy())
  dest.once('connect',()=>dest.setTimeout(0))
  bridge(dest,remote)
 }
 const inside=tls.createServer(opts,s=>deliver(track(s)))
 function secure(raw){
  track(raw)
  inside.emit('connection',raw)
 }
 async function wrap(raw){
  track(raw)
  const s=track(tls.connect({...opts,host,socket:raw}))
  s.once('close',()=>raw.destroy())
  return waitFor(s,'secureConnect')
 }
 let dial=()=>waitFor(track(tls.connect(target)),'secureConnect')
 if(mode==='TCP'&&service)listener=tls.createServer(opts,s=>deliver(track(s)))
 if(mode==='TCPMux'){
  if(service){
   listener=h2.createSecureServer({...opts,settings:{maxConcurrentStreams:64}})
   listener.on('session',track)
   listener.on('stream',(s,h)=>{
    track(s)
    if(h[':method']!=='POST'||h[':path']!=='/stream'){s.respond({':status':404});s.end();return}
    s.respond({':status':200});deliver(s)
   })
  }else{
   let session
   dial=async()=>{
    if(!session||session.closed||session.destroyed)session=track(h2.connect(address,{...opts,servername:''}))
    const s=track(session.request({':method':'POST',':path':'/stream'},{endStream:false}))
    const [headers]=await once(s,'response',{signal:AbortSignal.timeout(9000)}).catch(e=>{s.destroy();throw e})
    if(headers[':status']!==200){s.destroy();throw Error('Stream rejected')}
    return s
   }
  }
 }
 if(mode==='WebSocket'||mode==='WSS'){
  const outer=mode==='WSS'
  const wsOpts={maxPayload:1048576,perMessageDeflate:false}
  if(service){
   listener=outer?https.createServer(opts):http.createServer()
   listener.on('request',(_,res)=>{res.writeHead(404);res.end()})
   const wss=new WebSocketServer({...wsOpts,server:listener,path:'/stream'})
   wss.on('connection',ws=>{
    ws.on('error',()=>ws.terminate())
    const s=createWebSocketStream(ws)
    if(outer)deliver(track(s));else secure(s)
   })
   cleanup.push(()=>{for(const ws of wss.clients)ws.terminate();wss.close()})
  }else dial=async()=>{
   const ws=new WebSocket((outer?'wss':'ws')+'://'+host+':'+port+'/stream',{...wsOpts,...opts,handshakeTimeout:8000})
   ws.on('error',()=>ws.terminate())
   await waitFor(ws,'open')
   const s=createWebSocketStream(ws)
   return outer?track(s):wrap(s)
  }
 }
 if(mode==='FluxSplit'){
  const connect=dial
  function combine(inbound,outbound){
   const stream=track(Duplex.from({readable:inbound,writable:outbound}))
   const stop=()=>{inbound.destroy();outbound.destroy();stream.destroy()}
   for(const s of [inbound,outbound,stream])s.once('close',stop)
   return stream
  }
  if(service){
   const pending=new Map()
   listener=tls.createServer(opts,s=>{
    track(s)
    s.setTimeout(8000,()=>s.destroy())
    function start(){
     const header=s.read(17)
     if(!header)return
     s.off('readable',start)
     const id=s.getPeerCertificate().fingerprint256+header.subarray(1).toString('hex')
     const direction=header[0],pair=pending.get(id)
     if(direction>1||pair?.direction===direction||pending.size>=128){s.destroy();return}
     if(!pair){
      pending.set(id,{s,direction})
      s.once('close',()=>{if(pending.get(id)?.s===s)pending.delete(id)})
      return
     }
     pending.delete(id);s.setTimeout(0);pair.s.setTimeout(0)
     deliver(direction===0?combine(s,pair.s):combine(pair.s,s))
    }
    s.on('readable',start)
   })
  }else dial=async()=>{
   const id=randomBytes(16),a=await connect()
   try{
    const b=await connect()
    a.write(Buffer.concat([Buffer.of(0),id]));b.write(Buffer.concat([Buffer.of(1),id]))
    return combine(b,a)
   }catch(e){a.destroy();throw e}
  }
 }
 if(mode==='KCP'||mode==='QUIC'){
  const adapter=await datagrams({mode,service,host,port,credentials,deliver:s=>deliver(track(s)),secure})
  cleanup.push(adapter.close)
  dial=async()=>mode==='KCP'?wrap(await adapter.connect()):track(await adapter.connect())
 }
 if(!service&&protocol!=='udp')listener=net.createServer({pauseOnConnect:true},async socket=>{
  track(socket)
  if(handles.size>260){socket.destroy();return}
  try{const remote=await dial();remote.write(Buffer.of(1));bridge(socket,remote)}catch{stats.errors++;socket.destroy()}
 })
 async function stop(){
  stopped=true
  listener?.close()
  for(const s of handles)s.destroy()
  for(const fn of cleanup)await fn()
 }
 if(listener){
  listener.maxConnections=160
  listener.on('error',()=>stats.errors++)
  if(service)listener.on('connection',track)
  try{await waitFor(listener.listen(service?{host,port}:local),'listening')}
  catch(e){await stop();throw e}
 }
 if(!service&&protocol!=='tcp'){
  try{cleanup.push(await localSource(localPort,dial,stats))}
  catch(e){await stop();throw e}
 }
 async function probe(){
  if(service||stopped)throw Error('Entry required')
  const s=await dial()
  const timer=setTimeout(()=>s.destroy(),15000)
  try{
   const block=randomBytes(262144),start=performance.now()
   s.write(Buffer.of(2))
   let ping,upload,received=0,t0
   for await(const b of s){
    if(ping===undefined){
     if(b.length!==1||b[0]!==2)throw Error('Bad echo')
     ping=performance.now()-start
     t0=performance.now()
     s.write(block)
     continue
    }
    const now=performance.now()
    if(upload===undefined){
     if(b.length!==1||b[0]!==3)throw Error('Bad receipt')
     upload=block.length*.008/(now-t0)
     t0=now;s.write(Buffer.of(4));continue
    }
    received+=b.length
    if(received===block.length){
     const downMs=now-t0
     return {ping,upload,download:downMs>0?received*.008/downMs:null}
    }
   }
   throw Error('Probe incomplete')
  }finally{clearTimeout(timer);s.destroy()}
 }
 return {stats,stop,probe}
}
