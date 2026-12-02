import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { pageContext } from '../ai/ai-assistant'
import { AI_TOOLS_WITHOUT_FILES, readItemFile } from '../ai/ai-tools'
import { aiLedger, isAiTeacher } from '../ai/ai-usage'
import { db } from '../../lib/db'
import { findUser } from '../../lib/item-access'
import { recordMcpChange } from '../../lib/operation-log'
import { courseMcpTools, docsMcpTools } from './mcp'
import { currentContextTool, type RecentPage } from './mcp-context'
import { readFileTool } from './mcp-files'
import { createOAuthStore } from './oauth'
import { oauthClients, oauthCodes, oauthGrants, operationLogs } from '../../lib/schema'
import type { AiToolContext } from '../ai/ai-tool-kit'
import type { McpBackend } from './handlers'

/** さかのぼって調べる閲覧の記録の数。同じ画面を続けて開いた記録が並ぶので、返す数より多く読む */
const SCANNED_VIEWS = 50
const MAX_RECENT_PAGES = 3

// 開いている画面を新しく記録しないのは、操作ログの閲覧の記録（先読みは数えない）に、実際に開いた画面がすでに残っているため
/** 利用者が最近開いたコースとアイテムの画面。同じ画面は新しいほうだけにする */
function recentPages(c: AiToolContext): RecentPage[] {
  const views = db
    .select({ path: operationLogs.path, at: operationLogs.createdAt })
    .from(operationLogs)
    .where(and(eq(operationLogs.userId, c.var.user!.id), eq(operationLogs.kind, 'view'), isNotNull(operationLogs.courseId)))
    .orderBy(desc(operationLogs.id))
    .limit(SCANNED_VIEWS)
    .all()
  const seen = new Set<string>()
  const pages: RecentPage[] = []
  for (const view of views) {
    const page = /^\/courses\/\d+(?:\/items\/\d+)?/.exec(view.path)?.[0]
    if (!page || seen.has(page)) continue
    seen.add(page)
    pages.push({ path: page, at: view.at })
    if (pages.length === MAX_RECENT_PAGES) break
  }
  return pages
}

/** 通常モード: クライアントと接続を step-learn.db に置き、教師かどうかを STEP Learn のロールとコースの参加から確かめる */
export const backend: McpBackend = {
  store: createOAuthStore({ db, oauthClients, oauthCodes, oauthGrants }),
  canUse: async (c) => !!c.var.user && isAiTeacher(c.var.user),
  async signIn(c, userId) {
    const user = findUser(userId)
    if (!user) return 'expired'
    c.set('user', user)
    return isAiTeacher(user) ? 'ok' : 'forbidden'
  },
  tools: [
    ...courseMcpTools([currentContextTool({ pageContext, recentPages }), ...AI_TOOLS_WITHOUT_FILES, readFileTool(readItemFile)]),
    ...docsMcpTools(aiLedger),
  ],
  abilities: [
    '利用者が管理しているコースの内容を読めます（list_courses・get_course・get_item）。',
    'セクションとアイテム（ページ・リンク・コーディング問題）を追加できます。追加したものは学生に非表示の状態で作られるので、そのことを伝えてください。',
    '並べ替え、既存の内容の変更（update_section・update_item）、学生への表示・非表示の切り替え（set_visibility）もできます。STEP Learn の画面では確認を出さず、呼ぶとすぐに実行されます。',
    '削除、ファイルの追加と差し替え、画面共有、参加者、成績や提出物、コースの設定は扱えません。頼まれたら、できないことを伝え、STEP Learn の画面で行うよう案内してください。',
  ],
  onChange: recordMcpChange,
}
