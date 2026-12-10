import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import type { Form } from '../../lib/http'
import { isAllowedOrigin } from '../screen/screen-share'
import {
  AWAY_SPOT,
  PLAY_POINTS,
  PLAY_SOCKET_PATH,
  isPlayPhase,
  parsePlayRoom,
  playRoomKey,
  type PlayBreakdown,
  type PlayClientEvents,
  type PlayMate,
  type PlayOptions,
  type PlayPhase,
  type PlayRanking,
  type PlayResult,
  type PlayRoom,
  type PlayServerEvents,
  type PlaySpot,
  type PlayState,
  type PlayTally,
} from './play'
import { answerField, isCorrectAnswer, readQuizAnswer, type QuizQuestion } from './quiz'

// マルチプレイの進み具合（どの問題を出しているか・だれが何と答えたか・得点・だれがどこにいるか）を、小テストごとにメモリに持つ。
// 進み具合と答えは、変わるたびに置き場所（PlayStore）にも写す。授業の途中でサーバーを再起動しても、同じ問題から続けられるようにするため。
// 受験の記録は、結果を出すときに handlers.tsx が残す。
// このファイルで DB を読まないのは、Moodle モードでも読み込むので、step-learn.db を開くと Moodle モードでも作られてしまうため

/** 再起動をまたいで残す、進み具合の写し。場所（spot）は残さない。つなぎ直した人が、すぐに送り直すため */
export type PlaySnapshot = {
  version: 1
  savedAt: number
  phase: PlayPhase
  n: number
  deadline: number
  openedAt: number
  question: QuizQuestion | null
  options: PlayOptions
  members: [id: number, name: string, host: boolean, tone: number, team: number][]
  answers: [id: number, entries: [questionId: string, form: Form, at: number][]][]
  results: [id: number, result: PlayResult][]
  scores: [id: number, score: number][]
  ranking: PlayRanking | null
  breakdown: PlayBreakdown | null
}

/** 進み具合の写しの置き場所。load は、置いた写しをそのまま返す（形は restore が確かめる） */
export type PlayStore = {
  load: (room: PlayRoom) => unknown
  save: (room: PlayRoom, snapshot: PlaySnapshot) => void
  remove: (room: PlayRoom) => void
}

/** 通常モード（features/quiz/play-access.ts）と Moodle モード（moodle-mode/quiz.ts）で違う部分 */
type PlaySocketBackend = {
  /** その時点で、その小テストをマルチプレイで開いてよいなら、その人と、進め方の設定。host は、進行役（教師・管理者）か */
  authorize: (
    cookie: string | undefined,
    room: PlayRoom,
  ) => Promise<{ id: number; name: string; host: boolean; options: PlayOptions } | null>
  /** なければ、メモリだけに持つ（再起動で忘れる） */
  store?: PlayStore
}

type Member = {
  name: string
  host: boolean
  /** 宇宙服の色の番号。入り直しても同じ色にするために、切れたあとも覚えておく */
  tone: number
  /** チームの番号。分けていなければ −1 */
  team: number
  /** つないでいるタブの数 */
  sockets: number
  spot: PlaySpot | null
  /** 前に知らせてから動いたか */
  moved: boolean
}

/** 送られた答えと、送った時刻（ミリ秒）。時刻は、速さの得点に使う */
type Entry = { form: Form; at: number }

type Session = {
  key: string
  room: PlayRoom
  phase: PlayPhase
  n: number
  deadline: number
  /** 出している問題を出した時刻（ミリ秒） */
  openedAt: number
  timer: ReturnType<typeof setTimeout> | null
  /** 出している問題。しめきりの採点はタイマーから走り、設定を読み直せないので、始めたときのものを覚えておく */
  question: QuizQuestion | null
  options: PlayOptions
  members: Map<number, Member>
  /** 利用者 → 問題の目印 → 答え。時間になるまでは、送り直した答えで上書きする */
  answers: Map<number, Map<string, Entry>>
  /** 出し終えた問題の、利用者ごとの結果。入り直した人に見せる */
  results: Map<number, PlayResult>
  /** 利用者ごとの得点の合計 */
  scores: Map<number, number>
  ranking: PlayRanking | null
  breakdown: PlayBreakdown | null
  tones: number
  /** 全員が答えたので、しめきりを早めたか */
  hurried: boolean
  /** 置き場所に写していない変更があるか */
  unsaved: boolean
  /** だれもいなくなった時刻（ミリ秒）。だれかいる間は 0 */
  emptySince: number
}

