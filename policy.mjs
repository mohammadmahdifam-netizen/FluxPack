export const internal=['TCP','TCPMux','WebSocket','WSS','QUIC','KCP','FluxSplit']
export const external=['Backhaul','Paqet']
export function validLink(s){
 const natural=n=>Number.isSafeInteger(n)&&n>=0
 if(s?.ports!==undefined){
  if(!Array.isArray(s.ports)||!s.ports.length||s.ports.length>8||s.ports.some(p=>!p||
   ![p.port,p.localPort].every(v=>natural(v)&&v>0&&v<=65535)||
   !['tcp','udp','both'].includes(p.protocol)||Object.keys(p).some(k=>!['port','localPort','protocol'].includes(k))))return false
  if(new Set(s.ports.map(p=>p.port)).size!==s.ports.length||s.ports[0].port!==s.port||s.ports[0].localPort!==s.localPort)return false
 }
 const test=s?.measurement
 if(test!=null&&(!natural(test.at)||Object.keys(test).some(k=>!['ping','upload','download','at','failed'].includes(k))||
   (test.failed!==undefined&&test.failed!==true)||[test.ping,test.upload,test.download].some(n=>n!=null&&(!Number.isFinite(n)||n<0))))return false
 return s&&typeof s.busy==='boolean'&&['entry','service'].includes(s.side)&&Array.isArray(s.allowed)&&s.allowed.length<=9&&
 s.allowed.every(k=>internal.includes(k)||external.includes(k))&&
 (s.mode===null||s.allowed.includes(s.mode))&&
 ['off','ready','failed','external'].includes(s.state)&&
 [s.port,s.localPort].every(v=>natural(v)&&v>0&&v<=65535)&&
 ['rx','tx','opened','errors','active'].every(k=>natural(s[k]))&&
 Object.keys(s).every(k=>['ports','busy','measurement','side','allowed','state','mode','port','localPort','rx','tx','opened','errors','active'].includes(k))
}
