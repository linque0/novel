<script setup>
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { manuscriptFiles } from '../../../../services/fileio.js'
import { buildSceneExport, encodeSceneExport } from './outline-scene-export.js'
import Glyph from './OutlineGlyph.vue'

const props=defineProps({request:{type:Object,required:true}})
const emit=defineEmits(['close'])
const panel=ref(null)
const scene=props.request.scene
const region=ref(scene.multi && scene.selection.size?'selection':'view')
const sketches=ref(false)
const images=ref(false)
const format=ref('png')
const saving=ref(false)
const preview=shallowRef(null)
const message=ref('')
const ready=ref(false)
let revision=0
function release() {
  if (preview.value) URL.revokeObjectURL(preview.value.url)
  preview.value=null
  ready.value=false
}
function refresh() {
  const ticket=++revision
  const current=()=>revision===ticket && props.request.current()
  release()
  message.value='正在生成预览…'
  buildSceneExport(scene,{region:region.value,sketches:sketches.value,images:images.value},current).then(data=>{
    if (!current()) return
    const url=URL.createObjectURL(new Blob([data.svg],{type:'image/svg+xml;charset=utf-8'}))
    preview.value={...data,url}
    message.value=data.missing?'已跳过 '+data.missing+' 张外链或不可用图片':''
  }).catch(err=>{ if(current()) message.value=err.message || '预览生成失败' })
}
watch([region,sketches,images],refresh)
onMounted(()=>{panel.value.showModal();refresh()})
onBeforeUnmount(()=>{revision++;release()})
async function save() {
  if (!ready.value || saving.value || !preview.value || !props.request.current()) return
  const ticket=revision
  const type=format.value
  saving.value=true
  try {
    const {content,isBase64,mime}=await encodeSceneExport(preview.value,type)
    if (ticket!==revision || !props.request.current()) return
    const base=String('大纲-'+props.request.title).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,100)
    // 走桌面独占写入路径，作者选中已有文件时也不覆盖同名稿件。
    const result=await manuscriptFiles.save(base+'.'+type,content,{isBase64,mime})
    if (ticket!==revision || result?.canceled) return
    window.$msg?.success(result?.renamed?'已自动顺延编号，保留原文件':'已导出 '+type.toUpperCase())
    emit('close')
  } catch (e) {
    if (ticket===revision) message.value=e.message || '导出失败，请重试'
  } finally { saving.value=false }
}
</script>

<template>
  <dialog class="or-export" aria-label="导出画布" ref="panel" @keydown.stop
    @cancel.prevent="!saving && emit('close')" @click.self="!saving && emit('close')">
    <section>
      <header>
        <strong>导出画布</strong>
        <small v-if="preview">{{preview.size.w}} × {{preview.size.h}} px</small>
        <button type="button" :disabled="saving" aria-label="取消导出" @click="emit('close')"><Glyph name="close"/></button>
      </header>
      <div class="or-export-controls">
        <select v-model="region" :disabled="saving" aria-label="导出范围">
          <option value="view">当前视野</option>
          <option value="layer">完整当前层</option>
          <option v-if="scene.selection.size" value="selection">所选卡片 · {{scene.selection.size}}</option>
          <optgroup v-if="scene.frames.length" label="本层取景框">
            <option v-for="f in scene.frames" :value="'frame:'+f.id" :key="f.id">{{ f.name }}</option>
          </optgroup>
        </select>
        <select v-model="format" :disabled="saving" aria-label="导出格式">
          <option value="png">PNG 图片</option>
          <option value="svg">SVG 矢量图</option>
          <option value="pdf">PDF 单页</option>
        </select>
      </div>
      <div class="or-export-preview">
        <img v-if="preview" :key="preview.url" :src="preview.url" alt="画布导出预览"
          @load="ready=true" @error="ready=false;message='图像预览失败，请缩小范围'">
        <span v-else>{{message}}</span>
      </div>
      <div class="or-export-controls">
        <label><input type="checkbox" v-model="sketches" :disabled="saving || !scene.sketches.length">{{region==='selection'?'所选卡片批注':'可见草图'}}</label>
        <label><input type="checkbox" v-model="images" :disabled="saving || !scene.hasImages">本地参考图与封面</label>
      </div>
      <small role="status">{{message && preview ? message : '仅导出预览中的画布内容，不加载外链图片。同名文件自动编号。'}}</small>
      <footer>
        <span v-if="preview">{{preview.count}} 张卡片 · {{preview.marks}} 处批注</span>
        <button type="button" class="or-save" :disabled="saving || !ready || !preview" @click="save">{{saving?'正在导出…':'导出 '+format.toUpperCase()}}</button>
      </footer>
    </section>
  </dialog>
</template>
<style scoped>
.or-export {
  background:var(--or-surface);
  color:var(--or-ink);
  border:1px solid var(--or-edge);
  box-shadow:0 12px 48px #180e2940;
  backdrop-filter:blur(24px);
  border-radius:18px;
  width:min(656px,calc(100vw - 26px));
  max-height:calc(100dvh - 26px);
  overflow:auto;
  margin:auto;
  padding:0;
  font-size:13px;
}
.or-export::backdrop { background:#100b2050; }
.or-export section { display:grid; gap:12px; padding:16px; grid-template-columns:minmax(0,1fr); }
.or-export :is(header,footer,label,button,.or-export-controls) { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.or-export strong { font-size:16px; }
.or-export small { color:var(--or-dim); font-size:12px; line-height:1.55; }
.or-export button,.or-export select {
  cursor:pointer; font:inherit; color:inherit; border:1px solid var(--or-edge);
  background:var(--or-hover); padding:7px 10px; border-radius:9px;
}
.or-export button { margin-left:auto; }
.or-export select:first-child { flex:1; min-width:min(148px,100%); }
.or-export option,.or-export optgroup { background:var(--or-surface); color:var(--or-ink); }
.or-export button:disabled { opacity:.48; cursor:default; }
.or-export button.or-save { background:var(--or-ink); color:var(--or-surface); }
.or-export input { margin:0; }
.or-export-preview {
  height:clamp(130px,42dvh,350px); border-radius:11px; overflow:hidden;
  display:grid; grid-template: minmax(0,1fr) / minmax(0,1fr); place-items:center; background:var(--or-hover); text-align:center;
}
.or-export-preview img { width:100%; height:100%; object-fit:contain; min-height:0; }
</style>