type SocketData = {
  room: PlayRoom
  key: string
  user: { id: number; name: string; host: boolean; options: PlayOptions }
  watching: boolean
}
type PlayServer = Server<PlayClientEvents, PlayServerEvents, Record<string, never>, SocketData>

/** 場所をまとめて知らせる間隔（ミリ秒） */
const TICK = 100
/** 1 人が場所を送れる間隔の下限（ミリ秒）。これより速く送られた分は捨てる */
const MOVE_EVERY = 40
/** しめきりのあとに届いた答えを受け取る猶予（ミリ秒）。通信の遅れで、時間内に押した答えを落とさないため */
const GRACE = 1_500
/** 全員が答えてから、しめきるまでの時間（ミリ秒）。すぐにしめきらないのは、最後の人の画面に「送った」が出る前に結果に変わるため */
const HURRY = 1_200
/** 答えが届くたびに写さないで、まとめて写す間隔（ミリ秒）。クラスの全員の答えが数秒に集まるため */
const SAVE_EVERY = 1_000
/** だれもいなくなった部屋を消すまでの時間（ミリ秒）。すぐ消さないのは、教師が再読み込みしただけで、進み具合と答えを失わないため */
const EMPTY_TTL = 30 * 60_000
/** 歩ける範囲の外の数を弾く。間取りは 1 区画 100 m に収まるので、問題の数からは決めない */
const FAR = 100_000
/** 順位に名前を出す人数 */
const TOP = 5
// 権限を変える各処理から接続を切らないのは、受講の取り消し・非表示・ログアウトなど経路が多く、処理を足したときに切り忘れるため
const RECHECK_INTERVAL = 30_000

const DEFAULT_OPTIONS: PlayOptions = { timeLimit: 60, showAnswers: true, autoClose: false, ranking: true, teams: 0 }

const sessions = new Map<string, Session>()
let io: PlayServer | null = null
let store: PlayStore | null = null
let savedAt = 0

const ownRoom = (key: string, userId: number) => `${key}:${userId}`
const hostRoom = (key: string) => `${key}:host`

// ---------------------------------------------------------------- 置き場所

const isSnapshot = (v: unknown): v is PlaySnapshot => {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Partial<PlaySnapshot>
  return (
    s.version === 1 &&
    isPlayPhase(s.phase) &&
    typeof s.savedAt === 'number' &&
    typeof s.options === 'object' &&
    [s.members, s.answers, s.results, s.scores].every((list) => Array.isArray(list))
  )
}

const snapshotOf = (session: Session): PlaySnapshot => ({
  version: 1,
  savedAt: Date.now(),
  phase: session.phase,
  n: session.n,
  deadline: session.deadline,
  openedAt: session.openedAt,
  question: session.question,
  options: session.options,
  members: [...session.members].map(([id, m]) => [id, m.name, m.host, m.tone, m.team]),
  answers: [...session.answers].map(([id, entries]) => [id, [...entries].map(([qid, entry]) => [qid, entry.form, entry.at])]),
  results: [...session.results],
  scores: [...session.scores],
  ranking: session.ranking,
  breakdown: session.breakdown,
})

/** 最初の状態（スタートの前で、答えも得点もない）か。写しを残す意味がない */
const isFresh = (session: Session) => session.phase === 'lobby' && session.answers.size === 0 && session.scores.size === 0

function save(session: Session) {
  session.unsaved = false
  if (!store) return
  try {
    if (isFresh(session)) store.remove(session.room)
    else store.save(session.room, snapshotOf(session))
  } catch (err) {
    // 写せなくても進行は止めない。メモリの進み具合で、授業は続けられる
    console.error('[quiz-play] save', err)
  }
}

