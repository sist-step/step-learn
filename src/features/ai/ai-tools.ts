import { and, asc, desc, eq, isNull, or } from 'drizzle-orm'
import * as z from 'zod/mini'
import {
  NOT_FOUND,
  STALE,
  changed,
  constraintLines,
  constraintsSchema,
  defineConfirmTool,
  defineTool,
  describedString,
  failure,
  fileChange,
  fileId,
  id,
  inCourse,
  inItem,
  narrowTool,
  reorderProposal,
  sameMembers,
  sameSnapshot,
  success,
  toConstraints,
  UPLOAD_NOT_FOUND,
  type AiAgentTool,
  type AiFileReader,
  type AiToolContext,
} from './ai-tool-kit'
import { adoptUpload, findUpload, type AiUpload } from './ai-uploads'
import {
  CODE_FILES,
  CODE_LANGUAGES,
  CODE_LANGUAGE_LABELS,
  MAX_CODE_LENGTH,
  MAX_STDIN_LENGTH,
  filesFor,
  isFinalized,
  type CodeFiles,
} from '../code/code'
import { unixToDateInput } from '../../lib/course-period'
import { courseSections, getCourseAccessFor, nextPosition, reorderRows, sectionEntries, touchCourse } from '../../lib/courses'
import { contains, db } from '../../lib/db'
import { insertItem, itemFileColumns } from '../../lib/item-kinds'
import { fileOpenError, isHttpUrl } from '../../lib/forms'
import { getQuizSettings } from '../quiz/quiz-items'
import { getSurveySettings } from '../survey/survey-items'
import { getPublicationSettings } from '../publication/publication-items'
import { getFolderSettings, listFolderFiles } from '../folder/folder-items'
import { availableCodeLanguages } from '../code/sandbox'
import { bundleFiles, codeItems, courses, enrollments, items, sections } from '../../lib/schema'
import { sectionTree } from '../../lib/section-tree'
import { deleteKeys, inBackground, storage } from '../../lib/storage'
import { FILE_OPEN_LABELS, FILE_OPENS, ITEM_TYPE_LABELS, LINK_TARGET_LABELS, LINK_TARGETS, type Item, type User } from '../../lib/types'

const MAX_LISTED_COURSES = 100
// 本文を丸ごと渡さないのは、長いページを読むたびに、その会話の以後のすべての要求にその長さの料金がかかるため
const MAX_BODY_LENGTH = 20_000
const MAX_LISTED_FILES = 200

const period = (c: { startAt: number | null; endAt: number | null }) => ({
  start: unixToDateInput(c.startAt) || null,
  end: unixToDateInput(c.endAt) || null,
})

async function manageable(user: User, courseId: number) {
  const access = await getCourseAccessFor(user, courseId)
  return access?.canManage ? access : null
}

async function sectionOf(user: User, sectionId: number) {
  const section = db.select().from(sections).where(eq(sections.id, sectionId)).get()
  const access = section && (await manageable(user, section.courseId))
  return section && access ? { section, access } : null
}

async function itemOf(user: User, itemId: number) {
  const item = db.select().from(items).where(eq(items.id, itemId)).get()
  const access = item && (await manageable(user, item.courseId))
  return item && access ? { item, access } : null
}

const sectionTitle = (sectionId: number) =>
  db.select({ title: sections.title }).from(sections).where(eq(sections.id, sectionId)).get()?.title ?? ''

const shown = (hidden: number) => (hidden ? '学生に非表示' : '学生に表示')

// ---------------------------------------------------------------- 読む

const listCourses = defineTool(
  'list_courses',
  '利用者が管理しているコース（教師として登録しているコース。管理者はすべてのコース）の一覧を返す。',
  z.object({ query: z.optional(z.string().check(z.describe('コース名かコースコードの一部。省略するとすべて'))) }),
  (c, { query }) => {
    const user = c.var.user!
    const q = query?.trim()
    const search = q ? or(contains(courses.title, q), contains(courses.code, q)) : undefined
    const columns = {
      id: courses.id,
      title: courses.title,
      code: courses.code,
      visible: courses.visible,
      startAt: courses.startAt,
      endAt: courses.endAt,
    }
    const rows =
      user.role === 'admin'
        ? db.select(columns).from(courses).where(search).orderBy(desc(courses.id)).limit(MAX_LISTED_COURSES).all()
        : db
            .select(columns)
            .from(courses)
            .innerJoin(
              enrollments,
              and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, user.id), eq(enrollments.role, 'teacher')),
            )
            .where(search)
            .orderBy(desc(courses.id))
            .limit(MAX_LISTED_COURSES)
            .all()
    const list = rows.map(({ startAt, endAt, visible, ...c }) => ({ ...c, visible: visible === 1, period: period({ startAt, endAt }) }))
    return success({ courses: list, truncated: list.length === MAX_LISTED_COURSES }, 'コースの一覧を確認しました')
  },
)

