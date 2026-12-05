import type { Child } from 'hono/jsx'
import {
  AddSectionButton,
  CourseForm,
  CompletionField,
  CourseHeader,
  CourseLiveSync,
  CreateCourseButton,
  ItemGrip,
  ItemIcon,
  ItemInsertButton,
  FileOpenField,
  LinkTargetField,
  LessonBadge,
  LessonJump,
  linkOpenAttrs,
  nextActionLabel,
  type CourseFormErrors,
  type CourseFormValues,
} from '../../components/course'
import { Button, IconButton } from '../../components/button'
import { Card, DangerRow } from '../../components/card'
import { CollabPickFields } from '../collab/components/collab'
import { FolderInline } from '../folder/components/folder'
import {
  FileField,
  ImageField,
  SearchBox,
  SegmentedControl,
  SelectField,
  TextAreaField,
  TextField,
  validateWith,
} from '../../components/form'
import { cx } from '../../components/cx'
import { Icon, type IconName } from '../../components/icons'
import { AppShell } from '../../components/layout'
import { MarkdownEditor } from '../../components/markdown'
import { WalkingMascot } from '../../components/mascot'
import { MenuItem, Modal, Popover } from '../../components/overlay'
import { Styles } from '../../components/style'
import { RestrictionNote } from '../../components/restriction'
import { Chip, EmptyState, formatDateTime, Hanamaru, PageHeader, Stamp, TabPanel } from '../../components/ui'
import { CourseCard, shownByDefault, type CourseCardData } from '../../components/course'
import type { CourseAvailability } from '../../lib/availability'
import { courseImageUrl, type CourseImageKind } from '../../lib/course-images'
import { coursePath } from '../../lib/course-path'
import type { CourseAccess } from '../../lib/courses'
import { MAX_IMAGE_SIZE } from '../../lib/images'
import { fileOpening } from '../../lib/preview'
import { findLessons, lessonWhen, olderLessonIds, titleDate, type LessonWhen } from '../../lib/section-date'
import { entryItems, sectionOptions, sectionTree, treeItems, type TreeEntry } from '../../lib/section-tree'
import { formatBytes } from '../../lib/bytes'
import { CODE_LANGUAGE_LABELS, type CodeLanguage } from '../code/code'
import { folderBase, type FolderView } from '../folder/folder'
import type { Availability } from '../../lib/restriction'
import { COMPLETION_LABELS, ITEM_TYPES, ITEM_TYPE_LABELS, type Completion, type Item, type ItemType, type Section } from '../../lib/types'
import { periodState, titleNumber, titleWithoutNumber, type ItemPeriod, type PeriodState, type TitleNumber } from './courses'

export type ItemLite = Pick<
  Item,
  | 'id'
  | 'sectionId'
  | 'type'
  | 'title'
  | 'url'
  | 'linkTarget'
  | 'fileOpen'
  | 'fileName'
  | 'fileSize'
  | 'fileType'
  | 'hidden'
  | 'completion'
  | 'position'
>

// ---------------------------------------------------------------- 一覧

const CourseScopeControl = ({ showsOthers }: { showsOthers: boolean }) => (
  <div class="course-scope">
    <SegmentedControl
      name="course_scope"
      label="表示するコース"
      options={[
        { value: 'current', label: '進行中', icon: 'calendar' },
        { value: 'all', label: 'すべて', icon: 'layers' },
      ]}
      value="current"
      data-course-scope
    />
    {showsOthers && (
      <Button icon="plus" aria-pressed="false" data-courses-others-toggle>
        登録外も表示
      </Button>
    )}
  </div>
)

export const CoursesPage = ({
  q,
  isAdmin,
  showsOthers,
  canCreate,
  results,
}: {
  q: string
  isAdmin: boolean
  showsOthers: boolean
  canCreate: boolean
  results: CourseCardData[]
}) => (
  <AppShell>
    <Styles use={['/src/features/courses/courses.css']} />
    <PageHeader
      title="コース一覧"
      description={
        showsOthers ? '「すべて」では、期間外や登録していないコースも表示できます。' : '「すべて」では、終了したコースも表示できます。'
      }
      actions={canCreate && <CreateCourseButton />}
    />
    <div class="toolbar courses-toolbar">
      <form method="get" class="toolbar-grow">
        <SearchBox label="コースを検索" value={q} placeholder="コース名・コード・概要で検索" />
      </form>
      <CourseScopeControl showsOthers={showsOthers} />
    </div>
    {results.length === 0 ? (
      <EmptyState
        icon="book"
        title={q ? `「${q}」に一致するコースはありません` : isAdmin ? 'まだコースがありません' : '進行中のコースはありません'}
        text={
          q
            ? '別のキーワードで検索してみてください。'
            : isAdmin
              ? '「コースを作成」から最初のコースを作りましょう。'
              : 'コースに追加され、期間が始まると、ここに表示されます。'
        }
        action={q && <Button href="/courses">検索をクリア</Button>}
      />
    ) : (
      <div data-course-list>
        <div class="course-grid">
          {results.map((course) => (
            <CourseCard course={course} showProgress={course.role === 'student' && (course.total ?? 0) > 0} />
          ))}
        </div>
        <FilteredEmpty hidden={results.some(shownByDefault)} showsOthers={showsOthers} />
      </div>
    )}
  </AppShell>
)

