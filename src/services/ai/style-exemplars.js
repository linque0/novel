const rules = {
  dialogue: /[“”「」『』"]|说|问|答|喊|低语|反问/g,
  action: /冲|跑|挥|砍|抓|击|摔|撞|躲|扑|跳|追|战斗/g,
  interior: /想|觉得|意识|心中|内心|回忆|想起|犹豫|明白|怀疑/g,
  atmosphere: /光|影|风|雪|雨|雾|暮|霜|天空|空气|夜色|景色|气氛/g,
  transition: /随后|天亮|过了|回到|抵达|第二天|转眼|几天/g,
}

export function sceneType(text) {
  return Object.entries(rules).map(([kind, pattern]) => ({ kind, score: (text.match(pattern) || []).length }))
    .sort((a, b) => b.score - a.score).find(row => row.score)?.kind || 'transition'
}

export function findStyleExemplars(samples, { left = '', instruction = '', currentId, forbidden = [] } = {}) {
  const type = sceneType(left.slice(-800) + '\n' + instruction.repeat(3))
  const blocked = forbidden.map(node => node.title?.trim()).filter(term => term?.length >= 3)
  const ranked = samples.filter(ch => ch.id !== currentId).flatMap(chapter => {
    const candidates = []
    let text = ''
    for (const paragraph of chapter.paragraphs) {
      if (blocked.some(term => paragraph.includes(term))) { text = ''; continue }
      if (text.length + paragraph.length > 400) text = ''
      text += (text ? '\n' : '') + paragraph.slice(0, 400)
      if (text.length >= 200) { candidates.push(text); text = '' }
    }
    return candidates.filter(t => sceneType(t) === type)
  })
  const chosen = [...new Set(ranked)].slice(0, 3)
  return chosen.length >= 2 && chosen.reduce((size, text) => size + text.length, 0) >= 600 ? chosen : []
}
