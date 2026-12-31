self.addEventListener('install',e=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(fetch(e.request).catch(()=>new Response('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;background:#0b0b12;color:#fff;text-align:center;padding:60px 20px"><h2>You are offline</h2><p>Check your internet and try again.</p>',{headers:{'Content-Type':'text/html'}})))});
self.addEventListener('push',e=>{let d={};try{d=e.data.json()}catch(x){d={title:'Dhaney Cheats',body:e.data?e.data.text():''}}
 e.waitUntil(self.registration.showNotification(d.title||'Dhaney Cheats',{body:d.body||'',icon:'/icon-192.png',badge:'/icon-192.png',data:{url:d.url||'/'},tag:d.tag||undefined}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const u=(e.notification.data&&e.notification.data.url)||'/';
 e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if(c.url.startsWith(self.location.origin)&&'focus' in c){c.navigate(u).catch(()=>{});return c.focus()}}return self.clients.openWindow(u)}))});