function restore(session: Session) {
  let saved: unknown = null
  try {
    saved = store?.load(session.room) ?? null
  } catch (err) {
    console.error('[quiz-play] load', err)
  }
  if (!isSnapshot(saved) || Date.now() - saved.savedAt > EMPTY_TTL) return
  session.phase = saved.phase
  session.n = saved.n
  session.deadline = saved.deadline
  session.openedAt = saved.openedAt
  session.question = saved.question
  session.options = saved.options
  session.ranking = saved.ranking
  session.breakdown = saved.breakdown
  for (const [id, name, host, tone, team] of saved.members) {
    session.members.set(id, { name, host, tone, team, sockets: 0, spot: null, moved: false })
    session.tones = Math.max(session.tones, tone + 1)
  }
  for (const [id, entries] of saved.answers) session.answers.set(id, new Map(entries.map(([qid, form, at]) => [qid, { form, at }])))
  session.results = new Map(saved.results)
  session.scores = new Map(saved.scores)
  // 止まっていた間に時間を過ぎていたら、すぐにしめきる
  if (session.phase === 'question') session.timer = setTimeout(() => close(session), Math.max(0, session.deadline + GRACE - Date.now()))
  // だれも戻ってこなければ、ほかの部屋と同じ時間で消す
  session.emptySince = Date.now()
}

// ---------------------------------------------------------------- 進み具合

function sessionOf(key: string) {
  let session = sessions.get(key)
  if (!session) {
    session = {
      key,
      room: parsePlayRoom(key) ?? { courseId: 0, itemId: 0 },
      phase: 'lobby',
      n: -1,
      deadline: 0,
      openedAt: 0,
      timer: null,
      question: null,
      options: DEFAULT_OPTIONS,
      members: new Map(),
      answers: new Map(),
      results: new Map(),
      scores: new Map(),
      ranking: null,
      breakdown: null,
      tones: 0,
      hurried: false,
      unsaved: false,
      emptySince: 0,
    }
    sessions.set(key, session)
    restore(session)
  }
  return session
}

const present = (session: Session) => [...session.members].filter(([, member]) => member.sockets > 0)
const players = (session: Session) => present(session).filter(([, member]) => !member.host)

const sentIds = (session: Session) => {
  const qid = session.question?.id
  return qid ? [...session.answers].filter(([, entries]) => entries.has(qid)).map(([id]) => id) : []
}

function stateOf(session: Session): PlayState {
  const here = players(session)
  const sent = new Set(sentIds(session))
  return {
    phase: session.phase,
    n: session.n,
    deadline: session.deadline,
    now: Date.now(),
    players: here.length,
    answered: here.filter(([id]) => sent.has(id)).length,
    correct: [...session.results.values()].filter((result) => result.correct === true).length,
    ranking: session.options.ranking,
    teams: session.options.teams,
  }
}

const rosterOf = (session: Session): PlayMate[] =>
  present(session).map(([id, { name, tone, host, team }]) => ({ id, name, tone, host, team }))

const tallyOf = (session: Session): PlayTally => ({ n: session.n, sent: session.phase === 'question' ? sentIds(session) : [] })

function tell(session: Session) {
  io?.to(session.key).emit('state', stateOf(session))
  io?.to(hostRoom(session.key)).emit('tally', tallyOf(session))
}

function stopTimer(session: Session) {
  if (session.timer) clearTimeout(session.timer)
  session.timer = null
}

function toLobby(session: Session) {
  stopTimer(session)
  session.phase = 'lobby'
  session.n = -1
  session.question = null
  session.hurried = false
  session.answers = new Map()
  session.results = new Map()
  session.scores = new Map()
  session.ranking = null
  session.breakdown = null
}

/**
 * チームに分ける。入った順に、人数の少ないチームへ入れる。チームの数が変わったら、全員を分け直す。
 * スタートのあとは分け直さないのは、途中で色と得点の入るチームが変わってしまうため（あとから入った人だけを入れる）
 */
function assignTeams(session: Session, teams: number) {
  const students = [...session.members.values()].filter((member) => !member.host)
  if (teams !== session.options.teams && session.phase === 'lobby') for (const member of students) member.team = -1
  for (const member of session.members.values()) if (member.host || teams === 0) member.team = -1
  if (teams === 0) return
  const sizes = Array.from({ length: teams }, (_, team) => students.filter((member) => member.team === team).length)
  for (const member of students) {
    if (member.team >= 0 && member.team < teams) continue
    member.team = sizes.indexOf(Math.min(...sizes))
    sizes[member.team]++
  }
}

