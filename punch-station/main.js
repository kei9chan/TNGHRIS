// This document intentionally loads no general HRIS auth providers, routing or push client.
const start = async () => {
  if (location.pathname !== '/punch-station/') history.replaceState(null,'','/punch-station/'+location.search)
  let paired = false
  try { paired = !!localStorage.getItem('punch-device') } catch { /* show setup with recovery */ }
  const mode = new URLSearchParams(location.search).get('mode')
  if (paired || mode === 'badge' || mode === 'scan-test') {
    document.body.replaceChildren()
    const { mount } = await import('./badge')
    mount(mode === 'scan-test')
  } else {
    await import('./kiosk.css')
    const app = await import('./app')
    if (new URLSearchParams(location.search).get('mode') === 'profile' &&
        !navigator.standalone && !matchMedia('(display-mode: standalone)').matches) {
      app.profilePractice()
    } else {
      const {setup} = await import('./setup')
      setup()
    }
    document.querySelector('main').hidden = false
  }
}
start().catch(()=>{
  document.body.textContent='Punch Station could not load. Reconnect to Wi-Fi and reopen the app. Use the normal HRIS clock in the meantime.'
})
