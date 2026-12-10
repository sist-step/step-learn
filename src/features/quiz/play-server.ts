import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import type { Form } from '../../lib/http'
import { isAllowedOrigin } from '../screen/screen-share'
import {
  PLAY_SOCKET_PATH,
  parsePlayRoom,
  playRoomKey,
  type PlayClientEvents,
  type PlayMate,
  type PlayPhase,
  type PlayResult,
  type PlayRoom,
  type PlayServerEvents,
  type PlaySpot,
  type PlayState,
} from './play'
import { answerField, isCorrectAnswer, readQuizAnswer, type QuizQuestion } from './quiz'

// マルチプレイの進み具合（どの問題を出しているか・だれが何と答えたか・だれがどこにいるか）を、小テストごとにメモリに持つ。
// DB に置かないのは、授業の 1 回分だけの状態で、再起動で忘れても、教師がもう一度スタートすれば済むため。受験の記録は、結果を出すときに handlers.tsx が残す。
// このファイルで DB を読まないのは、Moodle モードでも読み込むので、step-learn.db を開くと Moodle モードでも作られてしまうため

/** 通常モード（features/quiz/play-access.ts）と Moodle モード（moodle-mode/quiz.ts）で違う部分 */
type PlaySocketBackend = {
  /** その時点で、その小テストをマルチプレイで開いてよいなら、その人。host は、進行役（教師・管理者）か */
  authorize: (cookie: string | undefined, room: PlayRoom) => Promise<{ id: number; name: string; host: boolean } | null>
}

type Member = {
  name: string
  host: boolean
  /** 宇宙服の色の番号。入り直しても同じ色にするために、切れたあとも覚えておく */
  tone: number
  /** つないでいるタブの数 */
  sockets: number
  spot: PlaySpot | null
  /** 前に知らせてから動いたか */
  moved: boolean
}

type Session = {
  key: string
  phase: PlayPhase
  n: number
  deadline: number
  timer: ReturnType<typeof setTimeout> | null
  /** 出している問題。しめきりの採点はタイマーから走り、設定を読み直せないので、始めたときのものを覚えておく */
  question: QuizQuestion | null
  showAnswers: boolean
  members: Map<number, Member>
  /** 利用者 → 問題の目印 → 答えの欄。時間になるまでは、送り直した答えで上書きする */
  answers: Map<number, Map<string, Form>>
  /** 出し終えた問題の、利用者ごとの結果。入り直した人に見せる */
  results: Map<number, PlayResult>
  tones: number
  /** だれもいなくなった時刻（ミリ秒）。だれかいる間は 0 */
  emptySince: number
}

type SocketData = { room: PlayRoom; key: string; user: { id: number; name: string; host: boolean } }
type PlayServer = Server<PlayClientEvents, PlayServerEvents, Record<string, never>, SocketData>

/** 場所をまとめて知らせる間隔（ミリ秒） */
const TICK = 100
/** 1 人が場所を送れる間隔の下限（ミリ秒）。これより速く送られた分は捨てる */
const MOVE_EVERY = 40
/** しめきりのあとに届いた答えを受け取る猶予（ミリ秒）。通信の遅れで、時間内に押した答えを落とさないため */
const GRACE = 1_500
/** だれもいなくなった部屋を消すまでの時間（ミリ秒）。すぐ消さないのは、教師が再読み込みしただけで、進み具合と答えを失わないため */
const EMPTY_TTL = 30 * 60_000
/** 歩ける範囲の外の数を弾く。間取りは 1 区画 100 m に収まるので、問題の数からは決めない */
const FAR = 100_000
// 権限を変える各処理から接続を切らないのは、受講の取り消し・非表示・ログアウトなど経路が多く、処理を足したときに切り忘れるため
const RECHECK_INTERVAL = 30_000

const sessions = new Map<string, Session>()
let io: PlayServer | null = null

function sessionOf(key: string) {
  let session = sessions.get(key)
  if (!session) {
    session = {
      key,
      phase: 'lobby',
      n: -1,
      deadline: 0,
      timer: null,
      question: null,
      showAnswers: true,
      members: new Map(),
      answers: new Map(),
      results: new Map(),
      tones: 0,
      emptySince: 0,
    }
    sessions.set(key, session)
  }
  return session
}

const present = (session: Session) => [...session.members].filter(([, member]) => member.sockets > 0)

