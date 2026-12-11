import { hashContent, plainChapter } from '../project/text.js'

const paragraphsOf = text => text.split(/\n+/).map(x => x.trim()).filter(Boolean)
const compact = text => text.replace(/\s/g, '')
const paragraphHash = text => hashContent(compact(text))
const sentenceHashes = text => (text.match(/[^。！？!?\n]+[。！？!?]?/g) || [])
  .filter(sentence => compact(sentence).length >= 8).map(paragraphHash)
const average = rows => rows.length ? Math.round(rows.reduce((sum, n) => sum + n, 0) / rows.length * 10) / 10 : 0
const ratio = (a, b) => b ? Math.round(a / b * 1000) / 1000 : 0

// Store generated text fingerprints on the chapter so undo/redo and export retain provenance.
export function trackAiParagraphs(before, after, generated = '') {
  const old = new Set(paragraphsOf(plainChapter(before)).map(paragraphHash))
  const candidates = paragraphsOf(generated).map(compact)
  const hashes = new Set(before?.aiStyleParagraphs || [])
  for (const line of candidates) {
    hashes.add(paragraphHash(line))
    for (const hash of sentenceHashes(line)) hashes.add(hash)
  }
  for (const line of paragraphsOf(plainChapter(after))) {
    const hash = paragraphHash(line)
    if (!old.has(hash)) hashes.add(hash)
  }
  return [...hashes]
}

export function authorSamples(chapters, { chapterId, cutoff, legacyAudits = [] } = {}) {
  const boundary = chapterId ? chapters.findIndex(ch => ch.id === chapterId) : chapters.length - 1
  const unknown = new Set(legacyAudits.flatMap(audit => (audit.changes || [])
    .filter(change => change.table === 'chapters').map(change => change.id)))
  return chapters.slice(0, boundary + 1).filter(ch => ch.status === 'done' && !ch.deletedAt).flatMap(ch => {
    if (unknown.has(ch.id) && !Array.isArray(ch.aiStyleParagraphs)) return []
    const text = plainChapter(ch)
    const raw = ch.id === chapterId && cutoff < text.length ? text.slice(0, cutoff).replace(/[^\n]*$/, '') : text
    const excluded = new Set(ch.aiStyleParagraphs || [])
    const paragraphs = paragraphsOf(raw).filter(line => !excluded.has(paragraphHash(line)) && !sentenceHashes(line).some(hash => excluded.has(hash)))
    return paragraphs.length ? [{ id: ch.id, title: ch.title, paragraphs }] : []
  })
}

export function styleMetrics(paragraphs) {
  const text = paragraphs.join('\n'), count = compact(text).length
  const sentences = text.split(/[。！？!?；;\n]+/).map(x => compact(x).length).filter(Boolean)
  const dialogue = Array.from(text.matchAll(/“([^”]+)”|「([^」]+)」|『([^』]+)』|"([^"\n]+)"/g), match => compact(match.slice(1).find(Boolean)).length)
  const first = (text.match(/(?:^|[。！？\n，、])\s*(?:我|我们)(?![^，。！？\n]{0,15}”)/g) || []).length
  const third = (text.match(/(?:^|[。！？\n，、])\s*(?:他|她|他们|她们)(?![^，。！？\n]{0,15}”)/g) || []).length
  const frequency = pattern => Math.round(ratio((text.match(pattern) || []).length * 1000, count) * 10) / 10
  return {
    avgSentenceLen: average(sentences), shortSentenceRatio: ratio(sentences.filter(n => n <= 12).length, sentences.length),
    longSentenceRatio: ratio(sentences.filter(n => n >= 35).length, sentences.length),
    avgParagraphLen: average(paragraphs.map(p => compact(p).length)),
    dialogueRatio: ratio(dialogue.reduce((sum, n) => sum + n, 0), count), avgDialogueLen: average(dialogue),
    adjacentDialogueRatio: ratio(paragraphs.slice(1).filter((p, i) => /^[“「『"]/.test(p) && /[”」』"]\s*$/.test(paragraphs[i])).length, dialogue.length),
    punctuationPerThousand: { dash: frequency(/——|—/g), ellipsis: frequency(/……|…|\.{3}/g), exclamation: frequency(/[！!]/g) },
    sensoryPerThousand: Object.fromEntries(['看见','听见','闻到','摸到','尝到','瞥见','感觉'].map(word => [word, frequency(new RegExp(word, 'g'))])),
    firstPersonRatio: ratio(first, first + third), thirdPersonRatio: ratio(third, first + third),
    pov: first > third * 2 ? 'first' : third > first * 2 ? 'third-limited' : 'undetermined',
  }
}
