import dgram from 'node:dgram'
import {once} from 'node:events'

// Frame only the payload. Destination addresses never come from the network.
const MAX=65507
function send(stream,packet,stats){
 if(stream.destroyed||stream.writableLength>262144){stats.errors++;return}
 const prefix=Buffer.alloc(2)
 prefix.writeUInt16BE(packet.length)
 stream.write(Buffer.concat([prefix,packet]))
 stats.tx+=packet.length
}
function receive(stream,write,stats){
 let buffer=Buffer.alloc(0)
 let timer
 const touch=()=>{clearTimeout(timer);timer=setTimeout(()=>stream.destroy(),30000).unref()}
 touch()
 stats.opened++;stats.active++
 stream.once('close',()=>{clearTimeout(timer);stats.active--})
 stream.on('data',data=>{
  touch()
  buffer=Buffer.concat([buffer,data])
  while(buffer.length>=2){
   const size=buffer.readUInt16BE()
   if(size>MAX){stats.errors++;stream.destroy();return}
   if(buffer.length<2+size)break
   const packet=buffer.subarray(2,2+size)
   buffer=buffer.subarray(2+size)
   stats.rx+=size
   try{write(packet)}catch{stats.errors++;stream.destroy();return}
  }
 })
 stream.resume()
 return touch
}
export function localTarget(stream,port,stats){
 const socket=dgram.createSocket('udp4')
 socket.on('error',()=>{stats.errors++;stream.destroy()})
 stream.once('close',()=>{try{socket.close()}catch{}})
 socket.connect(port,'127.0.0.1',()=>{
  if(stream.destroyed)return
  const touch=receive(stream,p=>socket.send(p),stats)
  socket.on('message',p=>{touch();send(stream,p,stats)})
 })
}
export async function localSource(port,dial,stats){
 const socket=dgram.createSocket('udp4'),clients=new Map()
 let closed=false
 socket.on('error',()=>stats.errors++)
 socket.on('message',(packet,peer)=>{
  if(closed||peer.address!=='127.0.0.1')return
  const id=peer.port
  let c=clients.get(id)
  if(!c){
   if(clients.size>=32){stats.errors++;return}
   c={queue:[],size:0}
   clients.set(id,c)
   dial().then(stream=>{
    if(closed||stream.destroyed){clients.delete(id);stream.destroy();return}
    c.stream=stream
    stream.once('close',()=>clients.delete(id))
    stream.write(Buffer.of(3))
    c.touch=receive(stream,p=>socket.send(p,id,'127.0.0.1'),stats)
    for(const p of c.queue)send(stream,p,stats)
    c.queue=[]
   }).catch(()=>{stats.errors++;clients.delete(id)})
  }
  if(c.stream){c.touch();send(c.stream,packet,stats)}
  else if(c.queue.length<32&&c.size+packet.length<=262144){c.queue.push(packet);c.size+=packet.length}
  else stats.errors++
 })
 await once(socket.bind(port,'127.0.0.1'),'listening')
 return ()=>{closed=true;socket.close();for(const c of clients.values())c.stream?.destroy()}
}
