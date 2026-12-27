import { aliasesOf, uniqTags } from '../../../../services/character-tags.js'
import { readCharacterBiographies, DEFAULT_BIOGRAPHY_TITLE } from '../../../../services/character-biographies.js'
import { chapterPlainText } from '../../../../services/chapter-search.js'

export const LEGACY_NOTE_KEY = '一句话'

export function characterInitial(name) {
  return Array.from(String(name || '').trim())[0] || '人'
}

// 外壳持久化最后一个位置。这里只在本次名录内记住最近各组筛选的位置。
export function createRosterPositions() {
  const positions = new Map()
  return (previous, current, top) => {
    if (previous[0] !== current[0]) {
      positions.clear()
      return 0
    }
    const key = JSON.stringify(previous)
    positions.delete(key)
    positions.set(key, top)
    if (positions.size > 32) positions.delete(positions.keys().next().value)
    return positions.get(JSON.stringify(current)) ?? 0
  }
}

// 仅收起阅读态中的空值。编辑、还原草稿和保存仍使用完整字段。
export function profileFields(fields, editing) {
  return Object.entries(fields || {}).filter(([key, value]) =>
    key !== LEGACY_NOTE_KEY && (editing || String(value ?? '').trim()))
}

export function profileBiographies(character) {
  return readCharacterBiographies(character).filter(({ title, paragraphs }) =>
    paragraphs.length || (title.trim() && title !== DEFAULT_BIOGRAPHY_TITLE && !/^小传\s*\d+$/.test(title)))
}

// 人物图的边和设定关联共用卷宗的只读行。传入已排除回收站两端的 liveRelations。
export function characterRelations(id, characters, relations) {
  const edges = relations.filter(r => r.fromId === id || r.toId === id)
  if (!edges.length) return []
  const names = new Map(characters.map(c => [c.id, c.name || '未命名']))
  return edges.map(r => {
    const outgoing = r.fromId === id
    const otherId = outgoing ? r.toId : r.fromId
    return {
      linkId: 'relation:' + r.id, dir: outgoing ? 'out' : 'in', label: r.label || '关联',
      otherKind: 'character', otherId, otherTitle: names.get(otherId), color: r.color
    }
  })
}

// 沿用正文侧栏姓名 / 别名匹配，保留 liveChapters 的卷章顺序，每章只列一次。
export function appearanceChapters(character, chapters) {
  const names = uniqTags([character?.name, ...aliasesOf(character)])
  if (!names.length) return []
  return chapters.filter(chapter => {
    const text = chapterPlainText(chapter)
    return names.some(name => text.includes(name))
  })
}
