import { Button, IconButton } from '../../../../components/button'
import { cx } from '../../../../components/cx'
import { Icon } from '../../../../components/icons'
import { Alert, formatDateTime } from '../../../../components/ui'
import { QuizReview, TakeBody, passCount } from '../../components/quiz'
import { QUIZ_GAME_INFO, type QuizGame } from '../../games'
import { PLAY_EMOTES } from '../../play'
import { MAX_QUIZ_ATTEMPTS, QUIZ_KIND_LABELS, quizStars, timeLimitLabel } from '../../quiz'
import type { QuizAttemptView, QuizView } from '../../quiz-store'

// 宇宙ステーションのゲームの、学生の画面。components/quiz-panel.tsx の GAME_PANELS が、ゲームの種類で選んで出す。
// 3D の世界は world.ts（games/client.ts がブラウザで読み込む）、見た目は station.css

const GAME: QuizGame = 'station'

/**
 * 宇宙ステーションのゲームの解答。3D の宇宙ステーションを歩き、ゲートごとの端末で 1 問ずつ答えを確かめ（data-qg-check）、正解するまでゲートを開けない（src/features/quiz/games/station/world-game.ts）。
 * 点数は最初の答えで、いちばん奥のメインコアでまとめて採点する。
 * 問題の欄（.qg-panel）は 1 問ずつ、横長の画面では 3D の端末の画面に映し、縦長の画面では画面の真ん中に重ねて出す。3D を描けない端末と、動きを減らす設定では、そのまま一覧で出す（station.css）。
 * マルチプレイ（quiz.play）では、進み具合をサーバーが持ち、教師の操作で全員が一緒に進む（src/features/quiz/play-client.ts）。答えは時間内に送り（data-qg-send）、採点は、しめきりのときにまとめて行う
 */
