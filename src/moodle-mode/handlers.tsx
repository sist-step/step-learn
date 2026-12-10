import crypto from 'node:crypto'
import type { Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import * as z from 'zod/mini'
import { RestrictionPage } from '../components/restriction'
import type { CourseCardData } from '../components/course'
import { config } from '../lib/config'
import { firstError, isFile, validate, type FieldErrors } from '../lib/forms'
import { field, intParam, readFields, readForm, redirectWith, safeNext, wantsJson, type Form } from '../lib/http'
import { HTML_PAGE_CSP, isHtmlFile, previewKind } from '../lib/preview'
import {
  MAX_RESTRICTION_JSON_LENGTH,
  checkRestrictionChoices,
  readRestrictionForm,
  restrictionFormValue,
  restrictionJson,
  type RestrictionFormNode,
  type RestrictionSet,
} from '../lib/restriction'
import { uploadProblem } from '../lib/storage'
import { AgentsPage } from '../features/admin/views'
import { CoursesPage } from '../features/courses/views'
import { DashboardPage } from '../features/dashboard/views'
import { programReady } from '../features/lockdown/lockdown-program'
import { ScreenPage } from '../features/screen/views'
import { listAgentItems } from './agent'
import { createSession, destroyByMoodleSid, destroySession, type MoodleEnv } from './auth'
import { forgetCourse, forgetProgress, forgetSections } from './cache'
import {
  MoodleError,
  api,
  exchangeCode,
  fetchFile,
  moodleUrl,
  uploadDraft,
  type Exchanged,
  type SignupField,
  type StateAction,
} from './client'
import { loadCourse, moodle, myCourses, otherCourses, outlineOf, progressOf, revisionOf, type LoadedCourse } from './data'
import { findExtra, insertExtra, newExtraKey, updateExtraData } from './extra'
import { addableExtraKinds, extraKindOf, type ExtraData, type ExtraKind } from './extra-kinds'
import {
  EXTRA_PATH,
  isInProgress,
  isOpenable,
  isUpcoming,
  restrictionChoicesOf,
  sectionHref,
  toCard,
  type ExtraContent,
  type MItem,
  type MSection,
} from './mapping'
import { findScreenItem } from './screen-share'
import { clearSignup, holdSignup, readSignup, readSignupFields } from './signup'
import { CoursePage, ItemEditPage, ItemPage, LoginPage, MoodleEditLink, RestrictionNotice, SignupPage, TEXT_PREVIEW_MAX } from './views'

type C = Context<MoodleEnv>

const base64url = (bytes: Uint8Array | ArrayBuffer) =>
  Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes).toString('base64url')
const randomString = () => base64url(crypto.getRandomValues(new Uint8Array(32)))

// ---------------------------------------------------------------- ログイン

const LOGIN_COOKIE = 'moodle_login'
const LOGIN_TTL = 10 * 60
const LOGIN_FAILED = 'ログインできませんでした。もう一度お試しください。'

export function showLogin(c: C) {
  if (c.var.user) return c.redirect('/dashboard')
  if (c.req.query('loggedout')) return redirectWith(c, '/login', 'ログアウトしました。', 'info')
  return c.render(
    <LoginPage moodleHref={moodleUrl('/local/steplearn/classic.php')} next={c.req.query('next') ?? ''} lockdownProgram={programReady()} />,
    {
      title: 'ログイン',
    },
  )
}

export async function startLogin(c: C) {
  return redirectToMoodleLogin(c, safeNext((await readFields(c, 'next'))?.next ?? ''))
}

// POST の startLogin を使い回さないのは、Moodle（別オリジン）からのフォーム送信は CSRF の検証で弾かれるため
/** Moodle の画面にある「新しい STEP Learn を使う」や、Moodle の画面を開いて STEP Learn に移されたとき */
export async function startLoginFromMoodle(c: C) {
  const next = safeNext(c.req.query('next'))
  // ログイン済みでも Moodle を経由し直さないのは、Moodle の画面を開くたびに STEP Learn のセッションが増えていくため
  if (c.var.user) return c.redirect(next, 303)
  return redirectToMoodleLogin(c, next)
}

async function redirectToMoodleLogin(c: C, next: string) {
  const state = randomString()
  const verifier = randomString()
  const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  await setSignedCookie(c, LOGIN_COOKIE, JSON.stringify({ state, verifier, next }), config.sessionSecret, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https',
    // Strict にしないのは、Moodle から戻ってくる遷移が別サイトからの遷移になり、Cookie が送られなくなるため
    sameSite: 'Lax',
    path: '/auth/moodle',
    maxAge: LOGIN_TTL,
  })
  const url = new URL(moodleUrl('/local/steplearn/login.php'))
  url.searchParams.set('state', state)
  url.searchParams.set('code_challenge', challenge)
  return c.redirect(url.href, 303)
}

const sameString = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))

export async function finishLogin(c: C) {
  const raw = await getSignedCookie(c, config.sessionSecret, LOGIN_COOKIE)
  deleteCookie(c, LOGIN_COOKIE, { path: '/auth/moodle' })
  const saved = typeof raw === 'string' ? (JSON.parse(raw) as { state: string; verifier: string; next: string }) : null
  const code = c.req.query('code') ?? ''
  if (!saved || !code || !sameString(saved.state, c.req.query('state') ?? '')) return redirectWith(c, '/login', LOGIN_FAILED, 'error')
  try {
    const exchanged = await exchangeCode(code, saved.verifier)
    if (exchanged.signup) {
      await holdSignup(c, exchanged)
      return c.redirect('/signup', 303)
    }
    await createSession(c, exchanged)
  } catch (e) {
    console.error('[moodle] exchange', e)
    return redirectWith(c, '/login', LOGIN_FAILED, 'error')
  }
  return c.redirect(safeNext(saved.next), 303)
}