const FilteredEmpty = ({ hidden, showsOthers }: { hidden: boolean; showsOthers: boolean }) => (
  <div data-courses-empty hidden={hidden}>
    <EmptyState
      icon="calendar"
      title="表示するコースはありません"
      text={
        showsOthers
          ? '「すべて」に切り替えて「登録外も表示」を選ぶと、期間外や登録していないコースも表示できます。'
          : '「すべて」に切り替えると、終了したコースも表示できます。'
      }
    />
  </div>
)

// ---------------------------------------------------------------- コースページ

const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function periodText(state: PeriodState) {
  switch (state.when) {
    case 'before':
      return `${formatDateTime(state.at)} から`
    case 'open':
      return `${formatDateTime(state.at)} まで`
    case 'closed':
      return '期間終了'
  }
}

const ItemRow = ({
  item,
  courseId,
  courseUrl,
  done,
  sharing,
  completion,
  isStudent,
  manage,
  restriction,
  note,
  folder,
  period,
}: {
  item: ItemLite
  courseId: number
  /** コースのページの URL（coursePath） */
  courseUrl: string
  done: boolean
  sharing: boolean
  completion: Completion | null
  isStudent: boolean
  manage: boolean
  /** 学生がアクセス制限でまだ開けないときの判定 */
  restriction?: Availability
  /** 教師に見せるアクセス制限の説明 */
  note?: string
  /** コースのページに中身を並べるフォルダーの中身 */
  folder?: FolderView
  /** 提出・回答・利用の期間があるアイテムの、今の状態 */
  period: PeriodState | null
}) => {
  const base = `${courseUrl}/items/${item.id}`
  const locked = restriction?.open === false
  const tracked = completion && completion !== 'none'
  const external = item.type === 'link' && item.linkTarget !== 'embed'
  const opensToComplete = isStudent && completion === 'view' && external && !done
  const pdf = item.type === 'file' && fileOpening(item).preview === 'pdf'
  const newTab = item.type === 'screen' || item.type === 'presentation' || pdf
  const href = item.type === 'screen' ? `${base}/screen` : base
  const meta =
    item.type === 'link'
      ? hostOf(item.url)
      : item.type === 'file'
        ? `${item.fileName ?? ''} · ${formatBytes(item.fileSize ?? 0)}`
        : ITEM_TYPE_LABELS[item.type]
  const body = (
    <>
      <ItemIcon type={item.type} />
      <span class="item-text">
        <span class="item-title">{item.title}</span>
        <span class="item-meta truncate">
          {/* 狭い幅で種類を出さないのは、1 行に収まらず、後ろに置いた期限のほうが切れて読めなくなるため */}
          <span class={period ? 'hide-sm' : undefined}>
            {meta}
            {period && ' · '}
          </span>
          {period && (
            <span class={cx('item-period', period.when === 'open' && period.soon && !done && 'is-soon')}>{periodText(period)}</span>
          )}
        </span>
        {restriction && !restriction.open && <RestrictionNote text={restriction.text} />}
        {note && <RestrictionNote text={note} />}
      </span>
      {item.hidden ? <HiddenChip /> : null}
      {manage && tracked && (
        <Chip icon="check" class="edit-only">
          {COMPLETION_LABELS[completion]}
        </Chip>
      )}
      {sharing && !locked && (
        <Chip tone="live" icon="monitor">
          配信中
        </Chip>
      )}
      {!locked &&
        (newTab || external ? (
          <Icon name="external" size={14} class="item-ext" />
        ) : (
          <Icon name="chevronRight" size={16} class="item-ext" />
        ))}
    </>
  )
  const inline = !locked && folder && folder.files.length > 0
  return (
    <li
      class={cx(
        'item-row',
        tracked && done && 'is-done',
        !!item.hidden && 'is-hidden edit-only',
        locked && 'is-locked',
        inline && 'has-folder-inline',
      )}
      data-item={item.id}
    >
      {manage && <ItemInsertButton modal={ADD_ITEM_MODAL} sectionId={item.sectionId} before={item.id} />}
      {locked ? (
        <span class="item-link">{body}</span>
      ) : (
        <a
          href={href}
          class="item-link"
          {...(newTab ? { target: '_blank', rel: 'noopener', 'data-no-prefetch': '' } : {})}
          {...(item.type === 'link' ? linkOpenAttrs(item.url, item.linkTarget, base) : {})}
          {...(opensToComplete ? { 'data-complete-on-open': `${base}/complete` } : {})}
        >
          {body}
        </a>
      )}
      {manage && (
        <div class="row-actions edit-only">
          <ItemGrip action={`${base}/place`} />
          <IconButton href={`${base}/edit`} icon="pencil" label="編集" />
          <RowMenu base={base} moveAction={`${base}/move`} hidden={!!item.hidden} confirm={`「${item.title}」を削除しますか？`} />
        </div>
      )}
      {isStudent && tracked && completion !== 'manual' && (
        <span
          class="check check-auto"
          role="img"
          aria-label={done ? '完了済み' : COMPLETION_LABELS[completion]}
          title={done ? '完了済み' : COMPLETION_LABELS[completion]}
          data-complete-check={item.id}
          data-done={done ? 'true' : 'false'}
        >
          <Hanamaru />
        </span>
      )}
      {isStudent && completion === 'manual' && (
        <form method="post" action={`${base}/complete`} class={manage ? 'view-only' : undefined} data-complete>
          <button
            type="submit"
            class="check"
            aria-pressed={done ? 'true' : 'false'}
            aria-label={done ? '未完了に戻す' : '完了にする'}
            title={done ? '完了済み' : '完了にする'}
            disabled={locked}
          >
            <Hanamaru />
          </button>
        </form>
      )}
      {inline && <FolderInline base={folderBase(courseId, item.id)} view={folder} />}
    </li>
  )
}

