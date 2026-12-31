import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { computed,ref,shallowRef,triggerRef,watch,watchEffect } from 'vue'
import { parse, compileScript } from '@vue/compiler-sfc'
import { emptyBoard,planBoardChange } from '../src/services/outline-board.js'
import * as covers from '../src/components/skins/latent/outline/outline-cover.js'

const src='data:image/webp;base64,AA=='
const assetId='reader-'+'b'.repeat(64)
const {coverOf,cropStyle,imageTargetCurrent,appendIllustration,currentGalleryImage}=covers

test('图源逐张过滤，焦点裁切边界不改变原文件，参考图仅对便签生效',()=>{
  for (const url of ['javascript:alert(1)','file:///disk/private.png','data:image/svg+xml;base64,AA==','https://user:secret@invalid.invalid']) {
    assert.equal(coverOf({readerCover:{src:url}}),null)
  }
  const raw={src,assetId,alt:'海图',zoom:8,x:-30,y:50,reference:true}
  const cover=coverOf({kind:'note',readerCover:raw})
  assert.deepEqual(cover,{...raw,zoom:3,x:0})
  assert.deepEqual(cropStyle(cover),{objectPosition:'0% 50%',transformOrigin:'0% 50%',transform:'scale(3)'})
  assert.equal(raw.zoom,8)
  assert.equal(coverOf({kind:'event',readerCover:raw}).reference,false)
  assert.equal(coverOf({readerCover:{...raw,assetId:'other'}}),null)
})

test('追加到文末只提交 html，原有富文本和纯文本按原样保留，章节与卷不接受插图',()=>{
  const markup='<img class="lore-image">'
  const html='<p  data-keep="yes">未 改</p>'
  const n={id:'a',kind:'event',text:'<原>&\n稿',html}
  assert.deepEqual(appendIllustration(n,markup),{id:n.id,html:html+markup})
  assert.equal(appendIllustration({...n,html:null},markup).html,'&lt;原&gt;&amp;\n稿'+markup)
  assert.equal(n.html,html)
  for(const kind of ['anchor','volume']) assert.equal(appendIllustration({...n,kind},markup),null)
})

function fixture() {
  const owner={id:'book'}
  const node={id:'a',workId:'book',parentId:null,kind:'event',title:'原题',text:'原文',html:'<b>原文</b>',rels:[]}
  const request={owner,node,scopeId:null,original:{...node},board:emptyBoard('book'),valid:()=>true,ratio:1.5}
  const plans=[]
  const work={
    work:owner,tab:'outline',outlineView:'canvas',olnodes:[node],assets:[{id:assetId,workId:'book'}],
    olnodeCanWrite(n){return !this.locked || (n!==this.locked && n?.id!==this.locked)},
    olnodeApplyBoard(board,nodePatch){
      const plan=planBoardChange({workId:'book',nodes:work.olnodes,board:null},{board,nodePatch})
      if(plan)plans.push(plan)
      return !!plan
    }
  }
  return {owner,node,work,request,plans}
}
test('切书、节点替换、移锁、换层、正文更改和输入法组词期间不允许写入',()=>{
  const f=fixture(),{work,request,node}=f
  assert.ok(imageTargetCurrent(request,work,false))
  assert.ok(!imageTargetCurrent(request,work,true))
  for(const patch of [{work:{id:'book'}},{tab:'lore'},{outlineView:'text'},{locked:'a'},{olnodes:[{...node}]}]){
    assert.ok(!imageTargetCurrent(request,{...work,...patch},false))
  }
  assert.ok(!imageTargetCurrent({...request,valid:()=>false},work,false))
  node.parentId='new'
  assert.ok(!imageTargetCurrent(request,work,false))
  node.parentId=null
  node.text='修改'
  assert.ok(!imageTargetCurrent(request,work,false))
})
test('图库不接受跨作品附件、其他作品节点、隐藏图及过期原文',()=>{
  const {work,node}=fixture()
  const item={node,html:node.html,assetId}
  assert.ok(currentGalleryImage(work,item))
  assert.ok(!currentGalleryImage(work,{...item,hidden:true}))
  assert.ok(!currentGalleryImage(work,{...item,html:'旧稿'}))
  assert.ok(!currentGalleryImage({...work,work:{id:'other'}},item))
  work.assets[0].workId='other'
  assert.ok(!currentGalleryImage(work,item))
})

// 只执行弹窗 setup 的真实处理函数。模拟解码和图库，绝不访问当前作品或磁盘附件。
function setup(f,prepare) {
  const filename='OutlineCanvasImages.vue'
  const path=new URL('../src/components/skins/latent/outline/'+filename,import.meta.url)
  const {descriptor}=parse(readFileSync(path,'utf8'),{filename})
  const {scriptSetupAst}=compileScript(descriptor,{id:filename,inlineTemplate:true})
  const script=scriptSetupAst.filter(s=>s.type!=='ImportDeclaration')
    .map(s=>descriptor.scriptSetup.content.slice(s.start,s.end)).join('\n')
  const env={...covers,computed,ref,shallowRef,triggerRef,watch,watchEffect,
    defineProps:()=>({request:f.request}),defineEmits:()=>()=>{},onMounted:()=>{},onBeforeUnmount:()=>{},
    useWorkStore:()=>f.work,useOutlineEditor:()=>({reason:()=>'',leave:async()=>{}}),
    autosave:{composing:false},prepareReaderImages:prepare,readerImages:()=>[{src,assetId,alt:'图'}]}
  return new Function(...Object.keys(env),script+'\nreturn {commit,choose,select,photo,crop,error}')(...Object.values(env))
}
test('文件设封面、裁切、移除和追加插图各一次提交，原文保留',async()=>{
  for(const action of ['cover','crop','remove','append']){
    const f=fixture()
    if(action==='remove'||action==='crop'){
      f.node.readerCover={src,assetId}
      f.request.original.readerCover=f.node.readerCover
    }
    const ui=setup(f,async()=>'<img>')
    if(!f.node.readerCover)ui.choose([{src}])
    ui.crop.value.zoom=2
    await ui.commit(action==='crop'?'cover':action)
    assert.equal(f.plans.length,1,ui.error.value)
    const [result]=f.plans[0].nodePatch
    assert.equal(result.text,f.node.text)
    assert.equal(result.html,f.node.html+(action==='append'?'<img>':''))
    if(action==='remove')assert.equal(result.readerCover,null)
    else if(action!=='append')assert.equal(result.readerCover.zoom,2)
  }
})
test('解码时失去目标卡片编辑权或切书，无待写入封面',async()=>{
  for(const change of [f=>{f.work.locked='a'},f=>{f.work.work={id:'book'}},f=>{f.node.html='其他窗口'}]){
    const f=fixture()
    const ui=setup(f,async()=>{change(f);return '<img>'})
    ui.choose([{src}])
    await ui.commit('cover')
    assert.equal(f.plans.length,0)
    assert.match(ui.error.value,/权限已变化/)
  }
})
test('无卡片目标使用独立参考图，不改已有大纲',async()=>{
  const f=fixture()
  let created
  Object.assign(f.request,{node:null,original:null,add:cover=>{created=cover;return true}})
  const ui=setup(f,async()=>'<img>')
  ui.choose([{src}])
  await ui.commit('cover')
  assert.ok(created.reference)
  assert.equal(f.plans.length,0)
  assert.equal(f.node.html,'<b>原文</b>')
})