// ---------------------------------------------------------------- アカウントの作成

const SIGNUP_DONE = 'アカウントを作成しました。'

const isFinished = (e: unknown) => e instanceof MoodleError && e.errorcode === 'notpending'

async function finishSignup(c: C, exchanged: Exchanged, message?: string) {
  clearSignup(c)
  await createSession(c, exchanged)
  return message ? redirectWith(c, '/dashboard', message) : c.redirect('/dashboard', 303)
}

/** 作成画面の項目。別のタブで作成を終えていれば null */
async function loadSignup(token: string) {
  try {
    return await api(token).signup()
  } catch (e) {
    if (isFinished(e)) return null
    throw e
  }
}

export async function showSignup(c: C) {
  if (c.var.user) return c.redirect('/dashboard')
  const exchanged = await readSignup(c)
  if (!exchanged) return redirectWith(c, '/login', LOGIN_FAILED, 'error')
  const signup = await loadSignup(exchanged.token)
  if (!signup) return finishSignup(c, exchanged)
  return c.render(<SignupPage {...signup} />, { title: 'アカウントの作成' })
}

export async function submitSignup(c: C) {
  const exchanged = await readSignup(c)
  if (!exchanged) return redirectWith(c, '/login', LOGIN_FAILED, 'error')
  const signup = await loadSignup(exchanged.token)
  if (!signup) return finishSignup(c, exchanged)

  const form = await readForm(c)
  const result = validate('moodleSignup', form)
  const custom = readSignupFields(signup.fields, form)
  const rerender = (errors: FieldErrors) => {
    c.status(422)
    const fields: SignupField[] = signup.fields.map((f, i) => ({ ...f, value: custom.values[i]!.value }))
    return c.render(
      <SignupPage
        email={signup.email}
        lastname={field(form, 'lastname', 100)}
        firstname={field(form, 'firstname', 100)}
        fields={fields}
        errors={errors}
      />,
      { title: 'アカウントの作成' },
    )
  }
  if (!result.ok || Object.keys(custom.errors).length) return rerender({ ...(result.ok ? {} : result.errors), ...custom.errors })

  const { firstname, lastname } = result.values
  try {
    const { fullname } = await api(exchanged.token).completeSignup(firstname, lastname, custom.values)
    return finishSignup(c, { ...exchanged, fullname }, SIGNUP_DONE)
  } catch (e) {
    if (isFinished(e)) return finishSignup(c, exchanged)
    // 項目ごとのエラーにしないのは、Moodle で項目の設定が変わった直後などに限られ、画面を開き直せば今の項目で入力し直せるため
    console.error('[moodle] signup', e)
    return rerender({ form: 'アカウントを作成できませんでした。もう一度お試しください。' })
  }
}

/** Moodle 側で、STEP Learn から移ってきたログアウトだと確かめるための署名。鍵がなければ空（Moodle が確認画面を出す） */
function logoutQuery(moodleSid: string | null) {
  const secret = config.moodle!.backchannelSecret
  if (!secret || !moodleSid) return ''
  const time = Math.floor(Date.now() / 1000)
  const sig = crypto.createHmac('sha256', secret).update(`logout.${moodleSid}.${time}`).digest('hex')
  return `?${new URLSearchParams({ time: String(time), sig })}`
}

export async function logout(c: C) {
  const moodleSid = await destroySession(c)
  return c.redirect(moodleUrl(`/local/steplearn/logout.php${logoutQuery(moodleSid)}`), 303)
}

const BACKCHANNEL_MAX_AGE = 5 * 60

const MAX_CHANGED_COURSES = 1_000

const BACKCHANNEL_NOTICE = z.union([
  z.object({ sid: z.string(), time: z.number() }),
  z.object({ courses: z.array(z.int().check(z.positive())).check(z.maxLength(MAX_CHANGED_COURSES)), time: z.number() }),
])

// 通知の種類ごとに URL を分けないのは、プラグインの通知先の設定が 1 つで、ログアウトの通知先として設定済みの URL をそのまま使えるようにするため
/** プラグインから届く通知。Moodle でログアウトされたときと、Moodle の画面でコースの内容が変わったとき */
export async function backchannel(c: C) {
  const secret = config.moodle!.backchannelSecret
  if (!secret) return c.notFound()
  const body = await c.req.text()
  const expected = crypto.createHmac('sha256', secret).update(body).digest('hex')
  if (!sameString(expected, c.req.header('x-steplearn-signature') ?? '')) return c.notFound()
  // c.req.json() で読まないのは、署名を確かめるのに受け取ったままの本文が要るため
  const notice = BACKCHANNEL_NOTICE.safeParse(JSON.parse(body))
  // 古い通知を受け付けないのは、盗み見た通知を送り直されても、あとから始めたセッションを消させないため
  if (!notice.success || Math.abs(Date.now() / 1000 - notice.data.time) > BACKCHANNEL_MAX_AGE) return c.notFound()
  if ('sid' in notice.data) destroyByMoodleSid(notice.data.sid)
  else notice.data.courses.forEach(forgetCourse)
  return c.body(null, 204)
}

/** STEP Learn にない画面（アカウント設定・管理・参加者・コースの設定）は、Moodle の同じ画面に移す */
export const toMoodle = (path: (c: C) => string | null) => (c: C) => {
  const target = path(c)
  return target ? c.redirect(moodleUrl(target)) : c.notFound()
}

// ---------------------------------------------------------------- ダッシュボード・コース一覧

export async function dashboard(c: C) {
  const user = c.var.user!
  const results: CourseCardData[] = (await myCourses(c)).filter(isInProgress).map(toCard)
  return c.render(<DashboardPage name={user.name} canCreate={false} isAdmin={false} results={results} />, {
    title: 'ダッシュボード',
  })
}

