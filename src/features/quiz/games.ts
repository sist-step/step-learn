// 小テストのゲームの見た目（look が game）の、ゲームの種類。教師が小テストごとに選ぶ。
// ゲームを足すときは、QUIZ_GAMES と QUIZ_GAME_INFO、学生の画面（components/quiz-panel.tsx の GAME_PANELS）、
// ブラウザの読み込みとプレビュー（games/client.ts）、DB の制約（lib/schema.ts の quiz_items_game）に足す。ゲームの中身は games/<ゲーム>/ に置く

export const QUIZ_GAMES = ['station'] as const

export type QuizGame = (typeof QUIZ_GAMES)[number]

export const isQuizGame = (v: unknown): v is QuizGame => QUIZ_GAMES.some((game) => game === v)

/** ゲームの種類ができる前に作った小テストのゲーム。保存済みの設定に種類がなければ、これにする */
export const DEFAULT_QUIZ_GAME: QuizGame = 'station'

type QuizGameInfo = {
  label: string
  /** 教師が選ぶ一覧に出す、ひとことの説明 */
  summary: string
  /** プレビューのチップに出す、遊び方の説明 */
  description: string
  /** 問題 1 つの呼び名（「ゲート 1」）と、学生が入る場所の呼び名（「ステーションに入る」） */
  stage: string
  place: string
  /** クラスの全員で一緒に進む遊び方（みんなで）ができるか */
  multi: boolean
}

export const QUIZ_GAME_INFO: Record<QuizGame, QuizGameInfo> = {
  station: {
    label: '宇宙ステーション',
    summary: '3D のステーションを歩いて、ゲートを開けて進む',
    description:
      '3D の宇宙ステーションを歩き、問題ごとのゲートを端末で正解して開けながら、いちばん奥のメインコアを目指します。記述のゲートは、答えを書けば開きます。3D を描けない端末と、動きを減らす設定の端末には、問題を一覧で出します。',
    stage: 'ゲート',
    place: 'ステーション',
    multi: true,
  },
}

/** ブラウザで、画面の目印（data-quiz-game・data-qb-game）から読んだゲームの、問題 1 つの呼び名 */
export const stageNameOf = (game: unknown) => (isQuizGame(game) ? QUIZ_GAME_INFO[game].stage : '問')
