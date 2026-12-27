// 本实验的故事、地点与人物都写在这里。节点只保存一个直属父级。
export const chapters = [
  [
    '雪夜离乡',
    '渡口的最后一班船上，沈砚拆开父亲的遗书。信里夹着半张粮票，还有一句话——到王城去，找另一个拿票的人。'
  ],
  ['西门故人', '沈砚在西门递上路引，看见船上相识的姑娘把一封信塞给了守军。不到半刻，城门背后的弓弦便响了。'],
  ['长街伏杀', '车灯灭了，顾棠却先于弩箭扑倒了他。刺客败走时，一张薄薄的朱印密令落进了水沟。'],
  [
    '半印成契',
    '沈砚将密令压在灯下。那个缺了一角的「仓」字，与父亲粮票上的印痕分毫不差。顾棠从袖里摸出了另一半。'
  ],
  ['开仓见日', '天亮前，百姓循着钟声聚到西仓。两半粮票拼成一张开仓令，仓门轰然洞开。白粮堆到了梁上。']
]
export const tracks = [
  {
    id: 'hero',
    title: '主角线',
    name: '沈砚',
    color: '#efc991',
    about: '戍卒之子。父亲背负盗粮罪名死在北境，他带着半张旧粮票入京。'
  },
  {
    id: 'enemy',
    title: '反派线',
    name: '陆衡',
    color: '#f1a798',
    about: '掌管西仓的转运使。私扣赈粮，把亏空嫁祸给了沈砚的父亲。'
  },
  {
    id: 'love',
    title: '感情线',
    name: '顾棠',
    color: '#9cdccf',
    about: '掌簿女史。冒险抄下赈粮去向，替亡师守着另一半粮票。'
  }
]