const HiddenChip = () => <Chip icon="eyeSlash">学生に非表示</Chip>

const RowMenu = ({ base, moveAction, hidden, confirm }: { base: string; moveAction: string; hidden: boolean; confirm: string }) => (
  <Popover class="row-menu" panelClass="row-menu-panel" trigger={<IconButton as="summary" icon="ellipsis" label="その他の操作" />}>
    <form method="post" action={moveAction}>
      <input type="hidden" name="dir" value="up" />
      <MenuItem type="submit" icon="arrowUp">
        上へ移動
      </MenuItem>
    </form>
    <form method="post" action={moveAction}>
      <input type="hidden" name="dir" value="down" />
      <MenuItem type="submit" icon="arrowDown">
        下へ移動
      </MenuItem>
    </form>
    <div class="menu-sep" role="separator" />
    <form method="post" action={`${base}/visibility`}>
      <input type="hidden" name="hidden" value={hidden ? '0' : '1'} />
      <MenuItem type="submit" icon={hidden ? 'eye' : 'eyeSlash'}>
        {hidden ? '学生に表示する' : '学生に非表示にする'}
      </MenuItem>
    </form>
    <MenuItem href={`${base}/restriction`} icon="lock">
      アクセス制限
    </MenuItem>
    <div class="menu-sep" role="separator" />
    <form method="post" action={`${base}/delete`} data-confirm={confirm} data-confirm-ok="削除する">
      <MenuItem type="submit" icon="trash" class="is-danger">
        削除
      </MenuItem>
    </form>
  </Popover>
)

const ADD_ITEM_MODAL = 'add-item'

const ITEM_TYPE_DESCRIPTIONS: Record<ItemType, string> = {
  page: '本文を書いて載せる',
  link: '外部のサイトを紹介する',
  file: 'PDF や画像などを配る',
  folder: 'いくつものファイルを、フォルダーにまとめて配る',
  presentation: 'PowerPoint で映したところまでを学生に見せる',
  screen: '授業中に画面を配信する',
  code: 'コードを書いて提出する',
  quiz: 'コードを読んで答える問題で理解を確かめる',
  collab: '文書・表計算・スライド・キャンバスを、みんなで同時に編集する',
  bundle: 'プログラムのファイルを VS Code で開けるように配る',
  agent: 'VS Code で AI にコードを書いてもらう',
  publication: '学生がファイルを上げて、クラスのみんなに見せる',
  survey: '問いに答えてもらい、意見や感想を集める',
}

const AddItemButton = ({ sectionId }: { sectionId: number }) => (
  <button type="button" class="add-item edit-only" popovertarget={ADD_ITEM_MODAL} data-add-item-section={sectionId}>
    <Icon name="plus" size={16} /> アイテムを追加
  </button>
)

const KindOptionBody = ({ type }: { type: ItemType }) => (
  <>
    <ItemIcon type={type} />
    <span class="kind-option-text">
      <span class="strong">{ITEM_TYPE_LABELS[type]}</span>
      <span class="muted small">{ITEM_TYPE_DESCRIPTIONS[type]}</span>
    </span>
  </>
)

