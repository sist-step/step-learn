import { Button } from '../../components/button'
import { Block, Card, Stat, Stats, Table } from '../../components/card'
import { AppShell } from '../../components/layout'
import { QuizReview, QuizScoreChip } from './components/quiz'
import { GAME_PANELS } from './components/quiz-panel'
import { Styles } from '../../components/style'
import { Avatar, Breadcrumbs, Chip, EmptyState, PageHeader, Person, formatDateTime, userMeta } from '../../components/ui'
import { coursePath, type CourseRef } from '../../lib/course-path'
import type { CourseAccess } from '../../lib/courses'
import { QUIZ_GAME_INFO, type QuizGame } from './games'
import { QUIZ_KIND_LABELS, quizPercent, type QuizKind, type QuizReviewItem, type QuizScore } from './quiz'
import type { QuizAttemptSummary, QuizStudent } from './quiz-store'

type QuizTarget = { id: number; title: string }

/** 受験結果の一覧の 1 行。count は受験の回数、latest はいちばん新しい受験、best はいちばん点数の高い受験、pending はすべての受験の採点待ちの数 */
export type ResultRow = {
  student: QuizStudent
  count: number
  latest: QuizAttemptSummary | null
  best: QuizAttemptSummary | null
  pending: number
}

/** 問題 1 つの正答率。学生ごとのいちばん新しい受験で数える */
export type QuestionStat = { kind: QuizKind; prompt: string; answered: number; correct: number }

export const resultsUrl = (course: CourseRef, itemId: number, userId?: number, attemptId?: number) =>
  `${coursePath(course)}/items/${itemId}/quiz/results${userId ? `/${userId}` : ''}${attemptId ? `?attempt=${attemptId}` : ''}`

const crumbs = (access: CourseAccess, item: QuizTarget, pageUrl: string, student?: QuizStudent) => [
  { href: '/courses', label: 'コース一覧' },
  { href: coursePath(access.course), label: access.course.title },
  { href: pageUrl, label: item.title },
  ...(student ? [{ href: resultsUrl(access.course, item.id), label: '受験結果' }] : []),
]

/**
 * マルチプレイの投影用の画面。教室のプロジェクターに映して、出ている問題・残り時間・答えた人数と、しめきったあとの集計と順位を見せる。
 * 進み具合は、サーバーから受け取って映すだけで、ここからは進めない（src/features/quiz/board-client.ts）
 */
export const BoardPage = ({
  access,
  item,
  pageUrl,
  room,
  game,
  questions,
}: {
  access: CourseAccess
  item: QuizTarget
  pageUrl: string
  /** 問題と場所の呼び名（features/quiz/games.ts）と、集計と順位の見た目を、遊んでいるゲームのものにする */
  game: QuizGame
  /** features/quiz/play.ts の playRoomKey */
  room: string
  questions: { prompt: string; code: string }[]
}) => {
  const { stage, place } = QUIZ_GAME_INFO[game]
  return (
    <AppShell tone={access.course.color}>
      <Styles use={['/src/features/quiz/components/quiz.css', GAME_PANELS[game].style, '/src/features/quiz/components/quiz-board.css']} />
      <Breadcrumbs items={crumbs(access, item, pageUrl)} />
      <PageHeader
        title="投影用の画面"
        description="教室のプロジェクターに映す画面です。進めるのは、小テストの画面の「スタート」などのボタンです。"
        actions={
          <>
            <Button icon="maximize" data-qb-full>
              全画面にする
            </Button>
            <Button href={pageUrl} variant="ghost" icon="chevronLeft">
              アイテムへ戻る
            </Button>
          </>
        }
      />
      <section class="quiz-board" data-quiz-board data-qb-room={room} data-qb-game={game} data-qb-phase="lobby" aria-label={item.title}>
        <header class="qb-head">
          <p class="qb-title">{item.title}</p>
          <p class="qb-gate" data-qb-gate hidden />
          <p class="qb-status" data-qb-status role="status">
            つないでいます…
          </p>
        </header>
        <div class="qb-lobby" data-qb-lobby>
          <p class="qb-big">
            <span data-qb-players>0</span> 人
          </p>
          <p class="qb-lead">
            が{place}に入っています。小テストを開いて「{place}に入る」を押そう。
          </p>
        </div>
        <ol class="qb-prompts">
          {questions.map((q, n) => (
            <li class="qb-prompt" data-qb-prompt hidden>
              <p class="qb-prompt-no">
                {stage} {n + 1}
              </p>
              <p class="qb-prompt-text">{q.prompt}</p>
              {q.code && (
                <pre class="qb-prompt-code">
                  <code>{q.code}</code>
                </pre>
              )}
            </li>
          ))}
        </ol>
        <div class="qb-question" data-qb-question hidden>
          <p class="qb-clock" data-qb-clock aria-label="残り時間" />
          <div class="qb-progress">
            <span class="qb-progress-fill" data-qb-progress />
          </div>
          <p class="qb-answered" data-qb-answered />
        </div>
        <div class="qb-reveal" data-qb-reveal hidden>
          <div class="qb-reveal-col">
            <p class="qb-tally" data-qb-tally />
            <div class="qg-chart" data-qb-chart hidden />
          </div>
          <div class="qb-reveal-col">
            <ol class="qg-ranks" data-qb-teams aria-label="チームの得点" hidden />
            <ol class="qg-ranks" data-qb-top aria-label="順位" hidden />
          </div>
        </div>
      </section>
    </AppShell>
  )
}

