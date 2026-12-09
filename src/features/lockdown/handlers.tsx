// 通常モードと Moodle モードの両方が読み込むので、DB を開くモジュール（lib/db.ts・lib/courses.ts など）を import しない。
// モードごとの DB と権限の確認は LockdownBackend として受け取る（通常モードは ./backend.ts、Moodle モードは moodle-mode/lockdown.ts）
import crypto from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { coursePath } from '../../lib/course-path'
import type { CourseAccess } from '../../lib/courses'
import { validate, type FieldErrors } from '../../lib/forms'
import { appOrigin, clientIp, field, readFields, readForm, readJson, redirectWith, wantsJson } from '../../lib/http'
import { rateLimiter } from '../../lib/rate-limit'
import type { AppEnv } from '../../lib/types'
import {
  LIST_MODES,
  LOCKDOWN_LEAVE,
  LOCKDOWN_POLL,
  LOCKDOWN_POLL_INTERVAL,
  LOCKDOWN_SCREEN_INTERVAL,
  MAX_LOCK_MESSAGE,
  MAX_SCREEN_BYTES,
  isDeviceId,
  policyOf,
  type ListMode,
  type LockdownSettings,
  type LockdownStore,
} from './lockdown'
import {
  devicesOf,
  devicesRevision,
  dropScreens,
  forgetGone,
  isViewed,
  leaveDevice,
  markViewed,
  reportDevice,
  saveScreen,
  screenOf,
  screenVersions,
} from './lockdown-devices'
import { PROGRAM_FILE, PROGRAM_NAME, programReady } from './lockdown-program'
import { LockdownPage, type LockdownFormValues } from './views'

type C = Context<AppEnv>

type LockdownContext = { access: CourseAccess; store: LockdownStore }

export type LockdownBackend = {
  /** URL のコースを、ログインしている人が管理できる（教師・管理者）なら返す。できなければ null */
  resolve: (c: C) => Promise<LockdownContext | null>
  /** ログインしている人が生徒として参加していて、PC の制限を使っているコース。教師・管理者として開けるコースは含めない */
  studentCourses: (c: C) => Promise<StudentCourse[]>
  /** 制限にかかわらず、アプリの中で開けるようにするホスト（ログインに使うサイト） */
  alwaysHosts: string[]
}

type StudentCourse = { id: number; settings: LockdownSettings }

const nowSec = () => Math.floor(Date.now() / 1000)

/** アプリの実行ファイルの末尾に足す、つなぐ先のサーバーの印。desktop/core/src/config.rs が同じ文字列を探す */
const SERVER_MARK = 'STEP-LEARN-SERVER='

const formOf = (s: LockdownSettings): LockdownFormValues => ({
  appMode: s.appMode,
  apps: s.apps.join('\n'),
  siteMode: s.siteMode,
  sites: s.sites.join('\n'),
  lockMessage: s.lockMessage,
})

const isListMode = (v: string): v is ListMode => (LIST_MODES as readonly string[]).includes(v)

const revisionOf = (courseId: number, settings: LockdownSettings) =>
  crypto.createHash('sha256').update(JSON.stringify(settings)).update(devicesRevision(courseId, nowSec())).digest('base64url').slice(0, 16)

