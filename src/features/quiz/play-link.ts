import type { SoundName } from './games/station/world-sound'

// マルチプレイの接続（play-client.ts）と、3D のゲーム（world-game.ts）の受け渡し。
// world-game.ts から play-client.ts を直接 import しないのは、通信のライブラリを、マルチプレイではない小テストでも読み込むことになるため

/**
 * いる場所と向き。busy は端末を開いているか、hops はジャンプした回数（増えたら、その人が跳んだ）、floor は立っている床の高さ、
 * found は集めたものの数、emote はスタンプ（出した回数 × 8 + 種類。変わったら、その人が出した）
 */
export type MateSpot = {
  x: number
  z: number
  yaw: number
  stage: number
  busy: boolean
  hops: number
  floor: number
  found: number
  emote: number
}

/** 同じ小テストに入っている、ほかの人 */
export type Mate = {
  id: number
  name: string
  /** 宇宙服の色の番号 */
  tone: number
  /** 進行役（教師）か */
  host: boolean
  /** チームの番号。分けていなければ −1 */
  team: number
  /** 出ている問題に、答えを送ったか（進行役にだけ届く） */
  sent: boolean
  /** まだ届いていなければ null */
  at: MateSpot | null
}

export type PlayLink = {
  mates: () => Iterable<Mate>
  /** 自分のいる場所を知らせる */
  move: (spot: MateSpot) => void
  /** ゲームの画面から出た（ほかの人から見えなくなる） */
  away: () => void
}

/** 小テストの枠（[data-quiz-game]）ごとの接続 */
export const playLinks = new WeakMap<HTMLElement, PlayLink>()

/** 3D のゲームに鳴らしてもらう音（world-sound.ts の名前）。枠に qg:sound のイベントで頼む */
export const ring = (root: HTMLElement, name: SoundName) => root.dispatchEvent(new CustomEvent('qg:sound', { detail: name }))
