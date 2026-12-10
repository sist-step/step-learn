import { and, eq } from 'drizzle-orm'
import { db } from '../../lib/db'
import { courseLockdowns, enrollments } from '../../lib/schema'
import { EMPTY_LOCKDOWN, lockdownOfRow, lockdownRowOf, type LockdownStore } from './lockdown'

/** 通常モードの置き場所。コース 1 つの PC の制限を course_lockdowns に置く */
export function lockdownStore(courseId: number): LockdownStore {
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

/** userId の人が生徒として参加していて、PC の制限を使っているコース */
export const studentLockdownCourses = (userId: number) =>
  db
    .select({ lockdown: courseLockdowns })
    .from(courseLockdowns)
    .innerJoin(
      enrollments,
      and(eq(enrollments.courseId, courseLockdowns.courseId), eq(enrollments.userId, userId), eq(enrollments.role, 'student')),
    )
    .where(eq(courseLockdowns.enabled, 1))
    .limit(50)
    .all()
    .map(({ lockdown }) => ({ id: lockdown.courseId, settings: lockdownOfRow(lockdown) }))
