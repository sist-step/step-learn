import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { createMiddleware } from 'hono/factory'
import { secureHeaders } from 'hono/secure-headers'
import { AGENT_BODY_LIMIT } from '../features/agent/agent'
import { SYNC_BODY_LIMIT } from '../features/bundle/bundle-sync'
import { csrfGuard, flashMiddleware, limitBody, wantsJson } from '../lib/http'
import { FILE_TOO_LARGE, MAX_FILE_SIZE } from '../lib/storage'
import { renderer } from '../renderer'
import { createAiAdminHandlers } from '../features/admin/ai'
import { agentApi, agentRequestCheck, agentRoutes, createAgentHandlers } from '../features/agent/handlers'
import { aiRoutes, createAiHandlers } from '../features/ai/handlers'
import { bundleRoutes, createBundleHandlers, isSyncRequest, vscodeApi } from '../features/bundle/handlers'
import { createPresentationHandlers, isPresentationUpload, presentationApi, presentationRoutes } from '../features/presentation/handlers'
import { CODE_BODY_LIMIT, codeRoutes, codeVscodeApi, createCodeHandlers, isCodeRequest } from '../features/code/handlers'
import { createQuizHandlers, quizRoutes } from '../features/quiz/handlers'
import { collabRoutes, createCollabHandlers } from '../features/collab/handlers'
import { createMcpHandlers, mcpRoutes } from '../features/mcp/handlers'
import { LOCKDOWN_PING_PATH, createLockdownHandlers, lockdownApi, lockdownPing, lockdownRoutes } from '../features/lockdown/handlers'
import { agentBackend } from './agent'
import { canUseMoodleAi, isMoodleAiTeacher, moodleAssistant } from './ai-assistant'
import { aiLedger, usageByUser } from './ai-usage'
import { bundleBackend } from './bundle'
import { destroySession, requireAuth, session, type MoodleEnv } from './auth'
import { MoodleError, isAccessDenied, isNotFound, isTokenError, isUnavailable, moodleUrl } from './client'
import { codeBackend } from './code'
import * as h from './handlers'
import { presentationBackend } from './presentation'
import { quizBackend } from './quiz'
import { collabBackend } from './collab'
import { mcpBackend } from './mcp'
import { lockdownBackend } from './lockdown'
import { ErrorPage, errorContent, type ErrorContent } from './views'

const app = new Hono<MoodleEnv>()

// 全員に同じ上限をかけないのは、ログインしていなくても POST できるので、教材ファイル並みの大きさを受け付けると誰でもメモリを使わせられるため
const guestBodyLimit = limitBody(64 * 1024)
// ファイルの上限ちょうどにしないのは、同じフォームでタイトルなどの入力欄も一緒に送るため
const userBodyLimit = limitBody(MAX_FILE_SIZE + 1024 * 1024, FILE_TOO_LARGE)

// 最初に置くのは、CSRF の検証など前のミドルウェアで起きたエラーも、エラーの画面で描けるようにするため
app.use(renderer)
app.get(LOCKDOWN_PING_PATH, lockdownPing)
app.use(secureHeaders())
// ログアウトの通知を除かなくてよいのは、JSON で届き、フォームの送信とはみなされないため
app.use(csrfGuard)
app.use(flashMiddleware)
app.use(session)
const syncBodyLimit = limitBody(SYNC_BODY_LIMIT)
const agentBodyLimit = limitBody(AGENT_BODY_LIMIT)
const codeBodyLimit = limitBody(CODE_BODY_LIMIT)
const isAgentRequest = agentRequestCheck(agentBackend)
app.use((c, next) =>
  (isAgentRequest(c)
    ? agentBodyLimit
    : c.var.user || isPresentationUpload(c)
      ? userBodyLimit
      : isSyncRequest(c)
        ? syncBodyLimit
        : isCodeRequest(c)
          ? codeBodyLimit
          : guestBodyLimit)(c, next),
)

const aiHandlers = createAiHandlers({ agent: moodleAssistant, canUse: (c) => canUseMoodleAi(c as Context<MoodleEnv>) })
// AppShell の中で確かめないのは、教えているコースがあるかを Moodle に問い合わせるので、描画の前に待っておく必要があるため
app.use(async (c, next) => {
  const user = c.var.user
  // 失敗しても要求ごと止めないのは、Moodle に一時的につながらないだけで、パネルのない画面は描けるため
  const allowed = user ? await canUseMoodleAi(c).catch(() => false) : false
  if (user && allowed) c.set('aiPanel', () => aiHandlers.renderPanel(user))
  if (user && c.req.method === 'GET') {
    const mcpApps = await isMoodleAiTeacher(c).catch(() => false)
    c.set('mcpApps', mcpApps)
    c.set('mcpLive', mcpApps && mcpBackend.store.hasGrant(user.id))
  }
  await next()
})

app.get('/', (c) => c.redirect(c.var.user ? '/dashboard' : '/login'))
// 操作ログを残さないのは、Moodle モードの操作は Moodle の Web サービスを通り、Moodle のログに残るため。
// 受けるだけにするのは、client.ts が先読みした画面を開くたびに送り、404 が並ぶため
app.post('/views', (c) => c.body(null, 204))

app.get('/login', h.showLogin)
app.get('/auth/moodle/start', h.startLoginFromMoodle)
app.post('/auth/moodle/start', h.startLogin)
app.get('/auth/moodle/callback', h.finishLogin)
app.get('/signup', h.showSignup)
app.post('/signup', h.submitSignup)
app.post('/auth/moodle/backchannel-logout', h.backchannel)
app.post('/logout', h.logout)
app.route('/api/vscode/agent', agentApi(agentBackend))
app.route('/api/vscode/code', codeVscodeApi(codeBackend))
app.route('/api/vscode/presentation', presentationApi(presentationBackend))
app.route('/api/vscode', vscodeApi(bundleBackend))
app.route('/api/lockdown', lockdownApi(lockdownBackend))
app.route('/', mcpRoutes(createMcpHandlers(mcpBackend)))

