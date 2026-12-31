<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, triggerRef, watch, watchEffect } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { autosave } from '../../../../services/autosave'
import { prepareReaderImages, readerImageAccept, readerImageCount, readerImageFiles, readerImages } from '../../../../services/reader-images.js'
import { galleryCaption, galleryRange, indexGallery } from '../reading/reading-gallery.js'
import ReadingViewer from '../reading/ReadingViewer.vue'
import Glyph from './OutlineGlyph.vue'
import { appendIllustration, coverOf, cropStyle, currentGalleryImage, imageTargetCurrent } from './outline-cover.js'
import { useOutlineEditor } from './useOutlineEditor.js'

const props = defineProps({ request:{ type:Object, required:true } })
const emit = defineEmits(['close'])
const work = useWorkStore(), editor = useOutlineEditor()
const target = props.request, node = target.node
const existing = coverOf(node)
const supportsBody = !!node && !['anchor','volume'].includes(node.kind)
const supportsCover = node?.kind !== 'container'
const dialog = ref(null), picker = ref(null)
const busy = ref(false), error = ref(''), gallery = ref(false), all = ref(!node)
const local = shallowRef(null), selected = shallowRef(null), viewer = shallowRef(null)
const page = ref(0), catalog = shallowRef({ count:0,groups:[] })
const pageSize = 16
const entries = computed(() => galleryRange(catalog.value, page.value*pageSize, pageSize, readerImages))
const pages = computed(() => Math.max(1, Math.ceil(catalog.value.count / pageSize)))
const original = existing && { ...existing,node,id:node.id,index:0,html:node.html }
const photo = computed(() => local.value || selected.value || original)
const crop = ref({ zoom:existing?.zoom ?? 1,x:existing?.x ?? 50,y:existing?.y ?? 50 })
const status = computed(() => !current() ? '当前图片位置只读或已变化。' : '')
let disposed = false

function current() {
  return !disposed && imageTargetCurrent(target,work,autosave.composing) &&
    !editor.reason(node) && (!selected.value || currentGalleryImage(work,selected.value))
}
function reset() { crop.value = {zoom:1,x:50,y:50} }
function releaseLocal() {
  if (local.value?.url) URL.revokeObjectURL(local.value.url)
  local.value = null
}
function choose(files) {
  if (busy.value || !files?.length) return
  if (files.length > 1) { error.value='一次请选择一张图片'; return }
  const file = files[0]
  if (file.size > 10*1024*1024 || file.src?.length > 14*1024*1024) { error.value='单张图片不能超过 10 MB'; return }
  releaseLocal()
  selected.value = null
  const url = file instanceof Blob ? URL.createObjectURL(file) : ''
  local.value = { file,url,src:url || file.src,alt:file.name || file.alt || '画布图片' }
  gallery.value = false
  error.value = ''
  reset()
}
function transferred(e) {
  const files = readerImageFiles(e.dataTransfer || e.clipboardData)
  if (!files.length) return
  e.preventDefault()
  choose(files)
}
function select(item) {
  if (busy.value || item.hidden || !item.src || !currentGalleryImage(work,item)) return
  releaseLocal()
  selected.value = item
  gallery.value = false
  error.value = ''
  reset()
}
watch(all, () => {page.value=0})
// 只在展开时索引，逐批统计。切换范围或关闭会取消后续扫描。
watchEffect(cleanup => {
  if (!gallery.value) return
  const rows = all.value ? work.olnodes.filter(n=>n.workId===target.owner.id && !n.deletedAt) : [node]
  const index = {count:0,groups:[]}
  let timer
  function scan(offset) {
    indexGallery(rows.slice(offset,offset+80),readerImageCount,index)
    if (offset) triggerRef(catalog)
    else catalog.value=index
    if (offset+80<rows.length) timer=setTimeout(()=>scan(offset+80),16)
    else page.value=Math.min(page.value,pages.value-1)
  }
  scan(0)
  cleanup(()=>clearTimeout(timer))
})
function close() {
  if (busy.value) return
  emit('close')
}
onMounted(() => {
  if (target.show && original) viewer.value=original
  else {
    dialog.value.showModal()
    choose(target.files)
  }
})
onBeforeUnmount(() => { disposed=true; releaseLocal() })

