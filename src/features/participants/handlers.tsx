import { and, eq, isNotNull, or } from 'drizzle-orm'
import type { Context } from 'hono'
import { RequestContext } from 'hono/jsx-renderer'
import { coursePath } from '../../lib/course-path'
import { getCourseAccess, manageAccess, trackedDoneCount, trackedItemCount } from '../../lib/courses'
import { contains, db } from '../../lib/db'
import { intParam, readFields, redirectWith } from '../../lib/http'
import { groupsOf, membershipsOf } from '../groups/group-items'
import { completions, enrollments, users } from '../../lib/schema'
import { COURSE_ROLE_LABELS, type AppEnv } from '../../lib/types'
import { CANDIDATE_LIMIT, Candidates, ParticipantsPage, type Candidate, type Participant } from './views'

/** 最後の教師を外す・学生に変える操作を防ぐ */
async function isLastTeacher(courseId: number, userId: number) {
  const target = db
    .select({ role: enrollments.role })
    .from(enrollments)
    .where(and(eq(enrollments.courseId, courseId), eq(enrollments.userId, userId)))
    .get()
  if (target?.role !== 'teacher') return false
  return (await db.$count(enrollments, and(eq(enrollments.courseId, courseId), eq(enrollments.role, 'teacher')))) <= 1
}

/** 参加者を絞り込むグループ。'' はすべて、'none' はどのグループにも入っていない人 */
function groupFilterOf(value: string | undefined, groups: { id: number }[]): number | '' | 'none' {
  if (value === 'none' && groups.length) return 'none'
  const id = Number(value)
  return groups.some((g) => g.id === id) ? id : ''
}

export async function list(c: Context<AppEnv>) {
  const id = intParam(c, 'id')
  const access = id && (await getCourseAccess(c, id))
  if (!access) return c.notFound()

  const people: Participant[] = db
    .select({
      id: users.id,
      name: users.name,
      username: users.username,
      email: users.email,
      role: enrollments.role,
      createdAt: enrollments.createdAt,
      done: trackedDoneCount(users.id, enrollments.courseId),
    })
    .from(enrollments)
    .innerJoin(users, eq(users.id, enrollments.userId))
    .where(eq(enrollments.courseId, id))
    .orderBy(users.name)
    .all()
  const totalItems = await trackedItemCount(id)
  const groups = access.canManage ? groupsOf(id) : []
  const filter = groupFilterOf(c.req.query('group'), groups)
  const memberships = groups.length ? membershipsOf(id) : new Map<number, number[]>()
  const groupNames = new Map(groups.map((g) => [g.id, g.name]))
  const shown = people
    .map((p) => ({ ...p, groups: (memberships.get(p.id) ?? []).map((gid) => groupNames.get(gid) ?? '') }))
    .filter((p) => {
      const mine = memberships.get(p.id) ?? []
      return filter === '' || (filter === 'none' ? mine.length === 0 : mine.includes(filter))
    })

  return c.render(
    <ParticipantsPage
      access={access}
      people={shown}
      meId={c.var.user!.id}
      totalItems={totalItems}
      groups={groups}
      groupFilter={filter === '' ? '' : String(filter)}
    />,
    { title: `参加者 - ${access.course.title}` },
  )
}

export async function candidates(c: Context<AppEnv>) {
  const access = await manageAccess(c)
  if (!access) return c.notFound()
  const q = (c.req.query('q') ?? '').trim().slice(0, 100)
  const found: Candidate[] = q
    ? db
        .select({ id: users.id, name: users.name, username: users.username, email: users.email, role: enrollments.role })
        .from(users)
        .leftJoin(enrollments, and(eq(enrollments.userId, users.id), eq(enrollments.courseId, access.course.id)))
        .where(or(contains(users.name, q), contains(users.username, q), contains(users.email, q)))
        .orderBy(isNotNull(enrollments.role), users.name)
        .limit(CANDIDATE_LIMIT + 1)
        .all()
    : []
  // c.render で返さないのは、モーダルの中身だけを差し替えるのにページ全体のレイアウトは要らないため
  return c.html(
    <RequestContext.Provider value={c}>
      <Candidates q={q} users={found} />
    </RequestContext.Provider>,
  )
}

export async function add(c: Context<AppEnv>) {
  const access = await manageAccess(c)
  if (!access) return c.notFound()
  const id = access.course.id
  const back = `${coursePath(access.course)}/participants`
  const fields = await readFields(c, 'participant')
  if (!fields) return c.notFound()
  const { user_id: userId, role } = fields

  const user = db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, userId)).get()
  if (!user) return redirectWith(c, back, 'ユーザーが見つかりませんでした。', 'error')

  const res = db.insert(enrollments).values({ courseId: id, userId: user.id, role }).onConflictDoNothing().run()
  if (!res.changes) return redirectWith(c, back, `${user.name} さんはすでに参加しています。`, 'info')
  return redirectWith(c, back, `${user.name} さんを${COURSE_ROLE_LABELS[role]}として追加しました。`)
}

export async function changeRole(c: Context<AppEnv>) {
  const access = await manageAccess(c)
  const uid = intParam(c, 'uid')
  if (!access || !uid) return c.notFound()
  const id = access.course.id
  const back = `${coursePath(access.course)}/participants`
  const fields = await readFields(c, 'courseRole')
  if (!fields) return c.notFound()
  const { role } = fields
  if (role === 'student' && (await isLastTeacher(id, uid))) {
    return redirectWith(c, back, 'コースには少なくとも1人の教師が必要です。', 'error')
  }
  db.update(enrollments)
    .set({ role })
    .where(and(eq(enrollments.courseId, id), eq(enrollments.userId, uid)))
    .run()
  return redirectWith(c, back, 'ロールを変更しました。')
}

export async function remove(c: Context<AppEnv>) {
  const access = await manageAccess(c)
  const uid = intParam(c, 'uid')
  if (!access || !uid) return c.notFound()
  const id = access.course.id
  const back = `${coursePath(access.course)}/participants`
  if (await isLastTeacher(id, uid)) return redirectWith(c, back, 'コースには少なくとも1人の教師が必要です。', 'error')
  db.transaction((tx) => {
    tx.delete(enrollments)
      .where(and(eq(enrollments.courseId, id), eq(enrollments.userId, uid)))
      .run()
    tx.delete(completions)
      .where(and(eq(completions.courseId, id), eq(completions.userId, uid)))
      .run()
  })
  return redirectWith(c, back, 'コースから外しました。', 'info')
}