export async function listCourses(c: C) {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100)
  const needle = q.toLowerCase()
  const isAdmin = c.var.user!.role === 'admin'
  const [mine, others] = await Promise.all([myCourses(c), isAdmin ? otherCourses(c) : []])
  const results = [...mine, ...others]
    .filter((m) => isAdmin || m.role === 'teacher' || !isUpcoming(m))
    .map(toCard)
    .filter((r) => !needle || [r.title, r.code, r.summary].some((s) => s.toLowerCase().includes(needle)))
  return c.render(<CoursesPage q={q} isAdmin={false} showsOthers={isAdmin} canCreate={false} results={results} />, { title: 'コース一覧' })
}

// ---------------------------------------------------------------- コースページ

export async function showCourse(c: C) {
  const id = intParam(c, 'id')
  if (!id) return c.notFound()
  const loaded = await loadCourse(c, id)
  // 待たないのは、閲覧の記録（Moodle の「最近のコース」など）が遅れても困らず、画面を待たせないため
  moodle(c)
    .viewCourse(id)
    .catch((e) => console.error('[moodle] view course', e))
  return c.render(
    <CoursePage
      access={loaded.access}
      sections={loaded.sections}
      items={loaded.items}
      layout={loaded.layout}
      extraKinds={addableExtraKinds(loaded.course)}
      openSection={Number(c.req.query('section')) || undefined}
      revision={await revisionOf(loaded)}
      moodleCourseUrl={moodleUrl(`/local/steplearn/classic.php?course=${id}`)}
    />,
    { title: loaded.access.course.title },
  )
}

export async function revision(c: C) {
  const id = intParam(c, 'id')
  if (!id) return c.notFound()
  return c.json({ revision: await revisionOf(await loadCourse(c, id)) })
}

// SVG を通さないのは、スクリプトを埋め込めるので同一オリジンで表示すると XSS になるため
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export async function courseImage(c: C) {
  const id = intParam(c, 'id')
  if (!id || c.req.param('kind') !== 'hero') return c.notFound()
  const { course } = await loadCourse(c, id)
  const res = course.imageurl ? await fetchFile(c.var.token!, course.imageurl) : null
  const type = res?.headers.get('content-type')?.split(';')[0] ?? ''
  if (!res?.ok || !IMAGE_TYPES.has(type)) return c.notFound()
  return new Response(res.body, {
    headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
  })
}

export async function tilePhoto(c: C) {
  const id = intParam(c, 'id')
  const sid = intParam(c, 'sid')
  if (!id || !sid) return c.notFound()
  const { layout, sections } = await loadCourse(c, id)
  const tile = layout.kind === 'tiles' ? layout.tiles.get(sid) : undefined
  if (!tile?.photoUrl || !sections.some((s) => s.id === sid)) return c.notFound()
  const res = await fetchFile(c.var.token!, tile.photoUrl)
  const type = res?.headers.get('content-type')?.split(';')[0] ?? ''
  if (!res?.ok || !IMAGE_TYPES.has(type)) return c.notFound()
  return new Response(res.body, {
    headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
  })
}

// ---------------------------------------------------------------- セクション

// 表示だけの状態なのにクッキーで持たないのは、折りたたみ型トピックの開閉は Moodle にユーザーごとに記録され、旧STEP Learn の画面とそろえるため
export async function collapseSections(c: C) {
  const id = intParam(c, 'id')
  if (!id) return c.notFound()
  const loaded = await loadCourse(c, id)
  if (loaded.layout.kind !== 'topcoll' || !loaded.layout.persistent) return c.notFound()
  const fields = await readFields(c, 'collapse')
  if (!fields) return c.notFound()
  const known = new Set(loaded.sections.filter((s) => !s.parentId).map((s) => s.id))
  const opened = fields.open.filter((sid) => known.has(sid))
  const closed = fields.closed.filter((sid) => known.has(sid))
  if (opened.length) await moodle(c).setSectionsCollapsed(id, opened, false)
  if (closed.length) await moodle(c).setSectionsCollapsed(id, closed, true)
  forgetSections(id, c.var.user!.id)
  return c.body(null, 204)
}

const editUrl = (loaded: LoadedCourse, sectionId?: number) =>
  sectionId ? sectionHref(loaded.course.id, loaded.layout, loaded.sections, sectionId) : `/courses/${loaded.course.id}`

async function manageCourse(c: C) {
  const id = intParam(c, 'id')
  const loaded = id && (await loadCourse(c, id))
  return loaded && loaded.access.canManage ? loaded : null
}

const hiddenMessage = (title: string, hidden: boolean) => `「${title}」を${hidden ? '学生に非表示にしました' : '学生に表示しました'}。`

// トグルにせず値を送らせるのは、二重送信や古い画面からの送信で意図と逆の状態になるのを避けるため
const readHidden = async (c: C) => (await readFields(c, 'visibility'))?.hidden === 1

async function changeCourse(
  c: C,
  loaded: LoadedCourse,
  action: StateAction,
  ids: number[],
  target?: { sectionid?: number; cmid?: number },
) {
  await moodle(c).updateCourse(loaded.course.id, action, ids, target)
  forgetCourse(loaded.course.id)
}

export async function createSection(c: C) {
  const loaded = await manageCourse(c)
  if (!loaded) return c.notFound()
  const id = loaded.course.id
  const result = validate('section', await readForm(c))
  if (!result.ok) return redirectWith(c, editUrl(loaded), firstError(result.errors), 'error')
  const sid = await moodle(c).createSection(id, result.values.title)
  forgetCourse(id)
  return redirectWith(c, editUrl(loaded, sid), 'セクションを追加しました。')
}

