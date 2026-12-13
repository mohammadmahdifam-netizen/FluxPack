export const methods=['TCP','TCPMux','WebSocket','WSS','QUIC','KCP','Paqet','FluxSplit','Backhaul']
export function validate(rows){
  if(!Array.isArray(rows)||!rows.length||rows.length>methods.length)throw Error('rows')
  const seen=new Set()
  return rows.map(({method,ok,ping,upload,loss,...extra})=>{
    if(method===['CP','Tunnel'].join('-'))method='FluxSplit'
    if(!methods.includes(method)||seen.has(method)||typeof ok!=='boolean')throw Error('invalid method')
    seen.add(method)
    if(!ok)return {method,ok}
    if(![ping,upload,loss].every(Number.isFinite)||ping<=0||ping>60000||upload<=0||upload>1e7||loss<0||loss>=100)throw Error('invalid measurement')
    const result={method,ok,ping,upload,loss}
    for(const k of criteria.slice(3)){
      const n=extra[k]
      if(n==null)continue
      if(!Number.isFinite(n)||n<0||n>(['cpu','ram','stability'].includes(k)?100:1e9))throw Error('metric')
      result[k]=n
    }
    return result
  })
}
export function rank(rows,weight=50){
  if(!Number.isFinite(weight)||weight<0||weight>100)throw Error('weight')
  const measured=rows.length?validate(rows):[]
  const eligible=measured.filter(x=>x.ok)
  const low=Math.min(...eligible.map(x=>x.ping)),high=Math.max(...eligible.map(x=>x.upload))
  return methods.map(method=>{
    const row=measured.find(x=>x.method===method)
    if(!row?.ok)return {method,status:row?'failed':'unknown',score:null}
    return {...row,status:'ok',score:(weight*(low/row.ping)+(100-weight)*(row.upload/high))*(1-row.loss/100)}
  }).sort((a,b)=>(b.score??-1)-(a.score??-1)||(a.ping||Infinity)-(b.ping||Infinity)||((b.upload||0)-(a.upload||0)))
}
export const criteria=['ping','upload','loss','latency','p95','jitter','download','cpu','ram','stability','ratio']
export function weighted(rows,weights){
 const list=rank(rows)
 const fields=criteria.filter(k=>weights[k]>0)
 if(fields.some(k=>!Number.isFinite(weights[k])||weights[k]>100))throw Error('weights')
 const eligible=list.filter(r=>r.ok&&fields.length&&fields.every(k=>Number.isFinite(r[k])))
 const total=fields.reduce((n,k)=>n+weights[k],0)
 for(const r of list){
  r.score=null
  if(!eligible.includes(r))continue
  r.score=0
  for(const k of fields){
   const series=eligible.map(x=>x[k]),low=Math.min(...series),high=Math.max(...series)
   const higher=['upload','download','stability'].includes(k)
   const normalized=high===low?1:(higher?r[k]-low:high-r[k])/(high-low)
   r.score+=normalized*weights[k]/total*100
  }
  r.score=Math.min(100,r.score)
 }
 return list.sort((a,b)=>(b.score??-1)-(a.score??-1))
}