// 種類の選択と設定を別のフォームにしないのは、設定まで進んでから種類を選び直しても入力した値を残すため
const AddItemModal = ({
  courseId,
  sections,
  tracking,
  codeLanguages,
}: {
  courseId: number
  sections: Section[]
  tracking: boolean
  codeLanguages: readonly CodeLanguage[]
}) => (
  <Modal id={ADD_ITEM_MODAL} heading="アイテムを追加" description="種類を選んでから、最初の設定をします。内容はあとから編集できます。">
    <form
      method="post"
      action={`/courses/${courseId}/items`}
      enctype="multipart/form-data"
      class="item-form item-steps"
      data-loading-form
      data-item-steps
      data-step="kind"
      data-kind="page"
      {...validateWith('item')}
    >
      <input type="hidden" name="type" value="page" />
      <input type="hidden" name="before" value="" />
      <input type="hidden" name="before_section" value="" />
      <div class="item-step kind-picker" role="group" aria-label="種類">
        {ITEM_TYPES.map((t) => (
          <button type="button" class="kind-option" data-pick-kind={t}>
            <KindOptionBody type={t} />
            <Icon name="chevronRight" size={16} />
          </button>
        ))}
      </div>
      <div class="item-step kind-settings stack">
        <div class="kind-summary">
          {ITEM_TYPES.map((t) => (
            <span class="kind-summary-body" data-kind-summary={t}>
              <KindOptionBody type={t} />
            </span>
          ))}
          <Button size="sm" variant="ghost" icon="chevronLeft" data-kind-back>
            種類を変える
          </Button>
        </div>
        <TextField label="タイトル" name="title" id="new-item-title" placeholder="例：第1回 講義資料" />
        <TextField label="URL" name="url" id="new-item-url" type="url" placeholder="https://" fieldClass="when-link" />
        <LinkTargetField id="new-item-link-target" fieldClass="when-link" />
        <FileField
          label="ファイル"
          name="file"
          id="new-item-file"
          hint="最大 30MB。PDF・画像はブラウザでプレビューできます。"
          fieldClass="when-file"
        />
        <FileOpenField id="new-item-file-open" fieldClass="when-file" />
        {codeLanguages.length > 1 ? (
          <SelectField
            label="言語"
            name="language"
            id="new-item-language"
            options={codeLanguages.map((l) => ({ value: l, label: CODE_LANGUAGE_LABELS[l] }))}
            hint="あとから変えられません。"
            fieldClass="when-code"
          />
        ) : (
          <input type="hidden" name="language" value={codeLanguages[0]} />
        )}
        <p class="when-code muted small">問題文・最初のコード・採点基準は、追加したあとの編集画面で設定します。</p>
        <p class="when-quiz muted small">問題は、追加したあとの編集画面で作ります。</p>
        <p class="when-survey muted small">問いと、匿名にするかなどの設定は、追加したあとの編集画面で決めます。</p>
        <CollabPickFields fieldClass="when-collab" />
        <p class="when-bundle muted small">配るファイルは、追加したあとの編集画面でアップロードします。</p>
        <p class="when-presentation muted small">
          PDF は、追加したあとのアイテムの画面の「PowerPoint と同期」から、VS Code の拡張機能でアップロードします。
        </p>
        <p class="when-publication muted small">公開の方法（教師の承認）と提出の期間は、追加したあとの編集画面で設定します。</p>
        <p class="when-folder muted small">ファイルは、追加したあとの編集画面で、フォルダーごとアップロードできます。</p>
        <p class="when-agent muted small">
          使える期間と上限は、追加したあとの編集画面で設定します。学生が使えるようになるのは、API キーを入れてからです。
        </p>
        <MarkdownEditor
          label={
            <>
              <span class="when-page-inline">本文（任意）</span>
              <span class="when-other-inline">説明（任意）</span>
            </>
          }
          name="body"
          id="new-item-body"
          rows={4}
          placeholder="あとから編集画面でも書けます"
          fieldClass="unless-code"
        />
        <div class="grid-2">
          <SelectField label="セクション" name="section_id" id="new-item-section" options={sectionOptions(sections)} />
          <fieldset class="field">
            <legend>学生への表示</legend>
            <SegmentedControl
              name="hidden"
              label="学生への表示"
              options={[
                { value: '0', label: '表示', icon: 'eye' },
                { value: '1', label: '非表示', icon: 'eyeSlash' },
              ]}
            />
          </fieldset>
        </div>
        {tracking && <CompletionField id="new-item-completion" />}
        <div class="form-actions">
          <Button type="submit" name="after" value="view" class="unless-edit-next">
            追加して表示
          </Button>
          <Button type="submit" variant="primary">
            追加
          </Button>
        </div>
      </div>
    </form>
  </Modal>
)

const ADD_SECTION_MODAL = 'add-section'

const AddSectionModal = ({ courseId, sections }: { courseId: number; sections: Section[] }) => (
  <Modal id={ADD_SECTION_MODAL} heading="セクションを追加" description="セクションの中に入れると、サブセクションになります。">
    <form
      method="post"
      action={`/courses/${courseId}/sections`}
      class="stack"
      data-loading-form
      data-add-section
      {...validateWith('section')}
    >
      <TextField label="セクション名" name="title" id="new-section-title" placeholder="例：第2週 データの扱い方" autofocus />
      {sections.some((s) => !s.parentId) && (
        <SelectField
          label="追加する場所"
          name="parent_id"
          id="new-section-parent"
          options={[
            { value: '', label: 'コースの最後' },
            ...sections.filter((s) => !s.parentId).map((s) => ({ value: String(s.id), label: `「${s.title}」の中（サブセクション）` })),
          ]}
        />
      )}
      <div class="form-actions">
        <Button variant="ghost" popovertarget={ADD_SECTION_MODAL} popovertargetaction="hide">
          キャンセル
        </Button>
        <Button type="submit" variant="primary">
          追加
        </Button>
      </div>
    </form>
  </Modal>
)

const SectionEditBar = ({ courseId, section }: { courseId: number; section: Section }) => {
  const base = `/courses/${courseId}/sections/${section.id}`
  const sub = !!section.parentId
  return (
    <div class="row-actions edit-only">
      {sub && <ItemGrip action={`${base}/place`} />}
      <Popover trigger={<IconButton as="summary" icon="pencil" label={sub ? 'サブセクションを編集' : 'セクションを編集'} title="編集" />}>
        <form method="post" action={base} class="stack" {...validateWith('section')}>
          <TextField label={sub ? 'サブセクション名' : 'セクション名'} name="title" id={`st-${section.id}`} value={section.title} />
          <TextAreaField label="説明" name="summary" id={`ss-${section.id}`} value={section.summary ?? undefined} rows={3} />
          <div class="form-actions">
            <Button type="submit" variant="primary" size="sm">
              保存
            </Button>
          </div>
        </form>
      </Popover>
      <RowMenu
        base={base}
        moveAction={`${base}/move`}
        hidden={!!section.hidden}
        confirm={`${sub ? 'サブセクション' : 'セクション'}「${section.title}」と中のアイテムをすべて削除しますか？`}
      />
    </div>
  )
}

type ItemRowContext = {
  courseId: number
  courseUrl: string
  done: Set<number>
  sharing: Set<number>
  tracking: boolean
  isStudent: boolean
  manage: boolean
  availability: CourseAvailability
  folders: Map<number, FolderView>
  periods: Map<number, ItemPeriod>
  now: number
}

