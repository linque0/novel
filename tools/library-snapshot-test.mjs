// node --experimental-vm-modules tools/library-snapshot-test.mjs
// Real core code, all storage paths intercepted by an in-memory filesystem.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import * as path from 'node:path'
import * as crypto from 'node:crypto'

async function fixture() {
  const files = new Map()
  function exists(name) {
    if (!files.has(name)) throw Object.assign(Error('file missing'),{code:'ENOENT'})
  }
  const fs = {
    mkdir: async () => {},
    access: async name=>exists(name),
    stat: async name=>{exists(name);return {mtimeMs:Date.now()}},
    unlink: async name=>{exists(name);files.delete(name)},
    readFile: async name=>{exists(name);return files.get(name)},
    writeFile: async (name, text, opts)=>{
      if (opts?.flag === 'wx' && files.has(name)) throw Object.assign(Error('busy'),{code:'EEXIST'})
      files.set(name, text)
    },
    rename: async (source, dest)=>{exists(source);files.set(dest,files.get(source));files.delete(source)},
    readdir: async dir=>[...files.keys()].filter(k=>path.dirname(k)===dir).map(k=>path.basename(k))
  }
  const context=vm.createContext({ process:{pid:1}, setTimeout })
  const code=readFileSync(new URL('../packages/novel-core/library.js',import.meta.url),'utf8')
  const module=new vm.SourceTextModule(code,{context})
  await module.link(spec=>{
    const data={'node:fs/promises':fs,'node:path':path,'node:crypto':crypto}[spec]
    assert.ok(data,spec)
    return new vm.SyntheticModule(Object.keys(data),function(){
      for(const key of Object.keys(data)) this.setExport(key, data === fs ? (...args)=>data[key](...args) : data[key])
    },{context})
  })
  await module.evaluate()
  const library=module.namespace.openLibrary('in-memory')
  const write = (requestId, baseRevision, content) => library.submit([{
    table:'chapters',id:'a',baseRevision,kind:content==null?'delete':'put',
    row:content==null?null:{id:'a',workId:'w',content}
  }],{requestId})
  return {library,write,fs,files}
}

test('同 ID 删除后重建，旧版本号仍无法覆盖新稿，删除标记可随快照回放',async()=>{
  const {library,write}=await fixture()
  await write('one',0,'第一稿')
  await write('two',1,null)
  const gone=await library.snapshot()
  assert.equal(gone.data.chapters.length,0)
  const next=await write('three',0,'新稿')
  assert.equal(next.revisions[0].revision,3)
  assert.equal(gone.deletions['chapters:a'],2)
  const rejected=await write('four',1,'迟到旧稿')
  assert.equal(rejected.ok,false)
  assert.equal(rejected.conflict.current.content,'新稿')
  assert.equal((await write('three',0,'新稿')).replayed,true)
})

test('扫描快照与提交共用作品库锁，扫描失败或成功都会释放',async()=>{
  const {library,write,fs,files}=await fixture()
  await write('one',0,'第一稿')
  const list=fs.readdir, lock=path.join(library.dir,'.lock')
  let locked=false
  fs.readdir = dir => {
    if (path.basename(dir)==='chapters') locked=files.has(lock)
    return list(dir)
  }
  assert.equal((await library.snapshot()).seq,1)
  assert.equal(locked,true)
  assert.equal(files.has(lock),false)
  fs.readdir=()=>{throw Object.assign(Error('权限不足'),{code:'EACCES'})}
  await assert.rejects(library.snapshot(),/权限不足/)
  assert.equal(files.has(lock),false)
})

test('损坏的记录不会被视为空库或作为新建对象覆盖',async()=>{
  const {library,write,files}=await fixture()
  await write('one',0,'原文')
  const file=library.entityPath('chapters','a')
  files.set(file,'{')
  await assert.rejects(library.snapshot())
  await assert.rejects(write('two',0,'不应提交'))
  assert.equal(files.get(file),'{')
})

test('实体分批读取有上限，异步完成次序不改变快照、删除标记和版本顺序', async () => {
  const {library,fs,files} = await fixture()
  await library.init()
  const ids = Array.from({length:35}, (_, i) => 'chapter:' + i)
  for (const [i,id] of ids.entries()) {
    files.set(library.entityPath('chapters',id), JSON.stringify({
      table:'chapters',id,revision:i+1,deleted:i%4===0,row:i%4===0?null:{id,content:'第'+i+'章'}
    }))
  }
  const original = fs.readFile
  let active = 0, peak = 0, calls = 0
  fs.readFile = async name => {
    if (path.basename(path.dirname(name)) !== 'chapters') return original(name)
    const pause = calls++ % 4 === 0
    peak = Math.max(peak,++active)
    try {
      if (pause) await new Promise(resolve=>setImmediate(resolve))
      assert.ok(files.has(path.join(library.dir,'.lock')))
      return await original(name)
    } finally { active-- }
  }
  const snap = await library.snapshot()
  const live = ids.filter((_,i) => i%4 !== 0)
  assert.deepEqual(Array.from(snap.data.chapters, row=>row.id),live)
  assert.deepEqual(Object.keys(snap.revisions),live.map(id=>'chapters:'+id))
  assert.deepEqual(Object.keys(snap.deletions),ids.filter((_,i)=>i%4===0).map(id=>'chapters:'+id))
  for (const [i,id] of ids.entries()) {
    assert.equal((i%4===0?snap.deletions:snap.revisions)['chapters:'+id],i+1)
  }
  assert.equal(active,0)
  assert.equal(calls,ids.length)
  assert.ok(peak > 1 && peak <= 8)
})

test('同批读取遇错先收完在途请求再解锁，只报告目录顺序中的首个错误', async () => {
  const {library,fs,files} = await fixture()
  await library.init()
  const ids = Array.from({length:20}, (_,i)=>String(i))
  const paths = ids.map(id=>library.entityPath('chapters',id))
  for (const [i,name] of paths.entries()) files.set(name,JSON.stringify({table:'chapters',id:ids[i],revision:1,row:{id:ids[i]}}))
  const original = fs.readFile
  const lock = path.join(library.dir,'.lock')
  let active = 0, calls = 0, late = false
  fs.readFile = async name => {
    if (!paths.includes(name)) return original(name)
    active++
    calls++
    try {
      if (name===paths[1]) throw Object.assign(Error('无权读取'),{code:'EACCES'})
      await new Promise(resolve=>setImmediate(resolve))
      if (name===paths[0]) return JSON.stringify({id:'0',table:'chapters',revision:0})
      return await original(name)
    } finally {
      if (!files.has(lock)) late = true
      active--
    }
  }
  await assert.rejects(library.snapshot(),{code:'INVALID_ENTITY'})
  assert.equal(active,0)
  assert.equal(late,false)
  assert.ok(calls > 1 && calls <= 8)
  assert.equal(files.has(lock),false)
  fs.readFile=original
  assert.equal((await library.snapshot()).data.chapters.length,ids.length)
})