export const StationTake = ({ quiz, action }: { quiz: QuizView; action?: string }) => {
  const { questions, passPercent, play } = quiz
  const count = questions.length
  const body = (
    <>
      {/* マルチプレイの進み具合。3D の枠の外に置くのは、3D を描けない端末（一覧で出す）でも、残り時間と教師のボタンを出すため */}
      {play && (
        <div class="qg-live">
          <p class="qg-live-status">
            <Icon name="users" size={16} />
            <span data-qg-live-status role="status">
              つないでいます…
            </span>
          </p>
          <p class="qg-live-clock" data-qg-clock aria-label="残り時間" hidden />
          <p class="qg-live-team" data-qg-team hidden />
          <p class="qg-live-score" data-qg-score aria-label="得点" hidden />
          {play.host && (
            <>
              <Button size="sm" variant="primary" data-qg-go hidden>
                <span data-qg-go-label>スタート</span>
                <kbd class="qg-help-keys">G</kbd>
              </Button>
              <IconButton icon="arrowPath" label="最初からやり直す" data-qg-reset />
              {/* 別のタブで開くのは、教室のプロジェクターに映したまま、手元の画面で進めるため */}
              <IconButton
                icon="presentation"
                label="投影用の画面を開く"
                href={`${quiz.base}/board`}
                target="_blank"
                rel="noopener"
                data-reload
              />
              <p class="qg-live-waiting" data-qg-waiting hidden />
            </>
          )}
        </div>
      )}
      <div class="qg-world" data-qg-world="take" data-qg-game={GAME}>
        <p class="qg-loading">ステーションを読み込んでいます…</p>
        {/* ここから下は 3D のゲームの画面に重ねる部品。3D を描けたときだけ出す（station.css）。操作は src/features/quiz/games/station/world-game.ts */}
        <div class="qg-start">
          <p class="qg-start-eyebrow">STEP STATION</p>
          <p class="qg-start-title">
            {play ? 'みんなでゲートを開けて、メインコアを再起動しよう' : 'ゲートのロックを解除して、メインコアを再起動しよう'}
          </p>
          <Button size="lg" variant="primary" icon="play" data-qg-start>
            {play ? 'ステーションに入る' : 'ゲームスタート'}
          </Button>
          <p class="qg-start-keys">
            <span class="qg-help-keys">
              <kbd>W</kbd>
              <kbd>A</kbd>
              <kbd>S</kbd>
              <kbd>D</kbd> で歩く・<kbd>Space</kbd> でジャンプ・マウスで見まわす・端末の前で <kbd>E</kbd> か<kbd>クリック</kbd>・
              <kbd>Esc</kbd> でメニュー・<kbd>M</kbd> で音
              {play && (
                <>
                  ・<kbd>1</kbd>〜<kbd>4</kbd> でリアクション
                </>
              )}
            </span>
            <span class="qg-help-touch">
              左下のスティックで歩いて、画面をなぞって見まわそう。「ジャンプ」で跳べるよ。端末の前で「つかう」を押すと、問題がひらくよ
            </span>
          </p>
          <p class="qg-start-keys">
            {!play
              ? '端末の問題に正解すると、ゲートがひらくよ（点数になるのは、さいしょの答え）'
              : play.host
                ? `みんなが入ったら「スタート」（G キー）で 1 問目を始めます。${timeLimitLabel(play.timeLimit)}たつか「しめきる」を押すと、全員の答えを採点して、ゲートが開きます。`
                : `先生がスタートすると、問題が始まるよ。1 問 ${timeLimitLabel(play.timeLimit)}。時間になるまでは、答えを送り直せるよ`}
          </p>
        </div>
        <div class="qg-hud">
          <Button size="sm" icon="x" data-qg-exit>
            やめる
          </Button>
          <p class="qg-world-score" title="解除したゲート">
            <Icon name="lockOpen" size={16} />
            <span class="sr-only">解除したゲート</span>
            <span data-qg-opened>0</span> / {count}
          </p>
          <Button size="sm" icon="terminal" data-qg-note>
            端末
            <kbd class="qg-help-keys">N</kbd>
          </Button>
        </div>
        {/* 左上のボタンの列に入れないのは、真ん中の案内と重なるため。地図のそばに置く */}
        <p class="qg-world-score qg-gems" title="見つけたクリスタル" data-qg-gems hidden>
          <Icon name="sparkles" size={16} />
          <span class="sr-only">見つけたクリスタル</span>
          <span data-qg-gem-count>0</span> / <span data-qg-gem-total>0</span>
        </p>
        <Button size="sm" icon="volume" class="qg-sound" data-qg-sound>
          <span data-qg-sound-label>音</span>
          <kbd class="qg-help-keys">M</kbd>
        </Button>
        <p class="qg-quest" data-qg-quest aria-live="polite" />
        {/* これまでに歩いた区画の地図。向いているほうが上（src/features/quiz/games/station/world-game.ts が描く） */}
        <canvas class="qg-map" data-qg-map aria-hidden="true" />
        {/* 端末に手が届くときに、何を押せばよいか */}
        <p class="qg-act" data-qg-act aria-hidden="true" hidden>
          <kbd>E</kbd>
          <span data-qg-act-label />
        </p>
        <span class="qg-aim" aria-hidden="true" />
        {/* Esc などでマウスが外れたときのメニュー。マウスを閉じ込めている間は「やめる」を押せないので、ここにも置く */}
        <div class="qg-pause">
          <p class="qg-pause-title">一時停止中</p>
          <Button size="lg" variant="primary" icon="play" data-qg-resume>
            つづける
          </Button>
          <Button size="lg" icon="volume" data-qg-sound>
            <span data-qg-sound-label>音</span>
          </Button>
          <Button size="lg" icon="x" data-qg-exit>
            やめる
          </Button>
        </div>
        {/* リアクション。ほかの人には、頭の上にスタンプが出る。マウスを固定している間は押せないので、キー（1〜4）でも送れる */}
        {play && (
          <div class="qg-emotes" role="group" aria-label="リアクション">
            {PLAY_EMOTES.map((emote, n) => (
              <button type="button" class="qg-emote" data-qg-emote={n} aria-label={`${emote} を送る`}>
                {emote}
              </button>
            ))}
          </div>
        )}
        <div class="qg-pad">
          <div class="qg-stick" data-qg-stick>
            <span class="qg-stick-knob" />
          </div>
          <button type="button" class="qg-pad-btn" data-qg-use hidden>
            つかう
          </button>
          <button type="button" class="qg-pad-jump" data-qg-jump>
            ジャンプ
          </button>
        </div>
      </div>
      {/* 問題を 1 つの枠で包むのは、3D のゲームでは、この枠を端末の画面として重ねて開け閉めするため（src/features/quiz/games/station/world-game.ts） */}
      <div class="qg-panel" tabindex={-1}>
        <div class="qg-panel-head">
          <span class="qg-panel-led" aria-hidden="true" />
          <p class="qg-panel-title" data-qg-title>
            ロック端末
          </p>
        </div>
        <ol class="qg-stages">
          {questions.map((q, i) => (
            <li class="quiz-q qg-stage" data-quiz-q={q.kind} data-quiz-id={q.id} data-qg-stage>
              <div class="quiz-q-head">
                <span class="quiz-q-num">ゲート {i + 1}</span>
                <span class="quiz-q-kind muted small">{QUIZ_KIND_LABELS[q.kind]}</span>
              </div>
              <p class="quiz-prompt">{q.prompt}</p>
              <TakeBody q={q} />
            </li>
          ))}
          {/* 採点のボタンを最後の問題に置かないのは、「メインコアに着いたら採点」という区切りにするため */}
          <li class="quiz-q qg-stage qg-goal-stage" data-qg-stage data-qg-goal>
            <div class="quiz-q-head">
              <span class="quiz-q-num">メインコア</span>
            </div>
            <p class="qg-hint">
              {play
                ? 'ここまでおつかれさま！ 先生が結果を出すのを待とう。'
                : action
                  ? 'ここまでおつかれさま！ こたえあわせをして、メインコアを再起動しよう。'
                  : '学生には、ここに「こたえあわせ」のボタンが出ます。'}
            </p>
            <p class="qg-goal-count">
              解除したゲート <strong data-qg-opened>0</strong> / {count}
            </p>
            {action && (
              <Button type="submit" size="lg" variant="success" icon="check" data-qg-submit>
                こたえあわせ
              </Button>
            )}
          </li>
        </ol>
        {/* まちがえたあとに正解したときの解説（client.ts の qgCheck）と、マルチプレイの採点の結果（play-client.ts）。問題の欄の外に置かないのは、解説も端末の画面に映して、ゲームの中で読ませるため */}
        <div class="qg-explain" data-qg-explain role="dialog" aria-modal="true" aria-labelledby="qg-explain-title" hidden>
          <div class="qg-explain-card">
            <p class="qg-explain-badge">
              <Icon name="check" size={16} />
              <span data-qg-explain-badge>正解！</span>
            </p>
            {play && (
              <>
                <p class="qg-explain-tally" data-qg-explain-tally hidden />
                <p class="qg-explain-gain" data-qg-explain-gain hidden />
                <div class="qg-chart" data-qg-explain-chart hidden />
                <ol class="qg-ranks" data-qg-explain-teams aria-label="チームの得点" hidden />
                <ol class="qg-ranks" data-qg-explain-top aria-label="順位" hidden />
              </>
            )}
            <h2 class="qg-explain-title" id="qg-explain-title">
              解説
            </h2>
            <p class="qg-explain-text" data-qg-explain-text />
            <Button size="lg" variant="primary" icon="play" data-qg-explain-close>
              つづける
            </Button>
          </div>
        </div>
        <p class="qg-panel-msg" data-qg-msg role="status" />
        <div class="qg-panel-foot">
          <Button size="lg" data-qg-close>
            とじる
            <kbd class="qg-help-keys">Esc</kbd>
          </Button>
          {/* マルチプレイの教師に出さないのは、進行役で、答えを送らないため */}
          {!play?.host && (
            <Button size="lg" variant="primary" icon={play ? 'check' : 'lockOpen'} data-qg-answer>
              {play ? 'こたえを送る' : 'ロックを解除する'}
            </Button>
          )}
        </div>
      </div>
    </>
  )
  // マルチプレイの枠に付ける目印。部屋・操作の送り先・結果を出したあとに移る画面（src/features/quiz/play-client.ts と client.ts の qgSend が読む）
  const live = play && {
    'data-qg-multi': true,
    'data-qg-room': play.room,
    'data-qg-play': quiz.base,
    'data-qg-send': `${quiz.base}/answer`,
    'data-qg-item': quiz.itemUrl,
    'data-qg-host': play.host || undefined,
  }
  return (
    <>
      <p class="qg-lead">
        全 {count} ゲート。{passCount(count, passPercent)} 問以上の正解でクリア！
        {play && `みんなで一緒に進むよ（1 問 ${timeLimitLabel(play.timeLimit)}）。`}
        {questions.some((q) => q.kind === 'essay') && '記述の問題は、先生が採点します。'}
      </p>
      {action ? (
        <form
          method="post"
          action={action}
          class="quiz-form"
          data-quiz-form
          data-quiz-game={GAME}
          data-qg-check={`${quiz.base}/check`}
          data-loading-form
        >
          {body}
        </form>
      ) : (
        <div class="quiz-form" data-quiz-game={GAME} data-qg-check={`${quiz.base}/check`} {...live}>
          {body}
        </div>
      )}
    </>
  )
}