const percentText = (score: QuizScore) => `${Math.round(quizPercent(score))}%`

// 一覧と履歴の見た目（.submission・.col-score など）は、コードのアイテムの提出の画面と同じものを使う
const PageStyles = () => <Styles use={['/src/features/code/code.css', '/src/features/quiz/components/quiz.css']} />

export const ResultsPage = ({
  access,
  item,
  pageUrl,
  rows,
  stats,
}: {
  access: CourseAccess
  item: QuizTarget
  /** アイテムの画面（戻る先） */
  pageUrl: string
  rows: ResultRow[]
  stats: QuestionStat[]
}) => {
  const taken = rows.filter((r) => r.best)
  const passed = taken.filter((r) => r.best!.passed)
  const average = taken.length ? Math.round(taken.reduce((sum, r) => sum + quizPercent(r.best!), 0) / taken.length) : null
  const pending = rows.reduce((sum, r) => sum + r.pending, 0)
  return (
    <AppShell tone={access.course.color}>
      <PageStyles />
      <Breadcrumbs items={crumbs(access, item, pageUrl)} />
      <PageHeader
        title="受験結果"
        description="学生ごとに、いちばん高い点数を表示しています。"
        actions={
          <Button href={pageUrl} variant="ghost" icon="chevronLeft">
            アイテムへ戻る
          </Button>
        }
      />
      <Stats compact>
        <Stat label="受験" value={`${taken.length}/${rows.length}`} />
        <Stat label="合格" value={`${passed.length}/${rows.length}`} />
        <Stat label="最高点の平均" value={average === null ? '—' : `${average}%`} />
        {pending > 0 && <Stat label="採点待ち" value={`${pending} 問`} />}
      </Stats>
      {rows.length === 0 ? (
        <EmptyState icon="users" title="学生がいません" text="コースに学生が参加すると、ここに並びます。" />
      ) : (
        <Table
          columns={[
            { label: '学生' },
            { label: '最後の受験', class: 'hide-sm col-submitted' },
            { label: '最高点', class: 'col-score' },
            { label: '操作', class: 'hide-sm', srOnly: true },
          ]}
        >
          {rows.map(({ student, count, latest, best, pending }) => (
            <tr>
              <td>
                <Person
                  avatar={<Avatar name={student.name} />}
                  name={student.name}
                  meta={userMeta(student)}
                  href={latest ? resultsUrl(access.course, item.id, student.id) : undefined}
                />
              </td>
              <td class="hide-sm col-submitted">
                {latest && (
                  <>
                    {formatDateTime(latest.createdAt)}
                    {count > 1 && <span class="muted small">（{count} 回）</span>}
                  </>
                )}
              </td>
              <td class="col-score">
                {best ? <QuizScoreChip score={best} passed={!!best.passed} /> : <span class="muted">未受験</span>}
                {pending > 0 && (
                  <Chip tone="accent" icon="clock" class="quiz-pending-chip">
                    採点待ち {pending}
                  </Chip>
                )}
              </td>
              <td class="hide-sm col-open">
                {latest && (
                  <Button href={resultsUrl(access.course, item.id, student.id)} size="sm" iconEnd="chevronRight">
                    開く
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {stats.length > 0 && taken.length > 0 && (
        <Block heading="問題ごとの正答率" class="quiz-stats">
          <p class="muted small">学生ごとの、いちばん新しい受験で数えています。</p>
          <Table columns={[{ label: '問題' }, { label: '正答率', class: 'col-score' }]}>
            {stats.map((s, i) => (
              <tr>
                <td>
                  <span class="quiz-stat-prompt">
                    <span class="truncate">{s.prompt}</span>
                    <span class="muted small">
                      問 {i + 1} · {QUIZ_KIND_LABELS[s.kind]}
                    </span>
                  </span>
                </td>
                <td class="col-score">
                  {s.answered > 0 ? (
                    <span class="quiz-rate">
                      <span class="quiz-rate-bar" aria-hidden="true">
                        <span style={`width: ${quizPercent({ correct: s.correct, total: s.answered })}%`} />
                      </span>
                      <span class="score">
                        {percentText({ correct: s.correct, total: s.answered })}
                        <span class="muted small">
                          （{s.correct}/{s.answered}）
                        </span>
                      </span>
                    </span>
                  ) : (
                    <span class="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </Block>
      )}
    </AppShell>
  )
}

export const ResultPage = ({
  access,
  item,
  pageUrl,
  student,
  attempt,
  history,
  review,
}: {
  access: CourseAccess
  item: QuizTarget
  pageUrl: string
  student: QuizStudent
  attempt: QuizAttemptSummary
  /** この学生の受験（新しい順） */
  history: QuizAttemptSummary[]
  review: QuizReviewItem[]
}) => (
  <AppShell tone={access.course.color}>
    <PageStyles />
    <Breadcrumbs items={crumbs(access, item, pageUrl, student)} />
    <PageHeader
      title={`${student.name} さんの受験`}
      description={`${formatDateTime(attempt.createdAt)} に受験${history.length > 1 ? `（${history.length} 回のうち ${history.length - history.findIndex((h) => h.id === attempt.id)} 回目）` : ''}`}
      actions={
        <Button href={resultsUrl(access.course, item.id)} variant="ghost" icon="chevronLeft">
          受験結果の一覧
        </Button>
      }
    />
    <div class="submission">
      <div class="submission-main">
        <QuizReview
          items={review}
          who="学生"
          grade={{ action: `${resultsUrl(access.course, item.id, student.id)}/grade`, attemptId: attempt.id }}
        />
      </div>
      <aside class="submission-side stack">
        <Card heading="点数">
          <p class="submission-score">
            <QuizScoreChip score={attempt} passed={!!attempt.passed} pending={attempt.pending} />
            <span class="muted small">{percentText(attempt)}</span>
          </p>
        </Card>
        {history.length > 1 && (
          <Card heading="受験の履歴">
            <ul class="submission-history">
              {history.map((h, i) => (
                <li>
                  <a
                    href={resultsUrl(access.course, item.id, student.id, h.id)}
                    class={h.id === attempt.id ? 'active' : undefined}
                    aria-current={h.id === attempt.id ? 'page' : undefined}
                  >
                    <span>
                      {history.length - i} 回目<span class="muted small"> {formatDateTime(h.createdAt)}</span>
                    </span>
                    <QuizScoreChip score={h} passed={!!h.passed} pending={h.pending} />
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </aside>
    </div>
  </AppShell>
)
