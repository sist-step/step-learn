import type { Child } from 'hono/jsx'
import { formatBytes } from '../lib/bytes'
import { courseImageUrl } from '../lib/course-images'
import { coursePath } from '../lib/course-path'
import type { CourseAccess } from '../lib/courses'
import { completionChoices } from '../lib/forms'
import type { LessonWhen, Lessons } from '../lib/section-date'
import { MAX_FILE_SIZE } from '../lib/storage'
import {
  COMPLETION_LABELS,
  COMPLETIONS,
  COURSE_COLORS,
  FILE_OPEN_LABELS,
  FILE_OPENS,
  LINK_TARGET_LABELS,
  LINK_TARGETS,
  type Completion,
  type Course,
  type ItemType,
  type LinkTarget,
} from '../lib/types'
import { Button, IconButton } from './button'
import { Card } from './card'
import { cx } from './cx'
import {
  DateTimeField,
  FieldError,
  FileChip,
  FileInput,
  SegmentedControl,
  SelectField,
  TextAreaField,
  TextField,
  validateWith,
} from './form'
import { Icon, type IconName } from './icons'
import { MenuItem, Modal, Popover } from './overlay'
import { Breadcrumbs, Chip, Progress, ProgressRing, Tabs, type Crumb, type TabItem } from './ui'
import { useStyle } from './style'

type Tab = 'content' | 'participants' | 'settings' | 'lockdown'

const LESSON_BADGE_LABELS: Record<LessonWhen, string> = { prev: '前回', today: '今日', next: '次回' }
const LESSON_JUMP_LABELS: Record<LessonWhen, string> = { prev: '前回', today: '今回', next: '次回' }

export const LessonBadge = ({ when }: { when: LessonWhen }) => {
  useStyle('/src/components/course.css')
  return <span class={cx('today-badge', `is-${when}`)}>{LESSON_BADGE_LABELS[when]}</span>
}

/** 右下に置く、前回と今回（今日の回がなければ次回）のセクションを選ぶボタン */
export const LessonJump = ({ lessons }: { lessons: Lessons }) => {
  useStyle('/src/components/course.css')
  const targets = [lessons.prev, lessons.today ?? lessons.next].filter((l) => !!l)
  if (!targets.length) return null
  return (
    <nav class="lesson-jump" aria-label="授業の回へ移動">
      {targets.map((l) => (
        <Button
          size="sm"
          variant="ghost"
          class={cx('lesson-jump-btn', `is-${l.when}`)}
          data-lesson-jump={l.id}
          title={l.title}
          aria-label={`${LESSON_JUMP_LABELS[l.when]}（${l.title}）を開く`}
        >
          <span class="lesson-jump-label">{LESSON_JUMP_LABELS[l.when]}</span>
          <span class="lesson-jump-date">{l.date}</span>
        </Button>
      ))}
    </nav>
  )
}

export const nextActionLabel = (done: number) => (done > 0 ? '続きから' : '学習を始める')

export const CourseHeader = ({
  access,
  tab,
  progress,
  actions,
  tabActions,
}: {
  access: CourseAccess
  tab?: Tab
  progress?: { done: number; total: number }
  actions?: Child
  tabActions?: Child
}) => {
  useStyle('/src/components/course.css')
  const { course, canManage } = access
  const base = coursePath(course)
  const hero = courseImageUrl(course.id, 'hero', course.heroImage)
  return (
    <>
      <a href="/courses" class="back-link">
        <Icon name="chevronLeft" size={16} />
        コース一覧
      </a>
      {/* 参加者や設定のタブで見出しを小さくしないのは、タブを切り替えるたびにタブの高さが変わって、画面が動くため */}
      {hero ? <img class="course-hero-cover" src={hero} alt="" /> : <div class={`course-hero-cover tone-${course.color}`} />}
      <section class={cx('course-hero', `tone-${course.color}`, !canManage && 'is-learner')}>
        <CourseIcon course={course} text={courseInitials(course)} class="course-hero-mono" />
        <div class="course-hero-body">
          <h1>{course.title}</h1>
          {course.summary && <p class="course-hero-summary">{course.summary}</p>}
        </div>
        {(actions || (progress && progress.total > 0)) && (
          <div class="course-hero-side">
            {progress && progress.total > 0 && (
              <div class="course-hero-progress">
                <ProgressRing done={progress.done} total={progress.total} />
                <span class="muted small">
                  <span data-progress-done>{progress.done}</span> / {progress.total} 完了
                </span>
              </div>
            )}
            {actions && <div class="course-hero-actions">{actions}</div>}
          </div>
        )}
      </section>
      {tab && (
        <div class="course-tabs">
          <Tabs
            label="コースメニュー"
            items={(
              [
                { href: base, label: '教材', active: tab === 'content' },
                { href: `${base}/participants`, label: '参加者', active: tab === 'participants' },
                canManage && { href: `${base}/settings`, label: '設定', active: tab === 'settings' },
                canManage && { href: `${base}/lockdown`, label: 'PC の制限', active: tab === 'lockdown' },
              ] satisfies (TabItem | false)[]
            ).filter((t) => t !== false)}
          />
          {tabActions && <div class="course-tabs-actions">{tabActions}</div>}
        </div>
      )}
    </>
  )
}

