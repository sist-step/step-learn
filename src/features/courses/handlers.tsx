import { and, desc, eq, isNotNull, ne, or } from 'drizzle-orm'
import type { Context } from 'hono'
import type { CourseFormValues } from '../../components/course'
import type { CourseCardData } from '../../components/course'
import { canCreateCourse } from '../../lib/auth'
import { courseAvailability } from '../../lib/availability'
import {
  courseRevision,
  getCourseAccess,
  manageAccess,
  memberCount,
  trackedDoneCount,
  trackedItemCount,
  visibleItem,
} from '../../lib/courses'
import { courseImagePrefix, type CourseImageKind } from '../../lib/course-images'
import { COURSE_SLUG_MAX_LENGTH, coursePath } from '../../lib/course-path'
import { dateInputToUnix, isInPeriod, isUpcoming, unixToDateInput } from '../../lib/course-period'
import { contains, db } from '../../lib/db'
import { firstError, validate, type FormValues } from '../../lib/forms'
import { field, intParam, readForm, redirectWith, type Form } from '../../lib/http'
import { imageName, putImage, serveImage } from '../../lib/images'
import { availableCodeLanguages } from '../code/sandbox'
import { inlineFolderViews } from '../folder/folder-items'
import { completions, courses, enrollments, items, sections } from '../../lib/schema'
import { isSharing } from '../screen/screen-share'
import { deleteCourseFiles, deleteKeys, inBackground } from '../../lib/storage'
import type { AppEnv, Course } from '../../lib/types'
import { itemPeriods } from './course-periods'
import { CoursePage, CoursesPage, SettingsPage, type ItemLite } from './views'

const courseFormValues = (form: Form): CourseFormValues => ({
  title: field(form, 'title', 120),
  code: field(form, 'code', 30),
  slug: field(form, 'slug', COURSE_SLUG_MAX_LENGTH),
  summary: field(form, 'summary', 2000),
  color: field(form, 'color', 20),
  completionEnabled: field(form, 'completion_enabled', 1) === '1' ? 1 : 0,
  startDate: field(form, 'start_date', 10),
  endDate: field(form, 'end_date', 10),
})

const courseValues = (course: Course): CourseFormValues => ({
  ...course,
  slug: course.slug ?? '',
  startDate: unixToDateInput(course.startAt),
  endDate: unixToDateInput(course.endAt),
})

type CourseInput = FormValues<'course'>

const dateColumn = (s: string) => (s ? dateInputToUnix(s) : null)

const courseColumns = ({
  completion_enabled: completionEnabled,
  start_date: startDate,
  end_date: endDate,
  slug,
  ...values
}: CourseInput) => ({
  ...values,
  slug: slug || null,
  completionEnabled,
  startAt: dateColumn(startDate),
  endAt: dateColumn(endDate),
})

const SLUG_TAKEN = 'この URL はほかのコースで使われています。'

const slugTaken = (slug: string, exceptCourseId?: number) =>
  !!slug &&
  !!db
    .select({ id: courses.id })
    .from(courses)
    .where(and(eq(courses.slug, slug), exceptCourseId ? ne(courses.id, exceptCourseId) : undefined))
    .get()

export async function list(c: Context<AppEnv>) {
  const user = c.var.user!
  const isAdmin = user.role === 'admin'
  const q = (c.req.query('q') ?? '').trim().slice(0, 100)
  const results: CourseCardData[] = db
    .select({
      id: courses.id,
      slug: courses.slug,
      code: courses.code,
      title: courses.title,
      summary: courses.summary,
      color: courses.color,
      heroImage: courses.heroImage,
      iconImage: courses.iconImage,
      role: enrollments.role,
      total: trackedItemCount(courses.id),
      done: trackedDoneCount(user.id, courses.id),
      members: memberCount(),
      startAt: courses.startAt,
      endAt: courses.endAt,
    })
    .from(courses)
    .leftJoin(enrollments, and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, user.id)))
    .where(
      and(
        isAdmin ? undefined : isNotNull(enrollments.role),
        q ? or(contains(courses.title, q), contains(courses.code, q), contains(courses.summary, q)) : undefined,
      ),
    )
    .orderBy(desc(courses.createdAt))
    .all()
    .filter((course) => isAdmin || course.role === 'teacher' || !isUpcoming(course))
    .map(({ startAt, endAt, ...course }) => ({ ...course, inProgress: isInPeriod({ startAt, endAt }) }))

  return c.render(<CoursesPage q={q} isAdmin={isAdmin} showsOthers={isAdmin} canCreate={canCreateCourse(user)} results={results} />, {
    title: 'コース一覧',
  })
}

