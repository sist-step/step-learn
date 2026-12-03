import type { CourseCardData } from '../components/course'
import { BUNDLE_MODULE } from '../features/bundle/bundle'
import type { CourseAccess } from '../lib/courses'
import { isHttpUrl } from '../lib/forms'
import { RESTRICTION_KINDS, parseRestriction, type RestrictionChoices, type RestrictionKind, type RestrictionSet } from '../lib/restriction'
import { COURSE_COLORS, type Completion, type Course, type LinkTarget, type NavCourse } from '../lib/types'
import { linkTargetOf, moodleDisplayOf, type MoodleDisplay } from '../moodle/display'
import { toMarkdown, toPlainText } from '../moodle/html'
import type { MoodleCourse, MoodleFormat, MoodleModule, MoodleRestriction, MoodleRestrictionOptions, MoodleSection } from './client'

// Moodle のコースには色がないので、ID から決めて毎回同じ色にする
const courseColor = (id: number) => COURSE_COLORS[id % COURSE_COLORS.length]

/** コース画像の URL のうち、画像の配信 URL（/courses/:id/hero/:name）に使う部分 */
const imageKey = (url: string) => (url ? (URL.parse(url)?.pathname ?? null) : null)

function toCourse(m: MoodleCourse): Course {
  return {
    id: m.id,
    code: m.shortname,
    slug: null,
    title: m.fullname,
    summary: toPlainText(m.summary, m.summaryformat),
    color: courseColor(m.id),
    heroImage: imageKey(m.imageurl),
    iconImage: null,
    enrollKey: null,
    visible: m.visible ? 1 : 0,
    completionEnabled: m.completionenabled ? 1 : 0,
    startAt: null,
    endAt: null,
    createdBy: null,
    createdAt: 0,
    updatedAt: 0,
  }
}

export const toAccess = (m: MoodleCourse): CourseAccess => ({ course: toCourse(m), role: m.role || null, canManage: m.canmanage })

export const toCard = (m: MoodleCourse): CourseCardData => ({
  ...toCourse(m),
  role: m.role || null,
  total: m.total,
  done: m.done,
  members: m.members,
  inProgress: isInProgress(m),
})

export const isInProgress = (m: MoodleCourse) => m.inprogress !== false

export const isUpcoming = (m: MoodleCourse) => m.upcoming === true

export const toNavCourse = (m: MoodleCourse): NavCourse => ({
  id: m.id,
  slug: null,
  title: m.fullname,
  color: courseColor(m.id),
  iconImage: null,
})

/** link と file は STEP Learn の画面で扱い、moodle は Moodle の画面で開く。label はセクションの中に本文を出す。subsection は中のアイテムを入れ子で並べる。extra は Moodle モードだけにある種類（中身は moodle-mode.db） */
export type ItemKind = 'link' | 'file' | 'moodle' | 'label' | 'subsection' | 'extra'

/** extra のアイテムの中身。type は extra-kinds.tsx の種類。live は画面共有の配信中のように、今まさに使われているか */
export type ExtraContent = { type: string; data: Record<string, unknown>; live: boolean }

export const EXTRA_PATH = '/m/'

const EXTRA_KEY = /^[\w-]{20,64}$/

/** extra のアイテムを置く URL の活動のリンク先（/m/<key>）から key を取り出す。ホストを見ないのは、STEP Learn のドメインを変えても読めるようにするため */
export const extraKeyOf = (url: string) => {
  const key = URL.parse(url)?.pathname.match(/^\/m\/([^/]+)$/)?.[1]
  return key && EXTRA_KEY.test(key) ? key : null
}

// extra-kinds.tsx の module から集めないのは、このファイルを通常モードの移行ツール（src/moodle/remote.ts）も読み込み、
// extra-kinds.tsx を読み込むと moodle-mode.db を開いてしまうため
/** extra のうち、URL の活動ではなく専用の活動を Moodle に置く種類の、その活動の名前。鍵は活動の customdata の key にある */
const EXTRA_MODULES = new Set([BUNDLE_MODULE])

function customDataOf(m: MoodleModule): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(m.customdata ?? '')
    return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function moduleKeyOf(m: MoodleModule) {
  const { key } = customDataOf(m)
  return typeof key === 'string' && EXTRA_KEY.test(key) ? key : null
}

/** STEP Learn の完了の条件に、Moodle にしかない「そのほかの自動の条件」（auto）を足したもの */
export type ItemCompletion = Exclude<Completion, 'play' | 'clear' | 'pass' | 'answer'> | 'auto'