function stateOf(session: Session): PlayState {
  const players = present(session).filter(([, member]) => !member.host)
  const qid = session.question?.id
  return {
    phase: session.phase,
    n: session.n,
    deadline: session.deadline,
    now: Date.now(),
    players: players.length,
    answered: qid ? players.filter(([id]) => session.answers.get(id)?.has(qid)).length : 0,
    correct: [...session.results.values()].filter((result) => result.correct === true).length,
  }
}

const rosterOf = (session: Session): PlayMate[] => present(session).map(([id, { name, tone, host }]) => ({ id, name, tone, host }))

const tell = (session: Session) => void io?.to(session.key).emit('state', stateOf(session))

const ownRoom = (key: string, userId: number) => `${key}:${userId}`

function stopTimer(session: Session) {
  if (session.timer) clearTimeout(session.timer)
  session.timer = null
}

function toLobby(session: Session) {
  stopTimer(session)
  session.phase = 'lobby'
  session.n = -1
  session.question = null
  session.answers = new Map()
  session.results = new Map()
}

/** 出している問題をしめきって、全員の答えを採点し、1 人ずつに結果を知らせる */
function close(session: Session) {
  const q = session.question
  if (session.phase !== 'question' || !q) return false
  stopTimer(session)
  const field = answerField(q)
  // 切れている人も採点するのは、答えを送ってから通信が切れた人が、入り直したときに結果を見られるようにするため
  const ids = new Set([
    ...present(session)
      .filter(([, member]) => !member.host)
      .map(([id]) => id),
    ...session.answers.keys(),
  ])
  session.results = new Map()
  for (const id of ids) {
    const form = session.answers.get(id)?.get(q.id)
    const correct = form ? isCorrectAnswer(q, readQuizAnswer(q, form[field])) : false
    // 不正解の人に解説を出すかは、採点のあとの画面と同じ設定（正解と解説を見せる）に合わせる
    const result = { n: session.n, answered: !!form, correct, explanation: correct !== false || session.showAnswers ? q.explanation : '' }
    session.results.set(id, result)
    io?.to(ownRoom(session.key, id)).emit('result', result)
  }
  session.phase = 'reveal'
  tell(session)
  return true
}

// ---------------------------------------------------------------- 教師の操作と学生の答え（handlers.tsx から呼ぶ）

/** スタート・次の問題。出せる問題がないときと、答えている途中は false */
export function playNext(key: string, questions: readonly QuizQuestion[], timeLimit: number, showAnswers: boolean) {
  const session = sessionOf(key)
  const n = session.phase === 'lobby' ? 0 : session.n + 1
  const question = questions[n]
  if (session.phase === 'question' || !question) return false
  stopTimer(session)
  session.phase = 'question'
  session.n = n
  session.question = question
  session.showAnswers = showAnswers
  session.results = new Map()
  session.deadline = Date.now() + timeLimit * 1000
  session.timer = setTimeout(() => close(session), timeLimit * 1000 + GRACE)
  tell(session)
  return true
}

/** 時間になる前に、しめきる */
export const playClose = (key: string) => close(sessionOf(key))

/** 最初からやり直す。送られた答えは捨てる */
export function playReset(key: string) {
  const session = sessionOf(key)
  toLobby(session)
  tell(session)
  return true
}

/**
 * 最後の問題の結果を出したあとに、遊び終える。利用者ごとの答え（問題の目印 → 答えの欄）を返し、部屋を最初の状態に戻す。
 * 最後の問題まで進んでいなければ null。途中で終えられないのは、出していない問題が、全員の不正解として残るため
 */
export function playFinish(key: string, total: number) {
  const session = sessionOf(key)
  if (session.phase !== 'reveal' || session.n !== total - 1) return null
  const answers = session.answers
  toLobby(session)
  io?.to(key).emit('finished')
  tell(session)
  return answers
}

/** 出ている問題の答えを受け取る。その問題を出していないときと、時間のあとは false */
export function playAnswer(key: string, userId: number, questionId: string, form: Form) {
  const session = sessions.get(key)
  if (session?.phase !== 'question' || session.question?.id !== questionId || Date.now() > session.deadline + GRACE) return false
  const mine = session.answers.get(userId) ?? new Map<string, Form>()
  mine.set(questionId, form)
  session.answers.set(userId, mine)
  tell(session)
  return true
}

// ---------------------------------------------------------------- 接続