const outline = (courseId: number) => {
  const sectionRows = db
    .select({
      id: sections.id,
      parentId: sections.parentId,
      position: sections.position,
      title: sections.title,
      summary: sections.summary,
      hidden: sections.hidden,
    })
    .from(sections)
    .where(eq(sections.courseId, courseId))
    .orderBy(asc(sections.position), asc(sections.id))
    .all()
  const itemRows = db
    .select({
      id: items.id,
      sectionId: items.sectionId,
      position: items.position,
      type: items.type,
      title: items.title,
      hidden: items.hidden,
    })
    .from(items)
    .where(eq(items.courseId, courseId))
    .orderBy(asc(items.position), asc(items.id))
    .all()
  const itemOutline = (i: (typeof itemRows)[number]) => ({
    id: i.id,
    type: i.type,
    type_label: ITEM_TYPE_LABELS[i.type],
    title: i.title,
    hidden: i.hidden === 1,
  })
  return sectionTree(sectionRows, itemRows).map(({ section: s, entries }) => ({
    id: s.id,
    title: s.title,
    summary: s.summary,
    hidden: s.hidden === 1,
    items: entries.map((e) =>
      e.kind === 'item'
        ? itemOutline(e.item)
        : {
            id: e.section.id,
            type: 'subsection',
            type_label: 'サブセクション',
            title: e.section.title,
            summary: e.section.summary,
            hidden: e.section.hidden === 1,
            items: e.items.map(itemOutline),
          },
    ),
  }))
}

const getCourse = defineTool(
  'get_course',
  'コースの設定と、セクションごとのアイテムの一覧（ID・種類・タイトル・表示/非表示）を並び順で返す。type が subsection のものはサブセクションで、中のアイテムを items に持ち、その ID はセクションの ID として使える。アイテムの中身は get_item で読む。',
  z.object({ course_id: id('コースの ID') }),
  async (c, { course_id }) => {
    const access = await manageable(c.var.user!, course_id)
    if (!access) return failure(NOT_FOUND, 'コースを開けませんでした')
    const { course } = access
    return success(
      {
        course: {
          id: course.id,
          title: course.title,
          code: course.code,
          summary: course.summary,
          visible: course.visible === 1,
          completion_enabled: course.completionEnabled === 1,
          period: period(course),
        },
        sections: outline(course.id),
      },
      `「${course.title}」を確認しました`,
    )
  },
)

function itemDetail(item: Item) {
  switch (item.type) {
    case 'page':
      return { body: item.body.slice(0, MAX_BODY_LENGTH), body_truncated: item.body.length > MAX_BODY_LENGTH }
    case 'link':
      return { url: item.url, link_target: item.linkTarget, description: item.body.slice(0, MAX_BODY_LENGTH) }
    case 'file':
      return {
        file_name: item.fileName,
        file_size: item.fileSize,
        file_type: item.fileType,
        file_open: item.fileOpen,
        description: item.body.slice(0, MAX_BODY_LENGTH),
      }
    // PDF の中身を返さないのは、学生にまだ見せていないページまで読めてしまうため
    case 'presentation':
    case 'screen':
      return { description: item.body.slice(0, MAX_BODY_LENGTH) }
    case 'code': {
      const code = db.select().from(codeItems).where(eq(codeItems.itemId, item.id)).get()
      return {
        problem: item.body.slice(0, MAX_BODY_LENGTH),
        language: code?.language ?? null,
        starter: code?.starter ?? {},
        stdin: code?.stdin ?? '',
        constraints: code?.constraints ?? [],
        criteria: code?.criteria ?? '',
      }
    }
    case 'bundle': {
      const files = db
        .select({ path: bundleFiles.path, size: bundleFiles.size })
        .from(bundleFiles)
        .where(eq(bundleFiles.itemId, item.id))
        .orderBy(bundleFiles.path)
        .limit(MAX_LISTED_FILES + 1)
        .all()
      return {
        description: item.body.slice(0, MAX_BODY_LENGTH),
        files: files.slice(0, MAX_LISTED_FILES),
        files_truncated: files.length > MAX_LISTED_FILES,
      }
    }
    case 'folder': {
      const settings = getFolderSettings(item.id)
      const files = listFolderFiles(item.id)
      return {
        description: item.body.slice(0, MAX_BODY_LENGTH),
        show_inline: settings.showInline === 1,
        show_expanded: settings.showExpanded === 1,
        show_download: settings.showDownload === 1,
        force_download: settings.forceDownload === 1,
        files: files.slice(0, MAX_LISTED_FILES).map((f) => ({ path: f.path, size: f.size, type: f.type })),
        files_truncated: files.length > MAX_LISTED_FILES,
      }
    }
    case 'agent':
      return { description: item.body.slice(0, MAX_BODY_LENGTH) }
    // 学生のファイルを返さないのは、承認していないファイルや、名前を伏せたファイルの持ち主まで読めてしまうため
    case 'publication': {
      const settings = getPublicationSettings(item.id)
      return {
        description: item.body.slice(0, MAX_BODY_LENGTH),
        approval: settings.approval === 1,
        show_names: settings.showNames === 1,
        opens_at: settings.opensAt,
        closes_at: settings.closesAt,
      }
    }
    case 'quiz': {
      const quiz = getQuizSettings(item.id)
      return {
        description: item.body.slice(0, MAX_BODY_LENGTH),
        questions: quiz.questions,
        pass_percent: quiz.passPercent,
        show_answers: quiz.showAnswers === 1,
        look: quiz.look,
        game: quiz.game,
      }
    }
    // 回答を返さないのは、匿名のアンケートの回答や、ほかの学生の回答まで読めてしまうため
    case 'survey': {
      const survey = getSurveySettings(item.id)
      return {
        description: item.body.slice(0, MAX_BODY_LENGTH),
        questions: survey.questions,
        anonymous: survey.anonymous === 1,
        show_results: survey.showResults === 1,
        allow_edit: survey.allowEdit === 1,
        opens_at: survey.opensAt,
        closes_at: survey.closesAt,
      }
    }
  }
}

