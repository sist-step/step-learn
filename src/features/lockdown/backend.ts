import { config } from '../../lib/config'
import { manageAccess } from '../../lib/courses'
import { lockdownStore, studentLockdownCourses } from './lockdown-items'
import type { LockdownBackend } from './handlers'

/** Microsoft アカウントでログインするときに通るサイト。ブロックの間も、ログインし直せるようにする */
const MICROSOFT_LOGIN_HOSTS = ['login.microsoftonline.com', 'login.live.com', 'login.microsoft.com']

/** 通常モード: 制限を step-learn.db に置き、権限をコースの参加者から確かめる */
export const backend: LockdownBackend = {
  async resolve(c) {
    const access = await manageAccess(c)
    return access && { access, store: lockdownStore(access.course.id) }
  },
  async studentCourses(c) {
    const user = c.var.user!
    // 管理者に制限をかけないのは、管理者は参加しているどのコースも教師と同じに管理できるため
    return user.role === 'admin' ? [] : studentLockdownCourses(user.id)
  },
  alwaysHosts: config.microsoft ? MICROSOFT_LOGIN_HOSTS : [],
}