export async function create(c: Context<AppEnv>) {
  const user = c.var.user!
  if (!canCreateCourse(user)) return c.notFound()
  const result = validate('course', await readForm(c))
  // 入力欄の横にエラーを出さないのは、作成フォームが一覧画面のモーダルにあって描き直せないため
  if (!result.ok) return redirectWith(c, '/courses', firstError(result.errors), 'error')
  if (slugTaken(result.values.slug)) return redirectWith(c, '/courses', SLUG_TAKEN, 'error')

  const course = db.transaction((tx) => {
    const created = tx
      .insert(courses)
      .values({ ...courseColumns(result.values), createdBy: user.id })
      .returning({ id: courses.id, slug: courses.slug })
      .get()
    tx.insert(sections).values({ courseId: created.id, title: 'はじめに', position: 1 }).run()
    return created
  })
  return redirectWith(c, coursePath(course), 'コースを作成しました。参加者タブから教師と学生を追加しましょう。')
}

export async function show(c: Context<AppEnv>) {
  const id = intParam(c, 'id')
  const access = id && (await getCourseAccess(c, id))
  if (!access) return c.notFound()
  const user = c.var.user!
  // 読み出しの後で取らないのは、その間に変わったときに古い内容へ新しい版を付けてしまい、変更を取りこぼすため
  const revision = courseRevision(id)

  const manage = access.canManage
  const sectionList = db
    .select()
    .from(sections)
    .where(and(eq(sections.courseId, id), manage ? undefined : eq(sections.hidden, 0)))
    .orderBy(sections.position, sections.id)
    .all()
  const itemList: ItemLite[] = db
    .select({
      id: items.id,
      sectionId: items.sectionId,
      type: items.type,
      title: items.title,
      url: items.url,
      linkTarget: items.linkTarget,
      fileOpen: items.fileOpen,
      fileName: items.fileName,
      fileSize: items.fileSize,
      fileType: items.fileType,
      hidden: items.hidden,
      completion: items.completion,
      position: items.position,
    })
    .from(items)
    .where(and(eq(items.courseId, id), manage ? undefined : visibleItem()))
    .orderBy(items.position, items.id)
    .all()
  const doneRows = db
    .select({ itemId: completions.itemId })
    .from(completions)
    .where(and(eq(completions.userId, user.id), eq(completions.courseId, id)))
    .all()
  const done = new Set(doneRows.map((r) => r.itemId))
  const sharing = new Set(itemList.filter((it) => it.type === 'screen' && isSharing(it.id)).map((it) => it.id))
  const folders = inlineFolderViews(itemList.filter((it) => it.type === 'folder').map((it) => it.id))

  return c.render(
    <CoursePage
      access={access}
      sectionList={sectionList}
      itemList={itemList}
      done={done}
      sharing={sharing}
      revision={revision}
      codeLanguages={availableCodeLanguages}
      availability={courseAvailability(user, access)}
      folders={folders}
      periods={itemPeriods(id)}
      now={Math.floor(Date.now() / 1000)}
    />,
    {
      title: access.course.title,
    },
  )
}

export async function leave(c: Context<AppEnv>) {
  const id = intParam(c, 'id')
  const access = id && (await getCourseAccess(c, id))
  if (!access || !access.role) return c.notFound()
  const userId = c.var.user!.id

  if (access.role === 'teacher') {
    const teachers = await db.$count(enrollments, and(eq(enrollments.courseId, id), eq(enrollments.role, 'teacher')))
    if (teachers <= 1) return redirectWith(c, `${coursePath(access.course)}/settings`, '最後の教師はコースから退出できません。', 'error')
  }
  db.transaction((tx) => {
    tx.delete(enrollments)
      .where(and(eq(enrollments.courseId, id), eq(enrollments.userId, userId)))
      .run()
    tx.delete(completions)
      .where(and(eq(completions.courseId, id), eq(completions.userId, userId)))
      .run()
  })
  return redirectWith(c, '/dashboard', `「${access.course.title}」から退出しました。`, 'info')
}