export type MItem = {
  id: number
  sectionId: number
  kind: ItemKind
  modname: string
  instance: number
  title: string
  /** link と、URL の活動に置いた extra はリンク先、moodle は Moodle の活動の画面 */
  url: string
  /** link の開き方。Moodle の表示方法を読み替えたもの */
  linkTarget: LinkTarget
  /** link の Moodle での表示方法。分からなければ null */
  display: MoodleDisplay | null
  fileName: string
  fileSize: number
  fileType: string
  fileUrl: string
  /** label の本文と、活動の説明（Markdown） */
  body: string
  hidden: boolean
  /** アクセス制限で、まだ開けない */
  locked: boolean
  restriction: string
  /** 教師に見せるアクセス制限。制限がないときと学生には null */
  rule: Restriction | null
  completion: ItemCompletion
  done: boolean
  /** subsection の中身のセクション */
  childSectionId: number | null
  /** extra の key と中身。中身はほかのコースからコピーされた活動では null（コピー元のコースでしか使えない） */
  extraKey: string | null
  extra: ExtraContent | null
}

/** parentId はサブセクションの中身のセクションのとき、それを含むセクション。locked はアクセス制限で、まだ開けない */
export type MSection = {
  id: number
  number: number
  title: string
  summary: string
  hidden: boolean
  parentId: number | null
  locked: boolean
  restriction: string
  /** 教師に見せるアクセス制限。制限がないときと学生には null */
  rule: Restriction | null
}

/** 教師に見せるアクセス制限。text は Moodle が作った説明、set は編集画面に渡す条件（読めなければ null） */
type Restriction = { text: string; set: RestrictionSet | null }

// リンクを外すのは、Moodle が活動の名前を Moodle の画面へのリンクにしており、文字にすると URL が並んで条件が読みにくいため
const restrictionText = (html: string) => toPlainText(html.replace(/<\/?a\b[^>]*>/gi, ''), 1)

const toRestriction = (r: MoodleRestriction): Restriction => ({ text: restrictionText(r.info), set: parseRestriction(r.json) })

const nameOf = (list: { id: number; name: string }[], id: unknown) => list.find((x) => x.id === id)?.name

/**
 * アクセス制限の編集で選べるもの。exclude は制限を付ける活動自身（自分の完了や評点は条件にできない）。
 * グループの一覧（groups）を渡さないのは、Moodle のグループは Moodle の画面で管理し、ここではグループの条件を足させないため
 */
export function restrictionChoicesOf(
  { course, sections, items }: { course: MoodleCourse; sections: MSection[]; items: MItem[] },
  options: MoodleRestrictionOptions,
  exclude?: number,
): RestrictionChoices {
  const sectionTitles = new Map(sections.map((s) => [s.id, s.title]))
  const tracked = course.completionenabled ? items.filter((it) => isTracked(it) && it.id !== exclude) : []
  const enabled = new Set(options.plugins)
  const unavailable: RestrictionChoices['unavailable'] = {}
  for (const kind of RESTRICTION_KINDS)
    if (!enabled.has(kind)) unavailable[kind] = '旧STEP Learn のサイトの設定で使えないようになっています。'
  if (!unavailable.completion && !course.completionenabled) unavailable.completion = 'このコースでは完了ステータスを使っていません。'
  else if (!unavailable.completion && tracked.length === 0) unavailable.completion = '完了の条件があるアイテムがありません。'
  const grades = options.grades.filter((g) => !exclude || g.cmid !== exclude)
  if (!unavailable.grade && grades.length === 0) unavailable.grade = '評点の項目がありません。'
  return {
    kinds: RESTRICTION_KINDS.filter((k): k is RestrictionKind => !unavailable[k]),
    unavailable,
    items: tracked.map((it) => ({ id: it.id, label: it.title, meta: sectionTitles.get(it.sectionId), passFail: true })),
    previous: !!course.completionenabled,
    grades: grades.map((g) => ({ id: g.id, label: g.name })),
    profile: options.profilefields.map((f) => ({ value: f.field, label: f.name })),
    other: (raw, not) => {
      const belongs = not ? '所属していない' : '所属している'
      if (raw.type === 'group') {
        const name = nameOf(options.groups, raw.id)
        return raw.id == null ? `いずれかのグループに${belongs}` : `グループ「${name ?? '（削除されたグループ）'}」に${belongs}`
      }
      if (raw.type === 'grouping') {
        const name = nameOf(options.groupings, raw.id)
        return raw.id == null
          ? `活動のグルーピングのグループに${belongs}`
          : `グルーピング「${name ?? '（削除されたグルーピング）'}」のグループに${belongs}`
      }
      return `そのほかの条件（${String(raw.type)}）`
    },
  }
}

