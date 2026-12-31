import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nearPointer, canPlaceDraft } from '../src/components/skins/latent/outline/outline-placement.js'
const view={x:-400,y:-250,w:900,h:600},size={w:170,h:88}
test('负坐标、缩放后的视野按指针落位，贴边也保留卡片',()=>{
  const r=nearPointer({x:-150,y:-38},size,[],view)
  assert.deepEqual(r,{x:-235,y:-82,...size})
  assert.deepEqual(nearPointer({x:499,y:349},size,[],view),{x:330,y:262,...size})
  const shifted=nearPointer({x:-150,y:-38},size,[r],view)
  assert.equal(shifted.x,r.x)
  assert.equal(Math.abs(shifted.y-r.y),size.h+14)
})
test('切换作品、换层、画布修订变化和非法位置均不能提交旧的建卡输入',()=>{
  const st={owner:'A',scope:null,revision:0,px:0,py:8}
  assert.ok(canPlaceDraft(st,'A',null,0))
  for(const args of [['B',null,0],['A','layer',0],['A',null,1]])assert.ok(!canPlaceDraft(st,...args))
  assert.ok(!canPlaceDraft({...st,px:NaN},'A',null,0))
})