const ItemRows = ({ list, ctx }: { list: ItemLite[]; ctx: ItemRowContext }) => (
  <>
    {list.map((it) => (
      <ItemRow
        item={it}
        courseId={ctx.courseId}
        courseUrl={ctx.courseUrl}
        done={ctx.done.has(it.id)}
        sharing={ctx.sharing.has(it.id)}
        completion={ctx.tracking ? it.completion : null}
        isStudent={ctx.isStudent}
        manage={ctx.manage}
        restriction={ctx.availability.items.get(it.id)}
        note={ctx.availability.notes.get(`item:${it.id}`)}
        folder={ctx.folders.get(it.id)}
        period={periodState(ctx.periods.get(it.id), ctx.now)}
      />
    ))}
  </>
)

const SubsectionRow = ({ section, list, ctx }: { section: Section; list: ItemLite[]; ctx: ItemRowContext }) => {
  const restriction = ctx.availability.sections.get(section.id)
  const locked = restriction?.open === false
  const note = ctx.availability.notes.get(`section:${section.id}`)
  const shown = list.filter((it) => !it.hidden).length
  return (
    <li
      class={cx('item-subsection', !!section.hidden && 'is-hidden edit-only', locked && 'is-locked')}
      id={`section-${section.id}`}
      data-item-drop={ctx.manage ? section.id : undefined}
      data-subsection={section.id}
    >
      <div class="item-row subsection-head">
        {ctx.manage && <ItemInsertButton modal={ADD_ITEM_MODAL} sectionId={section.parentId ?? section.id} beforeSection={section.id} />}
        <span class="item-link">
          <span class="item-icon kind-subsection">
            <Icon name={locked ? 'lock' : 'folder'} size={16} />
          </span>
          <span class="item-text">
            <span class="item-title">{section.title}</span>
            <span class="item-meta truncate">{locked ? 'まだ開けません' : `${shown} アイテム`}</span>
            {restriction && locked && <RestrictionNote text={restriction.text} />}
            {note && <RestrictionNote text={note} />}
          </span>
          {section.hidden ? <HiddenChip /> : null}
        </span>
        {ctx.manage && <SectionEditBar courseId={ctx.courseId} section={section} />}
      </div>
      {section.summary && !locked && <p class="subsection-summary">{section.summary}</p>}
      {list.length > 0 && (
        <ul class="items subsection-items">
          <ItemRows list={list} ctx={ctx} />
        </ul>
      )}
      {ctx.manage && <AddItemButton sectionId={section.id} />}
    </li>
  )
}

type SectionLink = {
  id: number
  title: string
  label: string
  name: string
  num: Child
  date?: string
  when?: LessonWhen
  complete: boolean
}

// セクションが少ないコースで出さないのは、1 画面に収まる数なら目次がなくても見渡せ、狭い画面では帯のぶんだけ教材が下がるため
const SECTION_NAV_MIN = 4

// リンクにも data-lesson-jump を付けるのは、右下のボタンと同じように、閉じているセクションを開いてから移動するため
// 完了の印を完了したセクションにだけ描かないのは、コースのページで完了を切り替えたときに、client.ts が is-complete を付け替えるだけで印を出せるようにするため
// 目盛りをリンクにしないのは、開いた一覧が目盛りの上に重なって押せず、キーボードと読み上げでは同じ行き先が 2 回ずつ並ぶため
const SectionNav = ({ links }: { links: SectionLink[] }) => (
  <div class="section-nav-slot">
    <div class="section-nav-dock">
      <div class="section-nav-ticks" aria-hidden="true">
        {links.map((l) => (
          <span class={cx('section-nav-tick', l.when && `is-${l.when}`, l.complete && 'is-complete')} data-toc-tick={`#section-${l.id}`} />
        ))}
      </div>
      <nav class="section-nav" aria-label="セクションの目次" data-toc>
        {links.map((l) => (
          <a
            href={`#section-${l.id}`}
            class={cx('section-nav-link', l.when && `is-${l.when}`, l.complete && 'is-complete')}
            data-lesson-jump={l.id}
            title={l.title}
          >
            <span class="section-nav-num" aria-hidden="true">
              <span class="section-nav-order">{l.num}</span>
              <Icon name="check" size={12} />
            </span>
            <span class="section-nav-short truncate">{l.label}</span>
            <span class="section-nav-name">{l.name}</span>
            <span class="section-nav-done sr-only">完了</span>
            {l.when === 'today' ? <span class="section-nav-when">今日</span> : l.date && <span class="section-nav-date">{l.date}</span>}
          </a>
        ))}
      </nav>
    </div>
  </div>
)