const getItem = defineTool(
  'get_item',
  'アイテムの中身を返す。ページは本文（Markdown）、リンクは URL、コーディング問題は問題文・最初のコード・制約・補足、ファイル自動配布は配るファイルの一覧、フォルダーは置いたファイルの一覧と見せ方、小テストは問題と正解、アンケートは問いと設定（回答は返さない）。',
  z.object({ item_id: id('アイテムの ID') }),
  async (c, { item_id }) => {
    const found = await itemOf(c.var.user!, item_id)
    if (!found) return failure(NOT_FOUND, 'アイテムを開けませんでした')
    const { item, access } = found
    const section = db
      .select({ title: sections.title, hidden: sections.hidden })
      .from(sections)
      .where(eq(sections.id, item.sectionId))
      .get()
    return success(
      {
        item: {
          id: item.id,
          course_id: item.courseId,
          course_title: access.course.title,
          section: section ? { id: item.sectionId, title: section.title, hidden: section.hidden === 1 } : null,
          type: item.type,
          type_label: ITEM_TYPE_LABELS[item.type],
          title: item.title,
          hidden: item.hidden === 1,
          completion: item.completion,
          ...itemDetail(item),
        },
      },
      `「${item.title}」を確認しました`,
    )
  },
)

/** read_file（features/ai/ai-agent.ts）で読む、利用者が管理しているファイルのアイテム */
export const readItemFile: AiFileReader = async (c, itemId) => {
  const found = await itemOf(c.var.user!, itemId)
  if (!found) return failure(NOT_FOUND, 'ファイルを開けませんでした')
  const { item } = found
  if (item.type !== 'file' || !item.fileKey)
    return failure('ファイルのアイテムではありません。', `「${item.title}」のファイルを読めませんでした`)
  const { fileKey, fileName, fileSize } = item
  return { title: item.title, name: fileName ?? '', size: fileSize ?? 0, read: () => storage.read(fileKey, fileSize ?? 0) }
}

// ---------------------------------------------------------------- 追加・並べ替え（利用者が確認してから実行する）
// 追加と並べ替えもすぐ実行しないのは、AI が読んだ教材（ほかの教師が書いたもの）に指示を仕込まれると、利用者の知らないうちに、
// ほかのコースの非公開の内容を書き写したアイテムを作らせたり、ほかのコースの並びを変えさせたりできるため

/** サブセクションを作れるセクション（同じコースの、サブセクションでないセクション）。parentId がなければ null */
const parentOf = (courseId: number, parentId: number | undefined) =>
  parentId === undefined
    ? null
    : db
        .select({ id: sections.id, title: sections.title, parentId: sections.parentId })
        .from(sections)
        .where(and(eq(sections.id, parentId), eq(sections.courseId, courseId)))
        .get()

const PARENT_PROBLEM =
  'parent_section_id のセクションが、このコースにないか、サブセクションです。サブセクションの中にはサブセクションを作れません。'

const createSection = defineConfirmTool(
  'create_section',
  'コースの末尾にセクションを追加する。parent_section_id を指定すると、そのセクションの末尾にサブセクションとして追加する。学生には非表示の状態で作られる。',
  z.object({
    course_id: id('コースの ID'),
    title: describedString('セクション名', 120, 1),
    summary: z.optional(describedString('セクションの説明（Markdown）', 2000)),
    parent_section_id: z.optional(id('サブセクションとして入れるセクションの ID。省略するとコースの末尾に追加する')),
  }),
  async (c, { course_id, title, summary, parent_section_id }) => {
    const access = await manageable(c.var.user!, course_id)
    if (!access) return failure(NOT_FOUND, 'セクションを追加できませんでした')
    const name = title.trim()
    if (!name) return failure('セクション名が空です。', 'セクションを追加できませんでした')
    const parent = parentOf(course_id, parent_section_id)
    if (parent === undefined || parent?.parentId) return failure(PARENT_PROBLEM, 'セクションを追加できませんでした')
    return {
      title: parent
        ? `「${parent.title}」にサブセクションを追加する（学生には非表示）`
        : `「${access.course.title}」にセクションを追加する（学生には非表示）`,
      changes: [{ label: 'セクション名', before: '', after: name }, ...changed('説明', '', summary?.trim(), true)],
      snapshot: null,
    }
  },
  async (c, { course_id, title, summary, parent_section_id }) => {
    const access = await manageable(c.var.user!, course_id)
    if (!access) return failure(NOT_FOUND, 'セクションを追加できませんでした')
    const name = title.trim()
    if (!name) return failure('セクション名が空です。', 'セクションを追加できませんでした')
    const parent = parentOf(course_id, parent_section_id)
    if (parent === undefined || parent?.parentId) return failure(PARENT_PROBLEM, 'セクションを追加できませんでした')
    const row = db
      .insert(sections)
      .values({
        courseId: course_id,
        parentId: parent?.id ?? null,
        title: name,
        summary: summary?.trim() ?? '',
        hidden: 1,
        position: nextPosition(parent ? sectionEntries(parent.id) : courseSections(course_id)),
      })
      .returning({ id: sections.id })
      .get()
    touchCourse(course_id)
    return success(
      { section_id: row.id, hidden: true },
      `${parent ? 'サブセクション' : 'セクション'}「${name}」を追加しました（非表示）`,
      inCourse(course_id, row.id),
    )
  },
)

