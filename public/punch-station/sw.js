// Scope is only /punch-station/. Never cache API responses, photos or HRIS pages.
const CACHE='punch-shell-v3';
// Cache only the static models after its first use. A missing
// detector sends an unavailable flag and never prevents attendance.
const detector=new Set(['vision.js','face_landmark_68_model-weights_manifest.json','face_landmark_68_model.bin','face_recognition_model-weights_manifest.json','face_recognition_model.bin','tfjs-backend-wasm.wasm','tfjs-backend-wasm-simd.wasm','tiny_face_detector_model-weights_manifest.json','tiny_face_detector_model.bin']
  .map(file=>'/punch-station/vision/'+file));
self.addEventListener('message',event=>{if(event.data?.type!=='PREPARE')return;event.waitUntil((async()=>{try{const urls=event.data.urls.filter(u=>{const p=new URL(u);return p.origin===location.origin&&/^\/assets\/.*\.(js|css)$/.test(p.pathname);});const cache=await caches.open(CACHE);await Promise.all(urls.map(async url=>{if(!(await cache.match(url)))await cache.add(url);}));event.ports[0]?.postMessage(true);}catch{event.ports[0]?.postMessage(false);}})());});
self.addEventListener('install',event=>{event.waitUntil((async()=>{const cache=await caches.open(CACHE);const page=await fetch('/punch-station/',{cache:'reload'});if(!page.ok)throw new Error('Offline shell unavailable');const html=await page.clone().text();const urls=[...html.matchAll(/(?:src|href)="(\/assets\/[^" ]+\.(?:js|css))"/g)].map(x=>x[1]);await cache.addAll(urls);
  // Refresh the offline entry document after caching the new entry modules.
  // Already paired tablets keep their prepared badge assets and encrypted queue.
  await cache.put('/punch-station/',page);
})());});
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{const u=new URL(event.request.url);if(event.request.method!=='GET'||u.origin!==location.origin)return;
 if(event.request.mode==='navigate'&&u.pathname==='/punch-station/')event.respondWith(fetch(event.request).catch(async()=>(await caches.open(CACHE)).match('/punch-station/')));
 else if(detector.has(u.pathname)&&!u.search)event.respondWith((async()=>{
   const cache=await caches.open(CACHE);
   const saved=await cache.match(event.request);
   if(saved)return saved;
   const response=await fetch(event.request);
   if(response.ok&&!response.redirected&&!response.headers.get('content-type')?.includes('text/html')){
     try{await cache.put(event.request,response.clone());}catch{ /* Optional offline model */ }
   }
   return response;
 })());
 else if(/^\/assets\/.*\.(js|css)$/.test(u.pathname))event.respondWith((async()=>{const cache=await caches.open(CACHE);try{const response=await fetch(event.request);if(response.ok)await cache.put(event.request,response.clone());return response;}catch{const saved=await cache.match(event.request);if(!saved)throw new Error('Prepare Punch Station online first');return saved;}})());
});
