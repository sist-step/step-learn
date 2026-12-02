import type { Context } from 'hono'
import { streamSSE, type SSEStreamingApi } from 'hono/streaming'
import type { AiTouched } from '../ai/ai-tool-kit'

/** ブラウザのタブが知らせる状態。visible はタブが画面に出ているか、focused はいま操作しているか */
export type LiveTabState = { tab: string; path: string; visible: boolean; focused: boolean }

type LiveTab = { userId: number; path: string; visible: boolean; focusedAt: number; stream: SSEStreamingApi }

// 何もしない時間が続くと、リバースプロキシ（Cloudflare など）が 100 秒ほどで接続を切るため
const PING_INTERVAL = 25_000
const MAX_TABS_PER_USER = 20

// DB に置かないのは、タブは開いているあいだだけのもので、再起動すれば接続ごと作り直されるため
const tabs = new Map<string, LiveTab>()

const keyOf = (userId: number, tab: string) => `${userId}:${tab}`
const now = () => Math.floor(Date.now() / 1000)
const tabsOf = (userId: number) => [...tabs.values()].filter((t) => t.userId === userId)

function apply(tab: LiveTab, { path, visible, focused }: LiveTabState) {
  tab.path = path
  tab.visible = visible
  if (focused) tab.focusedAt = now()
}

/** タブとの接続（SSE）を開く。開いているあいだ、MCP の変更をこのタブに送り、タブの画面を get_current_context が返す */
export function openLiveStream(c: Context, userId: number, state: LiveTabState) {
  return streamSSE(c, async (stream) => {
    const key = keyOf(userId, state.tab)
    tabs.get(key)?.stream.abort()
    const others = tabsOf(userId).sort((a, b) => a.focusedAt - b.focusedAt)
    for (const old of others.slice(0, Math.max(0, others.length - MAX_TABS_PER_USER + 1))) old.stream.abort()
    const tab: LiveTab = { userId, path: '', visible: false, focusedAt: 0, stream }
    apply(tab, state)
    tabs.set(key, tab)
    stream.onAbort(() => {
      if (tabs.get(key) === tab) tabs.delete(key)
    })
    while (!stream.aborted && !stream.closed) {
      await stream.sleep(PING_INTERVAL)
      await stream.write(': ping\n\n').catch(() => stream.abort())
    }
    if (tabs.get(key) === tab) tabs.delete(key)
  })
}

/** タブの画面や、表示・操作の状態が変わったとき。接続していないタブなら false */
export function updateLiveTab(userId: number, state: LiveTabState) {
  const tab = tabs.get(keyOf(userId, state.tab))
  if (!tab) return false
  apply(tab, state)
  return true
}

/**
 * 利用者が開いているタブの画面。いちばん最近操作した順に並べ、画面に出ているタブを前にする。
 * focusedAt は、開いてから一度も操作していなければ 0
 */
export const liveTabsOf = (userId: number) =>
  tabsOf(userId)
    .sort((a, b) => Number(b.visible) - Number(a.visible) || b.focusedAt - a.focusedAt)
    .map(({ path, visible, focusedAt }) => ({ path, visible, focusedAt }))

/** MCP のツールが内容を変えたことを、その利用者のタブに知らせる。開いている画面が変えたものを含んでいれば、タブが取り直して強調する */
export function notifyLiveChange(userId: number, touched: AiTouched) {
  const data = JSON.stringify(touched)
  for (const tab of tabsOf(userId)) void tab.stream.writeSSE({ event: 'change', data }).catch(() => tab.stream.abort())
}

/** 終了するとき。開いたままの接続が残ると、処理中の要求を待つあいだ終了できないため */
export function closeLiveStreams() {
  for (const tab of tabs.values()) void tab.stream.close()
  tabs.clear()
}
