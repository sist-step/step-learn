import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { courseMcpTools, docsMcpTools } from '../features/mcp/mcp'
import { currentContextTool } from '../features/mcp/mcp-context'
import { readFileTool } from '../features/mcp/mcp-files'
import { createOAuthStore } from '../features/mcp/oauth'
import type { McpBackend } from '../features/mcp/handlers'
import { isMoodleAiTeacher, pageContext } from './ai-assistant'
import { MOODLE_AI_TOOLS_WITHOUT_FILES, readMoodleItemFile } from './ai-tools'
import { aiLedger } from './ai-usage'
import { storedToken, toUser, type MoodleEnv } from './auth'
import { isTokenError } from './client'
import { db } from './db'
import { oauthClients, oauthCodes, oauthGrants, users } from './schema'

/**
 * Moodle モード: クライアントと接続を moodle-mode.db に置き、教師かどうかを Moodle のロールで確かめる。
 * 同意するときは Moodle にログインしている必要があり、/mcp では、ログインしたときに受け取った Moodle のトークンが今も使えるかを確かめる
 */
export const mcpBackend: McpBackend = {
  store: createOAuthStore({ db, oauthClients, oauthCodes, oauthGrants }),
  canUse: (c) => isMoodleAiTeacher(c as Context<MoodleEnv>),
  async signIn(c, userId) {
    const row = db
      .select({ id: users.id, email: users.email, name: users.name, username: users.username, siteAdmin: users.siteAdmin })
      .from(users)
      .where(eq(users.id, userId))
      .get()
    const token = row && storedToken(userId)
    if (!row || !token) return 'expired'
    const mc = c as Context<MoodleEnv>
    mc.set('user', toUser(row))
    mc.set('token', token)
    try {
      return (await isMoodleAiTeacher(mc)) ? 'ok' : 'forbidden'
    } catch (e) {
      if (isTokenError(e)) return 'expired'
      throw e
    }
  },
  tools: [
    ...courseMcpTools([currentContextTool({ pageContext }), ...MOODLE_AI_TOOLS_WITHOUT_FILES, readFileTool(readMoodleItemFile)]),
    ...docsMcpTools(aiLedger),
  ],
  abilities: [
    '利用者が管理しているコースの内容を読めます（list_courses・get_course・get_item）。教材は Moodle にあり、Moodle の活動（課題・小テストなど）は名前と種類だけが分かります。',
    'セクションとアイテム（リンク・コーディング問題）を追加できます。追加したものは学生に非表示の状態で作られるので、そのことを伝えてください。',
    '並べ替え、既存の内容の変更（update_section・update_item）、学生への表示・非表示の切り替え（set_visibility）もできます。STEP Learn の画面では確認を出さず、呼ぶとすぐに実行されます。変えられるアイテムはリンク・ファイル・コーディング問題だけです。',
    '削除、ファイルの追加と差し替え、Moodle の活動の中身、アクセス制限、参加者、成績や提出物、コースの設定は扱えません。頼まれたら、できないことを伝え、STEP Learn か Moodle の画面で行うよう案内してください。',
  ],
}