const topSections = (loaded: LoadedCourse) => loaded.sections.filter((s) => !s.parentId)

// サブセクションの中身のセクションを対象にしないのは、Moodle ではサブセクションの活動と一緒に動かしたり消したりするもので、単独で操作すると壊れるため
const findSection = (loaded: LoadedCourse, c: C) => {
  const sid = intParam(c, 'sid')
  return topSections(loaded).find((s) => s.id === sid)
}

export async function updateSection(c: C) {
  const loaded = await manageCourse(c)
  const section = loaded && findSection(loaded, c)
  if (!loaded || !section) return c.notFound()
  const id = loaded.course.id
  const result = validate('section', await readForm(c))
  if (!result.ok) return redirectWith(c, editUrl(loaded, section.id), firstError(result.errors), 'error')
  await moodle(c).updateSection(id, section.id, result.values.title, result.values.summary ?? '')
  forgetCourse(id)
  return redirectWith(c, editUrl(loaded, section.id), 'セクションを更新しました。')
}

export async function moveSection(c: C) {
  const loaded = await manageCourse(c)
  const section = loaded && findSection(loaded, c)
  if (!loaded || !section || section.number === 0) return c.notFound()
  const fields = await readFields(c, 'move')
  if (!fields) return c.notFound()
  const { dir } = fields
  const list = topSections(loaded)
  const i = list.findIndex((s) => s.id === section.id)
  // Moodle は「このセクションの後ろへ」しか指定できないので、上へは 2 つ前の後ろに置く。一般（0 番）より前には置けない
  const after = dir === 'up' ? list[i - 2] : list[i + 1]
  if (after) await changeCourse(c, loaded, 'section_move_after', [section.id], { sectionid: after.id })
  return c.redirect(editUrl(loaded, section.id), 303)
}

export async function setSectionHidden(c: C) {
  const loaded = await manageCourse(c)
  const section = loaded && findSection(loaded, c)
  if (!loaded || !section || section.number === 0) return c.notFound()
  const hidden = await readHidden(c)
  await changeCourse(c, loaded, hidden ? 'section_hide' : 'section_show', [section.id])
  return redirectWith(c, editUrl(loaded, section.id), hiddenMessage(section.title, hidden), 'info')
}

export async function removeSection(c: C) {
  const loaded = await manageCourse(c)
  const section = loaded && findSection(loaded, c)
  if (!loaded || !section || section.number === 0) return c.notFound()
  await changeCourse(c, loaded, 'section_delete', [section.id])
  return redirectWith(c, editUrl(loaded), 'セクションを削除しました。', 'info')
}

// ---------------------------------------------------------------- アイテム

const findItem = (loaded: LoadedCourse, c: C) => {
  const iid = intParam(c, 'iid')
  return loaded.items.find((it) => it.id === iid)
}

const PLAY_NOT_SUPPORTED = '「最後まで再生したら完了」は使えません。'

export async function createItem(c: C) {
  const loaded = await manageCourse(c)
  if (!loaded) return c.notFound()
  const id = loaded.course.id
  const form = await readForm(c)
  const placement = validate('itemPlacement', form)
  if (!placement.ok) return c.notFound()
  const { section_id: sectionId, after, before, type: requestedType } = placement.values
  if (!loaded.sections.some((s) => s.id === sectionId)) return c.notFound()
  const extraKind = extraKindOf(requestedType)
  if (extraKind) return createExtraItem(c, loaded, sectionId, extraKind, form, { type: requestedType, after, before })
  const result = validate('item', form)
  if (!result.ok) return redirectWith(c, editUrl(loaded, sectionId), firstError(result.errors), 'error')
  const { type, hidden, title, url } = result.values
  if (type !== 'link' && type !== 'file') return c.notFound()
  const completion = loaded.course.completionenabled ? (result.values.completion ?? 'none') : 'none'
  if (completion === 'play') return redirectWith(c, editUrl(loaded, sectionId), PLAY_NOT_SUPPORTED, 'error')
  const target = { courseid: id, cmid: 0, sectionid: sectionId, name: title, completion, visible: !hidden }

  let cmid: number
  if (type === 'link') {
    cmid = await moodle(c).saveUrl({ ...target, externalurl: url, display: result.values.link_target })
  } else {
    const file = isFile(result.values.file) ? result.values.file : null
    const uploadError = await uploadProblem(file)
    if (uploadError || !file) return redirectWith(c, editUrl(loaded, sectionId), uploadError ?? 'ファイルを選択してください。', 'error')
    cmid = await moodle(c).saveResource({ ...target, draftitemid: await uploadDraft(c.var.token!, file) })
  }
  await placeBefore(c, loaded, sectionId, cmid, before)
  forgetCourse(id)
  const next = after === 'view' ? `/courses/${id}/items/${cmid}` : editUrl(loaded, sectionId)
  return redirectWith(c, next, `「${title}」を追加しました。`)
}

// 作るときに位置を渡さないのは、Moodle の活動を追加する API が位置を受け取らず、いつもセクションの末尾に入れるため
async function placeBefore(c: C, loaded: LoadedCourse, sectionId: number, cmid: number, before: number) {
  if (!loaded.items.some((it) => it.id === before && it.sectionId === sectionId)) return
  await moodle(c).updateCourse(loaded.course.id, 'cm_move', [cmid], { cmid: before })
}

async function validateExtra(kind: ExtraKind, form: Form, current?: ExtraData) {
  const own = validate(kind.form, form)
  const common = validate('extraItem', form)
  if (!own.ok || !common.ok) return { ok: false as const, errors: { ...(common.ok ? {} : common.errors), ...(own.ok ? {} : own.errors) } }
  const prepared = kind.prepare ? await kind.prepare(own.values, current) : { values: own.values }
  if ('errors' in prepared) return { ok: false as const, errors: prepared.errors }
  return { ok: true as const, common: common.values, data: kind.toData(prepared.values) }
}