export type CourseFormValues = Partial<Pick<Course, 'title' | 'code' | 'summary' | 'color' | 'completionEnabled'>> & {
  slug?: string
  startDate?: string
  endDate?: string
}
export type CourseFormErrors = Partial<Record<'title' | 'code' | 'slug' | 'summary' | 'start_date' | 'end_date', string>>

const COLOR_LABELS: Record<(typeof COURSE_COLORS)[number], string> = {
  cyan: 'シアン',
  indigo: 'インディゴ',
  sky: 'スカイ',
  emerald: 'エメラルド',
  amber: 'アンバー',
  rose: 'ローズ',
  violet: 'バイオレット',
  teal: 'ティール',
  slate: 'スレート',
}

const CourseFields = ({ values, errors = {} }: { values: CourseFormValues; errors?: CourseFormErrors }) => {
  useStyle('/src/components/course.css')
  return (
    <>
      <div class="grid-2">
        <TextField
          label="コース名"
          name="title"
          value={values.title}
          error={errors.title}
          placeholder="例：情報リテラシー入門"
          autofocus={!values.title}
        />
        <TextField
          label="コースコード（任意）"
          name="code"
          value={values.code}
          error={errors.code}
          placeholder="例：INFO101"
          hint="一覧やカードに表示される短い識別名"
        />
      </div>
      <TextField
        label="URL（任意）"
        name="slug"
        value={values.slug}
        error={errors.slug}
        placeholder="例：info101-2026"
        autocapitalize="off"
        spellcheck={false}
        hint="半角の英小文字・数字・ハイフンで決めると、コースの URL が /courses/info101-2026 のようになります。空欄ならコースの番号の URL です"
      />
      <TextAreaField
        label="概要"
        name="summary"
        value={values.summary}
        error={errors.summary}
        rows={3}
        placeholder="このコースで学べることを簡潔に"
      />
      <div class="grid-2">
        <DateTimeField
          label="開始日（任意）"
          name="start_date"
          mode="date"
          optional
          value={values.startDate}
          error={errors.start_date}
          hint="空欄なら、開始前の期間を区切りません"
        />
        <DateTimeField
          label="終了日（任意）"
          name="end_date"
          mode="date"
          optional
          value={values.endDate}
          error={errors.end_date}
          hint="終了日を過ぎると、ダッシュボードやコース一覧の「進行中」に出なくなります"
        />
      </div>

      <fieldset class="field">
        <legend>カラー</legend>
        <div class="swatches">
          {COURSE_COLORS.map((color) => (
            <label class={`swatch tone-${color}`} title={COLOR_LABELS[color]}>
              <input type="radio" name="color" value={color} checked={(values.color ?? 'cyan') === color} />
              <span class="swatch-dot">
                <Icon name="check" size={14} />
              </span>
              <span class="sr-only">{COLOR_LABELS[color]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <CourseCompletionField enabled={values.completionEnabled !== 0} />
    </>
  )
}

export const CourseForm = ({
  id,
  action,
  values,
  errors,
  submitLabel,
  cancelHref,
  heading,
  description,
}: {
  id?: string
  action: string
  values: CourseFormValues
  errors?: CourseFormErrors
  submitLabel: string
  cancelHref: string
  heading?: Child
  description?: Child
}) => (
  <Card
    as="form"
    id={id}
    method="post"
    action={action}
    class="stack course-form"
    heading={heading}
    description={description}
    data-loading-form
    {...validateWith('course')}
  >
    <CourseFields values={values} errors={errors} />
    <div class="form-actions">
      <Button href={cancelHref} variant="ghost">
        キャンセル
      </Button>
      <Button type="submit" variant="primary">
        {submitLabel}
      </Button>
    </div>
  </Card>
)

const CREATE_COURSE_MODAL = 'create-course'

export const CreateCourseButton = () => (
  <>
    <Button variant="primary" icon="plus" popovertarget={CREATE_COURSE_MODAL}>
      コースを作成
    </Button>
    <Modal
      id={CREATE_COURSE_MODAL}
      heading="コースを作成"
      description="作成後に参加者タブから教師と学生を追加します。基本情報はあとからいつでも変更できます。"
    >
      <form method="post" action="/courses" class="stack" data-loading-form {...validateWith('course')}>
        <CourseFields values={{}} />
        <div class="form-actions">
          <Button variant="ghost" popovertarget={CREATE_COURSE_MODAL} popovertargetaction="hide">
            キャンセル
          </Button>
          <Button type="submit" variant="primary">
            コースを作成
          </Button>
        </div>
      </form>
    </Modal>
  </>
)

export const ITEM_ICONS: Record<ItemType, IconName> = {
  page: 'page',
  link: 'link',
  file: 'file',
  presentation: 'presentation',
  screen: 'monitor',
  code: 'terminal',
  quiz: 'clipboardCheck',
  collab: 'userGroup',
  bundle: 'folderArrowDown',
  agent: 'cpuChip',
  publication: 'folderOpen',
  folder: 'folder',
  survey: 'chatBubble',
}

export const ItemIcon = ({ type }: { type: ItemType }) => {
  useStyle('/src/components/course.css')
  return (
    <span class={`item-icon kind-${type}`}>
      <Icon name={ITEM_ICONS[type]} size={16} />
    </span>
  )
}

export const AddSectionButton = ({ modal }: { modal: string }) => (
  <button type="button" class="add-item add-section edit-only" popovertarget={modal}>
    <Icon name="plus" size={16} /> セクションを追加
  </button>
)

/** 編集モードのアイテムの行に置くつまみ。マウスは行のどこからでも動かせ、タッチはここからだけ動かせる */
export const ItemGrip = ({ action }: { action: string }) => {
  useStyle('/src/components/course.css')
  return (
    <span class="item-grip" data-item-grip={action} title="ドラッグして移動" aria-hidden="true">
      <Icon name="grip" size={16} />
    </span>
  )
}

/** 編集モードでアイテムの行の上の境目に置き、ホバーで出すプラスボタン。押すと追加のモーダルを、この行の前に入れる設定で開く */
export const ItemInsertButton = ({
  modal,
  sectionId,
  before,
  beforeSection,
}: {
  modal: string
  sectionId: number
  /** この行がアイテムならその ID */
  before?: number
  /** この行がサブセクションならその ID */
  beforeSection?: number
}) => {
  useStyle('/src/components/course.css')
  return (
    <span class="item-insert edit-only">
      <button
        type="button"
        class="item-insert-btn"
        popovertarget={modal}
        data-add-item-section={sectionId}
        data-add-item-before={before}
        data-add-item-before-section={beforeSection}
        aria-label="ここにアイテムを追加"
        title="ここにアイテムを追加"
      >
        <Icon name="plus" size={14} />
      </button>
    </span>
  )
}

/** アイテムを読む画面の目次（.reader-outline）の見出しに置く開閉ボタン。閉じた種類は client.ts が端末ごとの設定に覚える */
export const OutlineToggle = () => (
  <IconButton icon="chevronDoubleRight" label="目次を隠す" class="outline-toggle" aria-expanded="true" data-outline-toggle />
)

/** アイテムを画面いっぱいに出すとき（PDF・コード・編集画面）に、AppShell の topbar に渡す帯。icon は種類のアイコンの代わりに置くもの */
export const ItemBar = ({
  crumbs,
  title,
  hiddenNote,
  children,
  ...kind
}: {
  crumbs: readonly Crumb[]
  title: string
  hiddenNote?: string
  children?: Child
} & ({ type: ItemType } | { icon: Child })) => {
  useStyle('/src/components/course.css')
  return (
    <div class="item-bar">
      {'icon' in kind ? kind.icon : <ItemIcon type={kind.type} />}
      <div class="item-bar-text">
        <Breadcrumbs items={crumbs} />
        <h1 class="truncate" title={title}>
          {title}
        </h1>
      </div>
      {hiddenNote && (
        <Chip icon="eyeSlash" class="item-bar-hidden" title={hiddenNote}>
          非表示
        </Chip>
      )}
      <div class="item-bar-actions">{children}</div>
    </div>
  )
}

export const ITEM_FORM = 'item-form'

/**
 * アイテムの編集画面で ItemBar に置く操作（表示・保存と、削除を入れたその他の操作）。保存は id が ITEM_FORM のフォームを送る。
 * 削除をカードにして本文に置かないのは、右の列を固定して設定を見えたままにするときに、めったに使わない危険な操作が場所を取り続けるため
 */
export const ItemEditActions = ({ href, deleteAction, deleteConfirm }: { href: string; deleteAction: string; deleteConfirm: string }) => (
  <>
    <Chip tone="accent" icon="pencil" class="item-bar-editing">
      編集中
    </Chip>
    <Button href={href} variant="ghost" size="sm" icon="eye" aria-label="表示">
      <span class="hide-sm">表示</span>
    </Button>
    <Button type="submit" form={ITEM_FORM} variant="primary" size="sm" icon="check" title="保存（⌘S / Ctrl+S）" data-save-shortcut>
      保存
    </Button>
    <Popover class="row-menu" panelClass="row-menu-panel" trigger={<IconButton as="summary" icon="ellipsis" label="その他の操作" />}>
      <form method="post" action={deleteAction} data-confirm={deleteConfirm} data-confirm-ok="削除する">
        <MenuItem type="submit" icon="trash" class="is-danger">
          アイテムを削除
        </MenuItem>
      </form>
    </Popover>
  </>
)

/** ファイルのアイテムの編集画面の、今のファイルと差し替えるファイルの欄（入力欄の id は f-file） */
export const ItemFileField = ({ name, size, error }: { name: string; size: number; error?: string }) => {
  useStyle('/src/components/form.css', '/src/components/course.css')
  return (
    <fieldset class={cx('field item-file-field', error && 'has-error')}>
      <legend>ファイル</legend>
      <div class="item-file-field-body">
        <FileChip name={name} meta={`現在のファイル・${formatBytes(size)}`} />
        <FileInput
          id="f-file"
          name="file"
          buttonLabel="差し替えるファイルを選択"
          aria-invalid={error ? 'true' : undefined}
          aria-describedby="f-file-error f-file-desc"
        />
      </div>
      <FieldError id="f-file" error={error} />
      <p id="f-file-desc" class="field-hint">
        選ばなければ今のファイルのまま（最大 {formatBytes(MAX_FILE_SIZE)}）
      </p>
    </fieldset>
  )
}

export const CourseLiveSync = ({ courseId, revision }: { courseId: number; revision: string }) => (
  <span hidden data-live={`/courses/${courseId}/revision`} data-live-rev={revision} data-ai-watch={`course:${courseId}`} />
)

export const LinkTargetField = ({
  id,
  value = 'new',
  hint = '埋め込むと、アイテムの画面の中にサイトを表示します。埋め込みを許可していないサイトは表示されません。',
  fieldClass,
}: {
  id?: string
  value?: string
  hint?: Child
  fieldClass?: string
}) => (
  <SelectField
    label="開き方"
    name="link_target"
    id={id}
    options={LINK_TARGETS.map((t) => ({ value: t, label: LINK_TARGET_LABELS[t] }))}
    value={value}
    hint={hint}
    fieldClass={fieldClass}
  />
)

export const FileOpenField = ({
  id,
  value = 'default',
  error,
  fieldClass,
}: {
  id?: string
  value?: string
  error?: string
  fieldClass?: string
}) => (
  <SelectField
    label="開き方"
    name="file_open"
    id={id}
    options={FILE_OPENS.map((t) => ({ value: t, label: FILE_OPEN_LABELS[t] }))}
    value={value}
    error={error}
    hint="デフォルトは、ブラウザで開けるファイルを表示し、ダウンロードもできます。「開くのみ」はダウンロードのボタンを出さず、「ダウンロードのみ」は画面に表示しません。"
    fieldClass={fieldClass}
  />
)

/** リンクのアイテムを開く a 要素の属性。埋め込むものは、STEP Learn のアイテムの画面（itemHref）で開く */
export function linkOpenAttrs(url: string, target: LinkTarget, itemHref: string) {
  if (target === 'embed') return { href: itemHref }
  // 同じタブでも noreferrer を外さないのは、コースやアイテムの URL をリンク先のサイトに知らせないため
  if (target === 'same') return { href: url, rel: 'noreferrer' }
  return { href: url, target: '_blank', rel: 'noopener noreferrer', 'data-no-prefetch': '' }
}

// sandbox に allow-top-navigation を入れないのは、埋め込んだサイトが STEP Learn の画面ごと別のページへ移動させないため
export const LinkEmbed = ({ url, title }: { url: string; title: string }) => (
  <div class="link-embed">
    <iframe
      src={url}
      title={title}
      referrerpolicy="no-referrer"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-presentation"
      allow="fullscreen; clipboard-write; encrypted-media; picture-in-picture"
      allowfullscreen
    />
    <p class="muted small">
      表示されないときは
      <a href={url} target="_blank" rel="noopener noreferrer" data-no-prefetch>
        新しいタブで開く
        <Icon name="external" size={12} />
      </a>
    </p>
  </div>
)

const COMPLETION_HINTS: Record<ItemType | 'any', string> = {
  page: '「開いたら完了」は、学生がこのページを開いたときに完了になります。',
  link: '「開いたら完了」は、学生がリンクを開いたときに完了になります。',
  file: '「開いたら完了」はプレビューを表示するかダウンロードしたとき、「最後まで再生したら完了」は動画・音声を最後まで再生したときに完了になります。',
  presentation: '「開いたら完了」は、学生がこのアイテムを開いたときに完了になります。',
  screen: '画面共有では「なし」か「学生が自分で完了にする」を選べます。',
  code: '「開いたら完了」は学生がこのアイテムを開いたとき、「制約をすべてクリアしたら完了」は提出が AI の判定ですべての制約を満たしたときに完了になります。',
  quiz: '「開いたら完了」は学生がこのアイテムを開いたとき、「合格したら完了」は正解の割合が合格の割合以上になったときに完了になります。',
  collab: '「開いたら完了」は、学生がこのアイテムを開いたときに完了になります。',
  bundle: '「開いたら完了」は、学生がこのアイテムを開いたときに完了になります。',
  agent: '「開いたら完了」は、学生がこのアイテムを開いたときに完了になります。',
  publication: '「開いたら完了」は、学生がこのアイテムを開いたときに完了になります。',
  folder:
    '「開いたら完了」は、学生がこのアイテムを開いたときに完了になります。コースのページに中身を並べる設定では、ファイルを開いても完了になりません。',
  survey: '「開いたら完了」は学生がこのアイテムを開いたとき、「回答したら完了」は学生が回答を送ったときに完了になります。',
  any: '「開いたら完了」はページ・リンク・ファイルで、「最後まで再生したら完了」は動画・音声のファイルで、「制約をすべてクリアしたら完了」はコードで、「合格したら完了」は小テストで、「回答したら完了」はアンケートで選べます。',
}

export const CompletionField = ({ type, id, value = 'none', error }: { type?: ItemType; id?: string; value?: string; error?: string }) => (
  <SelectField
    label="完了の条件"
    name="completion"
    id={id}
    options={(type ? completionChoices(type) : COMPLETIONS).map((c) => ({ value: c, label: COMPLETION_LABELS[c] }))}
    value={value}
    error={error}
    hint={COMPLETION_HINTS[type ?? 'any']}
  />
)

const COMPLETION_WAITING: Record<Exclude<Completion, 'none' | 'manual'>, Partial<Record<ItemType, string>>> = {
  view: {
    page: 'このページを開くと完了になります',
    link: 'リンクを開くと完了になります',
    file: 'ファイルを開くと完了になります',
    presentation: 'このアイテムを開くと完了になります',
    code: 'このアイテムを開くと完了になります',
    quiz: 'このアイテムを開くと完了になります',
    bundle: 'このアイテムを開くと完了になります',
    publication: 'このアイテムを開くと完了になります',
    folder: 'このアイテムを開くと完了になります',
    survey: 'このアイテムを開くと完了になります',
  },
  play: { file: '最後まで再生すると完了になります' },
  clear: { code: '制約をすべてクリアすると完了になります' },
  pass: { quiz: '合格すると完了になります' },
  answer: { survey: '回答すると完了になります' },
}

export const CompletionStatus = ({
  itemId,
  type,
  completion,
  done,
}: {
  itemId: number
  type: ItemType
  completion: Completion
  done: boolean
}) => {
  useStyle('/src/components/course.css')
  if (completion === 'none' || completion === 'manual') return null
  return (
    <p class={cx('completion-status', done && 'is-done')} data-complete-status={itemId}>
      <Icon name="check" size={16} />
      <span data-complete-label>{done ? '完了済み' : COMPLETION_WAITING[completion][type]}</span>
    </p>
  )
}

const CourseCompletionField = ({ enabled }: { enabled: boolean }) => (
  <fieldset class="field">
    <legend>完了ステータス</legend>
    <SegmentedControl
      name="completion_enabled"
      label="完了ステータス"
      options={[
        { value: '1', label: '使う', icon: 'check' },
        { value: '0', label: '使わない', icon: 'x' },
      ]}
      value={enabled ? '1' : '0'}
    />
    <p class="field-hint">使うと、アイテムごとに完了の条件を決めて、学生の進捗を表示します。</p>
  </fieldset>
)

export type CourseCardData = {
  id: number
  slug: string | null
  code: string
  title: string
  summary: string
  color: string
  heroImage?: string | null
  iconImage?: string | null
  role?: string | null
  total?: number
  done?: number
  members?: number
  inProgress: boolean
}

export const CourseIcon = ({
  course,
  text,
  class: cls,
}: {
  course: { id: number; iconImage?: string | null }
  text: string
  class: string
}) => {
  useStyle('/src/components/ui.css')
  const src = courseImageUrl(course.id, 'icon', course.iconImage)
  return (
    <span class={cx(cls, 'course-icon', src && 'has-image')} aria-hidden="true">
      {src ? <img src={src} alt="" loading="lazy" /> : text}
    </span>
  )
}

export const courseInitials = (course: { code: string; title: string }) => [...(course.code || course.title)].slice(0, 2).join('')

/** client.ts が localStorage の設定で表示を切り替えるまでの既定（進行中・参加しているコースだけ）で見えるか */
export const shownByDefault = (course: CourseCardData) => course.inProgress && !!course.role

export const CourseCard = ({ course, showProgress }: { course: CourseCardData; showProgress?: boolean }) => {
  useStyle('/src/components/ui.css')
  const hero = courseImageUrl(course.id, 'hero', course.heroImage)
  return (
    <a
      href={coursePath(course)}
      class={`course-card tone-${course.color}`}
      data-course-ended={!course.inProgress || undefined}
      data-course-unenrolled={!course.role || undefined}
    >
      <div class="course-cover">
        {hero && <img class="course-cover-img" src={hero} alt="" loading="lazy" />}
        <CourseIcon course={course} text={courseInitials(course)} class="course-mono" />
      </div>
      <div class="course-body">
        <h3 class="course-title">{course.title}</h3>
        {course.code && <div class="course-code">{course.code}</div>}
        {course.summary && <p class="course-summary">{course.summary}</p>}
      </div>
      <div class="course-foot">
        {showProgress && course.role === 'student' ? (
          <Progress done={course.done ?? 0} total={course.total ?? 0} />
        ) : (
          <span class="meta course-members">
            <Icon name="users" size={14} /> {course.members ?? 0}人
          </span>
        )}
      </div>
    </a>
  )
}
