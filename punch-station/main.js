// This document intentionally loads no general HRIS auth providers, routing or push client.
const start = async () => {
  if (location.pathname !== '/punch-station/' || location.search) history.replaceState(null,'','/punch-station/')
  document.body.replaceChildren()
  const { mount } = await import('./badge')
  mount()
}
start().catch(()=>{
  document.body.textContent='Punch Station could not load. Reconnect to Wi-Fi and reopen the app. Use the normal HRIS clock in the meantime.'
})
