import { AI_TOOLS_WITHOUT_FILES, readItemFile } from '../ai/ai-tools'
import { aiLedger, isAiTeacher } from '../ai/ai-usage'
import { db } from '../../lib/db'
import { findUser } from '../../lib/item-access'
import { recordMcpChange } from '../../lib/operation-log'
import { courseMcpTools, docsMcpTools } from './mcp'
import { currentContextTool } from './mcp-context'
import { readFileTool } from './mcp-files'
import { createOAuthStore } from './oauth'
import { oauthClients, oauthCodes, oauthGrants } from '../../lib/schema'
import type { McpBackend } from './handlers'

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
  tools: [...courseMcpTools([currentContextTool, ...AI_TOOLS_WITHOUT_FILES, readFileTool(readItemFile)]), ...docsMcpTools(aiLedger)],
  abilities: [
    '利用者が管理しているコースの内容を読めます（list_courses・get_course・get_item）。',
    '利用者が「このコース」「いま開いているページ」のように言ったときは、get_current_context で、STEP Learn の画面で最近開いたコースとアイテムを確かめてください。',
    'セクションとアイテム（ページ・リンク・コーディング問題）を追加できます。追加したものは学生に非表示の状態で作られるので、そのことを伝えてください。',
    '並べ替え、既存の内容の変更（update_section・update_item）、学生への表示・非表示の切り替え（set_visibility）もできます。STEP Learn の画面では確認を出さず、呼ぶとすぐに実行されます。',
    '削除、ファイルの追加と差し替え、画面共有、参加者、成績や提出物、コースの設定は扱えません。頼まれたら、できないことを伝え、STEP Learn の画面で行うよう案内してください。',
  ],
  onChange: recordMcpChange,
}