export const CoursePage = ({
  access,
  sectionList,
  itemList,
  done,
  sharing,
  revision,
  codeLanguages,
  availability,
  folders,
  periods,
  now,
}: {
  access: CourseAccess
  sectionList: Section[]
  itemList: ItemLite[]
  done: Set<number>
  /** 画面共有を配信中のアイテムの ID */
  sharing: Set<number>
  revision: string
  /** コードのアイテムで選べる言語 */
  codeLanguages: readonly CodeLanguage[]
  availability: CourseAvailability
  /** コースのページに中身を並べるフォルダー */
  folders: Map<number, FolderView>
  /** 期間のあるアイテムの、始まりと終わり */
  periods: Map<number, ItemPeriod>
  /** 今の時刻（UNIX 秒） */
  now: number
}) => {
  const id = access.course.id
  const manage = access.canManage
  const isStudent = access.role === 'student'

  const tree = sectionTree(sectionList, itemList)
  const topSections = tree.map((t) => t.section)
  const visibleSections = topSections.filter((s) => !s.hidden)
  // 学生にも同じ番号で見えるよう、表示しているセクションだけで数える
  const sectionNumber = new Map(visibleSections.map((s, i) => [s.id, String(i + 1).padStart(2, '0')]))
  const lessons = findLessons(visibleSections.filter((s) => !availability.sections.get(s.id)?.hidden))
  const tracking = !!access.course.completionEnabled
  const isTracked = (it: ItemLite) => tracking && it.completion !== 'none'
  const visibleTree = tree
    .filter((t) => !t.section.hidden)
    .map((t) => ({ ...t, entries: t.entries.filter((e) => e.kind === 'item' || !e.section.hidden) }))
  const visibleItems = treeItems(visibleTree).filter((it) => !it.hidden)
  const trackedItems = visibleItems.filter(isTracked)
  const openable = (it: ItemLite) => availability.items.get(it.id)?.open !== false
  const ordered = visibleItems.filter(openable)
  const ctx: ItemRowContext = {
    courseId: id,
    courseUrl: coursePath(access.course),
    done,
    sharing,
    tracking,
    isStudent,
    manage,
    availability,
    folders,
    periods,
    now,
  }
  // 開けないサブセクションの中身を出さないのは、セクションと同じく、条件を満たすまでは名前と条件だけを見せるため
  const listedEntries = (entries: TreeEntry<Section, ItemLite>[]) =>
    entries.flatMap((e): TreeEntry<Section, ItemLite>[] => {
      if (e.kind === 'item') return availability.items.get(e.item.id)?.hidden ? [] : [e]
      const restriction = availability.sections.get(e.section.id)
      if (restriction?.hidden) return []
      const items = restriction?.open === false ? [] : e.items.filter((it) => !availability.items.get(it.id)?.hidden)
      return [{ ...e, items }]
    })
  const doneCount = trackedItems.filter((it) => done.has(it.id)).length
  const older = olderLessonIds(visibleSections)
  const cards = tree.flatMap(({ section: s, entries }) => {
    const restriction = availability.sections.get(s.id)
    if (restriction?.hidden) return []
    const locked = restriction?.open === false
    // 開けないセクションの中身を出さないのは、Moodle と同じく、条件を満たすまではセクションの名前と条件だけを見せるため
    const listed = locked ? [] : listedEntries(entries)
    const list = entryItems(listed)
    const hiddenSubsections = new Set(listed.flatMap((e) => (e.kind === 'section' && e.section.hidden ? [e.section.id] : [])))
    const shown = list.filter((it) => !it.hidden && !hiddenSubsections.has(it.sectionId))
    const shownTracked = shown.filter(isTracked)
    const sectionDone = shownTracked.filter((it) => done.has(it.id)).length
    const unfinished = isStudent && sectionDone < shownTracked.length
    return [
      {
        section: s,
        restriction,
        locked,
        listed,
        shown,
        hiddenCount: list.length - shown.length,
        shownTracked,
        sectionDone,
        complete: isStudent && shownTracked.length > 0 && !unfinished,
        when: lessonWhen(lessons, s.id),
        // やり残しのある回を閉じないのは、閉じた中に未完了のアイテムがあると、残っていることに気づけないため
        closed: older.has(s.id) && !unfinished,
        own: titleNumber(s.title),
      },
    ]
  })
  // 並びの順の番号をいつも出さないのは、タイトルが「第9回」なのに丸の番号が「10」になるように、2 つの番号が食い違って見えるため
  // 1 つでも番号があれば切り替える、にしないのは、番号のないセクションが大半のコースで、丸がほとんど印だけになるため
  const numbered = visibleSections.filter((s) => titleNumber(s.title)).length * 2 >= Math.max(visibleSections.length, 1)
  const numberOf = (s: Section, own: TitleNumber | null) => {
    const order = sectionNumber.get(s.id)
    if (!order) return <Icon name="eyeSlash" size={14} />
    if (!numbered) return order
    return own ? own.num.padStart(2, '0') : <Icon name="layers" size={14} />
  }
  const navLinks: SectionLink[] = cards
    .filter((card) => !card.section.hidden)
    .map((card) => {
      const dated = titleDate(card.section.title)
      const undated = dated?.rest ?? card.section.title
      return {
        id: card.section.id,
        title: card.section.title,
        label: card.own?.label ?? card.section.title,
        // 丸が並びの順の番号のときにタイトルの番号を除かないのは、「第9回」が目次のどこにも出なくなるため
        name: numbered && card.own ? titleWithoutNumber(undated) : undated,
        num: numberOf(card.section, card.own),
        date: dated?.date,
        when: card.when,
        complete: card.complete,
      }
    })
  const todayItems = cards.find((card) => card.when === 'today')?.shown.filter(openable) ?? []
  // 今日の回を先にするのは、順番で最初の未完了だけを見ると、前の回の任意の課題を飛ばした人が、いつまでもその回へ連れていかれるため
  const todayNext = todayItems.find((it) => isTracked(it) && !done.has(it.id)) ?? (todayItems.some(isTracked) ? undefined : todayItems[0])
  const nextItem =
    todayNext ?? ordered.find((it) => isTracked(it) && !done.has(it.id)) ?? (trackedItems.length === 0 ? ordered[0] : undefined)

  return (
    <AppShell editable={manage} tone={access.course.color}>
      <Styles use={['/src/features/courses/courses.css']} />
      <CourseHeader
        access={access}
        tab="content"
        progress={isStudent ? { done: doneCount, total: trackedItems.length } : undefined}
        actions={
          isStudent &&
          nextItem && (
            <div class="course-next">
              <Button href={`${coursePath(access.course)}/items/${nextItem.id}`} variant="primary" iconEnd="chevronRight">
                {todayNext ? '今日の回へ' : nextActionLabel(doneCount)}
              </Button>
              <span class="course-next-meta muted small truncate">次: {nextItem.title}</span>
            </div>
          )
        }
        tabActions={
          manage && (
            <>
              {/* アバターのメニューの中だけにしないのは、教材のタブを開いても、編集できることが画面から分からないため */}
              <Button icon="pencil" class="view-only" role="switch" aria-checked="false" data-edit-mode-toggle>
                編集する
              </Button>
              <Button variant="primary" icon="plus" class="edit-only" popovertarget={ADD_SECTION_MODAL}>
                セクションを追加
              </Button>
            </>
          )
        }
      />
      <TabPanel>
        {visibleSections.length === 0 && (
          <div class="view-only">
            {manage ? (
              <EmptyState
                icon="layers"
                title={sectionList.length > 0 ? '学生に表示している教材はありません' : 'まだ教材がありません'}
                text={
                  sectionList.length > 0
                    ? 'すべてのセクションが非表示です。編集モードで表示を切り替えられます。'
                    : '編集モードにして、最初のセクションを追加しましょう。'
                }
                action={
                  <Button variant="primary" icon="pencil" role="switch" aria-checked="false" data-edit-mode-toggle>
                    編集を始める
                  </Button>
                }
              />
            ) : (
              <EmptyState icon="layers" title="まだ教材がありません" text="教師が教材を追加するとここに表示されます。" />
            )}
          </div>
        )}
        {manage && sectionList.length === 0 && (
          <div class="edit-only">
            <EmptyState
              icon="layers"
              title="最初のセクションを追加しましょう"
              text="セクションは「第1回」「第2週」のような教材のまとまりです。"
              action={
                <Button variant="primary" icon="plus" popovertarget={ADD_SECTION_MODAL}>
                  セクションを追加
                </Button>
              }
            />
          </div>
        )}
        <div class="sections-layout">
          {navLinks.length >= SECTION_NAV_MIN && <SectionNav links={navLinks} />}
          {sectionList.length > 0 && (
            <div class="sections">
              {cards.map(
                ({
                  section: s,
                  restriction,
                  locked,
                  listed,
                  shown,
                  hiddenCount,
                  shownTracked,
                  sectionDone,
                  complete,
                  when,
                  closed,
                  own,
                }) => {
                  const note = availability.notes.get(`section:${s.id}`)
                  const empty = !manage && !locked && shown.length === 0
                  const emptyView = manage && shown.length === 0
                  return (
                    <details
                      class={cx(
                        'section-card',
                        !!s.hidden && 'is-hidden edit-only',
                        empty && 'is-empty',
                        emptyView && 'is-empty-view',
                        when && `is-${when}`,
                        complete && 'is-complete',
                      )}
                      id={`section-${s.id}`}
                      data-item-drop={manage ? s.id : undefined}
                      data-default-closed={closed || undefined}
                      open={!closed}
                    >
                      <summary class="section-head">
                        <span class="section-num">{numberOf(s, own)}</span>
                        <span class="section-title-wrap">
                          <h2 class="section-title">{s.title}</h2>
                          {!empty && !locked && (
                            <span class="muted small">
                              {emptyView && <span class="view-only">{hiddenCount > 0 ? `非表示 ${hiddenCount}` : 'アイテムなし'}</span>}
                              <span class={emptyView ? 'edit-only' : undefined}>{`${shown.length} アイテム`}</span>
                              {isStudent && shownTracked.length > 0 && (
                                <>
                                  {' · '}
                                  <span data-section-done>{sectionDone}</span>
                                  {` / ${shownTracked.length} 完了`}
                                </>
                              )}
                              {hiddenCount > 0 && <span class="edit-only">{` · 非表示 ${hiddenCount}`}</span>}
                            </span>
                          )}
                        </span>
                        {when && <LessonBadge when={when} />}
                        {empty && <Chip>準備中</Chip>}
                        {s.hidden ? <HiddenChip /> : null}
                        {locked && <Chip icon="lock">まだ開けません</Chip>}
                        {isStudent && shownTracked.length > 0 && <Stamp class="section-complete">できた！</Stamp>}
                        <Icon name="chevronDown" class="section-caret" />
                      </summary>
                      {manage && <SectionEditBar courseId={id} section={s} />}
                      {s.summary && <p class="section-summary">{s.summary}</p>}
                      {restriction && locked && <RestrictionNote text={restriction.text} />}
                      {note && <RestrictionNote text={note} />}
                      {listed.length > 0 && (
                        <ul class="items">
                          {listed.map((e) =>
                            e.kind === 'item' ? (
                              <ItemRows list={[e.item]} ctx={ctx} />
                            ) : (
                              <SubsectionRow section={e.section} list={e.items} ctx={ctx} />
                            ),
                          )}
                        </ul>
                      )}
                      {manage && (
                        <div class="section-adds edit-only">
                          <AddItemButton sectionId={s.id} />
                          <button type="button" class="add-item" popovertarget={ADD_SECTION_MODAL} data-add-section-parent={s.id}>
                            <Icon name="folder" size={16} /> サブセクションを追加
                          </button>
                        </div>
                      )}
                    </details>
                  )
                },
              )}
            </div>
          )}
          {manage && sectionList.length > 0 && <AddSectionButton modal={ADD_SECTION_MODAL} />}
        </div>

        {manage && <AddSectionModal courseId={id} sections={sectionList} />}
        {manage && sectionList.length > 0 && (
          <AddItemModal courseId={id} sections={sectionList} tracking={tracking} codeLanguages={codeLanguages} />
        )}
      </TabPanel>
      <CourseLiveSync courseId={id} revision={revision} />
      <WalkingMascot />
      <LessonJump lessons={lessons} />
    </AppShell>
  )
}

