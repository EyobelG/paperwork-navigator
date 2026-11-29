const routes = new Map()

export function registerRoute(path, renderFn) {
  routes.set(path, renderFn)
}

export function navigate(path) {
  window.location.hash = path
}

function currentPath() {
  return window.location.hash.slice(1) || '/'
}

export function startRouter(container) {
  function render() {
    const path = currentPath()
    const renderFn = routes.get(path) || routes.get('/')
    container.innerHTML = ''
    renderFn(container)
    window.scrollTo(0, 0)
    document.querySelectorAll('[data-nav-link]').forEach((a) => {
      a.classList.toggle('active', a.getAttribute('href') === `#${path}`)
    })
  }
  window.addEventListener('hashchange', render)
  render()
}