/** 教師のときに、セクションとアイテムに制限を付ける */
export function withRestrictions<T extends { sections: MSection[]; items: MItem[] }>(outline: T, list: MoodleRestriction[]): T {
  const bySection = new Map(list.filter((r) => r.sectionid).map((r) => [r.sectionid, toRestriction(r)]))
  const byItem = new Map(list.filter((r) => r.cmid).map((r) => [r.cmid, toRestriction(r)]))
  return {
    ...outline,
    sections: outline.sections.map((s) => ({ ...s, rule: bySection.get(s.id) ?? null })),
    // サブセクションに中身のセクションの制限を使うのは、Moodle の画面でもサブセクションの制限はセクションの設定で編集し、活動の側はそれを写したものなため
    items: outline.items.map((it) => ({
      ...it,
      rule: (it.childSectionId ? bySection.get(it.childSectionId) : byItem.get(it.id)) ?? null,
    })),
  }
}

// 状態の値は Moodle の COMPLETION_COMPLETE（1）と COMPLETION_COMPLETE_PASS（2）
const isComplete = (state: number | undefined) => state === 1 || state === 2

function completionOf(m: MoodleModule, tracking: boolean): ItemCompletion {
  if (!tracking || !m.completion) return 'none'
  if (m.completion === 1) return 'manual'
  const rules = m.completiondata?.details.map((d) => d.rulename) ?? []
  const viewable = m.modname === 'url' || m.modname === 'resource' || EXTRA_MODULES.has(m.modname)
  return viewable && rules.length === 1 && rules[0] === 'completionview' ? 'view' : 'auto'
}

export function displayOf(m: MoodleModule) {
  const data = customDataOf(m)
  // 文字列も受け付けるのは、Moodle が DB の値をそのまま入れるため（自動のときだけ数値になる）
  const display = typeof data.display === 'number' || typeof data.display === 'string' ? moodleDisplayOf(Number(data.display)) : null
  // ダウンロードを自動とみなすのは、URL の活動の設定ではダウンロードを選べず、自動のときにふつうのページの URL へ Moodle が選ぶ値のため
  return display === 'download' ? 'auto' : display
}

const KINDS: Partial<Record<string, ItemKind>> = { url: 'link', resource: 'file', label: 'label', subsection: 'subsection' }

function toItem(m: MoodleModule, sectionId: number, tracking: boolean, childSectionId: number | null = null): MItem {
  const content = m.contents?.[0]
  const ownModule = EXTRA_MODULES.has(m.modname)
  const extraKey = m.modname === 'url' ? extraKeyOf(content?.fileurl ?? '') : ownModule ? moduleKeyOf(m) : null
  // http(s) でない URL を空にしてリンクのまま扱わないのは、STEP Learn から保存し直すと Moodle にある URL を空で上書きしてしまうため。
  // URL がないものを含めないのは、Moodle がアクセス制限中の活動には URL を返さず、そのリンクの見た目を変えないため
  const nonHttpLink = m.modname === 'url' && !!content?.fileurl && !isHttpUrl(content.fileurl)
  const kind = extraKey || ownModule ? 'extra' : nonHttpLink ? 'moodle' : (KINDS[m.modname] ?? 'moodle')
  const file = kind === 'file' ? content : undefined
  const display = kind === 'link' ? displayOf(m) : null
  return {
    id: m.id,
    sectionId,
    kind,
    modname: m.modname,
    instance: m.instance,
    title: m.name,
    url: kind === 'link' || kind === 'extra' ? (content?.fileurl ?? '') : (m.url ?? ''),
    // 表示方法が分からないときに新しいタブにするのは、Moodle の設定を読めなかった以前の STEP Learn の開き方に合わせるため
    linkTarget: display ? linkTargetOf(display) : 'new',
    display,
    fileName: file?.filename ?? '',
    fileSize: file?.filesize ?? 0,
    fileType: file?.mimetype ?? 'application/octet-stream',
    fileUrl: file?.fileurl ?? '',
    body: m.description ? toMarkdown(m.description, 1).markdown : '',
    hidden: !m.visible || !m.visibleoncoursepage,
    locked: !m.uservisible,
    restriction: m.availabilityinfo ? restrictionText(m.availabilityinfo) : '',
    rule: null,
    completion: completionOf(m, tracking),
    done: isComplete(m.completiondata?.state),
    childSectionId,
    extraKey,
    extra: null,
  }
}

const toSection = (s: MoodleSection, parentId: number | null, hidden: boolean): MSection => ({
  id: s.id,
  number: s.section,
  title: s.name,
  summary: toPlainText(s.summary, s.summaryformat),
  hidden,
  parentId,
  locked: s.uservisible === false,
  restriction: s.availabilityinfo ? restrictionText(s.availabilityinfo) : '',
  rule: null,
})

