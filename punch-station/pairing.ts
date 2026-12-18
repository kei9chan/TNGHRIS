import {stationRpc} from '../services/punchStation'

type Access = { active: boolean; expires?: string; serverTime?: string }
const slot = 'moa-test-installation'
async function storedKey(create: boolean): Promise<CryptoKey | undefined> {
  const candidate = create ? await crypto.subtle.generateKey({name:'HMAC',hash:'SHA-256'},false,['sign']) : null
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{
    const request = indexedDB.open('tng-moa-pilot',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('keys')
    request.onsuccess=()=>resolve(request.result)
    request.onblocked=request.onerror=()=>reject(new Error('storage'))
  })
  try {
    return await new Promise<CryptoKey | undefined>((resolve,reject)=>{
      const transaction = db.transaction('keys',create?'readwrite':'readonly')
      const store = transaction.objectStore('keys')
      const request = store.get(slot)
      request.onsuccess=()=>{if(!request.result && candidate)store.add(candidate,slot)}
      transaction.oncomplete=()=>resolve(request.result || candidate || undefined)
      transaction.onabort=transaction.onerror=()=>reject(new Error('storage'))
    })
  } finally {db.close()}
}

// Pilot-only bearer credential derived from a separate non-exportable installation key.
// Keep it out of URLs, the real device token and the official offline queue.
export async function checkPairing(code?:string):Promise<Access> {
  const key = await storedKey(Boolean(code))
  if (!key) return {active:false}
  const data = await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('tng-hris/moa-pilot/v1'))
  const device = Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,'0')).join('')
  const result = await stationRpc<Access>('moa_pilot_check',{p_key:device, p_code:code || null})
  if(!result?.active || !result.expires || !result.serverTime || !(Date.parse(result.expires)>Date.parse(result.serverTime))) return {active:false}
  return result
}