export async function settings(c: Context<AppEnv>) {
  const access = await manageAccess(c)
  if (!access) return c.notFound()
  return c.render(<SettingsPage access={access} values={courseValues(access.course)} />, {
    title: `設定 - ${access.course.title}`,
  })
}

export async function updateSettings(c: Context<AppEnv>) {
  const access = await manageAccess(c)
  if (!access) return c.notFound()
  const id = access.course.id
  const form = await readForm(c)
  const result = validate('course', form)
  const errors = result.ok ? (slugTaken(result.values.slug, id) ? { slug: SLUG_TAKEN } : null) : result.errors
  if (!result.ok || errors) {
    c.status(422)
    return c.render(<SettingsPage access={access} values={courseFormValues(form)} errors={errors ?? undefined} />, {
      title: `設定 - ${access.course.title}`,
    })
  }
  const saved = db
    .update(courses)
    .set(courseColumns(result.values))
    .where(eq(courses.id, id))
    .returning({ id: courses.id, slug: courses.slug })
    .get()
  return redirectWith(c, `${coursePath(saved ?? access.course)}/settings`, '設定を保存しました。')
}

const COURSE_IMAGE_LABELS: Record<CourseImageKind, string> = { hero: 'ヒーロー画像', icon: 'コースアイコン' }

const imageKind = (c: Context<AppEnv>): CourseImageKind | null => {
  const kind = c.req.param('kind')
  return kind === 'hero' || kind === 'icon' ? kind : null
}

const currentImage = (course: Course, kind: CourseImageKind) => (kind === 'hero' ? course.heroImage : course.iconImage)

const imageColumn = (kind: CourseImageKind, key: string | null) => (kind === 'hero' ? { heroImage: key } : { iconImage: key })

export async function courseImage(c: Context<AppEnv>) {
  const id = intParam(c, 'id')
  const kind = imageKind(c)
  const access = id && kind && (await getCourseAccess(c, id))
  const key = kind && access && currentImage(access.course, kind)
  // 古い名前を受け付けないのは、差し替え前の URL をキャッシュしたブラウザに新しい画像を古い URL で返さないため
  if (!key || imageName(key) !== c.req.param('name')) return c.notFound()
  return (await serveImage(key)) ?? c.notFound()
}

export async function updateCourseImage(c: Context<AppEnv>) {
  const id = intParam(c, 'id')
  const kind = imageKind(c)
  const access = id && kind && (await getCourseAccess(c, id))
  if (!kind || !access || !access.canManage) return c.notFound()
  const back = `${coursePath(access.course)}/settings`
  const form = validate('image', await readForm(c))
  if (!form.ok) return redirectWith(c, back, firstError(form.errors), 'error')
  const result = await putImage(courseImagePrefix(id, kind), form.values.image)
  if ('error' in result) return redirectWith(c, back, result.error, 'error')
  // access.course の画像を消さないのは、画像を受け取る（await）あいだに別のタブで差し替えられていると、その画像が消されずに残るため
  const latest = db.select().from(courses).where(eq(courses.id, id)).get()
  db.update(courses).set(imageColumn(kind, result.key)).where(eq(courses.id, id)).run()
  inBackground(deleteKeys([latest && currentImage(latest, kind)]))
  return redirectWith(c, back, `${COURSE_IMAGE_LABELS[kind]}を設定しました。`)
}

export async function removeCourseImage(c: Context<AppEnv>) {
  const id = intParam(c, 'id')
  const kind = imageKind(c)
  const access = id && kind && (await getCourseAccess(c, id))
  if (!kind || !access || !access.canManage) return c.notFound()
  db.update(courses).set(imageColumn(kind, null)).where(eq(courses.id, id)).run()
  inBackground(deleteKeys([currentImage(access.course, kind)]))
  return redirectWith(c, `${coursePath(access.course)}/settings`, `${COURSE_IMAGE_LABELS[kind]}を削除しました。`, 'info')
}

export async function remove(c: Context<AppEnv>) {
  const access = await manageAccess(c)
  if (!access) return c.notFound()
  const id = access.course.id
  db.delete(courses).where(eq(courses.id, id)).run()
  inBackground(deleteCourseFiles(id))
  return redirectWith(c, '/dashboard', `「${access.course.title}」を削除しました。`, 'info')
}

export async function revision(c: Context<AppEnv>) {
  const id = intParam(c, 'id')
  const access = id && (await getCourseAccess(c, id))
  if (!access) return c.notFound()
  return c.json({ revision: courseRevision(id) })
}
