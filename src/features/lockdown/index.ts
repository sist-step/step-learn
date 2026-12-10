import { Hono } from 'hono'
import { requireAuth } from '../../lib/auth'
import type { AppEnv } from '../../lib/types'
import { backend } from './backend'
import { createLockdownHandlers, lockdownApi, lockdownRoutes } from './handlers'

const app = new Hono<AppEnv>()
app.use(requireAuth)
app.route('/', lockdownRoutes(createLockdownHandlers(backend)))

export default app

/** 生徒の PC のデスクトップアプリが呼ぶ API。requireAuth を付けないのは、ログインしていない要求を、ログイン画面へ移さずに 401 で返すため */
export const api = lockdownApi(backend)
export { LOCKDOWN_PING_PATH, lockdownPing } from './handlers'