// ---------------------------------------------------------------- 設定

const COURSE_IMAGE_FIELDS: Record<CourseImageKind, { heading: string; description: string; hint: string; aspect: string; width?: number }> =
  {
    icon: {
      heading: 'コースアイコン',
      description: 'コース名の横と、左のメニューに表示されます。未設定のときはコースコード（なければコース名）の頭文字を表示します。',
      hint: '正方形の画像が向いています（推奨 256×256px 以上）。',
      aspect: '1 / 1',
      width: 120,
    },
    hero: {
      heading: 'ヒーロー画像',
      description: 'コースページの上部と、コース一覧のカードに表示されます。',
      hint: '横長の画像が向いています（推奨 1600×400px）。表示する場所に合わせて端が切り取られるので、大事な部分は中央に置いてください。',
      aspect: '5 / 1',
    },
  }

const CourseImageCard = ({ courseId, kind, imageKey }: { courseId: number; kind: CourseImageKind; imageKey: string | null }) => {
  const f = COURSE_IMAGE_FIELDS[kind]
  const action = `/courses/${courseId}/${kind}`
  return (
    <>
      <Card id={`settings-${kind}`} heading={f.heading} description={f.description}>
        <form method="post" action={action} enctype="multipart/form-data" class="stack" data-loading-form {...validateWith('image')}>
          <ImageField
            label="画像ファイル"
            name="image"
            id={`f-${kind}-image`}
            src={courseImageUrl(courseId, kind, imageKey)}
            aspect={f.aspect}
            width={f.width}
            hint={`${f.hint}PNG・JPEG・WebP・GIF、最大 ${formatBytes(MAX_IMAGE_SIZE)}。`}
          />
          <div class="form-actions">
            {imageKey && (
              <Button type="submit" form={`${kind}-delete`} variant="ghost" icon="trash" class="image-delete">
                画像を削除
              </Button>
            )}
            <Button type="submit" icon="check" class="image-save">
              この画像を保存
            </Button>
          </div>
        </form>
      </Card>
      {imageKey && (
        <form
          id={`${kind}-delete`}
          method="post"
          action={`${action}/delete`}
          data-confirm={`${f.heading}を削除しますか？`}
          data-confirm-ok="削除する"
          hidden
        />
      )}
    </>
  )
}

