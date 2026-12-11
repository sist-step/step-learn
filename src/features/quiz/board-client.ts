/// <reference lib="dom" />

import { io, type Socket } from 'socket.io-client'
import { $$ } from '../../client/dom'
import { stageNameOf } from './games'
import {
  PLAY_SOCKET_PATH,
  type PlayBreakdown,
  type PlayClientEvents,
  type PlayRanking,
  type PlayServerEvents,
  type PlayState,
} from './play'
import { fillChart, fillTeams, fillTop } from './play-render'

// マルチプレイの投影用の画面（features/quiz/views.tsx の BoardPage）。
// 「見るだけ」でつなぐ（auth.watch）ので、名簿にも人数にも入らず、サーバーの進み具合を映すだけにする

/** 残り時間を描き直す間隔（ミリ秒） */
const CLOCK_EVERY = 250
/** 残りがこの秒数になったら、時計を目立たせる */
const HURRY = 10

type Board = { root: HTMLElement; destroy: () => void }

const boards = new Set<Board>()

function create(root: HTMLElement): Board | null {
  const room = root.dataset.qbRoom
  if (!room) return null
  const stageName = stageNameOf(root.dataset.qbGame)
  const el = (name: string) => root.querySelector<HTMLElement>(`[data-qb-${name}]`)
  const prompts = $$<HTMLElement>('[data-qb-prompt]', root)
  const status = el('status')
  const gate = el('gate')
  const lobby = el('lobby')
  const playersLabel = el('players')
  const question = el('question')
  const clock = el('clock')
  const progress = el('progress')
  const answered = el('answered')
  const reveal = el('reveal')
  const tally = el('tally')
  const chart = el('chart')
  const teams = el('teams')
  const top = el('top')
  const full = document.querySelector<HTMLElement>('[data-qb-full]')

  let state: PlayState | null = null
  let offset = 0
  let ranking: PlayRanking | null = null
  let breakdown: PlayBreakdown | null = null

  const socket: Socket<PlayServerEvents, PlayClientEvents> = io({ path: PLAY_SOCKET_PATH, auth: { room, watch: true }, forceNew: true })

  function tick() {
    if (!clock) return
    const left = state?.phase === 'question' ? Math.max(0, Math.ceil((state.deadline - (Date.now() + offset)) / 1000)) : null
    root.toggleAttribute('data-qb-hurry', left !== null && left <= HURRY)
    if (left !== null) clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  }

  const STATUS: Record<PlayState['phase'], string> = { lobby: 'スタートを待っています', question: '答えを受け付けています', reveal: '結果' }

  function draw() {
    if (!state) return
    const { phase, n, players, correct } = state
    root.dataset.qbPhase = phase
    if (status) status.textContent = STATUS[phase]
    if (gate) {
      gate.hidden = phase === 'lobby'
      gate.textContent = `${stageName} ${n + 1} / ${prompts.length}`
    }
    if (lobby) lobby.hidden = phase !== 'lobby'
    if (playersLabel) playersLabel.textContent = String(players)
    prompts.forEach((prompt, i) => (prompt.hidden = phase === 'lobby' || i !== n))
    if (question) question.hidden = phase !== 'question'
    if (answered) answered.textContent = `${state.answered} / ${players} 人が回答`
    if (progress) progress.style.inlineSize = `${players ? (state.answered / players) * 100 : 0}%`
    if (reveal) reveal.hidden = phase !== 'reveal'
    if (tally) tally.textContent = `${players} 人中 ${correct} 人が正解`
    const shown = phase === 'reveal'
    if (chart) fillChart(chart, shown && breakdown?.n === n ? breakdown : null)
    if (teams) fillTeams(teams, shown && ranking?.n === n ? ranking : null)
    if (top) fillTop(top, shown && ranking?.n === n ? ranking : null)
    tick()
  }

  socket.on('state', (next) => {
    state = next
    offset = next.now - Date.now()
    draw()
  })
  socket.on('ranking', (next) => {
    ranking = next
    draw()
  })
  socket.on('breakdown', (next) => {
    breakdown = next
    draw()
  })
  socket.on('connect', () => root.removeAttribute('data-qb-offline'))
  socket.on('disconnect', () => {
    root.setAttribute('data-qb-offline', '')
    if (status) status.textContent = '通信が切れました。つなぎ直しています…'
  })
  // 開けない（権限がなくなった・マルチプレイをやめた）ときは、つなぎ直しても同じなので、読み込み直して 404 の画面にする
  socket.on('connect_error', (err) => {
    if (err.message === 'not_found') location.reload()
  })

  const onFull = () => {
    // 断られても（全画面を使えないブラウザ）、そのまま見られるので、失敗は捨てる
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void root.requestFullscreen().catch(() => {})
  }
  full?.addEventListener('click', onFull)
  const timer = setInterval(tick, CLOCK_EVERY)

  return {
    root,
    destroy() {
      clearInterval(timer)
      full?.removeEventListener('click', onFull)
      socket.disconnect()
    },
  }
}

/** 再読み込みなしの遷移で画面から消えた投影用の画面の接続を切る */
export function releaseDetachedQuizBoards() {
  for (const board of boards) {
    if (board.root.isConnected) continue
    board.destroy()
    boards.delete(board)
  }
}

export function mountQuizBoard(root: HTMLElement) {
  if ([...boards].some((board) => board.root === root)) return
  const board = create(root)
  if (board) boards.add(board)
}
