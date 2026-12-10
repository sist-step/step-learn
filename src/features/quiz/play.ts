// マルチプレイ（ゲームの見た目を、クラスの全員で同じ進み具合で遊ぶ）の、サーバーとブラウザで同じものを使う型。
// 進み具合はサーバー（play-server.ts）が持ち、ブラウザ（play-client.ts）はそれを映すだけにする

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
}

export type PlayMate = { id: number; name: string; tone: number; host: boolean }

/** いる場所。x・z・向き・区画・端末を開いているか（0 / 1）・ジャンプした回数。名前を付けないのは、1 秒に何度も全員分を送るため。
 * 高さではなく回数を送るのは、1 秒に 10 回の知らせでは、跳んでいる間の高さを数点しか拾えず、動きががたつくため（受け取った側が跳ばせる） */
export type PlaySpot = [x: number, z: number, yaw: number, stage: number, busy: number, hops: number]

/** 自分の答えの採点の結果。correct が null なら、教師の採点待ち（記述） */
export type PlayResult = { n: number; answered: boolean; correct: boolean | null; explanation: string }

export type PlayServerEvents = {
  /** つないだ直後に、自分のことを知らせる。sent は、出ている問題に答えを送ってあるか */
  hello: (me: { id: number; sent: boolean; result: PlayResult | null }) => void
  state: (state: PlayState) => void
  roster: (mates: PlayMate[]) => void
  /** 動いた人の場所（先頭は利用者の ID）。いなくなった人は roster から消える */
  spots: (spots: [id: number, ...PlaySpot][]) => void
  result: (result: PlayResult) => void
  /** 教師が結果を出した。学生は、結果の画面へ移る */
  finished: () => void
}

export type PlayClientEvents = {
  move: (spot: PlaySpot) => void
  /** ゲームの画面から出た（ほかの人から見えなくなる） */
  away: () => void
}
