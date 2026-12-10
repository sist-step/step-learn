// マルチプレイ（ゲームの見た目を、クラスの全員で同じ進み具合で遊ぶ）の、サーバーとブラウザで同じものを使う型。
// 進み具合はサーバー（play-server.ts）が持ち、ブラウザ（play-client.ts・board-client.ts）はそれを映すだけにする

import type { QuizSettings } from './quiz'

export const PLAY_SOCKET_PATH = '/quiz-io/'

/** 小テスト 1 つの部屋。コースとアイテムの ID（Moodle モードは Moodle のコースと活動の ID） */
export type PlayRoom = { courseId: number; itemId: number }

export const playRoomKey = ({ courseId, itemId }: PlayRoom) => `${courseId}:${itemId}`

export function parsePlayRoom(key: unknown): PlayRoom | null {
  const match = typeof key === 'string' ? /^(\d+):(\d+)$/.exec(key) : null
  const courseId = Number(match?.[1])
  const itemId = Number(match?.[2])
  return Number.isSafeInteger(courseId) && Number.isSafeInteger(itemId) && courseId > 0 && itemId > 0 ? { courseId, itemId } : null
}

/** lobby: 教師のスタートを待つ。question: 制限時間のあいだ答える。reveal: 採点の結果を出して、ゲートを開ける */
export const PLAY_PHASES = ['lobby', 'question', 'reveal'] as const

export type PlayPhase = (typeof PLAY_PHASES)[number]

export const isPlayPhase = (v: unknown): v is PlayPhase => PLAY_PHASES.some((phase) => phase === v)

/** 教師の操作。next: スタート・次の問題。close: しめきる。finish: 結果を出す。reset: 最初からやり直す */
export const PLAY_OPS = ['next', 'close', 'finish', 'reset'] as const

export type PlayOp = (typeof PLAY_OPS)[number]

/** 小テストの設定のうち、進め方を決めるもの。秒・全員が答えたらしめきるか・得点と順位を出すか・チームの数（0 は、分けない） */
export type PlayOptions = { timeLimit: number; showAnswers: boolean; autoClose: boolean; ranking: boolean; teams: number }

export const playOptionsOf = (
  settings: Pick<QuizSettings, 'timeLimit' | 'showAnswers' | 'autoClose' | 'ranking' | 'teams'>,
): PlayOptions => ({
  timeLimit: settings.timeLimit,
  showAnswers: settings.showAnswers === 1,
  autoClose: settings.autoClose === 1,
  ranking: settings.ranking === 1,
  teams: settings.teams,
})

/** チームの名前と、宇宙服の色。並びは、設定のチームの数（2〜4）の先頭から使う */
export const PLAY_TEAMS = [
  { name: '赤', color: 0xff5d4a },
  { name: '青', color: 0x5b8cff },
  { name: '緑', color: 0x5fe07a },
  { name: '黄', color: 0xffd84a },
] as const

/** 正解で入る点（速さによらない分）と、速さで足す点の上限。時間いっぱいで答えると、足す点は 0 になる */
export const PLAY_POINTS = { right: 500, speed: 500 }

/** 頭の上に出せるスタンプ（リアクション）。並びが、キーの 1〜4 */
export const PLAY_EMOTES = ['👍', '😆', '🤔', '👏'] as const

export type PlayState = {
  phase: PlayPhase
  /** 出している（出し終えた）問題の番号。lobby では -1 */
  n: number
  /** question のしめきり（サーバーの時刻、ミリ秒） */
  deadline: number
  /** サーバーの今の時刻（ミリ秒）。端末の時計のずれを直すために送る */
  now: number
  /** 入っている学生の数と、そのうち答えを送った数 */
  players: number
  answered: number
  /** reveal で、正解した数 */
  correct: number
  /** 得点と順位を出すか・チームの数（0 は、分けない） */
  ranking: boolean
  teams: number
}

/** team は、チームの番号（分けていなければ −1） */
export type PlayMate = { id: number; name: string; tone: number; host: boolean; team: number }

/**
 * いる場所。x・z・向き・区画・端末を開いているか（0 / 1）・ジャンプした回数・立っている床の高さ・集めたものの数・スタンプ。
 * 名前を付けないのは、1 秒に何度も全員分を送るため。
 * 跳んでいる高さではなく回数を送るのは、1 秒に 10 回の知らせでは、跳んでいる間の高さを数点しか拾えず、動きががたつくため（受け取った側が跳ばせる）。
 * スタンプは「出した回数 × 8 + 種類」。別の知らせにしないのは、場所と一緒に届けば、取りこぼしても次の知らせで出せるため
 */
export type PlaySpot = [
  x: number,
  z: number,
  yaw: number,
  stage: number,
  busy: number,
  hops: number,
  floor: number,
  found: number,
  emote: number,
]

/** いなくなった人の場所（区画が −1） */
export const AWAY_SPOT: PlaySpot = [0, 0, 0, -1, 0, 0, 0, 0, 0]

/**
 * 自分の答えの採点の結果。correct が null なら、教師の採点待ち（記述）。
 * gain はこの問題で入った点、score は合計、rank は順位（1 始まり。得点を出さない設定なら、どれも 0）
 */
export type PlayResult = {
  n: number
  answered: boolean
  correct: boolean | null
  explanation: string
  gain: number
  score: number
  rank: number
}

/** しめきったあとの順位。top は上位の人、teams はチームごとの得点（メンバーの平均）の高い順 */
export type PlayRanking = {
  n: number
  top: { id: number; name: string; score: number; team: number }[]
  teams: { team: number; score: number; members: number }[]
}

/** 進行役（教師）だけに知らせる、出している問題の様子。sent は、答えを送った人の ID */
export type PlayTally = { n: number; sent: number[] }

/**
 * 進行役だけに知らせる、しめきった問題の集計。blank は答えなかった人、pending は採点待ち。
 * choices は、選択の問題で、選択肢ごとに選んだ人数（問題に書いた並び。right は正解の選択肢か）
 */
export type PlayBreakdown = {
  n: number
  right: number
  wrong: number
  pending: number
  blank: number
  choices: { text: string; count: number; right: boolean }[] | null
}

export type PlayServerEvents = {
  /** つないだ直後に、自分のことを知らせる。sent は、出ている問題に答えを送ってあるか */
  hello: (me: { id: number; team: number; score: number; sent: boolean; result: PlayResult | null }) => void
  state: (state: PlayState) => void
  roster: (mates: PlayMate[]) => void
  /** 動いた人の場所（先頭は利用者の ID）。いなくなった人は roster から消える */
  spots: (spots: [id: number, ...PlaySpot][]) => void
  result: (result: PlayResult) => void
  ranking: (ranking: PlayRanking) => void
  tally: (tally: PlayTally) => void
  breakdown: (breakdown: PlayBreakdown) => void
  /** 教師が結果を出した。学生は、結果の画面へ移る */
  finished: () => void
}

export type PlayClientEvents = {
  move: (spot: PlaySpot) => void
  /** ゲームの画面から出た（ほかの人から見えなくなる） */
  away: () => void
}
