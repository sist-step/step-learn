document.getElementById('back').addEventListener('click', () => history.back())
document.getElementById('form').addEventListener('submit', (e) => {
  e.preventDefault()
  const typed = document.getElementById('address').value.trim()
  if (!typed) return
  // http と https のほかを開かせないのは、file: などで PC の中のファイルを開く入口にしないため
  const address = /^https?:\/\//i.test(typed) ? typed : `https://${typed.replace(/^[a-z][a-z0-9+.-]*:\/*/i, '')}`
  try {
    location.href = new URL(address).href
  } catch {
    document.getElementById('address').select()
  }
})
