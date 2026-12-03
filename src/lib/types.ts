import type { Child } from 'hono/jsx'
import type { LogAs } from './operation-log'
import type { codeItems, courses, items, sections, users } from './schema'

export const ROLES = ['admin', 'teacher', 'student'] as const
export type Role = (typeof ROLES)[number]
/** 管理者が Web でアカウントを作り、パスワードを再設定できるロール */
export const MANAGED_ROLES = ['teacher', 'student'] as const
export type ManagedRole = (typeof MANAGED_ROLES)[number]
export const isManagedRole = (role: Role): role is ManagedRole => (MANAGED_ROLES as readonly Role[]).includes(role)
export const COURSE_ROLES = ['teacher', 'student'] as const
export type CourseRole = (typeof COURSE_ROLES)[number]

export type User = {
  id: number
  email: string
  name: string
  username: string | null
  role: Role
}

export type NavCourse = { id: number; slug: string | null; title: string; color: string; iconImage: string | null }

export type Flash = { type: 'success' | 'error' | 'info'; message: string }

export type AppEnv = {
  Variables: {
    user: User | null
    navCourses: NavCourse[]
    flash: Flash | null
    /** 利用者が選んだ見た目のテーマ。ログインしていないときと Moodle モードでは未設定で、既定のテーマで描く */
    theme?: (typeof users.$inferSelect)['theme']
    /** 描画中に部品が登録したスタイルシート（components/style.tsx） */
    styles?: Set<string>
    /** AI のパネルを描く。AI を使えない利用者や Moodle モードでは未設定か null を返す（app.tsx） */
    aiPanel?: () => Child
    /** ユーザーメニューに「AI アプリとの接続」を出すか。MCP を使える教師だけ（routes/mcp） */
    mcpApps?: boolean
    /** 開いている画面を MCP に知らせ、MCP の変更を受け取るか。AI アプリと接続している教師だけ（features/mcp/client.ts） */
    mcpLive?: boolean
    /** 操作ログに残す利用者。ログインした要求と、既にあるアカウントでのログインの失敗では、user がまだ空のため（lib/operation-log.ts） */
    logUserId?: number
    /** 操作ログに残すコースと対象の名前。拡張機能からの要求では、URL にコースもアイテムも入っていないため（lib/operation-log.ts） */
    logTarget?: { courseId: number; title: string }
    /** 操作ログに、URL で決まるものとは別の操作として残すとき（lib/operation-log.ts の logAs） */
    logAs?: LogAs
  }
}

export type Course = typeof courses.$inferSelect
export type Section = typeof sections.$inferSelect
export type Item = typeof items.$inferSelect

export type CodeItem = typeof codeItems.$inferSelect

export const ITEM_TYPES = [
  'page',
  'link',
  'file',
  'folder',
  'presentation',
  'screen',
  'code',
  'quiz',
  'collab',
  'bundle',
  'agent',
  'publication',
  'survey',
] as const

export type ItemType = (typeof ITEM_TYPES)[number]

export const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  page: 'ページ',
  link: 'リンク',
  file: 'ファイル',
  folder: 'フォルダー',
  presentation: '発表ファイル',
  screen: '画面共有',
  code: 'コーディング問題',
  quiz: '小テスト',
  collab: '共同編集',
  bundle: 'ファイル自動配布',
  agent: 'コーディングエージェント',
  publication: '学生フォルダ',
  survey: 'アンケート',
}

export const COMPLETIONS = ['none', 'manual', 'view', 'play', 'clear', 'pass', 'answer'] as const

export type Completion = (typeof COMPLETIONS)[number]

export const COMPLETION_LABELS: Record<Completion, string> = {
  none: 'なし',
  manual: '学生が自分で完了にする',
  view: '開いたら完了',
  play: '最後まで再生したら完了',
  clear: '制約をすべてクリアしたら完了',
  pass: '合格したら完了',
  answer: '回答したら完了',
}

export const LINK_TARGETS = ['new', 'same', 'embed'] as const

export type LinkTarget = (typeof LINK_TARGETS)[number]

export const LINK_TARGET_LABELS: Record<LinkTarget, string> = {
  new: '新しいタブで開く',
  same: '同じタブで開く',
  embed: 'ページに埋め込む',
}

export const FILE_OPENS = ['default', 'open', 'download'] as const

export type FileOpen = (typeof FILE_OPENS)[number]

export const FILE_OPEN_LABELS: Record<FileOpen, string> = {
  default: 'デフォルト',
  open: '開くのみ',
  download: 'ダウンロードのみ',
}

export const COURSE_COLORS = ['cyan', 'indigo', 'sky', 'emerald', 'amber', 'rose', 'violet', 'teal', 'slate'] as const

export const ROLE_LABELS: Record<Role, string> = {
  admin: '管理者',
  teacher: '教師',
  student: '学生',
}

export const COURSE_ROLE_LABELS: Record<CourseRole, string> = {
  teacher: '教師',
  student: '学生',
}

/** 操作ログの種類。どの操作がどれになるかは lib/operation-log.ts の RULES で決める */
export const LOG_KINDS = ['view', 'change', 'important'] as const

export type LogKind = (typeof LOG_KINDS)[number]

export const LOG_KIND_LABELS: Record<LogKind, string> = {
  view: '閲覧',
  change: '操作',
  important: '重要な操作',
}

/** 種類ごとの保存期間（日）。null は消さない */
export const LOG_RETENTION_DAYS: Record<LogKind, number | null> = {
  view: 90,
  change: 365,
  important: null,
}
