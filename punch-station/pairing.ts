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
async function deviceProof(create:boolean) {
  const key = await storedKey(create)
  if (!key) return null
  const data = await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('tng-hris/moa-pilot/v1'))
  return Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function checkPairing(code?:string):Promise<Access> {
  const device=await deviceProof(Boolean(code))
  if(!device)return {active:false}
  const result = await stationRpc<Access>('moa_pilot_check',{p_key:device, p_code:code || null})
  if(!result?.active || !result.expires || !result.serverTime || !(Date.parse(result.expires)>Date.parse(result.serverTime))) return {active:false}
  return result
}

export async function pilotRequest(action:'status'|'enroll'|'punch'|'confirm'|'retry'|'cancel',ticket?:string,code?:string,consent=false){
  const device=await deviceProof(false)
  if(!device)throw Error('This installation is not paired')
  // This deliberately narrow payload can never include a reference or an image.
  return stationRpc('moa_volunteer_station',{p_key:device,p_action:action,
    p_ticket:ticket||null,p_code:code||null,p_consent:consent})
}

export async function referenceKey(id:string,share:string){
  if(!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(share))throw Error('Invalid pilot session')
  const installation=await storedKey(false)
  if(!installation)throw Error('Unpaired')
  const material=await crypto.subtle.sign('HMAC',installation,new TextEncoder().encode('tng-hris/moa-reference/v1/'+id+'/'+share))
  try{return await crypto.subtle.importKey('raw',material,'AES-GCM',false,['encrypt','decrypt'])}
  finally{new Uint8Array(material).fill(0)}
}
