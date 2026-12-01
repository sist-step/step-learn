import { and, desc, eq, isNotNull } from 'drizzle-orm'
import * as z from 'zod/mini'
import { defineTool, success } from '../ai/ai-tool-kit'
import { getCourseAccessFor } from '../../lib/courses'
import { db } from '../../lib/db'
import { items, operationLogs } from '../../lib/schema'
import { ITEM_TYPE_LABELS } from '../../lib/types'

/** さかのぼって調べる閲覧の記録の数。同じ画面を続けて開いた記録が並ぶので、返す数より多く読む */
const SCANNED_VIEWS = 50
const MAX_PAGES = 3

type Page = {
  course_id: number
  course_title: string
  item_id?: number
  item_title?: string
  item_type_label?: string
  opened_minutes_ago: number
}

// 開いている画面を新しく記録しないのは、操作ログの閲覧の記録（先読みは数えない）に、実際に開いた画面がすでに残っているため
/** 利用者が最近開いたコースとアイテム。MCP のクライアントは、AI パネルと違って、利用者が開いている画面を知らない */
export const currentContextTool = defineTool(
  'get_current_context',
  '利用者が STEP Learn の画面で最近開いたコースとアイテムを、新しい順に返す（利用者が管理しているコースだけ）。「このコース」「いま開いているページ」のように言われたときに、どれのことかを確かめるのに使う。別のタブで別の画面を開いていることがあるので、いちばん新しいものと決めつけず、名前を利用者に伝えて確かめる。',
  z.object({}),
  async (c) => {
    const user = c.var.user!
    const views = db
      .select({ path: operationLogs.path, createdAt: operationLogs.createdAt })
      .from(operationLogs)
      .where(and(eq(operationLogs.userId, user.id), eq(operationLogs.kind, 'view'), isNotNull(operationLogs.courseId)))
      .orderBy(desc(operationLogs.id))
      .limit(SCANNED_VIEWS)
      .all()
    const now = Math.floor(Date.now() / 1000)
    const seen = new Set<string>()
    const pages: Page[] = []
    for (const view of views) {
      if (pages.length === MAX_PAGES) break
      const match = /^\/courses\/(\d+)(?:\/items\/(\d+))?/.exec(view.path)
      if (!match || seen.has(match[0])) continue
      seen.add(match[0])
      const access = await getCourseAccessFor(user, Number(match[1]))
      if (!access?.canManage) continue
      const page = {
        course_id: access.course.id,
        course_title: access.course.title,
        opened_minutes_ago: Math.floor((now - view.createdAt) / 60),
      }
      if (!match[2]) {
        pages.push(page)
        continue
      }
      const item = db
        .select({ id: items.id, title: items.title, type: items.type })
        .from(items)
        .where(and(eq(items.id, Number(match[2])), eq(items.courseId, access.course.id)))
        .get()
      if (item) pages.push({ ...page, item_id: item.id, item_title: item.title, item_type_label: ITEM_TYPE_LABELS[item.type] })
    }
    return success({ pages }, '最近開いた画面を確かめました')
  },
)
