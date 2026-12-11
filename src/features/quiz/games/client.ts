/// <reference lib="dom" />

import type { QuizGame } from '../games'
import stationStill from './station/preview-still.jpg'
import stationPreview from './station/preview.gif'

// ゲームごとの、ブラウザで読み込むもの。ゲームを足したら、ここにも 1 行ずつ足す（Record なので、足し忘れは型エラーになる）

/** 教師がゲームを選ぶ一覧のチップに出す、ゲームの様子。still は、動きを減らす設定のときに出す 1 コマ */
export const GAME_PREVIEWS: Record<QuizGame, { moving: string; still: string }> = {
  station: { moving: stationPreview, still: stationStill },
}

type GameWorld = { mountQuizWorld: (host: HTMLElement) => void; releaseDetachedQuizWorlds: () => void }

/** ゲームの世界を描くモジュール。静的に import しないのは、ゲームごとに大きく（three.js など）、遊ばないゲームの分まで読み込むことになるため */
export const GAME_WORLDS: Record<QuizGame, () => Promise<GameWorld>> = {
  station: () => import('./station/world'),
}