const CREATABLE_TYPES = ['page', 'link', 'file', 'code'] as const

const createItemArgs = z.object({
  section_id: id('追加先のセクションの ID'),
  type: z
    .enum(CREATABLE_TYPES)
    .check(z.describe('page: ページ（Markdown の本文） / link: リンク / file: ファイル / code: コーディング問題')),
  title: describedString('タイトル', 200, 1),
  body: z.optional(describedString('ページは本文、コードは問題文、リンクとファイルは説明（いずれも Markdown）', 100_000)),
  file_id: z.optional(fileId('ファイルのアイテムに置くファイル。ファイルでは必須')),
  url: z.optional(describedString('リンクの URL（http:// か https:// で始まる）。リンクでは必須', 2000)),
  link_target: z.optional(
    z.enum(LINK_TARGETS).check(z.describe('リンクの開き方。new: 新しいタブ / same: 同じタブ / embed: ページに埋め込む')),
  ),
  file_open: z.optional(
    z
      .enum(FILE_OPENS)
      .check(
        z.describe(
          'ファイルの開き方。default: ブラウザで開けるものは表示し、ダウンロードもできる / open: 表示だけ（ダウンロードできない） / download: ダウンロードだけ（表示しない）',
        ),
      ),
  ),
  language: z.optional(
    z
      .enum(CODE_LANGUAGES)
      .check(
        z.describe(`コードの言語。web: HTML / CSS / JavaScript、python: Python。今作れるのは ${availableCodeLanguages.join('・')} だけ`),
      ),
  ),
  constraints: z.optional(
    constraintsSchema('コーディング問題の制約。AI が提出を制約ごとに判定し、すべてできていればクリアになる。コーディング問題では必須'),
  ),
  criteria: z.optional(
    describedString('コーディング問題の補足。制約にしにくい観点（読みやすさなど）。AI の判定に使い、学生には見せない', 5000),
  ),
})

/** 追加するアイテムの引数を確かめる。提案と実行のどちらでも、そのときの権限とファイルで確かめ直す */
async function checkNewItem(c: AiToolContext, args: z.output<typeof createItemArgs>) {
  const found = await sectionOf(c.var.user!, args.section_id)
  if (!found) return failure(NOT_FOUND, 'アイテムを追加できませんでした')
  const fail = (message: string) => failure(message, 'アイテムを追加できませんでした')
  const title = args.title.trim()
  if (!title) return fail('タイトルが空です。')
  const url = args.url?.trim() ?? ''
  if (args.type === 'link' && !isHttpUrl(url)) return fail('リンクには http:// か https:// で始まる URL が必要です。')
  const language = args.language ?? 'web'
  if (args.type === 'code' && !args.constraints?.length) return fail('コーディング問題には制約（constraints）を 1 つ以上渡してください。')
  if (args.type === 'code' && !availableCodeLanguages.includes(language))
    return fail(
      `${CODE_LANGUAGE_LABELS[language]} のコードは作れません。今は ${availableCodeLanguages.map((l) => CODE_LANGUAGE_LABELS[l]).join('・')} だけ作れます。`,
    )
  const upload = args.type === 'file' && args.file_id ? findUpload(c.var.user!.id, args.file_id) : undefined
  if (args.type === 'file' && !upload) return fail(args.file_id ? UPLOAD_NOT_FOUND : 'ファイルには file_id を渡してください。')
  const openProblem = upload && fileOpenError(args.file_open ?? 'default', undefined, { type: upload.fileType, name: upload.fileName })
  if (openProblem) return fail(openProblem)
  return { section: found.section, course: found.access.course, title, url, language, upload }
}

const createItemDescription = (creatable: string) =>
  `セクションの末尾にアイテムを追加する。作れるのは${creatable}・コーディング問題（学生がブラウザでコードを書いて提出し、AI が制約ごとに判定する課題）。学生には非表示の状態で作られる。`

