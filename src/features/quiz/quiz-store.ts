// 通常モードと Moodle モードの両方が読み込むので、DB を開くモジュールを import しない
import type { QuizGame } from './games'
import { playRoomKey, type PlayRoom } from './play'
import {
  bestScore,
  isMultiQuiz,
  reviewQuiz,
  takeQuestions,
  type QuizAnswerRecord,
  type QuizLook,
  type QuizReviewItem,
  type QuizScore,
  type QuizSettings,
  type QuizTakeQuestion,
} from './quiz'

/** 受験の一覧に出す項目。答えは含めない。pending は採点待ちの問題の数 */
export type QuizAttemptSummary = QuizScore & { id: number; userId: number; passed: number; pending: number; createdAt: number }

type QuizAttempt = QuizAttemptSummary & { answers: QuizAnswerRecord[] }

export type QuizStudent = { id: number; name: string; username: string | null; email: string }

/** 受験を残すときの点数と記録（features/quiz/quiz.ts の gradeQuiz の結果） */
type QuizGraded = QuizScore & { pending: number; records: QuizAnswerRecord[] }

/**
 * 小テストのアイテム 1 つの、受験の記録の置き場所。通常モードは step-learn.db（features/quiz/quiz-items.ts）、
 * Moodle モードは moodle-mode.db（moodle-mode/quiz.ts）に置く
 */
export interface QuizStore {
  /** 学生 1 人の受験（新しい順） */
  listOf(userId: number): QuizAttemptSummary[]
  get(userId: number, id: number): QuizAttempt | undefined
  latest(userId: number): QuizAttempt | undefined
  /** すべての受験（新しい順） */
  listAll(): QuizAttemptSummary[]
  answersOf(ids: number[]): { answers: QuizAnswerRecord[] }[]
  /** 受験を残し、合格したかを返す */
  record(userId: number, graded: QuizGraded, passPercent: number): boolean
  /** 教師が採点したあとの記録で、受験の点数と合否を書き換える */
  regrade(userId: number, id: number, graded: QuizGraded, passPercent: number): void
  /** 受験結果の一覧に並べる学生 */
  listStudents(): QuizStudent[]
  findUser(userId: number): QuizStudent | undefined
}

export type QuizAttemptView = { score: QuizScore; passed: boolean; pending: number; createdAt: number; review: QuizReviewItem[] }

/** アイテムの画面に出す小テスト（features/quiz/components/quiz.tsx の QuizPanel） */
export type QuizView = {
  /** 受験と結果のルートの土台（/courses/:id/items/:iid/quiz） */
  base: string
  /** アイテムの画面 */
  itemUrl: string
  questions: QuizTakeQuestion[]
  passPercent: number
  look: QuizLook
  game: QuizGame
  /** マルチプレイで出すときの、部屋（features/quiz/play.ts の playRoomKey）・1 問の制限時間（秒）・見ている人が進行役（教師）か。1 人ずつ受けるなら null */
  play: { room: string; timeLimit: number; host: boolean } | null
  /** 見ている学生の受験。学生でなければ null */
  mine: {
    count: number
    best: QuizScore | null
    /** いちばん新しい受験。まだ受けていなければ null */
    latest: QuizAttemptView | null
    /** 受けたあとでも、結果ではなく解答の画面を出す */
    retake: boolean
  } | null
}

export function quizViewOf(
  store: QuizStore,
  settings: QuizSettings,
  // room を itemUrl から読まないのは、コースの URL が名前（/courses/<名前>）のことがあり、ID が入っていないため
  {
    itemUrl,
    room,
    userId,
    student,
    host,
    retake,
  }: { itemUrl: string; room: PlayRoom; userId: number; student: boolean; host: boolean; retake: boolean },
): QuizView {
  const { questions, passPercent, showAnswers, look, game } = settings
  const view = {
    base: `${itemUrl}/quiz`,
    itemUrl,
    // 並べ替えの混ぜ方を学生とアイテムで変えるのは、隣の学生やほかのアイテムと同じ並びにしないため
    questions: takeQuestions(questions, `${userId}:${itemUrl}`),
    passPercent,
    look,
    game,
    play: isMultiQuiz(settings) ? { room: playRoomKey(room), timeLimit: settings.timeLimit, host } : null,
  }
  if (!student) return { ...view, mine: null }
  const attempts = store.listOf(userId)
  const latest = store.latest(userId)
  return {
    ...view,
    mine: {
      count: attempts.length,
      best: bestScore(attempts),
      latest: latest
        ? {
            score: { correct: latest.correct, total: latest.total },
            passed: !!latest.passed,
            pending: latest.pending,
            createdAt: latest.createdAt,
            review: reviewQuiz(questions, latest.answers, showAnswers ? 'all' : 'correct'),
          }
        : null,
      retake,
    },
  }
}
