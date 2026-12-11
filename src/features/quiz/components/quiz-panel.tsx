import type { Child } from 'hono/jsx'
import { Button } from '../../../components/button'
import { cx } from '../../../components/cx'
import { useStyle } from '../../../components/style'
import { EmptyState } from '../../../components/ui'
import { QUIZ_GAME_INFO, type QuizGame } from '../games'
import { StationResult, StationTake } from '../games/station/views'
import { MAX_QUIZ_ATTEMPTS } from '../quiz'
import type { QuizAttemptView, QuizView } from '../quiz-store'
import { PlainResult, PlainTake } from './quiz'

/** 学生の画面の 1 組。Take は解答、Result はいちばん新しい受験の結果 */
type Panel = {
  Take: (props: { quiz: QuizView; action?: string }) => Child
  Result: (props: { quiz: QuizView; mine: NonNullable<QuizView['mine']>; latest: QuizAttemptView }) => Child
}

const PLAIN_PANEL: Panel = { Take: PlainTake, Result: PlainResult }

/** ゲームごとの学生の画面と、その見た目。投影用の画面（features/quiz/views.tsx の BoardPage）も、ここの見た目を使う */
export const GAME_PANELS: Record<QuizGame, Panel & { style: Parameters<typeof useStyle>[number] }> = {
  station: { Take: StationTake, Result: StationResult, style: '/src/features/quiz/games/station/station.css' },
}

/**
 * アイテムの画面の小テスト。学生には解答の画面か、いちばん新しい受験の結果を出す。
 * 教師には学生と同じ問題を、採点のボタンなしで出す。editHref は教師にだけ渡す編集画面
 */
export const QuizPanel = ({ quiz, editHref }: { quiz: QuizView; editHref?: string }) => {
  const { mine } = quiz
  const game = quiz.look === 'game' ? quiz.game : null
  const panel = game ? GAME_PANELS[game] : PLAIN_PANEL
  useStyle('/src/components/form.css', '/src/features/quiz/components/quiz.css')
  if (game) useStyle(GAME_PANELS[game].style)
  const { Take, Result } = panel
  if (quiz.questions.length === 0)
    return (
      <EmptyState
        icon="clipboardCheck"
        title="問題はまだありません"
        text={editHref ? '編集画面で問題を作ると、学生が受けられるようになります。' : '問題が用意されるまでお待ちください。'}
        action={
          editHref && (
            <Button href={editHref} variant="primary" icon="pencil">
              問題を作る
            </Button>
          )
        }
      />
    )
  return (
    <section class={cx('quiz', game && 'quiz-game')} aria-label="小テスト">
      {!mine && (
        <div class="quiz-teacher">
          <p class="muted small">
            {quiz.play
              ? `みんなで遊ぶ小テストです。${QUIZ_GAME_INFO[quiz.game].place}に入って「スタート」を押すと、入っている全員の 1 問目が始まります。正解は編集画面で確かめられます。`
              : '学生に見える問題を表示しています。採点のボタンは学生にだけ出ます。正解は編集画面で確かめられます。'}
          </p>
          {editHref && (
            <Button href={`${quiz.base}/results`} size="sm" icon="academicCap">
              受験結果
            </Button>
          )}
        </div>
      )}
      {mine?.latest && !mine.retake ? (
        <Result quiz={quiz} mine={mine} latest={mine.latest} />
      ) : (
        // マルチプレイに採点の送り先を渡さないのは、採点を、教師が結果を出すときに全員まとめて行うため
        <Take quiz={quiz} action={mine && !quiz.play && mine.count < MAX_QUIZ_ATTEMPTS ? `${quiz.base}/submit` : undefined} />
      )}
    </section>
  )
}
