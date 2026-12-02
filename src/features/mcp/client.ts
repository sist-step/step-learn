/// <reference lib="dom" />

import type { AiTouched } from '../ai/ai-tool-kit'

// --- AI アプリ（MCP）と並べて使う: 開いている画面をサーバーに知らせ、MCP の変更を受け取る（components/layout.tsx の data-mcp-live）
const LIVE_URL = '/account/apps/live'
const TAB = crypto.randomUUID()

let source: EventSource | null = null
let showChange: (touched: AiTouched) => void = () => {}

const liveState = (focused: boolean) =>
  new URLSearchParams({
    tab: TAB,
    path: location.pathname,
    visible: document.hidden ? '0' : '1',
    focused: focused ? '1' : '0',
  })

function report(focused = document.hasFocus()) {
  if (source?.readyState === EventSource.OPEN) navigator.sendBeacon(LIVE_URL, liveState(focused))
}

// 開くたびに作り直さないのは、再読み込みなしの遷移では同じタブのままで、接続を張り直すと MCP の変更を取りこぼすため
/** 表示のたびに呼ぶ。接続していない利用者の画面では閉じる */
export function initMcpLive(onChange: (touched: AiTouched) => void) {
  showChange = onChange
  if (!document.querySelector('[data-mcp-live]')) {
    source?.close()
    source = null
    return
  }
  if (source && source.readyState !== EventSource.CLOSED) return report()
  source = new EventSource(`${LIVE_URL}?${liveState(document.hasFocus())}`)
  // 接続の URL だけに任せないのは、自動で再接続するときも、開いたときの画面のまま送られるため
  source.addEventListener('open', () => report())
  source.addEventListener('change', (e) => showChange(JSON.parse((e as MessageEvent<string>).data) as AiTouched))
}

addEventListener('focus', () => report(true))
document.addEventListener('visibilitychange', () => report())
