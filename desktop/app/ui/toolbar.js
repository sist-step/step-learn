const tabs = document.querySelector('[data-tabs]')
const template = document.querySelector('[data-tab-template]')
const newTab = document.querySelector('[data-command="new-tab"]')
const detach = document.querySelector('[data-command="detach"]')

// ボタンを押したことは、決まった URL への移動として知らせ、アプリの本体が移動を止めて受け取る（desktop/app/src/browser.rs の run）。
// アプリの本体を呼ぶ仕組み（IPC）を使わないのは、どのページにもアプリの本体を呼ぶ権限を持たせないため
const send = (command) => location.assign(`command/${command}`)

let drawn = ''
// タブが変わるたびに、アプリの本体が呼ぶ（desktop/app/src/browser.rs の show）
window.render = (state) => {
  const next = JSON.stringify(state)
  // 同じ内容では描き直さない。押している途中のボタンを作り直すと、押したことにならないため
  if (next === drawn) return
  drawn = next
  tabs.replaceChildren(
    ...state.tabs.map((tab) => {
      const el = template.content.firstElementChild.cloneNode(true)
      el.classList.toggle('is-active', tab.active)
      el.dataset.tab = tab.id
      const title = el.querySelector('.tab-title')
      title.textContent = tab.title
      title.title = tab.title
      title.dataset.command = `select/${tab.id}`
      title.setAttribute('aria-selected', String(tab.active))
      el.querySelector('.tab-close').dataset.command = `close/${tab.id}`
      return el
    }),
  )
  newTab.disabled = state.full
  newTab.title = state.full ? 'これ以上タブを開けません' : '新しいタブ'
  detach.disabled = state.tabs.length < 2
}

document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-command]')
  if (button) send(button.dataset.command)
})
document.addEventListener('auxclick', (e) => {
  const tab = e.target.closest('[data-tab]')
  if (tab && e.button === 1) send(`close/${tab.dataset.tab}`)
})
// ブラウザのメニューを出さないのは、「戻る」や「再読み込み」が、このバーのページに対して働くため
document.addEventListener('contextmenu', (e) => e.preventDefault())
