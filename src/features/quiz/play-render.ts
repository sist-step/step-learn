/// <reference lib="dom" />

import { PLAY_TEAMS, type PlayBreakdown, type PlayRanking } from './play'

// マルチプレイの順位と集計を、要素に描く。ゲームの画面（play-client.ts）と投影用の画面（board-client.ts）で同じものを使う。
// HTML の文字列で組み立てないのは、名前と選択肢の文は利用者が書いたもので、そのまま差し込むと、タグとして読まれるため

export const points = (n: number) => `${n.toLocaleString('ja-JP')} 点`

export const teamName = (team: number) => (PLAY_TEAMS[team] ? `${PLAY_TEAMS[team].name}チーム` : '')

export const teamColor = (team: number) => (PLAY_TEAMS[team] ? `#${PLAY_TEAMS[team].color.toString(16).padStart(6, '0')}` : '')

function el(tag: string, name: string, text = '') {
  const node = document.createElement(tag)
  node.className = name
  node.textContent = text
  return node
}

/** 上の人より得点が低いときだけ、順位を下げる（同じ得点は同じ順位） */
const ranksOf = (scores: readonly number[]) => scores.map((score) => 1 + scores.filter((other) => other > score).length)

/** 上位の人の一覧。me は、自分（の行に印を付ける）。出す人がいなければ隠す */
export function fillTop(list: HTMLElement, ranking: PlayRanking | null, me = 0) {
  const top = ranking?.top ?? []
  const ranks = ranksOf(top.map((row) => row.score))
  list.replaceChildren(
    ...top.map((row, i) => {
      const item = el('li', row.id === me ? 'qg-rank is-me' : 'qg-rank')
      const dot = el('span', 'qg-rank-team')
      dot.style.background = teamColor(row.team)
      dot.hidden = row.team < 0
      item.append(
        el('span', 'qg-rank-no', `${ranks[i]} 位`),
        dot,
        el('span', 'qg-rank-name', row.name),
        el('span', 'qg-rank-score', points(row.score)),
      )
      return item
    }),
  )
  list.hidden = top.length === 0
}

/** チームごとの得点。mine は、自分のチーム。チームに分けていなければ隠す */
export function fillTeams(list: HTMLElement, ranking: PlayRanking | null, mine = -1) {
  const teams = ranking?.teams ?? []
  const ranks = ranksOf(teams.map((row) => row.score))
  list.replaceChildren(
    ...teams.map((row, i) => {
      const item = el('li', row.team === mine ? 'qg-rank is-me' : 'qg-rank')
      const dot = el('span', 'qg-rank-team')
      dot.style.background = teamColor(row.team)
      item.append(
        el('span', 'qg-rank-no', `${ranks[i]} 位`),
        dot,
        el('span', 'qg-rank-name', `${teamName(row.team)}（${row.members} 人）`),
        el('span', 'qg-rank-score', points(row.score)),
      )
      return item
    }),
  )
  list.hidden = teams.length === 0
}

/** しめきった問題の集計。選択の問題は選択肢ごと、ほかは正解・不正解などの人数を、横棒で描く */
export function fillChart(box: HTMLElement, breakdown: PlayBreakdown | null) {
  const rows = !breakdown
    ? []
    : breakdown.choices
      ? breakdown.choices.map((choice) => ({ label: choice.text, count: choice.count, right: choice.right }))
      : [
          { label: '正解', count: breakdown.right, right: true },
          { label: '不正解', count: breakdown.wrong, right: false },
          ...(breakdown.pending ? [{ label: '採点待ち', count: breakdown.pending, right: false }] : []),
        ]
  if (breakdown?.blank) rows.push({ label: '答えなかった', count: breakdown.blank, right: false })
  const most = Math.max(1, ...rows.map((row) => row.count))
  box.replaceChildren(
    ...rows.map((row) => {
      const bar = el('div', row.right ? 'qg-bar is-right' : 'qg-bar')
      const fill = el('span', 'qg-bar-fill')
      fill.style.inlineSize = `${(row.count / most) * 100}%`
      const track = el('span', 'qg-bar-track')
      track.append(fill)
      bar.append(el('span', 'qg-bar-label', row.right ? `✓ ${row.label}` : row.label), track, el('span', 'qg-bar-count', `${row.count} 人`))
      return bar
    }),
  )
  box.hidden = rows.length === 0
}
