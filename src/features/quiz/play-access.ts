import type { Server as HttpServer } from 'node:http'
import { userFromCookieHeader } from '../../lib/auth'
import { openItemFor } from '../../lib/item-access'
import { eq } from 'drizzle-orm'
import { db } from '../../lib/db'
import { quizPlays } from '../../lib/schema'
import { playOptionsOf, type PlayRoom } from './play'
import { attachPlaySocket, type PlayStore } from './play-server'
import { isMultiQuiz } from './quiz'
import { getQuizSettings } from './quiz-items'

/** 通常モード: マルチプレイの小テストを開ける人か、コースの参加者から確かめる */
async function authorize(cookie: string | undefined, { courseId, itemId }: PlayRoom) {
  const user = await userFromCookieHeader(cookie)
  const opened = user && (await openItemFor(user, 'quiz', itemId))
  const settings = user && opened ? getQuizSettings(itemId) : null
  if (!user || !opened || !settings || opened.item.courseId !== courseId || !isMultiQuiz(settings)) return null
  return { id: user.id, name: user.name, host: opened.access.canManage, options: playOptionsOf(settings) }
}

/** 進み具合の写しを、アイテムごとに 1 行で置く。アイテムを消すと、一緒に消える */
const store: PlayStore = {
  load: ({ itemId }) => db.select({ state: quizPlays.state }).from(quizPlays).where(eq(quizPlays.itemId, itemId)).get()?.state ?? null,
  save: ({ itemId }, state) =>
    void db.insert(quizPlays).values({ itemId, state }).onConflictDoUpdate({ target: quizPlays.itemId, set: { state } }).run(),
  remove: ({ itemId }) => void db.delete(quizPlays).where(eq(quizPlays.itemId, itemId)).run(),
}

export const attach = (httpServer: HttpServer) => attachPlaySocket(httpServer, { authorize, store })