const extraUrl = (c: C, key: string) => `${config.appOrigin ?? new URL(c.req.url).origin}${EXTRA_PATH}${key}`

async function createExtraItem(
  c: C,
  loaded: LoadedCourse,
  sectionId: number,
  kind: ExtraKind,
  form: Form,
  placement: { type: string; after: 'edit' | 'view'; before: number },
) {
  const id = loaded.course.id
  const result = await validateExtra(kind, form)
  if (!result.ok) return redirectWith(c, editUrl(loaded, sectionId), firstError(result.errors), 'error')
  const { title, hidden } = result.common
  const completion = loaded.course.completionenabled ? (result.common.completion ?? 'none') : 'none'
  const activity = { courseid: id, cmid: 0, sectionid: sectionId, name: title, completion, visible: !hidden }
  let cmid: number
  if (kind.module) {
    if (!kind.module.available(loaded.course)) return c.notFound()
    cmid = await kind.module.save(moodle(c), activity)
  } else {
    const key = newExtraKey()
    // Moodle の画面で開いたときにそのまま STEP Learn に移るよう、同じウィンドウで開く（RESOURCELIB_DISPLAY_OPEN）表示方法にする。
    // 新しいタブで開く種類は、STEP Learn の一覧と同じく新しいタブ（RESOURCELIB_DISPLAY_NEW）にする
    cmid = await moodle(c).saveUrl({ ...activity, externalurl: extraUrl(c, key), display: kind.tabPath ? 'new' : 'same' })
    insertExtra({ key, courseId: id, cmid, type: placement.type, data: result.data })
  }
  await placeBefore(c, loaded, sectionId, cmid, placement.before)
  forgetCourse(id)
  if (kind.editAfterCreate)
    return redirectWith(c, `/courses/${id}/items/${cmid}/edit`, `「${title}」を追加しました。続けて中身を設定してください。`)
  const next = placement.after === 'view' ? `/courses/${id}/items/${cmid}` : editUrl(loaded, sectionId)
  return redirectWith(c, next, `「${title}」を追加しました。`)
}

type EditableItem = MItem & ({ kind: 'link' | 'file' } | { kind: 'extra'; extraKey: string; extra: ExtraContent })

const editable = (it: MItem | null | undefined): it is EditableItem =>
  it?.kind === 'link' || it?.kind === 'file' || (it?.kind === 'extra' && !!it.extraKey && !!it.extra)

export async function editItem(c: C) {
  const loaded = await manageCourse(c)
  const item = loaded && findItem(loaded, c)
  if (!loaded || !editable(item)) return c.notFound()
  if (item.kind === 'extra') await extraKindOf(item.extra.type)?.preload?.()
  return c.render(<ItemEditPage access={loaded.access} item={item} sections={loaded.sections} layout={loaded.layout} />, {
    title: `編集 - ${item.title}`,
  })
}

export async function updateItem(c: C) {
  const loaded = await manageCourse(c)
  const item = loaded && findItem(loaded, c)
  if (!loaded || !editable(item)) return c.notFound()
  const id = loaded.course.id
  const form = await readForm(c)
  const placement = validate('itemPlacement', form)
  const requestedSection = placement.ok ? placement.values.section_id : 0
  const sectionId = loaded.sections.some((s) => s.id === requestedSection) ? requestedSection : item.sectionId
  if (item.kind === 'extra') return updateExtraItem(c, loaded, item, sectionId, form)
  // 送られてきた種類を使わないのは、画面の隠し欄は書き換えられ、保存済みのアイテムの種類と違うかもしれないため
  const result = validate('itemEdit', { ...form, type: item.kind })
  const file = result.ok && item.kind === 'file' && isFile(result.values.file) ? result.values.file : null
  const fileError = await uploadProblem(file)
  const playError = result.ok && result.values.completion === 'play' ? PLAY_NOT_SUPPORTED : null
  if (!result.ok || fileError || playError) {
    const errors = result.ok ? { ...(fileError && { file: fileError }), ...(playError && { completion: playError }) } : result.errors
    c.status(422)
    return c.render(
      <ItemEditPage
        access={loaded.access}
        item={item}
        sections={loaded.sections}
        layout={loaded.layout}
        values={{
          title: field(form, 'title', 200),
          url: field(form, 'url', 2000),
          linkTarget: field(form, 'link_target', 10),
          hidden: field(form, 'hidden') === '1' ? 1 : 0,
          sectionId,
          completion: field(form, 'completion', 10),
        }}
        errors={errors}
      />,
      { title: `編集 - ${item.title}` },
    )
  }
  const { title, url, hidden, link_target: linkTarget } = result.values
  // Moodle の画面で決めた条件や、完了ステータスを使わないコースの設定を上書きしないよう、変えないときは keep を送る
  const completion = !loaded.course.completionenabled || item.completion === 'auto' ? 'keep' : (result.values.completion ?? 'keep')
  const target = { courseid: id, cmid: item.id, sectionid: item.sectionId, name: title, completion, visible: !hidden }
  // 開き方を変えないときに keep を送るのは、STEP Learn にない表示方法（ポップアップなど）を Moodle の画面で選んでいても、近い開き方に書き換えないため
  const display = linkTarget === item.linkTarget ? 'keep' : linkTarget
  if (item.kind === 'link') await moodle(c).saveUrl({ ...target, externalurl: url ?? item.url, display })
  else await moodle(c).saveResource({ ...target, draftitemid: file ? await uploadDraft(c.var.token!, file) : 0 })
  if (!!hidden !== item.hidden) await moodle(c).updateCourse(id, hidden ? 'cm_hide' : 'cm_show', [item.id])
  if (sectionId !== item.sectionId) await moodle(c).updateCourse(id, 'cm_move', [item.id], { sectionid: sectionId })
  forgetCourse(id)
  return redirectWith(c, `/courses/${id}/items/${item.id}/edit`, '保存しました。')
}

