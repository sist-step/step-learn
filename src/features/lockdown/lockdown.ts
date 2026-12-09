// サーバーと lib/forms.ts（ブラウザ）の両方が読み込むので、DB や Node の API を使うモジュールを import しない
import * as z from 'zod/mini'

export const LIST_MODES = ['off', 'allow', 'block'] as const
export type ListMode = (typeof LIST_MODES)[number]

export const LIST_MODE_LABELS: Record<ListMode, string> = {
  off: '制限しない',
  allow: '許可したものだけ',
  block: '禁止したものを止める',
}

/** コースごとの PC の制限。生徒の PC で動くデスクトップアプリ（desktop/）が数秒おきに読む */
export type LockdownSettings = {
  /** このコースで使うか。使うと、生徒がデスクトップアプリでログインしたときに、このコースの制限がかかる */
  enabled: boolean
  appMode: ListMode
  /** 実行ファイルの名前（小文字、.exe 付き） */
  apps: string[]
  siteMode: ListMode
  /** ドメイン。example.com は sub.example.com も含む */
  sites: string[]
  /** アプリと Web サイトの制限を、いまかけているか。教師がボタンで切り替える */
  blocking: boolean
  locked: boolean
  /** 生徒の PC の画面を、教師が見ているか。見ている間だけ、アプリが画面を送る */
  watching: boolean
  lockMessage: string
}

export const EMPTY_LOCKDOWN: LockdownSettings = {
  enabled: false,
  appMode: 'off',
  apps: [],
  siteMode: 'off',
  sites: [],
  blocking: false,
  locked: false,
  watching: false,
  lockMessage: '',
}

export type LockdownStore = {
  get(): LockdownSettings
  save(patch: Partial<LockdownSettings>): void
}

/** DB の行（真偽値は 0 / 1）。通常モードと Moodle モードのテーブルで同じ形 */
type LockdownRow = Omit<LockdownSettings, 'enabled' | 'blocking' | 'locked' | 'watching'> & {
  enabled: number
  blocking: number
  locked: number
  watching: number
}

export const lockdownOfRow = ({
  enabled,
  appMode,
  apps,
  siteMode,
  sites,
  blocking,
  locked,
  watching,
  lockMessage,
}: LockdownRow): LockdownSettings => ({
  enabled: enabled === 1,
  appMode,
  apps,
  siteMode,
  sites,
  blocking: blocking === 1,
  locked: locked === 1,
  watching: watching === 1,
  lockMessage,
})

export const lockdownRowOf = ({ enabled, blocking, locked, watching, ...rest }: Partial<LockdownSettings>): Partial<LockdownRow> => ({
  ...rest,
  ...(enabled !== undefined && { enabled: enabled ? 1 : 0 }),
  ...(blocking !== undefined && { blocking: blocking ? 1 : 0 }),
  ...(locked !== undefined && { locked: locked ? 1 : 0 }),
  ...(watching !== undefined && { watching: watching ? 1 : 0 }),
})

const MAX_LOCKDOWN_ENTRIES = 200
export const MAX_LOCK_MESSAGE = 200

/** アプリが制限を読みに来る間隔（秒）。画面のロックが届くまでの長さになる */
export const LOCKDOWN_POLL_INTERVAL = 3

const linesOf = (text: string) => [
  ...new Set(
    text
      .split(/[\r\n,]+/)
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  ),
]

/** 入力された 1 行を実行ファイルの名前にそろえる。ファイルの名前にならなければ null */
function appName(line: string) {
  const name = line.toLowerCase()
  if (name.length > 100 || /[\\/:*?"<>|]/.test(name)) return null
  return name.endsWith('.exe') ? name : `${name}.exe`
}

/** 入力された 1 行（ドメインか URL）をドメインにそろえる。ドメインにならなければ null */
function siteHost(line: string) {
  const address = line.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\*\./, '')
  // 正規表現だけで確かめないのは、日本語のドメインを、ブラウザが接続するときの形（Punycode）にそろえるため
  try {
    const host = new URL(`http://${address}`).hostname
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) && host.length <= 253 ? host : null
  } catch {
    return null
  }
}

const listReader = (label: string, normalize: (line: string) => string | null, invalid: (line: string) => string) => ({
  check: (text: string) => {
    const lines = linesOf(text)
    if (lines.length > MAX_LOCKDOWN_ENTRIES) return `${label}は${MAX_LOCKDOWN_ENTRIES}個までです。`
    const bad = lines.find((line) => normalize(line) === null)
    return bad === undefined ? null : invalid(bad.slice(0, 50))
  },
  parse: (text: string) => [...new Set(linesOf(text).flatMap((line) => normalize(line) ?? []))],
})

export const lockdownApps = listReader('アプリ', appName, (line) => `「${line}」は実行ファイルの名前として正しくありません。`)
export const lockdownSites = listReader('Web サイト', siteHost, (line) => `「${line}」はドメインとして正しくありません。`)

const deviceId = z.string().check(z.regex(/^[0-9a-f]{32}$/))

export const LOCKDOWN_POLL = z.object({
  device: deviceId,
  name: z.string().check(z.minLength(1), z.maxLength(100)),
  version: z.string().check(z.maxLength(20)),
})

export const LOCKDOWN_LEAVE = z.object({ device: deviceId })

/** アプリが画面を送る間隔（秒）。desktop/app/src/session.rs の SCREEN_INTERVAL と同じ長さ */
export const LOCKDOWN_SCREEN_INTERVAL = 2
/** 画面 1 枚の大きさの上限。アプリは、これに収まるように縮めて送る（desktop/core/src/screen.rs の MAX_BYTES） */
export const MAX_SCREEN_BYTES = 300_000

/** 一覧の画面を押したときに開く、大きな表示（views.tsx の ScreenView）の id */
export const SCREEN_VIEW_ID = 'lockdown-screen-view'

export const isDeviceId = (value: string | undefined): value is string => deviceId.safeParse(value).success

/** ログイン画面でこの文字を続けて打つと、ツールのメニュー（components/tools-menu.tsx）が開く */
export const TOOLS_COMMAND = '/tools'
export const TOOLS_MENU_ID = 'tools-menu'

/** 設定のフォーム（views.tsx の data-autosave）の下に出す、保存の状態 */
export const AUTOSAVE_LABELS = {
  idle: '変更は自動で保存されます。',
  saving: '保存しています…',
  saved: '保存しました。',
  invalid: '入力を直すと保存されます。',
  failed: '保存できませんでした。',
} as const

/**
 * アプリに渡す制限（desktop/core/src/policy.rs の Policy）。courses は、ログインしている生徒が参加していて、PC の制限を使っているコース。
 * アプリと Web サイトの制限をコースごとに分けて渡すのは、「許可したものだけ」と「禁止したものを止める」は 1 つの一覧にまとめられないため
 */
export function policyOf(courses: LockdownSettings[], always: string[], watching: boolean) {
  const locked = courses.find((course) => course.locked)
  return {
    rules: courses
      .filter((course) => course.blocking && (course.appMode !== 'off' || course.siteMode !== 'off'))
      .map(({ appMode, apps, siteMode, sites }) => ({ appMode, apps, siteMode, sites })),
    always,
    locked: !!locked,
    lockMessage: locked?.lockMessage ?? '',
    watching,
  }
}