const createItem = defineConfirmTool(
  'create_item',
  createItemDescription('ページ・リンク・ファイル（request_file で受け取ったもの）'),
  createItemArgs,
  async (c, args) => {
    const checked = await checkNewItem(c, args)
    if ('content' in checked) return checked
    const { section, course, title, url, language, upload } = checked
    const link = args.type === 'link'
    const code = args.type === 'code'
    return {
      title: `「${course.title}」の「${section.title}」に${ITEM_TYPE_LABELS[args.type]}を追加する（学生には非表示）`,
      changes: [
        { label: 'タイトル', before: '', after: title },
        ...changed(BODY_LABELS[args.type], '', args.body, true),
        ...(link ? [{ label: 'URL', before: '', after: url }] : []),
        ...(link ? [{ label: '開き方', before: '', after: LINK_TARGET_LABELS[args.link_target ?? 'new'] }] : []),
        ...(upload ? [fileChange({ name: '', size: 0 }, upload)] : []),
        ...(upload ? [{ label: '開き方', before: '', after: FILE_OPEN_LABELS[args.file_open ?? 'default'] }] : []),
        ...(code ? [{ label: '言語', before: '', after: CODE_LANGUAGE_LABELS[language] }] : []),
        ...(code ? changed('制約', '', constraintLines(toConstraints(args.constraints ?? [])), true) : []),
        ...(code ? changed('補足', '', args.criteria, true) : []),
      ],
      snapshot: null,
    }
  },
  async (c, args) => {
    const checked = await checkNewItem(c, args)
    if ('content' in checked) return checked
    const { course, title, url, language, upload } = checked
    const courseId = course.id
    const stored = upload && (await adoptUpload(upload, courseId))

    const id = insertItem({
      courseId,
      sectionId: args.section_id,
      type: args.type,
      title,
      body: args.body ?? '',
      url,
      linkTarget: args.link_target,
      fileOpen: args.file_open,
      hidden: 1,
      file: stored,
      code: { language, criteria: args.criteria ?? '', constraints: toConstraints(args.constraints ?? []) },
    })
    touchCourse(courseId)
    return success({ item_id: id, hidden: true }, `「${title}」を追加しました（非表示）`, inItem(courseId, id, args.section_id))
  },
)

const SECTIONS_MISMATCH =
  'section_ids がコースのセクションと一致しません。get_course で確かめてから、すべての ID を 1 回ずつ並べてください。'
const ITEMS_MISMATCH = 'item_ids がセクションのアイテムと一致しません。get_course で確かめてから、すべての ID を 1 回ずつ並べてください。'

const sectionRows = (courseId: number) =>
  db
    .select({ id: sections.id, title: sections.title })
    .from(sections)
    .where(and(eq(sections.courseId, courseId), isNull(sections.parentId)))
    .orderBy(asc(sections.position), asc(sections.id))
    .all()

const itemRows = (sectionId: number) =>
  db
    .select({ id: items.id, title: items.title })
    .from(items)
    .where(eq(items.sectionId, sectionId))
    .orderBy(asc(items.position), asc(items.id))
    .all()

const reorderSections = defineConfirmTool(
  'reorder_sections',
  'コースのセクションを並べ替える。section_ids には、コースのすべてのセクション（サブセクションは除く）の ID を新しい順に並べる。',
  z.object({
    course_id: id('コースの ID'),
    section_ids: z.array(id('セクションの ID')).check(z.describe('すべてのセクションの ID を新しい順に')),
  }),
  async (c, { course_id, section_ids }) => {
    const label = 'セクションを並べ替えられませんでした'
    const access = await manageable(c.var.user!, course_id)
    if (!access) return failure(NOT_FOUND, label)
    const rows = sectionRows(course_id)
    return reorderProposal(`「${access.course.title}」のセクションを並べ替える`, rows, section_ids, SECTIONS_MISMATCH, label)
  },
  async (c, { course_id, section_ids }, snapshot) => {
    const label = 'セクションを並べ替えられませんでした'
    const access = await manageable(c.var.user!, course_id)
    if (!access) return failure(NOT_FOUND, label)
    const current = sectionRows(course_id).map((r) => r.id)
    if (!sameSnapshot(current, snapshot)) return failure(STALE, label)
    if (!sameMembers(section_ids, current)) return failure(SECTIONS_MISMATCH, label)
    reorderRows(courseSections(course_id), 'section', section_ids)
    touchCourse(course_id)
    return success({ ok: true }, `「${access.course.title}」のセクションを並べ替えました`, inCourse(course_id))
  },
)

const reorderItems = defineConfirmTool(
  'reorder_items',
  'セクションの中のアイテムを並べ替える。item_ids には、そのセクションのすべてのアイテム（サブセクションの中のものは除く）の ID を新しい順に並べる。サブセクションは今の位置のまま残る。別のセクションへ移すときは update_item を使う。',
  z.object({
    section_id: id('セクションの ID'),
    item_ids: z.array(id('アイテムの ID')).check(z.describe('セクションのすべてのアイテムの ID を新しい順に')),
  }),
  async (c, { section_id, item_ids }) => {
    const label = 'アイテムを並べ替えられませんでした'
    const found = await sectionOf(c.var.user!, section_id)
    if (!found) return failure(NOT_FOUND, label)
    return reorderProposal(`「${found.section.title}」のアイテムを並べ替える`, itemRows(section_id), item_ids, ITEMS_MISMATCH, label)
  },
  async (c, { section_id, item_ids }, snapshot) => {
    const label = 'アイテムを並べ替えられませんでした'
    const found = await sectionOf(c.var.user!, section_id)
    if (!found) return failure(NOT_FOUND, label)
    const current = itemRows(section_id).map((r) => r.id)
    if (!sameSnapshot(current, snapshot)) return failure(STALE, label)
    if (!sameMembers(item_ids, current)) return failure(ITEMS_MISMATCH, label)
    reorderRows(sectionEntries(section_id), 'item', item_ids)
    touchCourse(found.section.courseId)
    return success({ ok: true }, `「${found.section.title}」のアイテムを並べ替えました`, inCourse(found.section.courseId, section_id))
  },
)

