/// <reference lib="dom" />

import { checkForm, reportForm, toast } from '../../client/core'
import { $$, fetchJson } from '../../client/dom'
import { AUTOSAVE_LABELS, LOCKDOWN_SCREEN_INTERVAL, SCREEN_VIEW_ID, TOOLS_COMMAND, TOOLS_MENU_ID } from './lockdown'

// --- ログイン画面で決まった文字を打つと、ツールのメニューを開く（components/tools-menu.tsx の ToolsMenu）
let typed = ''

const isPasswordField = (el: EventTarget | null) =>
  el instanceof HTMLInputElement && (el.type === 'password' || el.autocomplete.endsWith('password'))

document.addEventListener('keydown', (e) => {
  const menu = document.getElementById(TOOLS_MENU_ID)
  // パスワードの欄で打った文字を覚えないのは、パスワードの一部を、送信のあともページの中に残さないため
  if (!menu || isPasswordField(e.target) || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) {
    typed = ''
    return
  }
  if (e.key.length !== 1) return
  typed = (typed + e.key.toLowerCase()).slice(-TOOLS_COMMAND.length)
  if (typed !== TOOLS_COMMAND) return
  typed = ''
  e.preventDefault()
  const typedBefore = TOOLS_COMMAND.slice(0, -1)
  if (e.target instanceof HTMLInputElement && e.target.value.toLowerCase().endsWith(typedBefore)) {
    e.target.value = e.target.value.slice(0, -typedBefore.length)
  }
  if (!menu.matches(':popover-open')) menu.showPopover()
})

// --- PC の制限の設定は、入力が止まってから保存する（views.tsx の data-autosave のフォーム）
const AUTOSAVE_DELAY = 800

/** 保存できたあとに呼ぶ処理。画面の取り直しは client.ts にあるので、そこから差し込む */
export const lockdownHooks = { saved: () => {} }

const savedBodies = new WeakMap<HTMLFormElement, string>()
let autosaveTimer = 0
let autosaveQueue = Promise.resolve()

const autosaveFormOf = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLFormElement>('form[data-autosave]') : null)

function showAutosave(form: HTMLFormElement, state: keyof typeof AUTOSAVE_LABELS) {
  const status = form.querySelector('[data-autosave-status]')
  if (status) status.textContent = AUTOSAVE_LABELS[state]
}

async function sendAutosave(form: HTMLFormElement) {
  const body = new URLSearchParams([...new FormData(form)].map(([key, value]) => [key, typeof value === 'string' ? value : value.name]))
  const sent = body.toString()
  if (savedBodies.get(form) === sent) return
  showAutosave(form, 'saving')
  try {
    // keepalive を付けるのは、入力してすぐにページを閉じても、送った保存が途中で切られないようにするため
    const res = await fetchJson(form.action, { method: 'POST', body, keepalive: true })
    if (!res.ok) throw new Error(String(res.status))
    savedBodies.set(form, sent)
    showAutosave(form, 'saved')
    lockdownHooks.saved()
  } catch {
    showAutosave(form, 'failed')
    toast('PC の制限を保存できませんでした。もう一度お試しください。', 'error')
  }
}

// 入力の途中（report が false）でエラーを出さないのは、ドメインを打っている途中で「正しくありません」と出てしまうため
function autosave(form: HTMLFormElement, report: boolean) {
  clearTimeout(autosaveTimer)
  const reported = report ? reportForm(form) : null
  reported?.unplaced.forEach((message) => toast(message, 'error'))
  // 「確かめた」の印を残さないのは、残すと client/core.ts が次の入力から 1 文字ごとに全部の欄を確かめ、打っている途中の欄にエラーを出すため
  delete form.dataset.validated
  const valid = reported ? reported.valid : Object.keys(checkForm(form) ?? {}).length === 0
  if (!valid) return showAutosave(form, 'invalid')
  // 前の保存を待ってから送るのは、遅れて届いた古い内容で、新しい内容を上書きしないため
  autosaveQueue = autosaveQueue.then(() => sendAutosave(form))
}

