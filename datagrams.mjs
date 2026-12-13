import dgram from 'node:dgram'
import {Duplex} from 'node:stream'
import {once} from 'node:events'
import {createHmac,randomBytes,randomFillSync,timingSafeEqual} from 'node:crypto'
import {readFileSync} from 'node:fs'

export async function loadQuic(){
 const pkg=process.platform==='linux'&&process.arch==='arm64'
   ?await import('@infisical/quic'):await import('@matrixai/quic')
 const api=pkg.default??pkg
 if(!api.QUICClient||!api.QUICServer||!api.events)throw Error('Missing native QUIC binding')
 return api
}
export async function datagrams(o){
 if(o.mode==='KCP')return kcp(o)
 const {QUICClient,QUICServer,events}=await loadQuic()
 const {host,port,credentials,service,deliver}=o
 const config={...credentials,verifyPeer:true,applicationProtos:['fluxpack/1'],maxIdleTimeout:30000}
 const sign=async(k,d)=>Uint8Array.from(createHmac('sha256',Buffer.from(k)).update(Buffer.from(d)).digest()).buffer
 const ops={sign,verify:async(k,d,s)=>{const a=Buffer.from(await sign(k,d)),b=Buffer.from(s);return a.length===b.length&&timingSafeEqual(a,b)},randomBytes:async b=>{randomFillSync(new Uint8Array(b))}}
 const stream=s=>Duplex.fromWeb({readable:s.readable,writable:s.writable})
 if(service){
  const server=new QUICServer({crypto:{ops,key:randomBytes(32)},config,minIdleTimeout:8000})
  server.addEventListener(events.EventQUICServerConnection.name,e=>{
   e.detail.addEventListener(events.EventQUICConnectionStream.name,event=>deliver(stream(event.detail)))
  })
  await server.start({host,port})
  return {close:()=>server.stop({force:true})}
 }
 let connecting,closed=false
 return {
  async connect(){
   if(!connecting){
    const p=connecting=QUICClient.createQUICClient({host,port,serverName:'fluxpack.internal',crypto:{ops},config},{timer:8000})
    const clear=()=>{if(connecting===p)connecting=null}
    p.then(c=>c.closedP.then(clear,clear),clear)
   }
   const client=await connecting
   if(closed)throw Error('Closed')
   return stream(client.connection.newStream())
  },
  async close(){
   closed=true
   if(connecting){const c=await connecting.catch(()=>null);await c?.destroy({force:true})}
  }
 }
}

// A separate WASM memory per channel bounds the lifetime of native allocations.
// Acknowledge one application chunk before taking the next from the stream.
async function kcp({service,host,port,secure}){
 const mod=await WebAssembly.compile(readFileSync(new URL(import.meta.resolve('kcp-wasm/kcp.wasm'))))
 const udp=dgram.createSocket('udp4'),channels=new Map()
 let closed=false
 udp.on('error',()=>{for(const s of channels.values())s.destroy()})
 await once(udp.bind(service?port:0,service?host:'0.0.0.0'),'listening')
 function make(peer,address,id,conv){
  let active=true,canRead=true,ack,last=Date.now(),timer
  const w=new WebAssembly.Instance(mod,{env:{output:(_,ptr,size)=>{
   if(!closed&&active)udp.send(Buffer.from(w.memory.buffer.slice(ptr,ptr+size)),peer,address,err=>{if(err)s.destroy()})
   return 0
  }}}).exports
  const handle=w.create(conv),buf=w.malloc(32768)
  w.setmtu(handle,1200);w.nodelay(handle,1,20,2,0)
  function send(bytes){
   new Uint8Array(w.memory.buffer,buf,bytes.length).set(bytes)
   w.send(handle,buf,bytes.length)
  }
  const s=new Duplex({
   read(){canRead=true},
   write(bytes,enc,done){
    let pos=0
    function next(){
     if(pos>=bytes.length){ack=null;done();return}
     const chunk=bytes.subarray(pos,pos+16384)
     pos+=chunk.length
     ack=next
     send(Buffer.concat([Buffer.of(1),chunk]))
    }
    next()
   },
   final(cb){send(Buffer.of(2));setTimeout(cb,150).unref()},
   destroy(err,cb){
    active=false;channels.delete(id);clearInterval(timer);cb(err)
   }
  })
  s.on('error',()=>s.destroy())
  s.ingest=msg=>{
   try{
    new Uint8Array(w.memory.buffer,buf,msg.length).set(msg)
    w.input(handle,buf,msg.length)
   }catch{s.destroy()}
  }
  timer=setInterval(()=>{
   if(Date.now()-last>30000||w.memory.buffer.byteLength>8388608){s.destroy();return}
   try{
    w.update(handle,performance.now())
    while(active&&canRead){
     const n=w.recv(handle,buf,32768)
     if(n<1)break
     last=Date.now()
     const packet=Buffer.from(w.memory.buffer.slice(buf,buf+n))
     if(packet[0]===0)ack?.()
     else if(packet[0]===1){canRead=s.push(packet.subarray(1));send(Buffer.of(0))}
     else {s.push(null);break}
    }
   }catch{s.destroy()}
  },10)
  channels.set(id,s)
  return s
 }
 udp.on('message',(msg,r)=>{
  if(msg.length<24||msg.length>1200||closed)return
  const conv=msg.readUInt32LE(),id=r.address+':'+r.port+':'+conv
  if(!channels.has(id)&&service&&channels.size<32&&msg[4]===81&&msg.readUInt32LE(12)===0)secure(make(r.port,r.address,id,conv))
  channels.get(id)?.ingest(msg)
 })
 return {
  connect(){
   if(channels.size>=32||closed)throw Error('Capacity')
   const n=randomBytes(4).readUInt32LE()
   return make(port,host,host+':'+port+':'+n,n)
  },
  close(){closed=true;for(const s of channels.values())s.destroy();udp.close()}
 }
}