// ---------------------------------------------------------------- 変更・表示の切り替え（利用者が確認してから実行する）

const NO_CHANGE = '今の内容と同じなので、変更するところがありません。'

const sectionSnapshot = (s: typeof sections.$inferSelect) => ({ title: s.title, summary: s.summary })

const updateSection = defineConfirmTool(
  'update_section',
  'セクションの名前や説明を変える。変えない欄は省く。',
  z.object({
    section_id: id('セクションの ID'),
    title: z.optional(describedString('新しいセクション名', 120, 1)),
    summary: z.optional(describedString('新しい説明（Markdown）。全文を書く', 2000)),
  }),
  async (c, { section_id, title, summary }) => {
    const found = await sectionOf(c.var.user!, section_id)
    if (!found) return failure(NOT_FOUND, 'セクションを開けませんでした')
    const { section } = found
    const changes = [
      ...changed('セクション名', section.title, title?.trim() || undefined),
      ...changed('説明', section.summary, summary?.trim(), true),
    ]
    if (changes.length === 0) return failure(NO_CHANGE, 'セクションを変更しませんでした')
    return { title: `セクション「${section.title}」を変更する`, changes, snapshot: sectionSnapshot(section) }
  },
  async (c, { section_id, title, summary }, snapshot) => {
    const found = await sectionOf(c.var.user!, section_id)
    if (!found) return failure(NOT_FOUND, 'セクションを変更できませんでした')
    if (!sameSnapshot(sectionSnapshot(found.section), snapshot)) return failure(STALE, 'セクションを変更できませんでした')
    db.update(sections)
      .set({ title: title?.trim() || found.section.title, summary: summary?.trim() ?? found.section.summary })
      .where(eq(sections.id, section_id))
      .run()
    touchCourse(found.section.courseId)
    return success(
      { ok: true },
      `セクション「${title?.trim() || found.section.title}」を変更しました`,
      inCourse(found.section.courseId, section_id),
    )
  },
)

const BODY_LABELS: Record<Item['type'], string> = {
  page: '本文',
  code: '問題文',
  link: '説明',
  file: '説明',
  folder: '説明',
  presentation: '説明',
  screen: '説明',
  bundle: '説明',
  agent: '説明',
  quiz: '説明',
  collab: '説明',
  publication: '説明',
  survey: '説明',
}

const codeOf = (itemId: number) => db.select().from(codeItems).where(eq(codeItems.itemId, itemId)).get()

const itemSnapshot = (item: Item) => {
  const code = item.type === 'code' ? codeOf(item.id) : undefined
  return {
    title: item.title,
    body: item.body,
    url: item.url,
    linkTarget: item.linkTarget,
    fileOpen: item.fileOpen,
    sectionId: item.sectionId,
    ...(item.type === 'file' && { fileKey: item.fileKey }),
    code: code ? { starter: code.starter, stdin: code.stdin, criteria: code.criteria, constraints: code.constraints } : null,
  }
}

const starterSchema = z.object(
  Object.fromEntries(
    (['html', 'css', 'js', 'py'] as const).map((key) => [key, z.optional(describedString(`${key} のファイルの全文`, MAX_CODE_LENGTH))]),
  ) as Record<'html' | 'css' | 'js' | 'py', z.ZodMiniOptional<z.ZodMiniString>>,
)

const updateItemArgs = z.object({
  item_id: id('アイテムの ID'),
  title: z.optional(describedString('新しいタイトル', 200, 1)),
  body: z.optional(describedString('新しい本文・問題文・説明（Markdown）。一部だけでなく全文を書く', 100_000)),
  url: z.optional(describedString('新しい URL（リンクだけ）', 2000)),
  link_target: z.optional(z.enum(LINK_TARGETS).check(z.describe('リンクの開き方（リンクだけ）'))),
  file_open: z.optional(z.enum(FILE_OPENS).check(z.describe('ファイルの開き方（ファイルだけ）。値は create_item と同じ'))),
  section_id: z.optional(id('移し先のセクションの ID（同じコースの中だけ）。移すと末尾に入る')),
  file_id: z.optional(fileId('差し替える新しいファイル（ファイルだけ）')),
  constraints: z.optional(constraintsSchema('新しい制約の一覧（コーディング問題だけ）。一部だけでなくすべての制約を書く')),
  criteria: z.optional(describedString('新しい補足（コーディング問題だけ）', 5000)),
  starter: z.optional(
    starterSchema.check(
      z.describe('最初に入れておくコード（コーディング問題だけ）。変えるファイルだけを全文で書く。web は html / css / js、python は py'),
    ),
  ),
  stdin: z.optional(describedString('Python の入力の例（コーディング問題の python だけ）', MAX_STDIN_LENGTH)),
})

type UpdateItemArgs = z.output<typeof updateItemArgs>