document.addEventListener('input', (e) => {
  const form = autosaveFormOf(e)
  if (!form) return
  clearTimeout(autosaveTimer)
  autosaveTimer = window.setTimeout(() => autosave(form, false), AUTOSAVE_DELAY)
})

document.addEventListener('change', (e) => {
  const form = autosaveFormOf(e)
  if (form) autosave(form, true)
})

document.addEventListener(
  'submit',
  (e) => {
    const form = autosaveFormOf(e)
    if (!form) return
    // 入力欄で Enter を押したときにページごと送らないのは、描き直されて入力している場所を見失うため
    e.preventDefault()
    e.stopImmediatePropagation()
    autosave(form, true)
  },
  true,
)

// --- 生徒の画面（views.tsx の data-lockdown-screens の一覧）を、数秒おきに読み直す
const frameOf = (img: HTMLImageElement) => img.closest('[data-lockdown-tile]')

function clearScreen(img: HTMLImageElement) {
  delete img.dataset.version
  img.removeAttribute('src')
  frameOf(img)?.classList.add('is-waiting')
}

function showScreen(img: HTMLImageElement, base: string, version: number | undefined) {
  if (version === undefined) return clearScreen(img)
  if (img.dataset.version === String(version)) return
  img.dataset.version = String(version)
  // 表示している画像の src を書き換えないのは、読み込みが終わるまで前の画面が消えて、一覧がちらつくため
  const next = img.cloneNode() as HTMLImageElement
  next.src = `${base}/devices/${img.dataset.lockdownScreen}/screen?v=${version}`
  next.decode().then(
    () => {
      // 読み込みの間に別の PC に切り替えた（大きな表示）ときに、前の PC の画面を出さない
      if (!img.isConnected || img.dataset.lockdownScreen !== next.dataset.lockdownScreen) return
      img.replaceWith(next)
      frameOf(next)?.classList.remove('is-waiting')
    },
    () => img.isConnected && clearScreen(img),
  )
}

let readingScreens = false

/** 一覧と大きな表示に、届いている最新の画面を出す */
export async function refreshLockdownScreens() {
  const base = document.querySelector<HTMLElement>('[data-lockdown-screens]')?.dataset.lockdownScreens
  if (!base || document.hidden || readingScreens) return
  readingScreens = true
  try {
    const res = await fetchJson(`${base}/screens`, { cache: 'no-store' })
    if (!res.ok) return
    const { screens } = (await res.json()) as { screens: Record<string, number> }
    for (const img of $$<HTMLImageElement>('img[data-lockdown-screen]')) {
      const view = img.closest('[popover]')
      if (img.dataset.lockdownScreen && (!view || view.matches(':popover-open'))) showScreen(img, base, screens[img.dataset.lockdownScreen])
    }
  } catch {
  } finally {
    readingScreens = false
  }
}

setInterval(() => void refreshLockdownScreens(), LOCKDOWN_SCREEN_INTERVAL * 1000)

document.addEventListener('click', (e) => {
  const opener = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-screen-open]') : null
  const view = document.getElementById(SCREEN_VIEW_ID)
  const large = view?.querySelector<HTMLImageElement>('img[data-lockdown-screen]')
  const title = document.getElementById(`${SCREEN_VIEW_ID}-title`)
  if (!opener || !large || !title) return
  title.textContent = `${opener.dataset.screenName} の画面`
  large.dataset.lockdownScreen = opener.dataset.screenOpen
  // 次の読み直しを待たずに一覧の画像を写すのは、開いた直後に何も出ていない時間をなくすため
  const small = opener.querySelector<HTMLImageElement>('img[data-lockdown-screen]')
  if (!small?.src) return clearScreen(large)
  large.src = small.src
  large.dataset.version = small.dataset.version
  frameOf(large)?.classList.remove('is-waiting')
})