const isSpot = (v: unknown): v is PlaySpot =>
  Array.isArray(v) && v.length === 6 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < FAR)

/** 動いた人の場所をまとめて知らせ、だれもいないままの部屋を消す */
function tick() {
  const now = Date.now()
  for (const session of sessions.values()) {
    const spots: [number, ...PlaySpot][] = []
    for (const [id, member] of session.members) {
      if (!member.moved || !member.spot) continue
      member.moved = false
      spots.push([id, ...member.spot])
    }
    // 届かなくても送り直さない（volatile）のは、すぐに次の場所が届き、古い場所をためて送っても意味がないため
    if (spots.length) io?.to(session.key).volatile.emit('spots', spots)
    if (session.emptySince && now - session.emptySince > EMPTY_TTL) {
      stopTimer(session)
      sessions.delete(session.key)
    }
  }
}

export function attachPlaySocket(httpServer: HttpServer, backend: PlaySocketBackend) {
  const server: PlayServer = new Server(httpServer, {
    path: PLAY_SOCKET_PATH,
    serveClient: false,
    maxHttpBufferSize: 1_024,
    allowRequest: (req, callback) => callback(null, isAllowedOrigin(req.headers)),
    // 既定の true にしないのは、開発時の Vite の HMR と画面共有・共同編集も同じサーバーで WebSocket を受けており、その接続まで切られるため
    destroyUpgrade: false,
  })

  server.use(async (socket, next) => {
    try {
      const room = parsePlayRoom((socket.handshake.auth as Partial<Record<string, unknown>>).room)
      const user = room && (await backend.authorize(socket.handshake.headers.cookie, room))
      if (!room || !user) return next(new Error('not_found'))
      socket.data = { room, key: playRoomKey(room), user }
      next()
    } catch (err) {
      next(err instanceof Error ? err : new Error(String(err)))
    }
  })

  server.on('connection', (socket) => {
    const { room, key, user } = socket.data
    const session = sessionOf(key)
    const member = session.members.get(user.id) ?? {
      name: user.name,
      host: user.host,
      tone: session.tones++,
      sockets: 0,
      spot: null,
      moved: false,
    }
    member.name = user.name
    member.host = user.host
    member.sockets++
    session.members.set(user.id, member)
    session.emptySince = 0
    void socket.join([key, ownRoom(key, user.id)])

    const qid = session.question?.id
    socket.emit('hello', {
      id: user.id,
      sent: session.phase === 'question' && !!qid && !!session.answers.get(user.id)?.has(qid),
      result: session.phase === 'reveal' ? (session.results.get(user.id) ?? null) : null,
    })
    server.to(key).emit('roster', rosterOf(session))
    tell(session)
    const spots = present(session).flatMap(([id, other]): [number, ...PlaySpot][] =>
      other.spot && id !== user.id ? [[id, ...other.spot]] : [],
    )
    if (spots.length) socket.emit('spots', spots)

    let movedAt = 0
    socket.on('move', (spot) => {
      const now = Date.now()
      if (!isSpot(spot) || now - movedAt < MOVE_EVERY) return
      movedAt = now
      member.spot = spot
      member.moved = true
    })
    // 区画を -1 にして知らせるのは、名簿からは消さずに（答えた数には入れたまま）、姿だけを消すため
    const away = () => {
      if (!member.spot) return
      member.spot = null
      member.moved = false
      socket.to(key).emit('spots', [[user.id, 0, 0, 0, -1, 0, 0]])
    }
    socket.on('away', away)

    const timer = setInterval(() => {
      backend
        .authorize(socket.handshake.headers.cookie, room)
        .then((current) => {
          if (current?.id !== user.id || current.host !== user.host) socket.disconnect(true)
        })
        .catch((err: unknown) => console.error('[quiz-play] recheck', err))
    }, RECHECK_INTERVAL)

    socket.on('disconnect', () => {
      clearInterval(timer)
      member.sockets--
      if (member.sockets > 0) return
      member.spot = null
      member.moved = false
      if (present(session).length === 0) session.emptySince = Date.now()
      server.to(key).emit('roster', rosterOf(session))
      tell(session)
    })
  })

  // 終了を待たせない（unref）のは、このタイマーだけが残って、サーバーが止まらなくなるのを防ぐため
  setInterval(tick, TICK).unref()

  io = server
  return server
}
