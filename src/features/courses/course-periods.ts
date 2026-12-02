import { eq } from 'drizzle-orm'
import { db } from '../../lib/db'
import { agentItems, codeItems, items, publicationItems, surveyItems } from '../../lib/schema'
import type { ItemType } from '../../lib/types'
import type { ItemPeriod } from './courses'

type PeriodTable = typeof codeItems | typeof agentItems | typeof publicationItems | typeof surveyItems

// 期間を持たない種類も null で並べるのは、種類を足したときに、期間を持つかどうかを決め忘れると型エラーになるようにするため
const PERIOD_TABLES: Record<ItemType, PeriodTable | null> = {
  page: null,
  link: null,
  file: null,
  folder: null,
  presentation: null,
  screen: null,
  code: codeItems,
  quiz: null,
  collab: null,
  bundle: null,
  agent: agentItems,
  publication: publicationItems,
  survey: surveyItems,
}

/** コースの、期間のあるアイテム（提出・回答・利用の期間）の、始まりと終わり */
export function itemPeriods(courseId: number) {
  const periods = new Map<number, ItemPeriod>()
  for (const table of Object.values(PERIOD_TABLES)) {
    if (!table) continue
    const rows = db
      .select({ itemId: table.itemId, opensAt: table.opensAt, closesAt: table.closesAt })
      .from(table)
      .innerJoin(items, eq(items.id, table.itemId))
      .where(eq(items.courseId, courseId))
      .all()
    for (const { itemId, ...period } of rows) periods.set(itemId, period)
  }
  return periods
}
