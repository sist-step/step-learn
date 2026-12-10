import type { Server as HttpServer } from 'node:http'
import { userFromCookieHeader } from '../../lib/auth'
import { openItemFor } from '../../lib/item-access'
import type { PlayRoom } from './play'
import { attachPlaySocket } from './play-server'
import { isMultiQuiz } from './quiz'
import { getQuizSettings } from './quiz-items'

/** 通常モード: マルチプレイの小テストを開ける人か、コースの参加者から確かめる */
async function authorize(cookie: string | undefined, { courseId, itemId }: PlayRoom) {
  const user = await userFromCookieHeader(cookie)
  const opened = user && (await openItemFor(user, 'quiz', itemId))
  if (!user || !opened || opened.item.courseId !== courseId || !isMultiQuiz(getQuizSettings(itemId))) return null
  return { id: user.id, name: user.name, host: opened.access.canManage }
}

export const attach = (httpServer: HttpServer) => attachPlaySocket(httpServer, { authorize })
