import { liveQuery } from 'dexie'
import { db } from './database.js'
import { readWritingPosition } from '../services/writing-position.js'
import { shelfProgress } from '../services/shelf-writing.js'

// 只订阅轮播当前作品。卷、章和写作位置变化时一起刷新章名与进度。
export function watchShelfProgress(workId, observer) {
  return liveQuery(async () => {
    const [volumes, chapters, position] = await Promise.all([
      db.volumes.where('workId').equals(workId).toArray(),
      db.chapters.where('workId').equals(workId).toArray(),
      readWritingPosition(workId)
    ])
    return shelfProgress(workId, { volumes, chapters }, position)
  }).subscribe(observer)
}