export function makeStory() {
  const nodes = []
  const edges = []
  function card(id, name, text, lane, col, kind = '事件', parent = '', x = 0, y = 0) {
    nodes.push({ id, name, text, kind, lane, col, parent, x, y })
  }
  function link(a, b, type = '因果', label = '', from = '', to = '') {
    edges.push({ id: 'r' + edges.length, a, b, type, label, from, to })
  }
  function chain(ids) {
    for (let i = 1; i < ids.length; i++) link(ids[i - 1], ids[i])
  }
  function line(lane, entries) {
    entries.forEach(([id, name, text, kind], col) =>
      card(id, name, text, lane, col, kind, '', 144 + 238 * col, 96 + 190 * lane)
    )
    chain(entries.map((entry) => entry[0]))
  }
  line(0, [
    ['leave', '离开家乡', '父亲留下半张赈粮票，\n沈砚带它进京申冤。'],
    ['arrive', '抵达王城', '守军刚验过沈家的路引，\n西门就落了锁。'],
    ['ambush', '王城伏击', '刺客败逃，\n留下一纸密令。', '容器'],
    ['chase', '追查内应', '密令上的朱印缺了一角，\n沈砚想起西仓转运使。'],
    ['open', '开仓雪冤', '赈粮堆满了「空仓」，\n父亲的罪名终于洗清。', '容器']
  ])
  line(1, [
    ['steal', '暗扣赈粮', '陆衡封死西仓，\n把亏空记在沈父账上。'],
    ['spy', '截获行踪', '西门眼线飞报，\n沈家的儿子带着票来了。'],
    ['send', '派出刺客', '陆衡盖下私印，\n密令刺客截杀持票人。'],
    ['burn', '焚簿灭证', '陆衡烧了官簿，\n却漏掉一份抄本。', '容器'],
    ['guilt', '私印定罪', '两枚印迹缺口相合，\n陆衡当堂伏法。']
  ])
  line(2, [
    ['meet', '渡口初遇', '顾棠替沈砚垫了一枚船钱，\n约他到京城再还。'],
    ['doubt', '误认告密', '沈砚看见她递信给守军，\n把船钱丢还给她。'],
    ['save', '舍身相救', '顾棠替他挡下暗箭。\n那封信，原来是求援。'],
    ['trust', '两半相合', '她交出另半张粮票，\n二人约定同往西仓。'],
    ['return', '并肩归乡', '春汛前，两人押粮北归。\n这回沈砚买了两张船票。']
  ])
  // 这条线真正接在子事件「遗落密令」上。收起时把出线端投影到父卡。
  const clue = edges.find((e) => e.a === 'ambush')
  Object.assign(clue, { a: 'edict', type: '伏笔', label: '密令' })
  link('arrive', 'spy', '关联', '眼线', 'bottom', 'top')
  link('send', 'order', '因果', '截杀', 'top', 'bottom')
  link('chase', 'fire', '冲突', '灭证', 'bottom', 'top')
  link('copy', 'trust', '伏笔', '抄本', 'bottom', 'top')
  link('trial', 'guilt', '因果', '定罪', 'bottom', 'top')
  link('guilt', 'return', '关联', '归程', 'bottom', 'top')
  function inside(parent, entries) {
    const p = nodes.find((n) => n.id === parent)
    for (const [id, name, text, x, y, kind = '事件'] of entries)
      card(id, name, text, p.lane, p.col, kind, parent, x, y)
  }
  inside('ambush', [
    ['order', '刺客接令', '密令上写着「取票，勿留活口」。', 0, 115],
    ['trap', '西门设伏', '更夫敲过三更，巷口只剩一盏灯。', 256, 115],
    ['fight', '主角反击', '顾棠撞开沈砚，他回身挑落弩机。', 512, 115],
    ['edict', '遗落密令', '刺客翻墙逃走，朱印缺了右下角。', 768, 115],
    ['time', '三更 · 西城门', '雨声盖住了脚步。', 0, -64, '文本框'],
    ['report', '通风报信的人', '守门人见过路引，为什么还要扣下灯笼？', 256, 333, '便签'],
    ['person', '顾棠', '掌簿女史。她先托守军调人接应，才折回巷口。', 512, 333, '引用'],
    ['part3', '第三章 · 长街伏杀', chapters[2][1], 768, 333, '章节']
  ])
  chain(['order', 'trap', 'fight', 'edict'])
  const edict = nodes.find((n) => n.id === 'edict')
  edict.text += '\n顾棠认出了印痕。两人决定从西仓查起。\n[[追查内应]]'
  edict.html =
    '<div>刺客翻墙逃走，<b>朱印缺了右下角</b>。</div><div>顾棠认出了印痕。两人决定从西仓查起。</div><div>[[追查内应]]</div>'
  link('person', 'fight', '关联', '救人')
  link('report', 'trap', '关联', '疑点')
  link('edict', 'part3', '关联', '落章')
  link('save', 'fight', '因果', '挡箭', 'top', 'bottom')
  inside('burn', [
    ['fire', '夜焚官簿', '陆衡命人点火，诬称是库房走水。', 0, 0],
    ['copy', '留存副本', '抄本藏在顾棠寄往渡口的旧信里。', 266, 0, '容器'],
    ['ledger', '追出粮号', '相同批号的赈粮还在西仓。', 532, 0],
    ['mark', '那封求援信', '第二章递出的信，背面也记着粮号。', 266, 208, '便签']
  ])
  chain(['fire', 'copy', 'ledger'])
  link('mark', 'copy', '伏笔', '信背')
  inside('copy', [
    ['paper', '拓下粮号', '顾棠把账页下的压痕拓在纸上。', 0, 0],
    ['letter', '藏进家书', '她将抄本装进旧信寄往渡口。', 255, 0],
    ['receive', '寻回旧信', '船夫交出封存的家书。', 510, 0]
  ])
  chain(['paper', 'letter', 'receive'])
  inside('open', [
    ['bell', '叩响晨钟', '沈砚击钟请百姓来西仓作证。', 0, 20],
    ['ticket', '合票开仓', '两张残票拼出完整的军仓文号。', 255, 20],
    ['trial', '当堂对印', '缺口与私印相合，判词当众改写。', 510, 20],
    ['boat', '粮船北归', '船头两盏灯，照着沿岸的粥棚。', 765, 20],
    ['volume', '第一卷 · 照夜令', '父亲留下的旧粮票，终于换回满船春粮。', 255, 236, '卷'],
    ['ending', '尾声备忘', '最后一幕回到渡口，顾棠把那枚船钱系在了沈砚的剑穗上。', 602, 272, '便签']
  ])
  chain(['bell', 'ticket', 'trial', 'boat'])
  link('volume', 'ticket', '关联', '卷末')
  link('boat', 'ending', '关联')
  return {
    nodes,
    edges,
    chapters: chapters.map(([name, body]) => ({ name, body })),
    tracks: tracks.map((t) => ({ ...t }))
  }
}