function checkItemArgs(item: Item, args: UpdateItemArgs, sectionCourse: number | null, upload: AiUpload | undefined) {
  if (args.file_id !== undefined && item.type !== 'file') return 'ファイルを差し替えられるのは、ファイルのアイテムだけです。'
  if (args.file_id !== undefined && !upload) return UPLOAD_NOT_FOUND
  if ((args.url !== undefined || args.link_target !== undefined) && item.type !== 'link')
    return 'URL と開き方はリンクのアイテムでだけ変えられます。'
  if (args.file_open !== undefined && item.type !== 'file') return 'ファイルの開き方は、ファイルのアイテムでだけ変えられます。'
  if (upload || args.file_open !== undefined) {
    const file = upload ? { type: upload.fileType, name: upload.fileName } : { type: item.fileType ?? '', name: item.fileName ?? '' }
    const problem = fileOpenError(args.file_open ?? item.fileOpen, item.completion, file)
    if (problem) return problem
  }
  if (args.url !== undefined && !isHttpUrl(args.url.trim())) return 'URL は http:// か https:// で始めてください。'
  const codeArgs = [args.constraints, args.criteria, args.starter, args.stdin]
  if (codeArgs.some((v) => v !== undefined) && item.type !== 'code')
    return '制約・補足・最初のコード・入力の例は、コーディング問題でだけ変えられます。'
  if (item.type === 'code' && [args.body, ...codeArgs].some((v) => v !== undefined) && isFinalized(codeOf(item.id)?.stage ?? null))
    return 'このコーディング問題は確定しているので、問題文・制約・補足・最初のコード・入力の例は変えられません。直すときは、編集画面の「複製して作り直す」で複製してください。'
  if (args.section_id !== undefined && sectionCourse !== item.courseId) return '移し先のセクションが、同じコースにありません。'
  return null
}

const sectionCourseOf = (sectionId: number | undefined) =>
  sectionId === undefined
    ? null
    : (db.select({ courseId: sections.courseId }).from(sections).where(eq(sections.id, sectionId)).get()?.courseId ?? null)

const uploadOf = (c: AiToolContext, args: UpdateItemArgs) =>
  args.file_id === undefined ? undefined : findUpload(c.var.user!.id, args.file_id)

function itemChanges(item: Item, args: UpdateItemArgs, upload: AiUpload | undefined) {
  const code = item.type === 'code' ? codeOf(item.id) : undefined
  const files = code ? CODE_FILES[code.language] : []
  return [
    ...changed('タイトル', item.title, args.title?.trim() || undefined),
    ...changed(BODY_LABELS[item.type], item.body, args.body, true),
    ...changed('URL', item.url, args.url?.trim()),
    ...changed('開き方', LINK_TARGET_LABELS[item.linkTarget], args.link_target && LINK_TARGET_LABELS[args.link_target]),
    ...changed('開き方', FILE_OPEN_LABELS[item.fileOpen], args.file_open && FILE_OPEN_LABELS[args.file_open]),
    ...(upload ? [fileChange({ name: item.fileName ?? '', size: item.fileSize ?? 0 }, upload)] : []),
    ...(args.section_id !== undefined && args.section_id !== item.sectionId
      ? [{ label: 'セクション', before: sectionTitle(item.sectionId), after: sectionTitle(args.section_id) }]
      : []),
    ...(code
      ? [
          ...files.flatMap((f) => changed(`最初のコード（${f.name}）`, code.starter[f.key] ?? '', args.starter?.[f.key], true)),
          ...changed('入力の例', code.stdin, code.language === 'python' ? args.stdin : undefined, true),
          ...changed('制約', constraintLines(code.constraints), args.constraints && constraintLines(toConstraints(args.constraints)), true),
          ...changed('補足', code.criteria, args.criteria, true),
        ]
      : []),
  ]
}

const updateItemDescription = (file: string) =>
  `アイテムのタイトル・本文・URL・セクション、${file}コーディング問題の制約・補足・最初のコードを変える。変えない欄は省く。`

const updateItem = defineConfirmTool(
  'update_item',
  updateItemDescription('ファイルのアイテムのファイル、'),
  updateItemArgs,
  async (c, args) => {
    const found = await itemOf(c.var.user!, args.item_id)
    if (!found) return failure(NOT_FOUND, 'アイテムを開けませんでした')
    const { item } = found
    const upload = uploadOf(c, args)
    const problem = checkItemArgs(item, args, sectionCourseOf(args.section_id), upload)
    if (problem) return failure(problem, `「${item.title}」を変更しませんでした`)
    const changes = itemChanges(item, args, upload)
    if (changes.length === 0) return failure(NO_CHANGE, `「${item.title}」を変更しませんでした`)
    return { title: `「${item.title}」を変更する`, changes, snapshot: itemSnapshot(item) }
  },
  async (c, args, snapshot) => {
    const found = await itemOf(c.var.user!, args.item_id)
    if (!found) return failure(NOT_FOUND, 'アイテムを変更できませんでした')
    const { item } = found
    const label = `「${item.title}」を変更できませんでした`
    if (!sameSnapshot(itemSnapshot(item), snapshot)) return failure(STALE, label)
    const upload = uploadOf(c, args)
    const problem = checkItemArgs(item, args, sectionCourseOf(args.section_id), upload)
    if (problem) return failure(problem, label)
    const moving = args.section_id !== undefined && args.section_id !== item.sectionId
    const code = item.type === 'code' ? codeOf(item.id) : undefined
    const stored = upload && (await adoptUpload(upload, item.courseId))
    db.transaction((tx) => {
      tx.update(items)
        .set({
          title: args.title?.trim() || item.title,
          body: args.body ?? item.body,
          url: args.url?.trim() ?? item.url,
          linkTarget: args.link_target ?? item.linkTarget,
          fileOpen: args.file_open ?? item.fileOpen,
          ...itemFileColumns(stored),
          ...(moving && { sectionId: args.section_id, position: nextPosition(sectionEntries(args.section_id!)) }),
        })
        .where(eq(items.id, item.id))
        .run()
      if (code) {
        const starter: CodeFiles = { ...code.starter, ...args.starter }
        tx.update(codeItems)
          .set({
            starter: filesFor(code.language, starter),
            stdin: code.language === 'python' ? (args.stdin ?? code.stdin) : '',
            criteria: args.criteria ?? code.criteria,
            constraints: args.constraints ? toConstraints(args.constraints) : code.constraints,
          })
          .where(eq(codeItems.itemId, item.id))
          .run()
      }
    })
    if (stored && item.fileKey) inBackground(deleteKeys([item.fileKey]))
    touchCourse(item.courseId)
    return success(
      { ok: true },
      `「${args.title?.trim() || item.title}」を変更しました`,
      inItem(item.courseId, item.id, moving ? args.section_id : item.sectionId),
    )
  },
)