const auth = new Hono<MoodleEnv>()
auth.use(requireAuth)
auth.get('/dashboard', h.dashboard)
auth.get(
  '/account',
  h.toMoodle(() => '/user/edit.php'),
)
const adminOnly = createMiddleware<MoodleEnv>(async (c, next) => (c.var.user!.role === 'admin' ? next() : c.notFound()))
const ai = createAiAdminHandlers({ ledger: aiLedger, usageByUser, moodleAdminUrl: moodleUrl('/admin/search.php') })
// /admin を Moodle のサイト管理へ移さないのは、AI の上限と使用量は moodle-mode.db にあり、STEP Learn でしか管理できないため
auth.get('/admin', adminOnly, (c) => c.redirect('/admin/ai'))
auth.get('/admin/ai', adminOnly, ai.show)
auth.post('/admin/ai', adminOnly, ai.update)
auth.get('/admin/agents', adminOnly, h.listAgents)
auth.get('/courses', h.listCourses)
auth.get('/courses/:id', h.showCourse)
auth.get('/courses/:id/revision', h.revision)
auth.get(
  '/courses/:id/participants',
  h.toMoodle((c) => `/user/index.php?id=${Number(c.req.param('id')) || 0}`),
)
auth.get(
  '/courses/:id/settings',
  h.toMoodle((c) => `/course/edit.php?id=${Number(c.req.param('id')) || 0}`),
)
auth.get('/courses/:id/:kind{hero|icon}/:name', h.courseImage)
auth.post('/courses/:id/sections', h.createSection)
auth.post('/courses/:id/sections/collapse', h.collapseSections)
auth.get('/courses/:id/sections/:sid/photo/:name', h.tilePhoto)
auth.post('/courses/:id/sections/:sid', h.updateSection)
auth.post('/courses/:id/sections/:sid/move', h.moveSection)
auth.post('/courses/:id/sections/:sid/delete', h.removeSection)
auth.post('/courses/:id/sections/:sid/visibility', h.setSectionHidden)
auth.get('/courses/:id/sections/:sid/restriction', h.editSectionRestriction)
auth.post('/courses/:id/sections/:sid/restriction', h.updateSectionRestriction)
auth.post('/courses/:id/items', h.createItem)
auth.get('/courses/:id/items/:iid/edit', h.editItem)
auth.post('/courses/:id/items/:iid', h.updateItem)
auth.post('/courses/:id/items/:iid/move', h.moveItem)
auth.post('/courses/:id/items/:iid/place', h.placeItem)
auth.post('/courses/:id/items/:iid/delete', h.removeItem)
auth.post('/courses/:id/items/:iid/visibility', h.setItemHidden)
auth.get('/courses/:id/items/:iid/restriction', h.editItemRestriction)
auth.post('/courses/:id/items/:iid/restriction', h.updateItemRestriction)
auth.get('/courses/:id/items/:iid', h.showItem)
auth.post('/courses/:id/items/:iid/complete', h.toggleComplete)
auth.get('/courses/:id/items/:iid/file', h.downloadFile)
auth.get('/courses/:id/items/:iid/screen', h.showScreen)
auth.route('/courses', codeRoutes(createCodeHandlers(codeBackend)))
auth.route('/courses', quizRoutes(createQuizHandlers(quizBackend)))
auth.route('/courses', collabRoutes(createCollabHandlers(collabBackend)))
auth.route('/courses', bundleRoutes(createBundleHandlers(bundleBackend)))
auth.route('/courses', agentRoutes(createAgentHandlers(agentBackend)))
auth.route('/courses', presentationRoutes(createPresentationHandlers(presentationBackend)))
auth.route('/courses', lockdownRoutes(createLockdownHandlers(lockdownBackend)))
auth.get('/m/:key', h.openExtra)
auth.route('/ai', aiRoutes(aiHandlers))
app.route('/', auth)

// エラーの画面を HTML で返すのは、client.ts が HTML でない応答を受けると送信先の URL を GET で開き直してしまうため
function renderError(c: Context<MoodleEnv>, status: ContentfulStatusCode, content?: ErrorContent) {
  const shown = content ?? errorContent(status)
  if (wantsJson(c)) return c.json({ error: shown.title }, status)
  c.status(status)
  const url = new URL(c.req.url)
  const retry = status >= 500 && c.req.method === 'GET' ? url.pathname + url.search : undefined
  return c.render(<ErrorPage status={status} content={shown} loggedIn={!!c.var.user} retry={retry} />, { title: shown.title })
}

app.notFound((c) => renderError(c, 404))

const ACCESS_DENIED: ErrorContent = {
  icon: 'lock',
  title: 'このアカウントでは利用できません',
  text: '旧STEP Learn の設定で、このアカウントから STEP Learn を使うことが許可されていません。管理者にお問い合わせください。',
}

app.onError(async (err, c) => {
  if (err instanceof HTTPException) return renderError(c, err.status)
  if (isNotFound(err)) return renderError(c, 404)
  if (isTokenError(err)) {
    await destroySession(c)
    const url = new URL(c.req.url)
    const next = c.req.method === 'GET' ? url.pathname + url.search : '/dashboard'
    return c.redirect(`/login?next=${encodeURIComponent(next)}`, 303)
  }
  if (isUnavailable(err)) return renderError(c, 503)
  console.error(err)
  if (isAccessDenied(err)) return renderError(c, 403, ACCESS_DENIED)
  return renderError(c, err instanceof MoodleError ? 502 : 500)
})

export default app
