import * as z from 'zod/mini'
import { defineTool, success, type AiToolContext } from '../ai/ai-tool-kit'
import { liveTabsOf } from './mcp-live'

/** 開いているタブがないときに返す、最近開いた画面。at は開いた日時（UNIX 秒） */
export type RecentPage = { path: string; at: number }

type CurrentContextOptions = {
  /** 画面のパスを、AI に伝える説明にする（AI パネルが開いている画面を伝えるのと同じもの） */
  pageContext: (c: AiToolContext, path: string) => Promise<string>
  /** 最近開いた画面。通常モードは操作ログから読み、Moodle モードには操作ログがないので渡さない */
  recentPages?: (c: AiToolContext) => RecentPage[]
}

const minutesAgo = (at: number) => Math.max(0, Math.floor((Date.now() / 1000 - at) / 60))

// 操作ログの閲覧の記録だけにしないのは、記録されるのは画面を移ったときだけで、タブを切り替えたときには残らず、前に出ているタブがわからないため
/** 利用者が STEP Learn で見ている画面。MCP のクライアントは、AI パネルと違って、利用者が開いている画面を知らない */
export const currentContextTool = ({ pageContext, recentPages }: CurrentContextOptions) =>
  defineTool(
    'get_current_context',
    '利用者が STEP Learn で見ている画面を返す。viewing は、画面に出ているタブのうち最後に操作したものの画面で、利用者はいまそれを見ている（なければ null）。other_tabs は、ほかに開いているタブの画面（visible が false なら裏に隠れている）。recent は、開いているタブがないときに返す、最近開いた画面（新しい順）。',
    z.object({}),
    async (c) => {
      const userId = c.var.user!.id
      const describe = (path: string) => pageContext(c, path)
      const live = liveTabsOf(userId)
      const [front, ...rest] = live
      const viewing = front?.visible ? await describe(front.path) : null
      const seen = new Set(viewing ? [front.path] : [])
      const others = (viewing ? rest : live).filter((t) => {
        if (seen.has(t.path)) return false
        seen.add(t.path)
        return true
      })
      const other_tabs = await Promise.all(others.map(async (t) => ({ page: await describe(t.path), visible: t.visible })))
      const recent =
        live.length === 0 && recentPages
          ? await Promise.all(recentPages(c).map(async (p) => ({ page: await describe(p.path), opened_minutes_ago: minutesAgo(p.at) })))
          : undefined
      return success({ viewing, other_tabs, recent }, '見ている画面を確かめました')
    },
  )