/** 設定を今のものにする。スタートの前に変えた設定（チームの数など）を、入り直さなくても映すため */
function setOptions(session: Session, options: PlayOptions) {
  assignTeams(session, options.teams)
  session.options = options
}

/** 全員の得点から、順位（上位の人と、チームごとの平均）を作る */
function rankingOf(session: Session, ids: ReadonlySet<number>): PlayRanking {
  const rows = [...ids].map((id) => {
    const member = session.members.get(id)
    return { id, name: member?.name ?? '', score: session.scores.get(id) ?? 0, team: member?.team ?? -1 }
  })
  const teams = Array.from({ length: session.options.teams }, (_, team) => {
    const mine = rows.filter((row) => row.team === team)
    return { team, members: mine.length, score: mine.length ? Math.round(mine.reduce((sum, row) => sum + row.score, 0) / mine.length) : 0 }
  })
  return {
    n: session.n,
    top: session.options.ranking ? rows.toSorted((a, b) => b.score - a.score).slice(0, TOP) : [],
    teams: teams.toSorted((a, b) => b.score - a.score),
  }
}

/** しめきった問題の集計（進行役に見せる） */
function breakdownOf(session: Session, q: QuizQuestion, ids: ReadonlySet<number>): PlayBreakdown {
  const field = answerField(q)
  const results = [...ids].map((id) => session.results.get(id))
  const picks = [...ids].map((id) => {
    const form = session.answers.get(id)?.get(q.id)?.form
    return form ? readQuizAnswer(q, form[field]) : null
  })
  return {
    n: session.n,
    right: results.filter((r) => r?.correct === true).length,
    wrong: results.filter((r) => r?.answered && r.correct === false).length,
    pending: results.filter((r) => r?.answered && r.correct === null).length,
    blank: results.filter((r) => !r?.answered).length,
    choices:
      q.kind === 'choice'
        ? q.choices.map((text, i) => ({
            text,
            count: picks.filter((pick) => (Array.isArray(pick) ? (pick as number[]).includes(i) : pick === i)).length,
            right: q.answers.includes(i),
          }))
        : null,
  }
}

/** 出している問題をしめきって、全員の答えを採点し、1 人ずつに結果を知らせる */
function close(session: Session) {
  const q = session.question
  if (session.phase !== 'question' || !q) return false
  stopTimer(session)
  const field = answerField(q)
  const span = session.options.timeLimit * 1000
  // 切れている人も採点するのは、答えを送ってから通信が切れた人が、入り直したときに結果を見られるようにするため
  const ids = new Set([...players(session).map(([id]) => id), ...session.answers.keys(), ...session.scores.keys()])
  const graded = [...ids].map((id) => {
    const entry = session.answers.get(id)?.get(q.id)
    const correct = entry ? isCorrectAnswer(q, readQuizAnswer(q, entry.form[field])) : false
    // 速く答えたほど高くする。送り直したら、送り直した時刻で数える
    const quick = entry ? Math.min(1, Math.max(0, 1 - (entry.at - session.openedAt) / span)) : 0
    const gain = correct === true ? PLAY_POINTS.right + Math.round(PLAY_POINTS.speed * quick) : 0
    session.scores.set(id, (session.scores.get(id) ?? 0) + gain)
    return { id, answered: !!entry, correct, gain }
  })
  session.results = new Map()
  for (const { id, answered, correct, gain } of graded) {
    const score = session.scores.get(id) ?? 0
    const shown = session.options.ranking
    const result: PlayResult = {
      n: session.n,
      answered,
      correct,
      // 不正解の人に解説を出すかは、採点のあとの画面と同じ設定（正解と解説を見せる）に合わせる
      explanation: correct !== false || session.options.showAnswers ? q.explanation : '',
      gain: shown ? gain : 0,
      score: shown ? score : 0,
      // 同じ得点の人は、同じ順位にする
      rank: shown ? 1 + [...ids].filter((other) => (session.scores.get(other) ?? 0) > score).length : 0,
    }
    session.results.set(id, result)
    io?.to(ownRoom(session.key, id)).emit('result', result)
  }
  session.phase = 'reveal'
  session.hurried = false
  session.ranking = session.options.ranking || session.options.teams > 0 ? rankingOf(session, ids) : null
  session.breakdown = breakdownOf(session, q, ids)
  if (session.ranking) io?.to(session.key).emit('ranking', session.ranking)
  io?.to(hostRoom(session.key)).emit('breakdown', session.breakdown)
  tell(session)
  save(session)
  return true
}

