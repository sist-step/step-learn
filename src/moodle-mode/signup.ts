import type { Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { config } from '../lib/config'
import type { FieldErrors } from '../lib/forms'
import { field, type Form } from '../lib/http'
import { parseJson } from '../lib/json'
import { signupFieldName, type Exchanged, type SignupField, type SignupFieldType } from './client'
import { decryptToken, encryptToken } from './token'

const SIGNUP_COOKIE = 'moodle_signup'
const SIGNUP_TTL = 30 * 60
const SIGNUP_PATH = '/signup'

const MULTILINE_MAX = 10_000

/**
 * 作成画面を終えるまで、交換したトークンとユーザーを Cookie に持っておく。
 * セッションを始めないのは、作成を終えていない人に STEP Learn のほかの画面を開かせないため。DB に置かないのは、作成をやめた人の分が残り続けるため
 */
export async function holdSignup(c: Context, exchanged: Exchanged) {
  const value = JSON.stringify({ ...exchanged, token: encryptToken(exchanged.token) })
  await setSignedCookie(c, SIGNUP_COOKIE, value, config.sessionSecret, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https',
    sameSite: 'Lax',
    path: SIGNUP_PATH,
    maxAge: SIGNUP_TTL,
  })
}

export async function readSignup(c: Context): Promise<Exchanged | null> {
  const raw = await getSignedCookie(c, config.sessionSecret, SIGNUP_COOKIE)
  const held = typeof raw === 'string' ? (parseJson(raw) as Exchanged | null) : null
  const token = held ? decryptToken(held.token) : null
  return held && token ? { ...held, token } : null
}

export const clearSignup = (c: Context) => deleteCookie(c, SIGNUP_COOKIE, { path: SIGNUP_PATH })

const VALUE_OF: Record<SignupFieldType, (form: Form, name: string) => string> = {
  text: (form, name) => field(form, name),
  textarea: (form, name) => field(form, name, MULTILINE_MAX),
  // 前後の空白を除かないのは、Moodle が選択肢の文字列そのものを値として照らし合わせるため
  menu: (form, name) => (typeof form[name] === 'string' ? form[name] : ''),
  checkbox: (form, name) => (form[name] === '1' ? '1' : ''),
}

const problemOf = (f: SignupField, value: string) => {
  if (!value) return f.datatype === 'menu' || f.datatype === 'checkbox' ? `${f.name}を選んでください。` : `${f.name}を入力してください。`
  if (f.datatype === 'text' && f.maxlength > 0 && [...value].length > f.maxlength)
    return `${f.name}は${f.maxlength}文字以内で入力してください。`
  if (f.datatype === 'menu' && !f.options.includes(value)) return `${f.name}が正しくありません。`
  return null
}

/** 独自のプロフィール項目を読んで確かめる。エラーは入力欄の名前ごと */
export function readSignupFields(fields: SignupField[], form: Form) {
  const errors: FieldErrors = {}
  const values = fields.map((f) => {
    const name = signupFieldName(f)
    const value = VALUE_OF[f.datatype](form, name)
    const problem = problemOf(f, value)
    if (problem) errors[name] = problem
    return { shortname: f.shortname, value }
  })
  return { values, errors }
}
