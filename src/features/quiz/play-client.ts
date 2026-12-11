/// <reference lib="dom" />

import { io, type Socket } from 'socket.io-client'
import { confirmNear, toast } from '../../client/core'
import { $$, fetchJson } from '../../client/dom'
import { stageNameOf } from './games'
import {
  PLAY_SOCKET_PATH,
  type PlayBreakdown,
  type PlayClientEvents,
  type PlayOp,
  type PlayRanking,
  type PlayResult,
  type PlayServerEvents,
  type PlayState,
} from './play'
import { playLinks, ring, type Mate } from './play-link'
import { fillChart, fillTeams, fillTop, points, teamColor, teamName } from './play-render'

// マルチプレイの小テスト（features/quiz/components/quiz.tsx の GameTake）の、ブラウザ側。
// サーバー（play-server.ts）が持つ進み具合を受け取って、枠（[data-quiz-game]）の data-qg-phase / data-qg-n と、
// 問題ごとの data-qg-passed に書く。3D のゲーム（world-game.ts）は、それを見てゲートを開け、端末を使えるようにする。
// 進み具合をこちらで進めないのは、全員の画面を同じにするため。教師のボタンも、サーバーに頼むだけにする

/** 残り時間を描き直す間隔（ミリ秒） */
const CLOCK_EVERY = 250
/** 残りがこの秒数になったら、時計を目立たせる */
const HURRY = 10
/** 進み具合が変わった直後に、教師のボタンを押せなくする時間（ミリ秒）。続けて押して、問題を 1 つ飛ばさないようにするため */
const SETTLE = 700
/** 残りがこの秒数になったら、1 秒ごとに音を鳴らす */
const COUNTDOWN = 5
/** まだ答えていない人の名前を、何人まで並べるか */
const WAITING = 6

type Play = { root: HTMLElement; destroy: () => void }

const plays = new Set<Play>()

const round = (n: number) => Math.round(n * 100) / 100