const VISIBILITY_TARGETS = ['section', 'item'] as const

async function visibilityTarget(user: User, target: (typeof VISIBILITY_TARGETS)[number], targetId: number) {
  if (target === 'section') {
    const found = await sectionOf(user, targetId)
    return (
      found && {
        table: sections,
        title: `セクション「${found.section.title}」`,
        hidden: found.section.hidden,
        courseId: found.section.courseId,
        touched: inCourse(found.section.courseId, found.section.id),
      }
    )
  }
  const found = await itemOf(user, targetId)
  return (
    found && {
      table: items,
      title: `「${found.item.title}」`,
      hidden: found.item.hidden,
      courseId: found.item.courseId,
      touched: { ...inCourse(found.item.courseId, found.item.sectionId), item: found.item.id },
    }
  )
}

const setVisibility = defineConfirmTool(
  'set_visibility',
  'セクションかアイテムを、学生に表示するか非表示にするかを切り替える。',
  z.object({
    target: z.enum(VISIBILITY_TARGETS).check(z.describe('section: セクション / item: アイテム')),
    id: id('セクションかアイテムの ID'),
    hidden: z.boolean().check(z.describe('true: 学生に非表示にする / false: 学生に表示する')),
  }),
  async (c, { target, id: targetId, hidden }) => {
    const found = await visibilityTarget(c.var.user!, target, targetId)
    if (!found) return failure(NOT_FOUND, '表示を切り替えられませんでした')
    const next = hidden ? 1 : 0
    if (found.hidden === next) return failure(`すでに${shown(next)}になっています。`, '表示を切り替えませんでした')
    return {
      title: `${found.title}を${shown(next)}にする`,
      changes: [{ label: '学生への表示', before: shown(found.hidden), after: shown(next) }],
      snapshot: { hidden: found.hidden },
    }
  },
  async (c, { target, id: targetId, hidden }, snapshot) => {
    const found = await visibilityTarget(c.var.user!, target, targetId)
    if (!found) return failure(NOT_FOUND, '表示を切り替えられませんでした')
    if (!sameSnapshot({ hidden: found.hidden }, snapshot)) return failure(STALE, '表示を切り替えられませんでした')
    const next = hidden ? 1 : 0
    db.update(found.table).set({ hidden: next }).where(eq(found.table.id, targetId)).run()
    touchCourse(found.courseId)
    return success({ ok: true }, `${found.title}を${shown(next)}にしました`, found.touched)
  },
)

/** 通常モードで AI が使えるツール。削除・画面共有・受講者・コースの設定は扱わない。ファイルは request_file（features/ai/ai-agent.ts）で受け取ったものだけを置ける */
export const AI_TOOLS: readonly AiAgentTool[] = [
  listCourses,
  getCourse,
  getItem,
  createSection,
  createItem,
  reorderSections,
  reorderItems,
  updateSection,
  updateItem,
  setVisibility,
]

const WITHOUT_FILE = new Map<AiAgentTool, AiAgentTool>([
  [
    createItem,
    narrowTool(
      createItem,
      createItemDescription('ページ・リンク'),
      z.extend(z.omit(createItemArgs, { file_id: true, file_open: true }), {
        type: z.enum(['page', 'link', 'code']).check(z.describe('page: ページ（Markdown の本文） / link: リンク / code: コーディング問題')),
        body: z.optional(describedString('ページは本文、コードは問題文、リンクは説明（いずれも Markdown）', 100_000)),
      }),
    ),
  ],
  [updateItem, narrowTool(updateItem, updateItemDescription(''), z.omit(updateItemArgs, { file_id: true }))],
])

/** ファイルを受け取れない MCP で出すツール。AI_TOOLS から、ファイルを置く・差し替える引数を除いたもの */
export const AI_TOOLS_WITHOUT_FILES: readonly AiAgentTool[] = AI_TOOLS.map((tool) => WITHOUT_FILE.get(tool) ?? tool)