const SETTINGS_SECTIONS: { id: string; label: string; icon: IconName; danger?: boolean }[] = [
  { id: 'settings-basic', label: '基本情報', icon: 'pencil' },
  { id: 'settings-icon', label: 'コースアイコン', icon: 'photo' },
  { id: 'settings-hero', label: 'ヒーロー画像', icon: 'photo' },
  { id: 'settings-danger', label: '危険な操作', icon: 'alert', danger: true },
]

export const SettingsPage = ({ access, values, errors }: { access: CourseAccess; values: CourseFormValues; errors?: CourseFormErrors }) => {
  const id = access.course.id
  return (
    <AppShell tone={access.course.color}>
      <Styles use={['/src/features/courses/courses.css']} />
      <CourseHeader access={access} tab="settings" />
      <TabPanel>
        <div class="settings-layout">
          <nav class="settings-toc" aria-label="設定の目次" data-toc>
            <span class="settings-toc-title">設定の項目</span>
            {SETTINGS_SECTIONS.map((s) => (
              <a href={`#${s.id}`} class={s.danger ? 'is-danger' : undefined}>
                <Icon name={s.icon} size={16} />
                {s.label}
              </a>
            ))}
          </nav>
          <div class="stack-lg">
            <CourseForm
              id="settings-basic"
              heading="基本情報"
              description="一覧やコースページに表示される名前・説明・カラーと、完了ステータスの設定です。"
              action={`/courses/${id}/settings`}
              values={values}
              errors={errors}
              submitLabel="変更を保存"
              cancelHref={coursePath(access.course)}
            />

            <CourseImageCard courseId={id} kind="icon" imageKey={access.course.iconImage} />
            <CourseImageCard courseId={id} kind="hero" imageKey={access.course.heroImage} />

            <Card id="settings-danger" tone="danger" heading="危険な操作" description="これらの操作は取り消せません。">
              {access.role && (
                <DangerRow heading="コースから退出" description="自分の登録と進捗を削除します。">
                  <form
                    method="post"
                    action={`/courses/${id}/leave`}
                    data-confirm="このコースから退出しますか？"
                    data-confirm-ok="退出する"
                  >
                    <Button type="submit" variant="danger-outline">
                      退出
                    </Button>
                  </form>
                </DangerRow>
              )}
              <DangerRow heading="コースを削除" description="セクション・教材・ファイル・参加者の登録がすべて削除されます。">
                <form
                  method="post"
                  action={`/courses/${id}/delete`}
                  data-confirm={`「${access.course.title}」を完全に削除しますか？`}
                  data-confirm-ok="完全に削除する"
                >
                  <Button type="submit" variant="danger">
                    コースを削除
                  </Button>
                </form>
              </DangerRow>
            </Card>
          </div>
        </div>
      </TabPanel>
    </AppShell>
  )
}