/** 全員が答えたらしめきる設定で、入っている学生の全員が答えていたら、しめきりを早める */
function hurry(session: Session) {
  if (!session.options.autoClose || session.phase !== 'question' || session.hurried) return
  const here = players(session)
  const sent = new Set(sentIds(session))
  if (here.length === 0 || !here.every(([id]) => sent.has(id))) return
  session.hurried = true
  stopTimer(session)
  session.deadline = Math.min(session.deadline, Date.now() + HURRY)
  session.timer = setTimeout(() => close(session), HURRY)
}

// ---------------------------------------------------------------- 教師の操作と学生の答え（handlers.tsx から呼ぶ）

/** スタート・次の問題。出せる問題がないときと、答えている途中は false */
export function playNext(key: string, questions: readonly QuizQuestion[], options: PlayOptions) {
  const session = sessionOf(key)
  const n = session.phase === 'lobby' ? 0 : session.n + 1
  const question = questions[n]
  if (session.phase === 'question' || !question) return false
  stopTimer(session)
  setOptions(session, options)
  session.phase = 'question'
  session.n = n
  session.question = question
  session.results = new Map()
  session.hurried = false
  session.openedAt = Date.now()
  session.deadline = session.openedAt + options.timeLimit * 1000
  session.timer = setTimeout(() => close(session), options.timeLimit * 1000 + GRACE)
  io?.to(key).emit('roster', rosterOf(session))
  tell(session)
  save(session)
  return true
}

/** 時間になる前に、しめきる */
export const playClose = (key: string) => close(sessionOf(key))

/** 最初からやり直す。送られた答えと得点は捨てる */
export function playReset(key: string) {
  const session = sessionOf(key)
  toLobby(session)
  tell(session)
  save(session)
  return true
}

/**
 * 最後の問題の結果を出したあとに、遊び終える。利用者ごとの答え（問題の目印 → 答えの欄）を返し、部屋を最初の状態に戻す。
 * 最後の問題まで進んでいなければ null。途中で終えられないのは、出していない問題が、全員の不正解として残るため
 */
export function playFinish(key: string, total: number) {
  const session = sessionOf(key)
  if (session.phase !== 'reveal' || session.n !== total - 1) return null
  const answers = new Map([...session.answers].map(([id, entries]) => [id, new Map([...entries].map(([qid, entry]) => [qid, entry.form]))]))
  toLobby(session)
  io?.to(key).emit('finished')
  tell(session)
  save(session)
  return answers
}

/** 出ている問題の答えを受け取る。その問題を出していないときと、時間のあとは false */
export function playAnswer(key: string, userId: number, questionId: string, form: Form) {
  const session = sessions.get(key)
  if (session?.phase !== 'question' || session.question?.id !== questionId || Date.now() > session.deadline + GRACE) return false
  const mine = session.answers.get(userId) ?? new Map<string, Entry>()
  mine.set(questionId, { form, at: Date.now() })
  session.answers.set(userId, mine)
  session.unsaved = true
  hurry(session)
  tell(session)
  return true
}

// ---------------------------------------------------------------- 接続

const isSpot = (v: unknown): v is PlaySpot =>
  Array.isArray(v) && v.length === AWAY_SPOT.length && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < FAR)