async function updateExtraItem(c: C, loaded: LoadedCourse, item: EditableItem & { kind: 'extra' }, sectionId: number, form: Form) {
  const id = loaded.course.id
  const kind = extraKindOf(item.extra.type)
  if (!kind) return c.notFound()
  const result = await validateExtra(kind, form, item.extra.data)
  if (!result.ok) {
    await kind.preload?.()
    c.status(422)
    return c.render(
      <ItemEditPage
        access={loaded.access}
        item={item}
        sections={loaded.sections}
        layout={loaded.layout}
        values={{
          title: field(form, 'title', 200),
          hidden: field(form, 'hidden') === '1' ? 1 : 0,
          sectionId,
          completion: field(form, 'completion', 10),
        }}
        extraValues={form}
        errors={result.errors}
      />,
      { title: `編集 - ${item.title}` },
    )
  }
  const { title, hidden } = result.common
  const completion = !loaded.course.completionenabled || item.completion === 'auto' ? 'keep' : (result.common.completion ?? 'keep')
  updateExtraData(item.extraKey, id, result.data)
  const activity = { courseid: id, cmid: item.id, sectionid: item.sectionId, name: title, completion, visible: !hidden }
  if (kind.module) await kind.module.save(moodle(c), activity)
  // リンク先を送り直すのは、save_url が URL を必須にしているため。Moodle の画面で書き換えられていても /m/<key> に戻す
  else await moodle(c).saveUrl({ ...activity, externalurl: extraUrl(c, item.extraKey), display: 'keep' })
  if (!!hidden !== item.hidden) await moodle(c).updateCourse(id, hidden ? 'cm_hide' : 'cm_show', [item.id])
  if (sectionId !== item.sectionId) await moodle(c).updateCourse(id, 'cm_move', [item.id], { sectionid: sectionId })
  forgetCourse(id)
  const message = kind.saved?.(item.extraKey, result.data, c.var.user!.id)
  return redirectWith(c, `/courses/${id}/items/${item.id}/edit`, message ?? '保存しました。')
}

export async function moveItem(c: C) {
  const loaded = await manageCourse(c)
  const item = loaded && findItem(loaded, c)
  if (!loaded || !item) return c.notFound()
  const fields = await readFields(c, 'move')
  if (!fields) return c.notFound()
  const { dir } = fields
  const list = loaded.items.filter((it) => it.sectionId === item.sectionId)
  const i = list.findIndex((it) => it.id === item.id)
  // Moodle は「この活動の前へ」しか指定できないので、下へは 2 つ後ろの前に置き、末尾ならセクションの最後に置く
  const before = dir === 'up' ? list[i - 1] : list[i + 2]
  const moves = dir === 'up' ? i > 0 : i < list.length - 1
  if (moves) await changeCourse(c, loaded, 'cm_move', [item.id], before ? { cmid: before.id } : { sectionid: item.sectionId })
  return c.redirect(editUrl(loaded, item.sectionId), 303)
}

export async function placeItem(c: C) {
  const loaded = await manageCourse(c)
  const item = loaded && findItem(loaded, c)
  if (!loaded || !item) return c.notFound()
  const fields = await readFields(c, 'itemPlace')
  const section = fields && loaded.sections.find((s) => s.id === fields.section_id)
  // サブセクションの中へ入れさせないのは、Moodle がサブセクションの入れ子を認めていないため
  if (!fields || !section || (item.kind === 'subsection' && section.parentId)) return c.notFound()
  const before = loaded.items.find((it) => it.id === fields.before && it.sectionId === section.id && it.id !== item.id)
  await changeCourse(c, loaded, 'cm_move', [item.id], before ? { cmid: before.id } : { sectionid: section.id })
  // 移した先のセクションの URL へ送らないのは、タイルのコースで開いているセクションの画面から離れてしまうため
  return c.redirect(c.req.header('referer') ?? editUrl(loaded, section.id), 303)
}

export async function setItemHidden(c: C) {
  const loaded = await manageCourse(c)
  const item = loaded && findItem(loaded, c)
  if (!loaded || !item) return c.notFound()
  const hidden = await readHidden(c)
  // サブセクションに cm_hide を使わないのは、Moodle 5.1 では表示の更新を返すときにセクション ID を取り違えて失敗するため。Moodle の画面と同じく中身のセクションを切り替える
  if (item.childSectionId) await changeCourse(c, loaded, hidden ? 'section_hide' : 'section_show', [item.childSectionId])
  else await changeCourse(c, loaded, hidden ? 'cm_hide' : 'cm_show', [item.id])
  return redirectWith(c, editUrl(loaded, item.sectionId), hiddenMessage(item.title, hidden), 'info')
}

export async function removeItem(c: C) {
  const loaded = await manageCourse(c)
  const item = loaded && findItem(loaded, c)
  if (!loaded || !item) return c.notFound()
  // extra の中身を消さないのは、Moodle のごみ箱から活動を戻したときに、中身も一緒に戻るようにするため
  await changeCourse(c, loaded, 'cm_delete', [item.id])
  return redirectWith(c, editUrl(loaded, item.sectionId), `「${item.title}」を削除しました。`, 'info')
}

