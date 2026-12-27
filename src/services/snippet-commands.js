/**
 * 灵感拼板命令总线与跨表撤销/重做引擎：
 * 把灵感捕获、正文编辑、分组拖放与「转为章节/设定」封装为带指纹乐观锁的事务变更集（applyChanges），
 * 并在撤销新建产物前全库核查是否已被其他实体引用，避免破坏跨模块关联。
 */
import {db,uid,now} from '../db/database'
import {putRow} from '../db/repo'
import {SOURCE_TABLES} from './project/normalize.js'
import {autosave} from './autosave'
import {countWords} from './wordcount.js'
import {createSnippetHistory,fingerprint,matchesSnippetContent,matchesSnippetDraft,snippetDraftBase} from './snippet-history.js'
import {editorDrafts,publishAssets} from './editor-drafts.js'
import {joinContent,splitNote,normalizeTags,normalizeLinks,normalizeImages,normalizeWebLinks,pickSnipCardColor,SNIP_CARD_COLORS,tagsAfterGroupMove} from '../components/skins/latent/snippets/snippet-model.js'

const clone=value=>JSON.parse(JSON.stringify(value)),kindTable={chapter:'chapters',mubu:'mubu',character:'characters',snippet:'snippets'}
const conflict=message=>Object.assign(new Error(message||'内容已在其他位置修改，未覆盖新数据。'),{code:'CONFLICT'})
function hasReference(row,table,target){
 const id=target.id,kind={chapters:'chapter',mubu:'mubu',snippets:'snippet',outlines:'outline'}[target.table]
 if((row.links||[]).some(l=>l.id===id&&(l.kind||l.type)===kind)||(row.aiLinks||[]).some(l=>l.id===id))return true
 if(target.table==='mubu'&&table==='mubu'&&row.parentId===id)return true
 if(target.table==='chapters'&&['olnodes','outlines','annotations'].includes(table)&&[row.refId,row.chapterId].includes(id))return true
 if(table==='lorelinks'&&((row.fromId===id&&row.fromKind===kind)||(row.toId===id&&row.toKind===kind)))return true
 if(table==='links'&&row.entityId===id)return true
 const text=[row.content,row.html,row.text,row.bio,row.description].filter(x=>typeof x==='string').join('\n')
 return !!kind&&[kind+':'+id,kind+'%3A'+encodeURIComponent(id)].some(token=>text.includes('data-dl-target="'+token+'"')||text.includes("data-dl-target='"+token+"'")||text.includes('[['+token+']]'))
}
/** All rows and source notifications commit together; expected data excludes save timestamps only. */
async function applyChanges(repo,workId,changes,{created=[],context}={}){
 const tables=[...new Set([...SOURCE_TABLES,'appconfig','wordlog'])]
 return db.transaction('rw',tables.map(t=>db.table(t)),async()=>{
  const w=await db.works.get(workId);if(!w||w.deletedAt)throw conflict('作品已不可用。')
  const projected=new Map()
  for(const c of changes){
   if(!['snippets','chapters','outlines','mubu','appconfig'].includes(c.table))throw Error('不支持的灵感操作')
   const row=await db.table(c.table).get(c.id),actual=c.scope==='order'?{order:row?.value?.order||[]}:row||null
   if(c.table==='appconfig'&&c.id!=='snipstate:'+workId)throw Error('不能修改其他作品状态')
   if(c.table!=='appconfig'&&c.after?.workId!==workId)throw Error('不能跨作品修改')
   if(fingerprint(actual)!==fingerprint(c.before))throw conflict()
   projected.set(c.table+':'+c.id,c.after)
  }
  for(const c of changes.filter(c=>c.table==='snippets')){
   const old=new Set((c.before?.links||[]).map(l=>l.kind+':'+l.id))
   for(const link of c.after.links||[]){
    if(old.has(link.kind+':'+link.id))continue
    const table=kindTable[link.kind],target=table&&(projected.get(table+':'+link.id)||await db.table(table).get(link.id))
    if(!target||target.deletedAt||target.workId!==workId)throw conflict('关联目标已不可用，请重新选择。')
   }
  }
  if(created.length){
   for(const table of SOURCE_TABLES.filter(t=>t!=='works')){
    const source=table==='links'?await db.links.toArray():await db.table(table).where('workId').equals(workId).toArray()
    for(const original of source){const row=projected.get(table+':'+original.id)||original;if(row.deletedAt)continue
     if(created.some(target=>hasReference(row,table,target)))throw conflict('新建内容已被其他条目引用，未撤销以免破坏关联。')
    }
   }
  }
  const submitted=context?.submitted&&changes.find(c=>c.table==='snippets')
  const assets=submitted?await repo.finishSnippet(workId,submitted.after,context):[]
  for(const c of changes){
   if(c.scope==='order'){const current=await db.appconfig.get(c.id);await db.appconfig.put({key:c.id,value:{...(current?.value||{}),order:c.after.order}})}
   else await putRow(c.table,clone(c.after),{recordWordDelta:c.table==='chapters',inTransaction:true})
  }
  return assets
 })
}
const instances=new WeakMap()
export function snippetCommandsFor(work,ui){
 if(instances.has(work))return instances.get(work)
 const listeners=new Set(),update=()=>listeners.forEach(fn=>fn())
 const history=createSnippetHistory({
  before:()=>autosave.flushStrict(),
  apply:(...args)=>applyChanges(editorDrafts(ui).repo,...args),changed:update,
  committed:async(workId,pending,assets)=>{
   publishAssets(work,assets)
   for(const c of pending.changes){
    if(c.scope==='order'){ui.saveSnipState({order:c.after.order,sort:pending.phase==='undo'?pending.entry.context?.beforeSort||'manual':pending.entry.context?.afterSort||'manual'},workId);continue}
    if(work.work?.id!==workId)continue
    const rows=work[c.table];if(!Array.isArray(rows))continue
    const index=rows.findIndex(r=>r.id===c.id),row=clone(c.after)
    if(index<0)rows.push(row);else rows.splice(index,1,row)
    if(c.table==='mubu')work.mubuRevision++
   }
   if(pending.phase==='execute'){
    const ctx=pending.entry.context||{}
    const session=ui.getSnipSession(workId)
    if(ctx.submitted){
     const accepted=ui.confirmSnipDraft(workId,ctx.clearDraftId,ctx.submitted,ctx.quickContent)
     if(!accepted&&ctx.clearDraftId){
      const current=session.drafts.edit[ctx.clearDraftId],source=pending.changes.find(c=>c.table==='snippets'&&c.id===ctx.clearDraftId)?.after
      if(current&&source)ui.setSnipDraft(ctx.clearDraftId,{...current,base:snippetDraftBase(source)},workId)
     }
    }else if(ctx.clearQuick&&session.drafts.quick===ctx.quickContent)ui.saveSnipDrafts({quick:''},workId)
   }
   update()
  }
 })
 const currentId=()=>{if(!work.work?.id)throw Error('请先打开作品');return work.work.id}
 const readNote=async(id,workId)=>{const row=await db.snippets.get(id);if(!row||row.workId!==workId)throw conflict('灵感已不可用。');return row}
 const run=prepare=>{const workId=currentId();return history.execute(workId,()=>prepare(workId))}
 const change=(table,before,after)=>({table,id:after.id,before:before?clone(before):null,after:clone(after)})
 const api={
  history,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
  async refresh(workId=currentId()){
   const bundle=await Promise.all(['snippets','chapters','outlines','mubu'].map(t=>db.table(t).where('workId').equals(workId).toArray()))
   if(work.work?.id===workId)['snippets','chapters','outlines','mubu'].forEach((t,i)=>work[t]=bundle[i])
  },
  capture(content,tags=[],quickContent=content,extras={}){return run(async workId=>{
   const t=now()
   const cardColor=Object.hasOwn(SNIP_CARD_COLORS,extras?.cardColor)?extras.cardColor:pickSnipCardColor()
   const images=normalizeImages(extras?.images),webLinks=normalizeWebLinks(extras?.webLinks)
   const row={
    id:uid(),workId,content,tags:normalizeTags(tags),links:[],cardColor,
    ...(images.length?{images}:{}),
    ...(webLinks.length?{webLinks}:{}),
    createdAt:t,updatedAt:t,deletedAt:null
   }
   return {changes:[change('snippets',null,row)],createdIds:[row.id],result:{id:row.id},context:{clearQuick:true,quickContent,submitted:extras.submitted}}
  })},
  patch(id,patch,{expected,expectedContent,expectedDraft,clearDraft=false,submitted}={}){return run(async workId=>{
   const before=await readNote(id,workId)
   if((expected&&fingerprint(before)!==expected)||(expectedContent&&!matchesSnippetContent(before,expectedContent))||
      (expectedDraft&&(before.deletedAt||!matchesSnippetDraft(before,expectedDraft))))throw conflict('原片段已变化，草稿已保留，请核对后重新保存。')
   const after={...clone(before),...(typeof patch==='function'?patch(clone(before)):patch)}
   return {changes:fingerprint(before)===fingerprint(after)?[]:[change('snippets',before,after)],result:{id},context:clearDraft?{clearDraftId:id,submitted}:{}}
  })},
  order(order){return run(async workId=>{
   const row=await db.appconfig.get('snipstate:'+workId),before={order:row?.value?.order||[]}
   return {changes:[{table:'appconfig',id:'snipstate:'+workId,scope:'order',before,after:{order}}],context:{beforeSort:ui.snipSort,afterSort:'manual'}}
  })},
  moveToGroup(id,from,to,order){return run(async workId=>{
   const before=await readNote(id,workId)
   const tags=tagsAfterGroupMove(before.tags,from,to)
   if(before.deletedAt||!tags)throw conflict('片段已离开原分组，请重新拖动。')
   const after={...clone(before),tags},row=await db.appconfig.get('snipstate:'+workId)
   return {changes:[change('snippets',before,after),{table:'appconfig',id:'snipstate:'+workId,scope:'order',before:{order:row?.value?.order||[]},after:{order}}],context:{beforeSort:ui.snipSort,afterSort:'manual'}}
  })},
  convert(id,kind,dest){return run(async workId=>{
   const source=await readNote(id,workId),{title,body}=splitNote(source),t=now(),targetId=uid(),changes=[]
   if(kind==='chapter'){
    const volume=dest?await db.volumes.get(dest):null
    if(dest&&(!volume||volume.deletedAt||volume.workId!==workId))throw conflict('分卷已不可用。')
    const all=await db.chapters.where('workId').equals(workId).toArray(),sortOrder=Math.max(-1000,...all.filter(c=>!c.deletedAt&&(c.volumeId||null)===(dest||null)).map(c=>c.sortOrder||0))+1000
    const row={id:targetId,workId,volumeId:dest||null,title:title||'灵感章节',content:body,fmt:'text',wordCount:countWords(body),status:'draft',sortOrder,createdAt:t,updatedAt:t,deletedAt:null}
    changes.push(change('chapters',null,row),change('outlines',null,{id:uid(),workId,level:'chapter',refId:targetId,content:'',createdAt:t,updatedAt:t,deletedAt:null}))
   }else{
    const all=await db.mubu.where('workId').equals(workId).toArray(),parent=dest?all.find(n=>n.id===dest&&!n.deletedAt):null
    if(dest&&!parent)throw conflict('设定位置已不可用。')
    const sortOrder=Math.max(-1000,...all.filter(n=>!n.deletedAt&&(n.parentId||null)===(dest||null)).map(n=>n.sortOrder||0))+1000
    const node={id:targetId,workId,parentId:dest||null,text:title||'新设定',html:null,sortOrder,fold:false,createdAt:t,updatedAt:t,deletedAt:null}
    changes.push(change('mubu',null,node))
    if(body)changes.push(change('mubu',null,{...node,id:uid(),parentId:targetId,text:body,sortOrder:0}))
   }
   const after={...clone(source),links:normalizeLinks([...(source.links||[]),{kind:kind==='chapter'?'chapter':'mubu',id:targetId}])}
   changes.push(change('snippets',source,after))
   return {changes,createdIds:changes.filter(c=>!c.before).map(c=>c.id),result:{id:targetId,kind:kind==='chapter'?'chapter':'mubu',sourceId:id}}
  })},
  step:direction=>history.step(currentId(),direction),retry:()=>history.retry(currentId())
 }
 instances.set(work,api);return api
}