/** 動いた人の場所をまとめて知らせ、答えを置き場所に写し、だれもいないままの部屋を消す */
function tick() {
  const now = Date.now()
  const saving = now - savedAt > SAVE_EVERY
  if (saving) savedAt = now
  for (const session of sessions.values()) {
    const spots: [number, ...PlaySpot][] = []
    for (const [id, member] of session.members) {
      if (!member.moved || !member.spot) continue
      member.moved = false
      spots.push([id, ...member.spot])
    }
    // 届かなくても送り直さない（volatile）のは、すぐに次の場所が届き、古い場所をためて送っても意味がないため
    if (spots.length) io?.to(session.key).volatile.emit('spots', spots)
    if (saving && session.unsaved) save(session)
    if (session.emptySince && now - session.emptySince > EMPTY_TTL) {
      stopTimer(session)
      sessions.delete(session.key)
      try {
        store?.remove(session.room)
      } catch (err) {
        console.error('[quiz-play] remove', err)
      }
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
      const auth = socket.handshake.auth as Partial<Record<string, unknown>>
      const room = parsePlayRoom(auth.room)
      const user = room && (await backend.authorize(socket.handshake.headers.cookie, room))
      if (!room || !user) return next(new Error('not_found'))
      // 見るだけ（投影用の画面）でつなげるのは、進行役だけ。学生に、ほかの人の答えの様子を見せないため
      socket.data = { room, key: playRoomKey(room), user, watching: auth.watch === true && user.host }
      next()
    } catch (err) {
      next(err instanceof Error ? err : new Error(String(err)))
    }
  })

  server.on('connection', (socket) => {
    const { room, key, user, watching } = socket.data
    const session = sessionOf(key)
    // スタートの前は、つないだ人が読んだ設定に合わせる。教師が設定を変えて開き直したときに、チームの数などを映すため
    if (session.phase === 'lobby') setOptions(session, user.options)

    const recheck = setInterval(() => {
      backend
        .authorize(socket.handshake.headers.cookie, room)
        .then((current) => {
          if (current?.id !== user.id || current.host !== user.host) socket.disconnect(true)
        })
        .catch((err: unknown) => console.error('[quiz-play] recheck', err))
    }, RECHECK_INTERVAL)

    /** つないだ人に、いまの様子をまとめて知らせる */
    const greet = () => {
      socket.emit('roster', rosterOf(session))
      socket.emit('state', stateOf(session))
      if (session.phase === 'reveal' && session.ranking) socket.emit('ranking', session.ranking)
      if (!user.host) return
      socket.emit('tally', tallyOf(session))
      if (session.phase === 'reveal' && session.breakdown) socket.emit('breakdown', session.breakdown)
    }

    // 投影用の画面は、名簿にも人数にも入れない
    if (watching) {
      void socket.join([key, hostRoom(key)])
      greet()
      socket.on('disconnect', () => clearInterval(recheck))
      return
    }

    const member = session.members.get(user.id) ?? {
      name: user.name,
      host: user.host,
      tone: session.tones++,
      team: -1,
      sockets: 0,
      spot: null,
      moved: false,
    }
    member.name = user.name
    member.host = user.host
    member.sockets++
    session.members.set(user.id, member)
    assignTeams(session, session.options.teams)
    session.emptySince = 0
    session.unsaved = true
    void socket.join(user.host ? [key, ownRoom(key, user.id), hostRoom(key)] : [key, ownRoom(key, user.id)])

    const qid = session.question?.id
    socket.emit('hello', {
      id: user.id,
      team: member.team,
      score: session.options.ranking ? (session.scores.get(user.id) ?? 0) : 0,
      sent: session.phase === 'question' && !!qid && !!session.answers.get(user.id)?.has(qid),
      result: session.phase === 'reveal' ? (session.results.get(user.id) ?? null) : null,
    })
    server.to(key).emit('roster', rosterOf(session))
    tell(session)
    greet()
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
      socket.to(key).emit('spots', [[user.id, ...AWAY_SPOT]])
    }
    socket.on('away', away)

    socket.on('disconnect', () => {
      clearInterval(recheck)
      member.sockets--
      if (member.sockets > 0) return
      member.spot = null
      member.moved = false
      if (present(session).length === 0) session.emptySince = Date.now()
      server.to(key).emit('roster', rosterOf(session))
      // ここでは早めない（答えていない人が抜けて、残りの全員が答え終えていても）。通信が一瞬切れただけの人が、戻る前にしめきられるため
      tell(session)
    })
  })

  // 終了を待たせない（unref）のは、このタイマーだけが残って、サーバーが止まらなくなるのを防ぐため
  setInterval(tick, TICK).unref()

  io = server
  store = backend.store ?? null
  return server
}