/** Moodle の画面から extra のアイテム（リンク先が /m/<key> の URL の活動）を開いたとき */
export function openExtra(c: C) {
  const found = findExtra(c.req.param('key') ?? '')
  if (!found) return c.notFound()
  const tabPath = extraKindOf(found.type)?.tabPath
  return c.redirect(`/courses/${found.courseId}/items/${found.cmid}${tabPath ? `/${tabPath}` : ''}`)
}

// ---------------------------------------------------------------- アクセス制限

type RestrictionSubject = { kind: 'section'; section: MSection } | { kind: 'item'; item: MItem }

function restrictionTarget(loaded: LoadedCourse, subject: RestrictionSubject) {
  const base = `/courses/${loaded.course.id}`
  if (subject.kind === 'section') {
    const { section } = subject
    return {
      kind: 'section' as const,
      title: section.title,
      action: `${base}/sections/${section.id}/restriction`,
      back: editUrl(loaded, section.id),
      moodleUrl: moodleUrl(`/course/editsection.php?id=${section.id}`),
      rule: section.rule,
    }
  }
  const { item } = subject
  return {
    kind: 'item' as const,
    title: item.title,
    action: `${base}/items/${item.id}/restriction`,
    back: editUrl(loaded, item.sectionId),
    moodleUrl: moodleUrl(`/course/modedit.php?update=${item.id}`),
    rule: item.rule,
  }
}

// サブセクションの中身のセクションも対象にするのは、Moodle ではサブセクションの制限をそのセクションの設定で編集するため。一般（0 番）は Moodle でも制限を付けられない
const findRestrictable = (loaded: LoadedCourse, c: C) => {
  const sid = intParam(c, 'sid')
  return loaded.sections.find((s) => s.id === sid && s.number !== 0)
}

const choicesFor = (loaded: LoadedCourse, subject: RestrictionSubject) =>
  restrictionChoicesOf(loaded, loaded.restrictionOptions, subject.kind === 'item' ? subject.item.id : undefined)

const restrictionPage = (
  c: C,
  loaded: LoadedCourse,
  subject: RestrictionSubject,
  value?: RestrictionFormNode | null,
  errors?: FieldErrors,
) => {
  const target = restrictionTarget(loaded, subject)
  // 保存されている JSON を読めないときに編集させないのは、空の条件で上書きして Moodle の制限を消してしまうため
  const editable = loaded.restrictable && (!target.rule || !!target.rule.set)
  return c.render(
    <RestrictionPage
      tone={loaded.access.course.color}
      crumbs={[
        { href: '/courses', label: 'コース一覧' },
        { href: `/courses/${loaded.course.id}`, label: loaded.access.course.title },
      ]}
      target={target}
      value={value === undefined ? restrictionFormValue(target.rule?.set ?? null) : value}
      choices={choicesFor(loaded, subject)}
      errors={errors}
      note={target.rule?.text ?? null}
      editable={editable}
      notice={<RestrictionNotice restrictable={loaded.restrictable} />}
      side={<MoodleEditLink href={target.moodleUrl} />}
    />,
    { title: `アクセス制限 - ${target.title}` },
  )
}

async function saveRestriction(c: C, loaded: LoadedCourse, subject: RestrictionSubject) {
  const target = restrictionTarget(loaded, subject)
  const kept = target.rule?.set ?? null
  if (!loaded.restrictable || (target.rule && !kept)) return c.notFound()
  const form = await readForm(c)
  let set: RestrictionSet | null = null
  const result = validate('restriction', form)
  if (!result.ok || !result.values.clear) {
    const read = result.ok ? result.values.availability : readRestrictionForm(field(form, 'availability', MAX_RESTRICTION_JSON_LENGTH + 1))
    const errors = result.ok ? (read.set ? checkRestrictionChoices(read.set, choicesFor(loaded, subject), kept) : {}) : result.errors
    if (Object.keys(errors).length > 0) {
      c.status(422)
      return restrictionPage(c, loaded, subject, restrictionFormValue(read.set), errors)
    }
    set = read.set
  }
  await moodle(c).setRestriction({
    courseid: loaded.course.id,
    sectionid: subject.kind === 'section' ? subject.section.id : 0,
    cmid: subject.kind === 'item' ? subject.item.id : 0,
    availability: restrictionJson(set) ?? '',
  })
  forgetCourse(loaded.course.id)
  return redirectWith(c, target.back, `「${target.title}」のアクセス制限を${set ? '保存しました' : 'なくしました'}。`)
}

export async function editSectionRestriction(c: C) {
  const loaded = await manageCourse(c)
  const section = loaded && findRestrictable(loaded, c)
  if (!loaded || !section) return c.notFound()
  return restrictionPage(c, loaded, { kind: 'section', section })
}

export async function updateSectionRestriction(c: C) {
  const loaded = await manageCourse(c)
  const section = loaded && findRestrictable(loaded, c)
  if (!loaded || !section) return c.notFound()
  return saveRestriction(c, loaded, { kind: 'section', section })
}

export async function editItemRestriction(c: C) {
  const loaded = await manageCourse(c)
  const item = loaded && findItem(loaded, c)
  if (!loaded || !item) return c.notFound()
  if (item.childSectionId) return c.redirect(`/courses/${loaded.course.id}/sections/${item.childSectionId}/restriction`)
  return restrictionPage(c, loaded, { kind: 'item', item })
}

export async function updateItemRestriction(c: C) {
  const loaded = await manageCourse(c)
  const item = loaded && findItem(loaded, c)
  if (!loaded || !item || item.childSectionId) return c.notFound()
  return saveRestriction(c, loaded, { kind: 'item', item })
}

/** 学生に見えるアイテムだけを返す（教師にはすべて）。ラベルとアクセス制限中のものは開く画面がないので除く */
async function viewableItem(c: C) {
  const id = intParam(c, 'id')
  const loaded = id && (await loadCourse(c, id))
  const item = loaded && findItem(loaded, c)
  if (!loaded || !item || item.locked || !isOpenable(item)) return null
  return outlineOf(loaded).some((o) => o.id === item.id) ? { loaded, item } : null
}

