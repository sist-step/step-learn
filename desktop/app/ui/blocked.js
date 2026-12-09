const params = new URLSearchParams(location.search)
document.getElementById('host').textContent = params.get('host') ?? ''
document.getElementById('back').addEventListener('click', () => history.back())
document.getElementById('home').addEventListener('click', () => {
  const home = params.get('home')
  if (home) location.href = home
})
