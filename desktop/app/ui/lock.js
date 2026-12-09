// 文は URL の # のあとで受け取る。アプリの本体を呼ぶ仕組み（IPC）を使わないのは、どのページにもアプリの本体を呼ぶ権限を持たせないため
const show = () => {
  document.getElementById('message').textContent = decodeURIComponent(location.hash.slice(1))
}
addEventListener('hashchange', show)
addEventListener('contextmenu', (e) => e.preventDefault())
show()
