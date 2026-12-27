import {normalizeDrafts,normalizeSnipState,normalizeSnippetDraft} from '../components/skins/latent/snippets/snippet-model.js'
import {registerDraftRecovery} from './draft-recovery.js'
import {draftAssetIds,referencedDraftAssets} from '../db/draft-repo.js'
const copy=value=>JSON.parse(JSON.stringify(value))
export function sameSnipValue(a,b){
 if(Object.is(a,b))return true
 if(!a||!b||typeof a!=='object'||typeof b!=='object')return false
 if(Array.isArray(a)||Array.isArray(b)){
  if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(!sameSnipValue(a[i],b[i]))return false
  return true
 }
 const ka=Object.keys(a),kb=Object.keys(b)
 if(ka.length!==kb.length)return false
 for(const k of ka)if(!Object.hasOwn(b,k)||!sameSnipValue(a[k],b[k]))return false
 return true
}
/** 仅写回实际发生变更的灵感字段，保持未变数组/对象引用稳定，避免选卡/滚动触发整板派生重算。 */
export function applySnipSnapshot(store,snapshot,fieldMap){
 if(store.snipStateWorkId!==snapshot.id)store.snipStateWorkId=snapshot.id
 for(const [key,field] of Object.entries(fieldMap)){
  const next=snapshot.state[key]
  if(!sameSnipValue(store[field],next))store[field]=next
 }
 if(!sameSnipValue(store.snipDrafts,snapshot.drafts))store.snipDrafts=snapshot.drafts
 if(!sameSnipValue(store.snipPersistence,snapshot.status))store.snipPersistence=snapshot.status
}
/** Each timer owns a work ID and immutable value. Failed reads never become empty writes. */
export function createSnippetPersistence({read,write,writeSnippets,attachments,apply=()=>{},onFailure=()=>{},delay=250}){
 const sessions=new Map();let active=null,disposed=false
 const get=id=>{
  if(!sessions.has(id))sessions.set(id,{state:normalizeSnipState(null),drafts:normalizeDrafts(null),status:{reading:false,pending:false,readError:false,writeError:false},dirty:new Set(),failed:new Set(),version:{state:0,drafts:0},statePatch:{},draftPatch:{edit:{}},loaded:false,timer:null,loading:null,flushing:null})
  return sessions.get(id)
 }
 const emit=id=>{const s=get(id);s.status.pending=!!s.dirty.size;if(active===id&&!disposed)apply(copy({id,state:s.state,drafts:s.drafts,status:s.status}))}
 const key=(id,kind)=>(kind==='state'?'snipstate:':'snipdraft:')+id
 // 从引擎读取最新值，包括已卸载的编辑器和非当前作品。写入完成之前 dirty 一直保留。
 const unregister=registerDraftRecovery(()=>[...sessions].flatMap(([id,s])=>
  s.dirty.has('drafts')?[{table:'appconfig',row:{key:key(id,'drafts'),value:s.drafts}}]:[]))
 async function load(id){
  const s=get(id);if(s.loading)return s.loading
  s.status.reading=true;emit(id)
  s.loading=(async()=>{
   await Promise.all(['state','drafts'].map(async kind=>{
    try{
     const value=await read(key(id,kind))
     if(kind==='state')s.state=normalizeSnipState({...normalizeSnipState(value),...s.statePatch})
     else{
      const old=normalizeDrafts(value),patch=s.draftPatch
      s.persisted=copy(old)
      if(Object.hasOwn(patch,'quick'))old.quick=patch.quick
      if(Object.hasOwn(patch,'compose')){if(patch.compose)old.compose=copy(patch.compose);else delete old.compose}
      for(const [id,draft] of Object.entries(patch.edit)){if(draft)old.edit[id]=copy(draft);else delete old.edit[id]}
      s.drafts=old
     }
     s.failed.delete(kind)
    }catch{s.failed.add(kind)}
   }))
   s.loaded=!s.failed.size;s.status.readError=!!s.failed.size;s.status.reading=false;emit(id)
  })()
  try{await s.loading}finally{s.loading=null}
 }
 function schedule(id){const s=get(id);clearTimeout(s.timer);s.timer=setTimeout(()=>flush(id),delay)}
 function patchState(id,patch){
  const s=get(id),clean=copy(patch),next=normalizeSnipState({...s.state,...clean})
  if(sameSnipValue(s.state,next))return
  Object.assign(s.statePatch,clean);s.state=next;s.version.state++;s.dirty.add('state');emit(id);schedule(id)
 }
 function patchDrafts(id,patch){
  const s=get(id)
  if(Object.hasOwn(patch,'quick')){s.drafts.quick=String(patch.quick||'');s.draftPatch.quick=s.drafts.quick}
  function replace(target,changes,key,value) {
   const old=target[key],next=normalizeSnippetDraft(value)
   if(next){
    const ids=[...new Set([...draftAssetIds(old),...draftAssetIds(next)])]
    if(ids.length)next.tempIds=ids
    target[key]=next
   }else{
    // 放弃仍在排队的选图，也要在删除草稿落盘后再解除副本保护。
    s.releasing??=new Set()
    for(const assetId of draftAssetIds(old))s.releasing.add(assetId)
    delete target[key]
   }
   changes[key]=next
  }
  if(Object.hasOwn(patch,'compose'))replace(s.drafts,s.draftPatch,'compose',patch.compose)
  for(const [key,value] of Object.entries(patch.edit||{}))replace(s.drafts.edit,s.draftPatch.edit,key,value)
  s.version.drafts++;s.dirty.add('drafts');emit(id);schedule(id)
 }
 // 正式采纳已和草稿清理在同一事务中完成，不能再排一笔删除覆盖后来者。
 function acknowledge(id,noteId,submitted,quick){
  const s=get(id),current=noteId?s.drafts.edit[noteId]:s.drafts.compose
  if(!sameSnipValue(current,submitted))return false
  const clearQuick=!noteId&&s.drafts.quick===quick
  attachments.release(draftAssetIds(submitted))
  for(const value of [s.drafts,s.persisted,s.draftPatch]){
   if(!value)continue
   if(noteId)delete value.edit[noteId]
   else{
    delete value.compose
    if(clearQuick){
     if(value===s.draftPatch)delete value.quick
     else value.quick=''
    }
   }
  }
  if(!Object.keys(s.draftPatch.edit).length&&Object.keys(s.draftPatch).length===1)s.dirty.delete('drafts')
  if(!s.dirty.size)s.status.writeError=false
  emit(id)
  return true
 }
 async function discard(id,noteId){
  const s=get(id)
  clearTimeout(s.timer)
  if(s.loading)await s.loading
  while(s.flushing)await s.flushing
  if(s.failed.has('drafts'))return false
  const old=noteId?s.drafts.edit[noteId]:s.drafts.compose
  const quick=s.drafts.quick
  const patch=noteId?{edit:{[noteId]:null}}:{compose:null,quick:''}
  // 删除失败时仍显示原输入；另一个窗口的版本在仓储内按原值核对。
  s.flushing=(async()=>{
   try{
    await writeSnippets(id,patch,s.persisted,[])
    return acknowledge(id,noteId,old,quick)
   }catch(error){s.status.writeError=true;onFailure(error);return false}
  })()
  try{return await s.flushing}finally{s.flushing=null;emit(id);if(s.dirty.size)schedule(id)}
 }
 async function flush(id){
  const s=get(id);clearTimeout(s.timer);if(s.loading)await s.loading
  if(s.flushing){if(!await s.flushing)return false;return s.dirty.size?flush(id):true}
  s.flushing=(async()=>{
   let ok=true
   for(const kind of [...s.dirty]){
    if(s.failed.has(kind)){ok=false;continue}
    const version=s.version[kind],snapshot=copy(s[kind])
    try{
     if(kind==='drafts'&&writeSnippets){
      const patch=copy(s.draftPatch)
      const changed=[patch.compose,...Object.values(patch.edit)]
      const files=await attachments.collect(id,changed.flatMap(referencedDraftAssets))
      await writeSnippets(id,patch,s.persisted||normalizeDrafts(null),files)
      attachments.release(changed.flatMap(draftAssetIds))
      if(s.version.drafts===version&&s.releasing){attachments.release(s.releasing);s.releasing.clear()}
      s.persisted=snapshot
     }else await write(key(id,kind),snapshot)
     if(s.version[kind]===version){s.dirty.delete(kind);if(kind==='state')s.statePatch={};else s.draftPatch={edit:{}}}
    }catch(error){ok=false;onFailure(error)}
   }
   s.status.writeError=!ok&&!s.failed.size;emit(id);return ok
  })()
  let ok;try{ok=await s.flushing}finally{s.flushing=null}
  return ok&&s.dirty.size&&!s.failed.size?flush(id):ok
 }
 return {
  get active(){return active},get,patchState,patchDrafts,discard,acknowledge,
  async activate(id){active=id;if(!id)return;emit(id);const s=get(id);if(!s.loaded||!s.dirty.size)await load(id);emit(id)},
  async retry(id=active){if(!id)return true;const s=get(id);if(s.failed.size)await load(id);return flush(id)},
  flush,async flushAll(){const all=await Promise.all([...sessions.keys()].map(flush));return all.every(Boolean)},
  dispose(){disposed=true;unregister();for(const s of sessions.values())clearTimeout(s.timer)}
 }
}