export function createLockdownHandlers({ resolve }: LockdownBackend) {
  function page(c: C, { access, store }: LockdownContext, values?: LockdownFormValues, errors?: FieldErrors) {
    const settings = store.get()
    const courseId = access.course.id
    return c.render(
      <LockdownPage
        access={access}
        settings={settings}
        values={values ?? formOf(settings)}
        errors={errors}
        devices={devicesOf(courseId, nowSec())}
        revision={revisionOf(courseId, settings)}
        clientReady={programReady()}
      />,
      { title: `PC の制限 - ${access.course.title}` },
    )
  }

  const pageUrl = ({ access }: LockdownContext) => `${coursePath(access.course)}/lockdown`

  async function show(c: C) {
    const ctx = await resolve(c)
    return ctx ? page(c, ctx) : c.notFound()
  }

  async function revision(c: C) {
    const ctx = await resolve(c)
    if (!ctx) return c.notFound()
    c.header('Cache-Control', 'no-store')
    return c.json({ revision: revisionOf(ctx.access.course.id, ctx.store.get()) })
  }

  // 入力が止まるたびに features/lockdown/client.ts が JSON で送ってくる。画面を描き直さないのは、入力している欄からカーソルが外れるため
  async function update(c: C) {
    const ctx = await resolve(c)
    if (!ctx) return c.notFound()
    const form = await readForm(c)
    const result = validate('lockdown', form)
    if (!result.ok) {
      if (wantsJson(c)) return c.json({ errors: result.errors }, 422)
      const appMode = field(form, 'app_mode')
      const siteMode = field(form, 'site_mode')
      c.status(422)
      return page(
        c,
        ctx,
        {
          appMode: isListMode(appMode) ? appMode : 'off',
          apps: field(form, 'apps', 20_000),
          siteMode: isListMode(siteMode) ? siteMode : 'off',
          sites: field(form, 'sites', 20_000),
          lockMessage: field(form, 'lock_message', MAX_LOCK_MESSAGE),
        },
        result.errors,
      )
    }
    const v = result.values
    ctx.store.save({ appMode: v.app_mode, apps: v.apps, siteMode: v.site_mode, sites: v.sites, lockMessage: v.lock_message })
    if (wantsJson(c)) return c.json({ ok: true })
    return redirectWith(c, pageUrl(ctx), 'PC の制限を保存しました。')
  }

  async function enable(c: C) {
    const ctx = await resolve(c)
    const fields = await readFields(c, 'lockdownEnable')
    if (!ctx || !fields) return c.notFound()
    const enabled = fields.enabled === 1
    // やめたときにブロックとロックと画面の表示を残さないのは、次に使い始めたとたんに、つないだ PC が制限されたり画面を送り始めたりするため
    ctx.store.save({ enabled, ...(!enabled && { blocking: false, locked: false, watching: false }) })
    if (!enabled) dropScreens(ctx.access.course.id)
    return redirectWith(
      c,
      pageUrl(ctx),
      enabled ? 'このコースで PC の制限を使い始めました。' : 'このコースで PC の制限を使うのをやめました。',
      enabled ? 'success' : 'info',
    )
  }

  async function block(c: C) {
    const ctx = await resolve(c)
    const fields = await readFields(c, 'lockdownBlock')
    if (!ctx || !fields) return c.notFound()
    const settings = ctx.store.get()
    if (!settings.enabled) return redirectWith(c, pageUrl(ctx), '先に、このコースで PC の制限を使い始めてください。', 'error')
    const blocking = fields.blocking === 1
    if (blocking && settings.appMode === 'off' && settings.siteMode === 'off') {
      return redirectWith(c, pageUrl(ctx), '先に、アプリか Web サイトの制限を決めてください。', 'error')
    }
    ctx.store.save({ blocking })
    return redirectWith(c, pageUrl(ctx), blocking ? 'ブロックを始めました。' : 'ブロックを解除しました。')
  }

  async function lock(c: C) {
    const ctx = await resolve(c)
    const fields = await readFields(c, 'lockdownLock')
    if (!ctx || !fields) return c.notFound()
    if (!ctx.store.get().enabled) return redirectWith(c, pageUrl(ctx), '先に、このコースで PC の制限を使い始めてください。', 'error')
    const locked = fields.locked === 1
    ctx.store.save({ locked })
    return redirectWith(c, pageUrl(ctx), locked ? '生徒の画面をロックしました。' : '画面のロックを解除しました。')
  }

  async function watch(c: C) {
    const ctx = await resolve(c)
    const fields = await readFields(c, 'lockdownWatch')
    if (!ctx || !fields) return c.notFound()
    if (!ctx.store.get().enabled) return redirectWith(c, pageUrl(ctx), '先に、このコースで PC の制限を使い始めてください。', 'error')
    const watching = fields.watching === 1
    ctx.store.save({ watching })
    if (!watching) dropScreens(ctx.access.course.id)
    return redirectWith(
      c,
      pageUrl(ctx),
      watching ? '生徒の画面を見られるようにしました。' : '生徒の画面を見るのをやめました。',
      watching ? 'success' : 'info',
    )
  }

  // 一覧の画面（features/lockdown/client.ts）が数秒おきに読み、版が変わった PC の画像だけを読み直す
  async function screens(c: C) {
    const ctx = await resolve(c)
    if (!ctx) return c.notFound()
    c.header('Cache-Control', 'no-store')
    if (!ctx.store.get().watching) return c.json({ screens: {} })
    const now = nowSec()
    markViewed(ctx.access.course.id, now)
    return c.json({ screens: screenVersions(ctx.access.course.id, now) })
  }

  async function screen(c: C) {
    const ctx = await resolve(c)
    const device = c.req.param('device')
    if (!ctx || !isDeviceId(device) || !ctx.store.get().watching) return c.notFound()
    const jpeg = screenOf(ctx.access.course.id, device, nowSec())
    if (!jpeg) return c.notFound()
    // 生徒の画面をブラウザや途中のキャッシュに残さない
    return c.body(jpeg, 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  }

  async function forget(c: C) {
    const ctx = await resolve(c)
    if (!ctx) return c.notFound()
    forgetGone(ctx.access.course.id, nowSec())
    return redirectWith(c, pageUrl(ctx), 'つながっていない PC を一覧から消しました。', 'info')
  }

  return { show, revision, update, enable, block, lock, watch, screens, screen, forget }
}

export function lockdownRoutes(h: ReturnType<typeof createLockdownHandlers>) {
  const app = new Hono<AppEnv>()
  app.get('/:id/lockdown', h.show)
  app.post('/:id/lockdown', h.update)
  app.get('/:id/lockdown/revision', h.revision)
  app.post('/:id/lockdown/enable', h.enable)
  app.post('/:id/lockdown/block', h.block)
  app.post('/:id/lockdown/lock', h.lock)
  app.post('/:id/lockdown/watch', h.watch)
  app.get('/:id/lockdown/screens', h.screens)
  app.get('/:id/lockdown/devices/:device/screen', h.screen)
  app.post('/:id/lockdown/devices/forget', h.forget)
  return app
}

// ---------------------------------------------------------------- 生徒の PC のデスクトップアプリから

const BAD_REQUEST = '送られた内容が正しくありません。'
const SIGNED_OUT = 'ログインしていません。'
/** JPEG の先頭の印。教師のブラウザに画像として渡すので、ほかの中身を受け取らない */
const isJpeg = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
const watchedNow = (course: StudentCourse) => course.settings.watching && isViewed(course.id, nowSec())
const tooMany = (c: C) => c.json({ error: 'しばらく待ってから、もう一度お試しください。' }, 429)

export const LOCKDOWN_PING_PATH = '/api/lockdown/ping'

/**
 * アプリの中のページ（別のオリジン）が、STEP Learn につながるかを確かめるのに使う。
 * lockdownApi に入れず、secureHeaders より前に置くのは、ほかの応答と同じ Cross-Origin-Resource-Policy: same-origin が付くと、ブラウザが応答を捨て、つながらないときと見分けられなくなるため
 */
export function lockdownPing(c: Context) {
  c.header('Cross-Origin-Resource-Policy', 'cross-origin')
  c.header('Cache-Control', 'no-store')
  return c.body(null, 204)
}

/**
 * 生徒の PC で動くデスクトップアプリ（desktop/）が呼ぶ API。アプリは、中のブラウザでログインした人の Cookie を付けて呼ぶ。
 * どのコースの制限をかけるかをアプリに選ばせないのは、ログインした生徒が参加しているコースから決めるため
 */
export function lockdownApi({ studentCourses, alwaysHosts }: LockdownBackend) {
  // IP アドレスごとの上限を教室の台数に合わせて大きくするのは、教室の PC がすべて同じ IP アドレスから届くため
  const ipLimit = rateLimiter({ limit: 6000, windowSec: 60 })
  const userLimit = rateLimiter({ limit: (60 / LOCKDOWN_POLL_INTERVAL) * 3, windowSec: 60 })
  const screenLimit = rateLimiter({ limit: (60 / LOCKDOWN_SCREEN_INTERVAL) * 2, windowSec: 60 })
  const app = new Hono<AppEnv>()

  app.use(async (c, next) => {
    const ip = clientIp(c)
    if (ipLimit.retryAfter(ip)) return tooMany(c)
    ipLimit.hit(ip)
    c.header('Cache-Control', 'no-store')
    await next()
  })

  app.post('/poll', async (c) => {
    const user = c.var.user
    // ログイン画面へ移さずに 401 を返すのは、アプリが、だれもログインしていないことを見分けるため
    if (!user) return c.json({ error: SIGNED_OUT }, 401)
    const body = await readJson(c, LOCKDOWN_POLL)
    if (!body) return c.json({ error: BAD_REQUEST }, 400)
    const key = String(user.id)
    if (userLimit.retryAfter(key)) return tooMany(c)
    userLimit.hit(key)
    const { device, name, version } = body
    const now = nowSec()
    // 覚えきれなかったコースの制限をかけないのは、教師の一覧に出ていない PC を、教師が知らないまま制限することになるため
    const courses = (await studentCourses(c)).filter((course) =>
      reportDevice(course.id, device, { userId: user.id, user: user.name, name, version }, now),
    )
    // 教師が一覧を開いていない間は送らせないのは、見るのをやめ忘れたときに、だれも見ていない画面を教室の全部の PC が送り続けるため
    const policy = policyOf(
      courses.map((course) => course.settings),
      alwaysHosts,
      courses.some(watchedNow),
    )
    return c.json({ interval: LOCKDOWN_POLL_INTERVAL, policy })
  })

  app.post('/leave', async (c) => {
    const user = c.var.user
    if (!user) return c.json({ error: SIGNED_OUT }, 401)
    const body = await readJson(c, LOCKDOWN_LEAVE)
    if (!body) return c.json({ error: BAD_REQUEST }, 400)
    leaveDevice(user.id, body.device)
    return c.body(null, 204)
  })

  // 本文を JSON に包まないのは、画像を文字に直すと大きさが 3 割ほど増えるため。PC は URL で受け取る
  app.post('/screen', bodyLimit({ maxSize: MAX_SCREEN_BYTES, onError: (c) => c.json({ error: BAD_REQUEST }, 413) }), async (c) => {
    const user = c.var.user
    if (!user) return c.json({ error: SIGNED_OUT }, 401)
    const device = c.req.query('device')
    if (!isDeviceId(device)) return c.json({ error: BAD_REQUEST }, 400)
    const key = String(user.id)
    if (screenLimit.retryAfter(key)) return tooMany(c)
    screenLimit.hit(key)
    // 教師が見ていないときに受け取らないのは、見られていない間の画面をサーバーに置かないため
    const courses = (await studentCourses(c)).filter(watchedNow)
    if (!courses.length) return c.json({ error: 'いまは画面を受け取っていません。' }, 404)
    const jpeg = new Uint8Array(await c.req.arrayBuffer())
    if (!isJpeg(jpeg)) return c.json({ error: BAD_REQUEST }, 400)
    const now = nowSec()
    const saved = courses.map((course) => saveScreen(course.id, user.id, device, jpeg, now))
    if (saved.includes('saved')) return c.body(null, 204)
    if (saved.includes('full')) return tooMany(c)
    return c.json({ error: 'この PC は、まだコースにつながっていません。' }, 404)
  })

  // ログインしていなくても受け取れるようにするのは、アプリを使い始める前（ふつうのブラウザでログインする前）に受け取るため
  app.get('/download', async (c) => {
    const exe = await readFile(PROGRAM_FILE).catch(() => null)
    if (!exe) return c.notFound()
    // 末尾に足すのは、実行ファイルは末尾に余分なデータがあっても動き、ダウンロードしたサーバーへそのままつながるようにできるため
    const body = Buffer.concat([exe, Buffer.from(`\n${SERVER_MARK}${appOrigin(c)}\n`)])
    return c.body(body, 200, {
      'Content-Type': 'application/vnd.microsoft.portable-executable',
      'Content-Disposition': `attachment; filename="${PROGRAM_NAME}"`,
    })
  })

  return app
}
