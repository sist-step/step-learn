const TIMEOUT = 10_000
const RETRY_AFTER = 5_000

const to = new URLSearchParams(location.search).get('to') ?? ''
const loading = document.getElementById('loading')
const failed = document.getElementById('failed')
let retryTimer = 0

function show(isFailed) {
  loading.hidden = isFailed
  failed.hidden = !isFailed
}

// 確かめずに移動しないのは、つながらないときに WebView の素っ気ないエラーの画面になり、つながっても自動では開き直さないため
async function open() {
  clearTimeout(retryTimer)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT)
  try {
    // 中身を読めない no-cors で送るのは、つながるかどうかだけが分かればよく、STEP Learn にアプリのための CORS の設定を足さずに済むため
    await fetch(new URL('/api/lockdown/ping', to), { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: controller.signal })
    location.replace(to)
  } catch {
    show(true)
    retryTimer = setTimeout(open, RETRY_AFTER)
  } finally {
    clearTimeout(timer)
  }
}

document.getElementById('retry').addEventListener('click', () => {
  show(false)
  void open()
})
// 確かめた結果だけで決めないのは、途中の機器が応答を書き換える学校で、つながるのに開けなくなるのを避けるため
document.getElementById('force').addEventListener('click', () => location.replace(to))

if (/^https?:\/\//.test(to)) void open()
else show(true)
