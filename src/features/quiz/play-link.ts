// マルチプレイの接続（play-client.ts）と、3D のゲーム（world-game.ts）の受け渡し。
// world-game.ts から play-client.ts を直接 import しないのは、通信のライブラリを、マルチプレイではない小テストでも読み込むことになるため

/** 同じ小テストに入っている、ほかの人 */
export type Mate = {
  id: number
  name: string
  /** 宇宙服の色の番号 */
  tone: number
  /** 進行役（教師）か */
  host: boolean
  /** いる場所と向き。まだ届いていなければ null。hops は、ジャンプした回数（増えたら、その人が跳んだ） */
  at: { x: number; z: number; yaw: number; stage: number; busy: boolean; hops: number } | null
}

export type PlayLink = {
  mates: () => Iterable<Mate>
  /** 自分のいる場所を知らせる。busy は、端末を開いているか */
  move: (x: number, z: number, yaw: number, stage: number, busy: boolean, hops: number) => void
  /** ゲームの画面から出た（ほかの人から見えなくなる） */
  away: () => void
}

/** 小テストの枠（[data-quiz-game]）ごとの接続 */
export const playLinks = new WeakMap<HTMLElement, PlayLink>()
