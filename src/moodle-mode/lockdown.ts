import { and, eq, inArray } from 'drizzle-orm'
import type { Context } from 'hono'
import { intParam } from '../lib/http'
import type { LockdownBackend } from '../features/lockdown/handlers'
import { EMPTY_LOCKDOWN, lockdownOfRow, lockdownRowOf, type LockdownStore } from '../features/lockdown/lockdown'
import type { MoodleEnv } from './auth'
import { moodleUrl } from './client'
import { loadCourse, myCourses } from './data'
import { db } from './db'
import { courseLockdowns } from './schema'

/** Moodle モード（moodle-mode.db）の、コース 1 つの PC の制限 */
function lockdownStore(courseId: number): LockdownStore {
  return {
    get() {
      const row = db.select().from(courseLockdowns).where(eq(courseLockdowns.courseId, courseId)).get()
      return row ? lockdownOfRow(row) : EMPTY_LOCKDOWN
    },
    save(patch) {
      const row = lockdownRowOf(patch)
      if (Object.keys(row).length === 0) return
      db.insert(courseLockdowns)
        .values({ courseId, ...row })
        .onConflictDoUpdate({ target: courseLockdowns.courseId, set: row })
        .run()
    },
  }
}

/** Moodle モード: 制限を moodle-mode.db に置き、編集できるか・生徒として参加しているかを Moodle のコースから確かめる */
export const lockdownBackend: LockdownBackend = {
  async resolve(c) {
    const courseId = intParam(c, 'id')
    if (!courseId) return null
    // このアプリのルートに組み込んで呼ばれるので、Context は Moodle モードのもの（トークンを持つ）
    const { access } = await loadCourse(c as Context<MoodleEnv>, courseId)
    if (!access.canManage) return null
    return { access, store: lockdownStore(courseId) }
  },
  async studentCourses(c) {
    const mine = await myCourses(c as Context<MoodleEnv>)
    const ids = mine.filter((course) => course.role === 'student' && !course.canmanage).map((course) => course.id)
    if (!ids.length) return []
    return db
      .select()
      .from(courseLockdowns)
      .where(and(eq(courseLockdowns.enabled, 1), inArray(courseLockdowns.courseId, ids)))
      .all()
      .map((row) => ({ id: row.courseId, settings: lockdownOfRow(row) }))
  },
  // Moodle を開けるままにするのは、ログインと、Moodle の活動（課題・小テストなど）を Moodle の画面で開くため
  alwaysHosts: [new URL(moodleUrl('/')).hostname],
}