// 从图库复用时重建安全的图片标签和独立插图编号，不拷贝旧稿中的其他属性。
function galleryMarkup(item) {
  const img=document.createElement('img')
  img.className='lore-image'
  img.dataset.readerImage=crypto.randomUUID()
  if (item.assetId) img.dataset.readerAsset=item.assetId
  img.alt=item.alt || '插图'
  img.loading='lazy'
  img.decoding='async'
  img.referrerPolicy='no-referrer'
  img.draggable=false
  img.src=item.src
  return img.outerHTML
}

async function commit(action) {
  if (busy.value || !current()) return
  busy.value=true
  error.value=''
  const check = () => { if (!current()) throw Error('原节点或编辑权限已变化，请重新操作') }
  try {
    await editor.leave(node,autosave)
    check()
    let patch
    if (action === 'remove') {
      if (!node || !existing) return
      patch={id:node.id,readerCover:null}
    } else {
      let item = photo.value, markup
      if (!item) return
      if (local.value) {
        markup=await prepareReaderImages([local.value.file],work,current)
        check()
        item=readerImages({html:markup})[0]
      }
      if (!item?.src || item.hidden) throw Error('图片已失效，请重新选择')
      if (action === 'append' && supportsBody) {
        patch=appendIllustration(node,markup || galleryMarkup(item))
      } else if (supportsCover) {
        const cover=coverOf({ kind:node?.kind || 'note', readerCover:{
          src:item.src,assetId:item.assetId,alt:item.alt,...crop.value,reference:!node || !!existing?.reference
        } })
        if (!cover) throw Error('图片格式无法用于封面')
        if (node) patch={id:node.id,readerCover:cover}
        else if (!target.add(cover)) throw Error('画布位置已变化，未添加参考图')
      } else return
    }
    if (node && (!patch || !work.olnodeApplyBoard(target.board,[patch]))) {
      throw Error('内容没有变化或位置已失效')
    }
    emit('close')
  } catch(e) {
    error.value=e.message || '图片操作失败，请重试'
  } finally { busy.value=false }
}
</script>

