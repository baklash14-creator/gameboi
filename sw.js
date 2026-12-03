const V="gameboi-v50",SHELL=["./","index.html","styles.css","auth.css","design.css","anim.css","design3.css","anim2.css","fx2.js","fx.js","app.js","plus.js","plus.css","features.js","features.css","league.js","league.css","v7.js","v7.css","v8.js","v8.css","admin.js","admin.css","wallet.js","v12.js","v12.css","v13.js","v13.css","v9.js","px.js","clear.js","potw.js","avatar.js","grow.js","live.js","room.js","v18.js","v18.css","draw.js","draw.css","v9.css","backend.js","config.js","manifest.json","icons/icon.svg"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
// Network-first for our own files; never touches Supabase or other origins.
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);if(e.request.method!=="GET"||u.origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(V).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request).then(r=>r||caches.match("index.html"))))});