function create(root: HTMLElement): Play | null {
  const room = root.dataset.qgRoom
  const base = root.dataset.qgPlay
  if (!room || !base) return null
  const leading = root.hasAttribute('data-qg-host')
  const stageName = stageNameOf(root.dataset.quizGame)
  const stages = $$<HTMLElement>('[data-qg-stage][data-quiz-id]', root)
  const count = stages.length
  const el = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-qg-${name}]`)
  const status = el('live-status')
  const clock = el('clock')
  const go = el<HTMLButtonElement>('go')
  const goLabel = el('go-label')
  const explain = el('explain')
  const scoreChip = el('score')
  const teamChip = el('team')
  const waiting = el('waiting')
  const gainLine = el('explain-gain')
  const topList = el('explain-top')
  const teamList = el('explain-teams')
  const chart = el('explain-chart')

  const mates = new Map<number, Mate>()
  let me = 0
  let state: PlayState | null = null
  /** サーバーの時計との差（ミリ秒） */
  let offset = 0
  let result: PlayResult | null = null
  let ranking: PlayRanking | null = null
  let breakdown: PlayBreakdown | null = null
  let team = -1
  let score = 0
  /** 残り時間の音を、最後に鳴らした秒 */
  let rang = -1
  /** つないだ時点で、出ている問題に答えを送ってあったか。進み具合が届いてから、問題に印を付ける */
  let sent = false
  /** 結果のカードを出し終えた問題の番号 */
  let shown = -1
  let leaving = false
  let busy = false
  let settledAt = 0

  const socket: Socket<PlayServerEvents, PlayClientEvents> = io({ path: PLAY_SOCKET_PATH, auth: { room }, forceNew: true })

  playLinks.set(root, {
    mates: () => mates.values(),
    move: (at) =>
      socket.volatile.emit('move', [
        round(at.x),
        round(at.z),
        round(at.yaw),
        at.stage,
        at.busy ? 1 : 0,
        at.hops,
        round(at.floor),
        at.found,
        at.emote,
      ]),
    away: () => socket.emit('away'),
  })

  /** 教師のボタンが、いま頼む操作 */
  function nextOp(): { op: PlayOp; label: string } | null {
    if (!state) return null
    switch (state.phase) {
      case 'lobby':
        return { op: 'next', label: 'スタート' }
      case 'question':
        return { op: 'close', label: 'しめきる' }
      case 'reveal':
        return state.n < count - 1 ? { op: 'next', label: '次の問題' } : { op: 'finish', label: '結果を出す' }
    }
  }

  function statusText({ phase, n, players: total, answered, correct }: PlayState) {
    switch (phase) {
      case 'lobby':
        return leading ? `${total} 人が入っています` : 'スタートを待っています'
      case 'question':
        return `${stageName} ${n + 1} · ${answered} / ${total} 人が回答`
      case 'reveal':
        return `${stageName} ${n + 1} · ${total} 人中 ${correct} 人が正解`
    }
  }

  function tick() {
    if (!clock) return
    const left = state?.phase === 'question' ? Math.max(0, Math.ceil((state.deadline - (Date.now() + offset)) / 1000)) : null
    clock.hidden = left === null
    root.toggleAttribute('data-qg-hurry', left !== null && left <= HURRY)
    if (left !== null) clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
    if (left === null || left === rang) return
    rang = left
    if (left > 0 && left <= COUNTDOWN) ring(root, 'tick')
  }

  /** 自分の得点とチームを、進み具合の帯に出す */
  function showScore() {
    if (scoreChip) {
      scoreChip.hidden = leading || !state?.ranking
      scoreChip.textContent = points(score)
    }
    if (teamChip) {
      teamChip.hidden = team < 0
      teamChip.textContent = teamName(team)
      teamChip.style.setProperty('--qg-team', teamColor(team))
    }
  }

  /** まだ答えていない人の名前（進行役だけ） */
  function showWaiting() {
    if (!waiting) return
    const names = state?.phase === 'question' ? [...mates.values()].filter((mate) => !mate.host && !mate.sent).map((mate) => mate.name) : []
    waiting.hidden = names.length === 0
    const more = names.length > WAITING ? ` ほか ${names.length - WAITING} 人` : ''
    waiting.textContent = `まだ: ${names.slice(0, WAITING).join('、')}${more}`
  }

  /** 結果のカードに、順位とチームの得点を出す */
  function showRanking() {
    const now = ranking && state?.phase === 'reveal' && ranking.n === state.n ? ranking : null
    if (topList) fillTop(topList, now, me)
    if (teamList) fillTeams(teamList, now, team)
  }

  function openCard(tone: string, label: string) {
    if (!explain) return
    const badge = explain.querySelector('[data-qg-explain-badge]')
    if (badge) badge.textContent = label
    explain.dataset.tone = tone
    explain.hidden = false
    root.setAttribute('data-qg-explaining', '')
    explain.querySelector<HTMLElement>('[data-qg-explain-close]')?.focus()
  }

  /** 自分の答えの結果を、端末の画面に出す。ゲートは、正解でも不正解でも開ける */
  function reveal(mine: PlayResult) {
    if (shown === mine.n || !explain) return
    shown = mine.n
    const text = explain.querySelector<HTMLElement>('[data-qg-explain-text]')
    const title = explain.querySelector<HTMLElement>('.qg-explain-title')
    const right = mine.correct === true
    if (text) text.textContent = mine.explanation
    if (title) title.hidden = !mine.explanation
    if (gainLine) {
      gainLine.hidden = !state?.ranking
      gainLine.textContent = `＋${points(mine.gain)}（合計 ${points(mine.score)}・${mine.rank} 位）`
    }
    score = mine.score
    showScore()
    showRanking()
    ring(root, right ? 'right' : 'wrong')
    openCard(
      right ? 'right' : 'miss',
      right ? '正解！' : mine.correct === null ? '先生が採点するよ' : mine.answered ? 'ざんねん…' : '時間切れ',
    )
  }

  /** 進行役の端末に、しめきった問題の集計を出す */
  function summarize(now: PlayBreakdown) {
    if (shown === now.n || !explain || !chart) return
    shown = now.n
    const text = explain.querySelector<HTMLElement>('[data-qg-explain-text]')
    const title = explain.querySelector<HTMLElement>('.qg-explain-title')
    if (text) text.textContent = ''
    if (title) title.hidden = true
    fillChart(chart, now)
    showRanking()
    ring(root, 'timeup')
    openCard('host', `${stageName} ${now.n + 1} の結果`)
  }

  function hideResult() {
    if (!explain || explain.hidden) return
    explain.hidden = true
    root.removeAttribute('data-qg-explaining')
  }

  function apply(next: PlayState) {
    const before = state
    state = next
    offset = next.now - Date.now()
    // 進んでいたのにロビーへ戻ったら、教師がやり直した。開いたゲートと立っている場所を元に戻すために、読み込み直す
    if (before && before.phase !== 'lobby' && next.phase === 'lobby' && !leaving) {
      leaving = true
      location.reload()
      return
    }
    const moved = before?.phase !== next.phase || before.n !== next.n
    if (moved) settledAt = Date.now()
    root.dataset.qgPhase = next.phase
    root.dataset.qgN = String(next.n)
    const opened = next.phase === 'reveal' ? next.n : next.n - 1
    stages.forEach((stage, i) => {
      stage.toggleAttribute('data-qg-live', next.phase !== 'lobby' && i === next.n)
      if (moved && next.phase === 'question' && i === next.n) stage.toggleAttribute('data-qg-sent', sent)
      if (i <= opened) stage.setAttribute('data-qg-passed', '')
    })
    sent = false
    if (moved && next.phase === 'question') {
      hideResult()
      ring(root, 'start')
    }
    if (next.phase === 'reveal' && result?.n === next.n) reveal(result)
    if (next.phase === 'reveal' && breakdown?.n === next.n) summarize(breakdown)
    if (next.phase === 'lobby') score = 0
    showScore()
    showWaiting()
    showRanking()
    if (status) status.textContent = statusText(next)
    const tally = explain?.querySelector<HTMLElement>('[data-qg-explain-tally]')
    if (tally) {
      tally.hidden = next.phase !== 'reveal'
      tally.textContent = `${next.players} 人中 ${next.correct} 人が正解`
    }
    const op = nextOp()
    if (go && goLabel && op) {
      go.hidden = false
      goLabel.textContent = op.label
    }
    tick()
  }

  async function send(op: PlayOp) {
    if (busy) return
    busy = true
    try {
      const body = new FormData()
      body.set('op', op)
      const res = await fetchJson(`${base}/play`, { method: 'POST', body })
      if (!res.ok) throw new Error(String(res.status))
    } catch {
      toast('進められませんでした。通信を確かめて、もう一度ためしてください。', 'error')
    } finally {
      busy = false
    }
  }

  function onClick(e: MouseEvent) {
    const target = e.target as Element
    const reset = target.closest<HTMLElement>('[data-qg-reset]')
    if (target.closest('[data-qg-go]')) {
      const op = nextOp()
      if (op && Date.now() - settledAt > SETTLE) void send(op.op)
    } else if (reset) {
      void confirmNear(reset, ['最初からやり直しますか？', '送られた答えは消えて、全員がスタートの前に戻ります。'], {
        ok: 'やり直す',
      }).then((ok) => {
        if (ok) void send('reset')
      })
    }
  }

  socket.on('hello', (hello) => {
    me = hello.id
    mates.delete(me)
    result = hello.result
    sent = hello.sent
    team = hello.team
    score = hello.score
    showScore()
    // つなぎ直したときは、進み具合が前と同じなら届いても印を付け直さないので、ここで付ける
    if (sent && state?.phase === 'question') stages[state.n]?.setAttribute('data-qg-sent', '')
  })
  socket.on('roster', (roster) => {
    const ids = new Set(roster.map((mate) => mate.id))
    for (const id of mates.keys()) if (!ids.has(id)) mates.delete(id)
    for (const mate of roster) {
      if (mate.id === me) team = mate.team
      else mates.set(mate.id, { ...mate, sent: mates.get(mate.id)?.sent ?? false, at: mates.get(mate.id)?.at ?? null })
    }
    showScore()
    showWaiting()
  })
  socket.on('spots', (spots) => {
    for (const [id, x, z, yaw, stage, open, hops, floor, found, emote] of spots) {
      const mate = mates.get(id)
      if (mate) mate.at = stage < 0 ? null : { x, z, yaw, stage, busy: open === 1, hops, floor, found, emote }
    }
  })
  socket.on('tally', (now) => {
    const ids = new Set(now.sent)
    for (const mate of mates.values()) mate.sent = ids.has(mate.id)
    showWaiting()
  })
  socket.on('ranking', (now) => {
    ranking = now
    showRanking()
  })
  socket.on('breakdown', (now) => {
    breakdown = now
    if (state?.phase === 'reveal' && state.n === now.n) summarize(now)
  })
  socket.on('state', apply)
  socket.on('result', (mine) => {
    result = mine
    stages[mine.n]?.setAttribute('data-qg-passed', '')
    reveal(mine)
  })
  socket.on('finished', () => {
    leaving = true
    // 学生は自分の結果へ、教師は全員の受験結果へ移る
    location.assign(leading ? `${base}/results` : (root.dataset.qgItem ?? location.pathname))
  })
  socket.on('connect', () => root.removeAttribute('data-qg-offline'))
  socket.on('disconnect', () => {
    root.setAttribute('data-qg-offline', '')
    for (const mate of mates.values()) mate.at = null
    if (status) status.textContent = '通信が切れました。つなぎ直しています…'
  })
  // 開けない（権限がなくなった・マルチプレイをやめた）ときは、つなぎ直しても同じなので、読み込み直して今の設定の画面にする
  socket.on('connect_error', (err) => {
    if (err.message !== 'not_found' || leaving) return
    leaving = true
    location.reload()
  })

  root.addEventListener('click', onClick)
  const timer = setInterval(tick, CLOCK_EVERY)

  return {
    root,
    destroy() {
      clearInterval(timer)
      root.removeEventListener('click', onClick)
      playLinks.delete(root)
      socket.disconnect()
    },
  }
}

/** 再読み込みなしの遷移で画面から消えた小テストの接続を切る */
export function releaseDetachedQuizPlays() {
  for (const play of plays) {
    if (play.root.isConnected) continue
    play.destroy()
    plays.delete(play)
  }
}

/** マルチプレイの小テストの枠（[data-quiz-game][data-qg-multi]）を、サーバーの進み具合につなぐ */
export function mountQuizPlay(root: HTMLElement) {
  if ([...plays].some((play) => play.root === root)) return
  const play = create(root)
  if (play) plays.add(play)
}