<template>
  <ReadingViewer v-if="viewer" :item="viewer" :position="0" :count="1" :editable="false"
    @close="viewer=null; if(request.show) close()"/>
  <dialog ref="dialog" class="or-images" aria-label="画布图片" @mousedown.stop @keydown.stop @wheel.stop
    @cancel.prevent="close" @click.self="close" @paste.stop="transferred" @dragover.prevent @drop.prevent.stop="transferred">
    <section>
      <header>
        <strong>{{node ? supportsCover ? '封面与插图' : '容器插图' : '添加参考图'}}</strong>
        <button type="button" aria-label="关闭画布图片" :disabled="busy" @click="close"><Glyph name="close"/></button>
      </header>
      <div class="tools">
        <input ref="picker" type="file" hidden :accept="readerImageAccept" @change="choose($event.target.files); $event.target.value=''">
        <button type="button" :disabled="busy" @click="picker.click()">选择图片</button>
        <button type="button" :disabled="busy" :aria-pressed="gallery" @click="gallery=!gallery">大纲图集</button>
        <button v-if="photo && !local" type="button" @click="viewer=photo">查看原图</button>
      </div>
      <template v-if="gallery">
        <div class="pages">
          <label v-if="node"><input v-model="all" type="checkbox"> 全书大纲</label>
          <small>{{catalog.count}} 张 · {{page+1}} / {{pages}}</small>
          <button type="button" :disabled="!page" @click="page--">上一页</button>
          <button type="button" :disabled="page+1>=pages" @click="page++">下一页</button>
        </div>
        <div v-if="entries.length" class="photo-grid">
          <button v-for="item of entries" :key="item.id+':'+item.index" type="button"
            :aria-label="galleryCaption(item)" :title="galleryCaption(item)" :disabled="!item.src || item.hidden"
            @click="select(item)">
            <img v-if="item.src && !item.hidden" :src="item.src" :alt="item.alt" loading="lazy" decoding="async" referrerpolicy="no-referrer">
            <small v-else>{{item.hidden?'已隐藏':'不可用'}}</small>
          </button>
        </div>
        <small v-else>{{all?'本书大纲暂无插图':'本卡暂无插图，可切换至全书大纲。'}}</small>
      </template>
      <template v-else-if="photo">
        <div class="sample" :style="{aspectRatio:request.ratio}">
          <img :src="photo.src" :alt="photo.alt" :style="supportsCover ? cropStyle(crop) : {}"
            draggable="false" referrerpolicy="no-referrer" @error="error='预览不可用，请重新选择图片'">
        </div>
        <template v-if="supportsCover">
          <label>裁切缩放<input v-model.number="crop.zoom" type="range" min="1" max="3" step=".05"><output>{{Math.round(crop.zoom*100)}}%</output></label>
          <label>水平焦点<input v-model.number="crop.x" type="range" min="0" max="100"><output>{{crop.x}}%</output></label>
          <label>垂直焦点<input v-model.number="crop.y" type="range" min="0" max="100"><output>{{crop.y}}%</output></label>
          <div class="tools"><button type="button" @click="reset">重置裁切</button><small>只调整卡片显示，原图保留。</small></div>
        </template>
      </template>
      <button v-else type="button" class="empty" @click="picker.click()">选择、粘贴或拖入一张图片</button>
      <small v-if="supportsBody">追加插图会放在当前大纲条目的文末，保留所有原文。</small>
      <small v-else-if="!node">参考图使用独立便签，可拖动卡片边缘调整大小。</small>
      <div v-if="error || status || busy" role="status">{{error || status || '正在处理图片…'}}</div>
      <footer v-if="!gallery">
        <button v-if="existing" type="button" :disabled="busy || !!status" @click="commit('remove')">移除封面</button>
        <button v-if="supportsBody" type="button" :disabled="busy || !!status || !photo" @click="commit('append')">追加插图</button>
        <button v-if="supportsCover" type="button" class="primary" :disabled="busy || !!status || !photo" @click="commit('cover')">
          {{node ? existing && !local && !selected ? '保存裁切' : '设为封面' : '添加参考图'}}
        </button>
      </footer>
    </section>
  </dialog>
</template>

<style scoped>
.or-images {
  margin:auto; padding:0; width:min(452px,calc(100vw - 22px)); max-height:calc(100dvh - 22px);
  border:1px solid var(--or-edge); border-radius:18px; background:var(--or-surface); color:var(--or-ink);
  box-shadow:0 16px 54px #180e2945; backdrop-filter:blur(26px); font-size:13px; scrollbar-width:thin;
}
.or-images::backdrop { background:rgb(17 10 30 / 23%); }
.or-images section { display:flex; flex-direction:column; gap:10px; padding:16px; }
.or-images :is(header,.tools,.pages,footer,label) { display:flex; align-items:center; gap:7px; flex-wrap:wrap; }
.or-images :is(header,.pages) { justify-content:space-between; }
.or-images strong { font-size:16px; font-weight:500; }
.or-images button { border:0; border-radius:9px; background:transparent; color:inherit; padding:7px 9px; font:inherit; cursor:pointer; }
.or-images button:disabled { opacity:.5; cursor:default; }
.or-images :is(button:hover,button[aria-pressed=true]) { background:var(--or-hover); }
.or-images :is(button,input):focus-visible { outline:1px solid currentColor; }
.or-images small { color:var(--or-dim); font-size:12px; }
.or-images .empty { min-height:120px; border:1px dashed var(--or-edge); }
.or-images .sample { align-self:center; max-width:100%; height:min(22dvh,195px); border-radius:10px; overflow:hidden; }
.or-images img { display:block; width:100%; height:100%; object-fit:cover; }
.or-images .photo-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; }
.or-images .photo-grid button { padding:0; aspect-ratio:1.5; overflow:hidden; }
.or-images .photo-grid button:hover { outline:1px solid currentColor; }
.or-images input[type=range] { flex:1; min-width:60px; }
.or-images output { width:42px; text-align:right; font-variant-numeric:tabular-nums; }
.or-images footer { justify-content:flex-end; }
.or-images button.primary { background:var(--or-ink); color:var(--or-surface); }
</style>