/** core_course_get_contents の結果を、セクションとアイテムの一覧にする。items は上から読む順に並ぶ */
export function toOutline(list: MoodleSection[], { tracking, manage }: { tracking: boolean; manage: boolean }) {
  const delegated = new Map(list.filter((s) => s.component === 'mod_subsection' && s.itemid).map((s) => [s.itemid!, s]))
  const sections: MSection[] = []
  const items: MItem[] = []
  for (const s of list.filter((s) => !s.component)) {
    // 中身のない「一般」セクションを学生に出さないのは、Moodle では空でも必ずあり、準備中のセクションに見えるため
    if (s.section === 0 && s.modules.length === 0 && !manage) continue
    const hidden = s.visible === 0
    sections.push(toSection(s, null, hidden))
    for (const m of s.modules) {
      const child = m.modname === 'subsection' ? delegated.get(m.instance) : undefined
      // 中身のセクションが返ってこないサブセクション（学生に見えないもの）を出さないのは、開いても何もないため
      if (m.modname === 'subsection' && !child) continue
      items.push(toItem(m, s.id, tracking, child?.id ?? null))
      if (!child) continue
      // サブセクションを独立したセクションとして並べないのは、STEP Learn のセクションに入れ子がなく、親のセクションとの関係が分からなくなるため
      sections.push(toSection(child, s.id, hidden || child.visible === 0 || !m.visible))
      for (const cm of child.modules) items.push(toItem(cm, child.id, tracking))
    }
  }
  return { sections, items }
}

/** 前後のナビや「続きから」に並べるアイテム（ラベル・サブセクションと、Moodle が URL を返さない活動、中身のない extra は開く画面がないので除く） */
export const isOpenable = (it: MItem) =>
  it.kind !== 'label' && it.kind !== 'subsection' && !(it.kind === 'moodle' && !it.url) && !(it.kind === 'extra' && !it.extra)

export const isTracked = (it: MItem) => it.completion !== 'none'

export type TopcollLayout = {
  kind: 'topcoll'
  /** 学生に見せる順（「最新の週を先頭に」などの並べ方を反映したもの） */
  order: number[]
  collapsed: number[]
  current: number
  toggleAll: boolean
  oneSection: boolean
  columns: number
  summaryWhenCollapsed: boolean
  persistent: boolean
}

type TileProgress = 'none' | 'fraction' | 'percent'

/** photo は Moodle での写真のファイル名（変わると配信 URL も変わる） */
type Tile = { photo: string; photoUrl: string }

export type TilesLayout = {
  kind: 'tiles'
  progress: TileProgress
  subtiles: boolean
  subtilesZero: boolean
  tiles: Map<number, Tile>
}

/** コースフォーマットに合わせたコースページの見せ方。list はトピック形式などの、すべてを開いたセクションの一覧 */
export type CourseLayout = { kind: 'list' } | TopcollLayout | TilesLayout

const TILE_PROGRESS: TileProgress[] = ['none', 'fraction', 'percent']

function fileName(url: string) {
  const name = URL.parse(url)?.pathname.split('/').at(-1) ?? ''
  // そのまま decodeURIComponent しないのは、ファイル名の % が別の文字と続かないと URIError になり、コースページを開けなくなるため
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

export function toLayout(format: MoodleFormat | undefined): CourseLayout {
  if (format?.topcoll) {
    const t = format.topcoll
    return {
      kind: 'topcoll',
      order: t.order,
      collapsed: t.collapsed,
      current: t.current,
      toggleAll: t.toggleall,
      oneSection: t.onesection,
      columns: t.columns,
      summaryWhenCollapsed: t.summarywhencollapsed,
      persistent: t.persistent,
    }
  }
  if (format?.tiles) {
    const t = format.tiles
    return {
      kind: 'tiles',
      progress: TILE_PROGRESS[t.progress] ?? 'none',
      subtiles: t.subtiles,
      subtilesZero: t.subtileszero,
      tiles: new Map(t.tiles.map((x) => [x.sectionid, { photo: x.photourl && fileName(x.photourl), photoUrl: x.photourl }])),
    }
  }
  return { kind: 'list' }
}

/** セクションをコースページで開く URL。タイルではセクションごとの画面になる */
export function sectionHref(courseId: number, layout: CourseLayout, sections: MSection[], sectionId: number) {
  const top = sections.find((s) => s.id === sectionId)?.parentId ?? sectionId
  const tiles = layout.kind === 'tiles' && sections.find((s) => s.id === top)?.number !== 0
  return `/courses/${courseId}${tiles ? `?section=${top}` : ''}#section-${sectionId}`
}