export const StationResult = ({ quiz, mine, latest }: { quiz: QuizView; mine: NonNullable<QuizView['mine']>; latest: QuizAttemptView }) => {
  const { score, passed, pending } = latest
  const stars = quizStars(score, passed)
  // マルチプレイで上限を数えないのは、教師が始めた回に、上限に達した学生だけが入れなくなるため
  const full = !quiz.play && mine.count >= MAX_QUIZ_ATTEMPTS
  const need = passCount(score.total, quiz.passPercent) - score.correct
  const waiting = !passed && pending > 0
  return (
    <>
      <div class={cx('qg-result', passed && 'is-clear')}>
        {/* メインコアの前に星を並べた 3D（src/features/quiz/games/station/world.ts）。星の数は、下の文字でも伝える */}
        <div class="qg-world" data-qg-world="result" data-qg-game={GAME} data-stars={stars} data-passed={passed || undefined} />
        <p class="qg-result-title">
          {stars === 3 ? 'パーフェクト！' : passed ? 'ミッションクリア！' : waiting ? '先生の採点を待っているよ' : 'あとすこし！'}
        </p>
        <p class="qg-result-stars">
          星 <strong>{stars}</strong> / 3
        </p>
        <p class="qg-result-score">
          <strong>{score.correct}</strong> / {score.total} 問正解
        </p>
        <p class="muted small">
          {formatDateTime(latest.createdAt)} · {mine.count} 回目のチャレンジ
          {mine.count > 1 && mine.best && ` · これまでの最高 ${mine.best.correct} / ${mine.best.total}`}
          {waiting && ` · ${pending} 問は先生が採点するよ`}
          {!passed && !waiting && need > 0 && ` · あと ${need} 問でクリア`}
        </p>
        {!full && (
          <Button href={`${quiz.itemUrl}?retake=1`} size="lg" icon="arrowPath" variant={passed || waiting ? 'default' : 'primary'}>
            {quiz.play ? 'もう一度ステーションに入る' : 'もう一度チャレンジ'}
          </Button>
        )}
      </div>
      {full && <Alert tone="info">受けられる回数の上限（{MAX_QUIZ_ATTEMPTS} 回）に達しました。</Alert>}
      <h2 class="qg-review-title">ふりかえり</h2>
      <QuizReview items={latest.review} look="game" stage={QUIZ_GAME_INFO[GAME].stage} />
    </>
  )
}
