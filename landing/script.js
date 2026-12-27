const menu = document.querySelector('[data-site-menu]')
const menuToggle = document.querySelector('[data-menu-toggle]')

function setMenu(open) {
  if (!menu || !menuToggle) return
  menu.classList.toggle('is-open', open)
  menuToggle.setAttribute('aria-expanded', String(open))
}

menuToggle?.addEventListener('click', () => {
  setMenu(menuToggle.getAttribute('aria-expanded') !== 'true')
})

menu?.addEventListener('click', (event) => {
  if (event.target.closest('a')) setMenu(false)
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setMenu(false)
})

document.querySelectorAll('[data-year]').forEach((element) => {
  element.textContent = String(new Date().getFullYear())
})

const copyButton = document.querySelector('[data-copy-install]')
const installCode = document.querySelector('#install-code')

copyButton?.addEventListener('click', async () => {
  if (!installCode) return
  try {
    await navigator.clipboard.writeText(installCode.textContent.trim())
    copyButton.textContent = 'Copied'
    window.setTimeout(() => { copyButton.textContent = 'Copy' }, 1800)
  } catch {
    copyButton.textContent = 'Select text'
  }
})