async function readTextPreview(token: string, fileUrl: string) {
  const res = await fetchFile(token, fileUrl, `bytes=0-${TEXT_PREVIEW_MAX - 1}`)
  if (!res?.ok) return null
  const bytes = new Uint8Array(await res.arrayBuffer()).subarray(0, TEXT_PREVIEW_MAX)
  if (bytes.includes(0)) return null
  // stream を付けるのは、上限で切れた末尾の文字の途中を化けた文字として出さないため
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true })
  } catch {
    // UTF-8 でないものは、Excel が書き出す CSV などの Shift_JIS とみなす
    return new TextDecoder('shift_jis').decode(bytes, { stream: true })
  }
}

export async function showItem(c: C) {
  const found = await viewableItem(c)
  if (!found) return c.notFound()
  const { loaded, item } = found
  const outline = outlineOf(loaded)
  const navigable = outline.filter((o) => !o.locked && (loaded.access.canManage || !o.hidden))
  const idx = navigable.findIndex((o) => o.id === item.id)
  const textPreview =
    item.kind === 'file' && item.fileSize && previewKind(item.fileType, item.fileName) === 'text'
      ? await readTextPreview(c.var.token!, item.fileUrl)
      : null
  return c.render(
    <ItemPage
      access={loaded.access}
      item={item}
      section={loaded.sections.find((s) => s.id === item.sectionId)}
      sections={loaded.sections}
      layout={loaded.layout}
      outline={outline}
      prev={navigable[idx - 1]}
      next={navigable[idx + 1]}
      textPreview={textPreview}
      revision={await revisionOf(loaded)}
    />,
    { title: item.title },
  )
}

export async function showScreen(c: C) {
  const id = intParam(c, 'id')
  const iid = intParam(c, 'iid')
  const loaded = id && iid && (await loadCourse(c, id))
  const item = loaded && findScreenItem(loaded, iid)
  if (!loaded || !item) return c.notFound()
  return c.render(<ScreenPage access={loaded.access} item={item} />, { title: item.title })
}

export async function toggleComplete(c: C) {
  const found = await viewableItem(c)
  if (!found) return c.notFound()
  const { loaded, item } = found
  if (loaded.access.role !== 'student' || !loaded.course.completionenabled) return c.notFound()
  const fields = await readFields(c, 'completionToggle')
  if (!fields) return c.notFound()
  const { on } = fields
  // 自動の完了で on（開いた）を送らせるのは、手動の切り替えと取り違えて、自動で付いた完了を未完了に戻さないため
  if (on === 'view' && item.completion === 'view') {
    const ownModule = item.extra && extraKindOf(item.extra.type)?.module
    if (ownModule) await ownModule.view(moodle(c), item.id)
    else if (item.kind === 'link' || item.kind === 'extra') await moodle(c).viewUrl(item.instance)
    else if (item.kind === 'file') await moodle(c).viewResource(item.instance)
    else return c.notFound()
  } else if (!on && item.completion === 'manual') {
    await moodle(c).setManualCompletion(item.id, !item.done)
  } else {
    return c.notFound()
  }
  const id = loaded.course.id
  forgetProgress(id, c.var.user!.id)
  if (wantsJson(c)) {
    const fresh = await loadCourse(c, id)
    const completed = fresh.items.find((it) => it.id === item.id)?.done ?? false
    return c.json({ completed, ...progressOf(fresh) })
  }
  return c.redirect(c.req.header('referer') ?? `/courses/${id}`, 303)
}

const disposition = (filename: string, inline: boolean) =>
  `${inline ? 'inline' : 'attachment'};filename*=UTF-8''${encodeURIComponent(filename)}`

export async function downloadFile(c: C) {
  const found = await viewableItem(c)
  if (!found || found.item.kind !== 'file') return c.notFound()
  const { item } = found
  const res = await fetchFile(c.var.token!, item.fileUrl, c.req.header('range'))
  if (!res || (!res.ok && res.status !== 416)) return c.notFound()
  const page = c.req.query('open') === '1' && isHtmlFile(item.fileType, item.fileName)
  const preview = c.req.query('inline') === '1' ? previewKind(item.fileType, item.fileName) : null
  // テキストをインラインで返さないのは、HTML や SVG として同一オリジンで描かせないため（プレビューはサーバーで読んで埋め込む）
  const inline = page || (!!preview && preview !== 'text')
  const headers = new Headers({
    'Content-Type': page ? 'text/html' : inline ? item.fileType : 'application/octet-stream',
    'Content-Disposition': disposition(item.fileName, inline),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=3600',
    'Accept-Ranges': 'bytes',
  })
  // PDF ビューアは sandbox CSP 下で表示されないため、sandbox は添付のときだけ
  if (page) headers.set('Content-Security-Policy', HTML_PAGE_CSP)
  else if (!inline) headers.set('Content-Security-Policy', 'sandbox')
  for (const name of ['content-length', 'content-range']) {
    const value = res.headers.get(name)
    if (value) headers.set(name, value)
  }
  return new Response(res.body, { status: res.status, headers })
}

// ---------------------------------------------------------------- 管理

/** 管理 > コーディングエージェント。サイト管理者のトークンで、アイテムのあるコースを Moodle から読む */
export async function listAgents(c: C) {
  const list = await listAgentItems({ token: c.var.token!, userId: c.var.user!.id })
  return c.render(<AgentsPage list={list} moodleAdminUrl={moodleUrl('/admin/search.php')} />, { title: 'コーディングエージェント - 管理' })
}
