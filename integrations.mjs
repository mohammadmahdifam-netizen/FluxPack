export function ready(env){
  return {bot:Boolean(/^\d+:[\w-]{20,}$/.test(env.FLUX_BOT||'')&&/^-?\d+$/.test(env.FLUX_CHAT||'')),
    repo:/^[A-Za-z0-9_-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(env.FLUX_REPO||'')?env.FLUX_REPO:null}
}
export async function alertBot(env,text,request=fetch){
  if(!ready(env).bot)throw Error('no bot')
  const r=await request('https://api.telegram.org/bot'+env.FLUX_BOT+'/sendMessage',{
    method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(6000),
    body:JSON.stringify({chat_id:env.FLUX_CHAT,text:'FluxPack • '+text})})
  if(!r.ok||!(await r.json()).ok)throw Error('bot')
}
export async function latest(env,request=fetch){
  const repo=ready(env).repo
  if(!repo)throw Error('no repo')
  const r=await request('https://api.github.com/repos/'+repo+'/releases/latest',{headers:{Accept:'application/vnd.github+json','User-Agent':'FluxPack'},redirect:'error',signal:AbortSignal.timeout(6000)})
  if(!r.ok)throw Error('release')
  const {tag_name:tag}=await r.json()
  if(!/^v?\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(tag))throw Error('tag')
  return {tag,url:'https://github.com/'+repo+'/releases/tag/'+tag}
}
