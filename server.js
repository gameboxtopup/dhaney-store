const express=require('express'),fs=require('fs'),crypto=require('crypto');
const D=process.env.DATA_DIR||__dirname;require('fs').mkdirSync(D,{recursive:true});const F=D+'/db.json',app=express();
let db=fs.existsSync(F)?JSON.parse(fs.readFileSync(F)):{users:[],products:[],orders:[],faqs:[],settings:{brand:'DHANEY CHEATS',logo:'',whatsapp:'',bank:'',qr:{}}};
const R=process.env.SUPABASE_URL,K=process.env.SUPABASE_KEY,last={};
const sb=(path,o={})=>fetch(R+path,{...o,headers:{apikey:K,...(String(K).startsWith('eyJ')?{Authorization:'Bearer '+K}:{}),...o.headers}});
async function loadRemote(){const r=await sb('/rest/v1/kv?select=k,v');if(!r.ok)throw new Error('Supabase load failed '+r.status+' '+await r.text());(await r.json()).forEach(x=>{db[x.k]=x.v;last[x.k]=JSON.stringify(x.v)})}
let busy=false,again=false;
async function flush(){if(busy){again=true;return}busy=true;
 try{const rows=Object.keys(db).map(k=>({k,s:JSON.stringify(db[k])})).filter(x=>last[x.k]!==x.s);
  if(rows.length){const r=await sb('/rest/v1/kv',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:'['+rows.map(x=>'{"k":'+JSON.stringify(x.k)+',"v":'+x.s+'}').join(',')+']'});
   if(r.ok)rows.forEach(x=>last[x.k]=x.s);else console.log('SAVE FAILED',r.status,await r.text())}}catch(e){console.log('SAVE ERROR',e.message)}
 busy=false;if(again){again=false;flush()}}
const save=R?flush:()=>fs.writeFileSync(F,JSON.stringify(db));
const enc=encodeURIComponent;
async function keep(f){if(!R)return f;if(f.size>52428800){fs.unlink(f.path,()=>{});throw new Error('File too big for free storage (max 50 MB). Zip/compress it.')}
 const key=id()+id()+'-'+f.name.replace(/ /g,'_'),r=await sb('/storage/v1/object/files/'+enc(key),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:fs.readFileSync(f.path)});
 fs.unlink(f.path,()=>{});if(!r.ok)throw new Error('Storage upload failed: '+await r.text());return{name:f.name,size:f.size,key}}
async function rmStored(f){if(!f)return;if(f.key)await sb('/storage/v1/object/files/'+enc(f.key),{method:'DELETE'}).catch(()=>{});else fs.unlink(f.path,()=>{})}
const id=()=>crypto.randomBytes(6).toString('hex');
const hash=(p,s)=>crypto.scryptSync(p,s,64).toString('hex');
const mk=(name,email,pw,role)=>{const salt=id();return{id:id(),name,email:email.toLowerCase(),salt,hash:hash(pw,salt),role,created:Date.now()}};
const initAdmin=()=>{if(!db.users.some(u=>u.role=='admin')){const e=process.env.ADMIN_EMAIL||'admin@dhaney.local',pw=process.env.ADMIN_PASSWORD||crypto.randomBytes(5).toString('hex');db.users.push(mk('Admin',e,pw,'admin'));save();console.log('\n=== ADMIN LOGIN ===\nEmail:',e,'\nPassword:',pw,'\n(change by deleting db.json users or set ADMIN_EMAIL/ADMIN_PASSWORD before first run)\n')}};
const sess=new Map(),tries=new Map();
const UP=D+'/uploads';fs.mkdirSync(UP,{recursive:true});
function recv(req,res,done){if((+req.headers['content-length']||0)>1073741824)return res.status(413).json({error:'File too large (max 1GB)'});
 const name=decodeURIComponent(req.headers['x-filename']||'file').replace(/[^\w.\- ]/g,'_').slice(0,120),p=UP+'/'+id()+id(),w=fs.createWriteStream(p);
 req.pipe(w);w.on('finish',()=>done({name,path:p,size:fs.statSync(p).size}));w.on('error',()=>res.status(500).json({error:'Upload failed'}))}
app.use(express.json({limit:'12mb'}));
app.use((req,res,next)=>{res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin'});
 const c=(req.headers.cookie||'').match(/sid=([a-f0-9]+)/);const uid=c&&sess.get(c[1]);req.user=uid&&db.users.find(u=>u.id==uid);req.sid=c&&c[1];next()});
const need=(req,res,next)=>req.user?next():res.status(401).json({error:'Login required'});
const adm=(req,res,next)=>req.user&&req.user.role=='admin'?next():res.status(403).json({error:'Forbidden'});
const me=u=>u&&{id:u.id,name:u.name,email:u.email,role:u.role,created:u.created,coins:+u.coins||0,reseller:!!u.reseller};
app.set('trust proxy',1);
const login=(req,res,u)=>{const t=crypto.randomBytes(24).toString('hex');sess.set(t,u.id);res.set('Set-Cookie',`sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${req.secure?'; Secure':''}`)};
app.post('/api/register',(req,res)=>{const{name,email,password}=req.body;
 if(!name||!/^\S+@\S+\.\S+$/.test(email||'')||(password||'').length<6)return res.status(400).json({error:'Enter name, valid email, password (6+ chars)'});
 if(db.users.some(u=>u.email==email.toLowerCase()))return res.status(400).json({error:'Email already registered'});
 const u=mk(String(name).slice(0,60),email,password,'user');db.users.push(u);save();login(req,res,u);res.json(me(u))});
app.post('/api/login',(req,res)=>{const k=req.ip,t=tries.get(k)||{n:0,at:Date.now()};if(Date.now()-t.at>9e5){t.n=0;t.at=Date.now()}
 if(t.n>=8)return res.status(429).json({error:'Too many attempts. Try later.'});
 const u=db.users.find(u=>u.email==String(req.body.email||'').toLowerCase());
 if(!u||hash(String(req.body.password||''),u.salt)!==u.hash){t.n++;tries.set(k,t);return res.status(400).json({error:'Wrong email or password'})}
 login(req,res,u);res.json(me(u))});
app.post('/api/google',async(req,res)=>{try{const cid=db.settings.googleClientId||process.env.GOOGLE_CLIENT_ID;if(!cid)return res.status(400).json({error:'Google login is not set up yet'});
 const r=await fetch('https://oauth2.googleapis.com/tokeninfo?id_token='+encodeURIComponent(String(req.body.credential||''))),j=await r.json();
 if(!r.ok||j.aud!==cid||!/accounts\.google\.com$/.test(j.iss||'')||String(j.email_verified)!=='true'||!j.email||+j.exp*1000<Date.now())return res.status(400).json({error:'Google sign-in failed'});
 const email=String(j.email).toLowerCase();let u=db.users.find(u=>u.email==email);
 if(u&&u.role=='admin')return res.status(403).json({error:'Admin must log in with email and password'});
 if(!u){u=mk(String(j.name||email.split('@')[0]).slice(0,60),email,crypto.randomBytes(16).toString('hex'),'user');u.google=true;db.users.push(u);save()}
 login(req,res,u);res.json(me(u))}catch(e){res.status(500).json({error:'Google sign-in failed'})}});
app.post('/api/logout',(req,res)=>{sess.delete(req.sid);res.set('Set-Cookie','sid=; Max-Age=0; Path=/');res.json({})});
app.get('/api/me',(req,res)=>res.json(me(req.user)||null));
app.get('/api/public',(req,res)=>res.json({settings:db.settings,products:pubProducts(req.user),faqs:db.faqs,reviews:(db.reviews||[]).map(r=>({id:r.id,productId:r.productId,rating:r.rating,text:r.text,name:mask(r.name),created:r.created}))}));
// ==WALLET-START==
const coinR=n=>Math.round(+n*100)/100,bal=u=>+u.coins||0;
function addTxn(u,a,type,note){(db.txns=db.txns||[]).push({id:id(),userId:u.id,amount:a,type,note:String(note||'').slice(0,160),balance:bal(u),at:Date.now()});if(db.txns.length>6000)db.txns.splice(0,db.txns.length-6000)}
function credit(u,a,type,note){u.coins=coinR(bal(u)+a);addTxn(u,a,type,note)}
function debit(u,a,type,note){if(bal(u)+1e-9<a)return false;u.coins=coinR(bal(u)-a);addTxn(u,-a,type,note);return true}
const unit=(u,p,v)=>{const rp=+(v?v.rprice:p.rprice)||0,pr=+(v?v.price:p.price)||0;return u&&u.reseller&&rp>0?rp:pr};
const pubProducts=u=>{const ad=u&&u.role=='admin';return db.products.filter(p=>ad||!p.hidden).map(({file,filePass,...p})=>{const q={...p,hasFile:!!file};if(!ad){delete q.autoText;delete q.rprice;delete q.pkg;q.price=unit(u,p,null);if(q.variants)q.variants=q.variants.map(v=>({label:v.label,price:unit(u,p,v),out:!!v.out}))}return q})};
const siteUrl=()=>(db.settings.siteUrl||process.env.SITE_URL||'https://dhaneycheats.shop').replace(/\/$/,'');
async function supplierBuy(S,pkg){const base=String(S.url||'https://bdpanelofficial.com/api/v1').replace(/\/$/,''),site=siteUrl();
 const r=await fetch(base+'/buy',{method:'POST',headers:{'X-API-Key':S.key,'Content-Type':'application/x-www-form-urlencoded',Origin:site,Referer:site+'/','User-Agent':'DhaneyStore/1.0'},body:new URLSearchParams({package_id:String(pkg),quantity:'1'}).toString()});
 const j=await r.json().catch(()=>({}));if(!r.ok||!j.ok)throw new Error((j.error&&j.error.message)||'supplier error '+r.status);
 const keys=((j.data&&j.data.keys)||[]).map(String);if(!keys.length)throw new Error('supplier returned no key');return{keys,oid:j.data.order_id}}
async function autoDeliver(o,p,v){const pkg=String((v&&v.pkg)||p.pkg||'').trim(),S=(db.private||{}).supplier||{};let text='';
 if(pkg&&S.key){const r=await supplierBuy(S,pkg);text=r.keys.join('\n');o.supplierRef=r.oid}
 if(p.autoText)text+=(text?'\n':'')+p.autoText;
 if(text||p.file){o.delivery=text;o.status='completed';o.done=Date.now();return'done'}return'manual'}
// ==WALLET-END==
app.post('/api/orders',need,async(req,res)=>{const b=req.body,p=db.products.find(p=>p.id==b.productId);
 if(!p||(p.hidden&&req.user.role!='admin'))return res.status(400).json({error:'Product not found'});
 if(p.maintenance)return res.status(400).json({error:'This product is under maintenance'});
 const v=(p.variants||[]).find(v=>v.label==b.variant);if((p.variants||[]).length&&!v)return res.status(400).json({error:'Select an option'});
 if(v&&v.out)return res.status(400).json({error:'This option is out of stock'});
 if(p.infoLabel&&!String(b.info||'').trim())return res.status(400).json({error:p.infoLabel+' is required'});
 if(!/^[0-9+\s-]{7,16}$/.test(b.whatsapp||''))return res.status(400).json({error:'Valid WhatsApp number required'});
 const wallet=b.method=='wallet';
 if(!wallet&&!['esewa','khalti','bank'].includes(b.method))return res.status(400).json({error:'Choose payment method'});
 if(!wallet&&!/^data:image\//.test(b.proof||''))return res.status(400).json({error:'Please upload your payment screenshot'});
 const price=unit(req.user,p,v);if(!(price>0))return res.status(400).json({error:'Price is not set for this product'});
 const o={id:'DC-'+Date.now().toString(36).toUpperCase()+id().slice(0,2).toUpperCase(),userId:req.user.id,productId:p.id,productName:p.name,img:p.img,variant:v?v.label:'',price,whatsapp:b.whatsapp,info:String(b.info||'').slice(0,200),infoLabel:p.infoLabel||'',method:b.method,proof:wallet?'':String(b.proof||'').slice(0,4e6),status:'pending',delivery:'',created:Date.now()};
 if(wallet){if(!debit(req.user,price,'purchase','Order '+o.id+' · '+p.name))return res.status(400).json({error:'Not enough coins. Please add coins to your wallet first.'});
  o.status='processing';o.paid=true;db.orders.push(o);save();
  try{await autoDeliver(o,p,v)}catch(e){db.orders=db.orders.filter(x=>x.id!=o.id);credit(req.user,price,'refund','Order '+o.id+' failed');save();console.log('auto-delivery failed for',o.id,e.message);(db.private=db.private||{}).lastAutoError={at:Date.now(),order:o.id,msg:String(e.message).slice(0,300)};return res.status(400).json({error:'This item is temporarily unavailable. Your coins were refunded. Please try again later.'})}
  if(o.status=='completed')try{notifyDiscord(o)}catch(e){}
  save();return res.json({id:o.id,status:o.status})}
 db.orders.push(o);save();res.json({id:o.id,status:o.status})});
app.get('/api/orders',need,(req,res)=>res.json(db.orders.filter(o=>o.userId==req.user.id).reverse().map(o=>{const p=db.products.find(p=>p.id==o.productId)||{},f=o.file||p.file,ok=o.status=='completed';return{...o,proof:undefined,file:undefined,supplierRef:undefined,delivery:ok?o.delivery:'',fileName:ok&&f?f.name:'',fileSize:ok&&f?f.size:0,filePass:ok&&f?(p.filePass||''):''}})));
app.get('/api/orders/:id/download',need,async(req,res)=>{const o=db.orders.find(o=>o.id==req.params.id);if(!o)return res.status(404).send('Not found');
 if(!(o.userId==req.user.id&&o.status=='completed')&&req.user.role!='admin')return res.status(403).send('Not allowed');
 const f=o.file||(db.products.find(p=>p.id==o.productId)||{}).file;if(!f)return res.status(404).send('No file');
 if(f.key){const r=await sb('/storage/v1/object/authenticated/files/'+enc(f.key));if(!r.ok)return res.status(404).send('File missing');res.set({'Content-Disposition':'attachment; filename="'+f.name+'"','Content-Type':'application/octet-stream'});return require('stream').Readable.fromWeb(r.body).pipe(res)}
 if(!fs.existsSync(f.path))return res.status(404).send('File missing');res.download(f.path,f.name)});
app.get('/api/admin/orders',adm,(req,res)=>res.json(db.orders.slice().reverse().map(o=>({...o,file:undefined,fileName:o.file?o.file.name:'',pFile:!!(db.products.find(p=>p.id==o.productId)||{}).file,user:(db.users.find(u=>u.id==o.userId)||{}).email}))));
app.put('/api/admin/orders/:id',adm,(req,res)=>{const o=db.orders.find(o=>o.id==req.params.id);if(!o)return res.status(404).json({});
 if(['pending','processing','completed','canceled'].includes(req.body.status))o.status=req.body.status;if(o.status=='completed'&&!o.done){o.done=Date.now();notifyDiscord(o)}
 if(o.status=='canceled'&&o.paid&&!o.refunded){const u=db.users.find(u=>u.id==o.userId);if(u){credit(u,+o.price||0,'refund','Order '+o.id+' canceled');o.refunded=true}}o.delivery=String(req.body.delivery||'').slice(0,5000);save();res.json({})});
app.put('/api/admin/products',adm,(req,res)=>{const p=req.body,cs=String(p.category||'GENERAL').split(',').map(s=>s.trim().toUpperCase()).filter(Boolean).slice(0,10);let x=db.products.find(a=>a.id==p.id);if(!x){x={id:id()};db.products.push(x)}
 Object.assign(x,{name:String(p.name||'').slice(0,100),category:cs[0]||'GENERAL',categories:cs.length?cs:['GENERAL'],price:+p.price||0,oldPrice:+p.oldPrice||0,imgs:(Array.isArray(p.imgs)&&p.imgs.filter(Boolean).length?p.imgs.filter(Boolean).slice(0,3):(x.imgs||[x.img].filter(Boolean))),maintenance:!!p.maintenance,popular:!!p.popular,hidden:!!p.hidden,rprice:+p.rprice||0,pkg:String(p.pkg||'').trim().slice(0,20),autoText:String(p.autoText||'').slice(0,5000),infoLabel:String(p.infoLabel||'').slice(0,40),filePass:p.filePass?String(p.filePass).slice(0,200):(x.filePass||''),desc:String(p.desc||''),video:String(p.video||''),variants:(p.variants||[]).filter(v=>v.label).map(v=>({label:String(v.label),price:+v.price||0,rprice:+v.rprice||0,pkg:String(v.pkg||'').trim().slice(0,20),out:!!v.out}))});x.img=(x.imgs||[])[0]||'';save();res.json({id:x.id})});
app.delete('/api/admin/products/:id',adm,(req,res)=>{db.products=db.products.filter(p=>p.id!=req.params.id);save();res.json({})});
app.put('/api/admin/faqs',adm,(req,res)=>{db.faqs=(req.body||[]).map(f=>({q:String(f.q||''),a:String(f.a||''),video:String(f.video||'')}));save();res.json({})});
const RATE_DEF={INR:0.625,USDT:0.0071,BDT:0.87,PKR:2.0};
const cleanRates=x=>{x=x||{};const o={};for(const k of['INR','USDT','BDT','PKR']){const v=+x[k];o[k]=v>0&&v<1e6?v:((db.settings.rates||RATE_DEF)[k]||RATE_DEF[k])}return o};
async function refreshRates(){if(db.settings.autoRates===false)return;try{const r=await fetch('https://open.er-api.com/v6/latest/NPR'),j=await r.json(),x=j&&j.rates;
 if(x){const n={INR:x.INR,USDT:x.USD,BDT:x.BDT,PKR:x.PKR};if(Object.values(n).every(v=>v>0)){db.settings.rates=n;db.settings.ratesAt=Date.now();save()}}}catch(e){console.log('rates fetch failed:',e.message)}}
const HOOK_RX=/^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
async function hookSend(payload,proof){const u=(db.hooks||{}).proof;if(!u)return false;
 try{const pl={allowed_mentions:{parse:[]},...payload},m=/^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/.exec(String(proof||''));let body,headers;
  if(m){const ext=m[1]=='jpeg'?'jpg':m[1];pl.embeds=(pl.embeds||[]).map((e,i)=>i?e:{...e,image:{url:'attachment://proof.'+ext}});const fd=new FormData();fd.append('payload_json',JSON.stringify(pl));fd.append('files[0]',new Blob([Buffer.from(m[2],'base64')],{type:'image/'+m[1]}),'proof.'+ext);body=fd}
  else{body=JSON.stringify(pl);headers={'Content-Type':'application/json'}}
  const r=await fetch(u,{method:'POST',headers,body});if(!r.ok)console.log('discord webhook failed',r.status,(await r.text()).slice(0,200));return r.ok}catch(e){console.log('discord webhook error',e.message);return false}}
const proofMsg=o=>({username:String(db.settings.brand||'Dhaney Cheats').slice(0,80),embeds:[{title:'🧾 Website Payment Proof',color:0x22c55e,description:'**'+String(o.productName||'').slice(0,100)+'**'+(o.variant?'\n⏱ '+String(o.variant).slice(0,60):'')+'\n💰 Price — **'+Number(o.price).toLocaleString('en-US')+' NPR**',footer:{text:'✅ Completed • '+String(db.settings.brand||'Dhaney Cheats').slice(0,60)},timestamp:new Date().toISOString()}]});
const notifyDiscord=o=>hookSend(proofMsg(o),o.proof);
app.get('/api/admin/hooks',adm,(req,res)=>{const u=(db.hooks||{}).proof||'';res.json({proof:!!u,tail:u.slice(-6)})});
app.put('/api/admin/hooks',adm,(req,res)=>{db.hooks=db.hooks||{};if(req.body.remove){delete db.hooks.proof}else{const u=String(req.body.proof||'').trim();if(!HOOK_RX.test(u))return res.status(400).json({error:'That is not a valid Discord webhook URL'});db.hooks.proof=u}save();res.json({})});
app.post('/api/admin/hooks/test',adm,async(req,res)=>{res.json({ok:await hookSend(proofMsg({productName:'TEST PRODUCT',variant:'3 HOURS',price:100}))})});
app.put('/api/admin/settings',adm,(req,res)=>{Object.assign(db.settings,{brand:req.body.brand||'DHANEY CHEATS',logo:req.body.logo||'',whatsapp:req.body.whatsapp||'',bank:req.body.bank||'',qr:req.body.qr||{},popup:{telegram:String((req.body.popup||{}).telegram||'').slice(0,4e6),whatsapp:String((req.body.popup||{}).whatsapp||'').slice(0,4e6)},rates:cleanRates(req.body.rates),autoRates:req.body.autoRates!==false,googleClientId:String(req.body.googleClientId||'').trim().slice(0,200),social:Object.fromEntries(Object.entries(req.body.social||{}).filter(([k,v])=>/^https?:\/\//.test(v)).map(([k,v])=>[k,String(v).slice(0,300)]))});save();res.json({})});
const spentOf=uid=>db.orders.filter(o=>o.userId==uid&&(o.status=='completed'||(o.paid&&o.status=='processing'))).reduce((s,o)=>s+(+o.price||0),0);
app.get('/api/admin/users',adm,(req,res)=>res.json(db.users.map(u=>({...me(u),orders:db.orders.filter(o=>o.userId==u.id).length,spent:spentOf(u.id)}))));
app.get('/api/admin/users/:id/summary',adm,(req,res)=>{const u=db.users.find(u=>u.id==req.params.id);if(!u)return res.status(404).json({error:'User not found'});
 const os=db.orders.filter(o=>o.userId==u.id),tp=(db.topups||[]).filter(t=>t.userId==u.id);
 res.json({user:me(u),spent:spentOf(u.id),orders:os.length,completed:os.filter(o=>o.status=='completed').length,pending:os.filter(o=>o.status=='pending'||o.status=='processing').length,canceled:os.filter(o=>o.status=='canceled').length,topped:tp.filter(x=>x.status=='approved').reduce((s,x)=>s+x.amount,0),
  recent:os.slice(-10).reverse().map(o=>({id:o.id,productName:o.productName,variant:o.variant,price:o.price,status:o.status,method:o.method,created:o.created})),txns:(db.txns||[]).filter(x=>x.userId==u.id).slice(-12).reverse()})});
app.put('/api/admin/products/:id/maintenance',adm,(req,res)=>{const p=db.products.find(p=>p.id==req.params.id);if(!p)return res.status(404).json({});p.maintenance=!!req.body.on;save();res.json({})});
app.get('/api/admin/backup',adm,(req,res)=>{res.set('Content-Disposition','attachment; filename=dhaney-backup-'+new Date().toISOString().slice(0,10)+'.json');res.type('json').send(JSON.stringify({...db,private:undefined,hooks:undefined}))});
const lmask=n=>{const w=String(n||'Customer').trim().split(/\s+/)[0].toUpperCase();return w.length<4?w[0]+'***':w.slice(0,2)+'***'+w.slice(-1)};
app.get('/api/live-orders',(req,res)=>{res.set('Cache-Control','no-store');res.json(db.orders.filter(o=>o.status=='completed').sort((a,b)=>(b.done||b.created)-(a.done||a.created)).slice(0,5).map(o=>{const u=db.users.find(u=>u.id==o.userId)||{},n=String(u.name||'Customer').trim().split(/\s+/);return{name:lmask(u.name),product:o.productName,variant:o.variant,price:o.price,at:o.done||o.created}}))});
app.get('/healthz',async(req,res)=>{if(R)await sb('/rest/v1/kv?select=k&limit=1').catch(()=>{});res.send('ok')});
const mask=n=>{const w=String(n||'User').trim().split(/\s+/)[0]||'User';return w.length<=2?w[0]+'***':w[0]+'***'+w.slice(-1)};
app.post('/api/reviews',need,(req,res)=>{const b=req.body,p=db.products.find(p=>p.id==b.productId);if(!p)return res.status(400).json({error:'Product not found'});
 const rating=Math.min(5,Math.max(1,Math.round(+b.rating||5))),text=String(b.text||'').trim().slice(0,300);if(!text)return res.status(400).json({error:'Write a few words first'});
 if(!db.orders.some(o=>o.userId==req.user.id&&o.productId==p.id&&o.status=='completed'))return res.status(403).json({error:'Only customers with a completed order can review this product'});
 db.reviews=(db.reviews||[]).filter(r=>!(r.userId==req.user.id&&r.productId==p.id));db.reviews.push({id:id(),productId:p.id,userId:req.user.id,name:req.user.name,rating,text,created:Date.now()});save();res.json({})});
app.delete('/api/admin/reviews/:id',adm,(req,res)=>{db.reviews=(db.reviews||[]).filter(r=>r.id!=req.params.id);save();res.json({})});
app.delete('/api/admin/orders/:id',adm,(req,res)=>{const o=db.orders.find(o=>o.id==req.params.id);if(!o)return res.status(404).json({error:'Not found'});rmStored(o.file);db.orders=db.orders.filter(x=>x.id!=o.id);save();res.json({})});
app.put('/api/admin/cat-order',adm,(req,res)=>{const a=Array.isArray(req.body.order)?req.body.order:[];db.settings.catOrder=[...new Set(a.map(s=>String(s).trim().toUpperCase().slice(0,60)).filter(Boolean))].slice(0,60);save();res.json({})});
app.post('/api/topups',need,(req,res)=>{const b=req.body,amt=Math.floor(+b.amount);
 if(!(amt>=50&&amt<=200000))return res.status(400).json({error:'Enter an amount between 50 and 200,000'});
 if(!['esewa','khalti','bank'].includes(b.method))return res.status(400).json({error:'Choose payment method'});
 if(!/^data:image\//.test(b.proof||''))return res.status(400).json({error:'Please upload your payment screenshot'});
 if((db.topups||[]).filter(t=>t.userId==req.user.id&&t.status=='pending').length>=5)return res.status(400).json({error:'You already have 5 pending top-ups. Please wait for approval.'});
 (db.topups=db.topups||[]).push({id:'TP-'+Date.now().toString(36).toUpperCase()+id().slice(0,2).toUpperCase(),userId:req.user.id,amount:amt,method:b.method,proof:String(b.proof).slice(0,4e6),status:'pending',created:Date.now()});save();res.json({})});
app.get('/api/topups',need,(req,res)=>res.json((db.topups||[]).filter(t=>t.userId==req.user.id).reverse().slice(0,20).map(({proof,...t})=>t)));
app.get('/api/wallet',need,(req,res)=>res.json((db.txns||[]).filter(t=>t.userId==req.user.id).reverse().slice(0,30)));
app.get('/api/admin/topups',adm,(req,res)=>res.json((db.topups||[]).slice().reverse().slice(0,100).map(t=>{const u=db.users.find(u=>u.id==t.userId)||{};return{...t,user:u.email,name:u.name}})));
app.put('/api/admin/topups/:id',adm,(req,res)=>{const t=(db.topups||[]).find(t=>t.id==req.params.id);if(!t)return res.status(404).json({error:'Not found'});if(t.status!='pending')return res.status(400).json({error:'Already '+t.status});
 if(req.body.action=='approve'){const u=db.users.find(u=>u.id==t.userId);if(!u)return res.status(400).json({error:'User not found'});credit(u,t.amount,'topup','Top-up '+t.id+' ('+t.method+')');t.status='approved'}
 else if(req.body.action=='reject')t.status='rejected';else return res.status(400).json({error:'Bad action'});t.done=Date.now();save();res.json({})});
app.post('/api/admin/users/:id/coins',adm,(req,res)=>{const u=db.users.find(u=>u.id==req.params.id);if(!u)return res.status(404).json({error:'User not found'});const a=coinR(req.body.amount);if(!a||Math.abs(a)>1e6)return res.status(400).json({error:'Enter a valid amount'});const note=String(req.body.note||'').slice(0,120)||'Admin adjustment';
 if(a>0)credit(u,a,'admin',note);else if(!debit(u,-a,'admin',note))return res.status(400).json({error:'User has only '+bal(u)+' coins'});save();res.json({coins:u.coins})});
app.put('/api/admin/users/:id/reseller',adm,(req,res)=>{const u=db.users.find(u=>u.id==req.params.id);if(!u)return res.status(404).json({error:'User not found'});u.reseller=!!req.body.on;save();res.json({})});
app.put('/api/admin/products/:id/hidden',adm,(req,res)=>{const p=db.products.find(p=>p.id==req.params.id);if(!p)return res.status(404).json({});p.hidden=!!req.body.on;save();res.json({})});
app.get('/api/admin/stats',adm,(req,res)=>{const d=new Date();d.setHours(0,0,0,0);const done=db.orders.filter(o=>o.status=='completed'),sum=a=>a.reduce((s,o)=>s+(+o.price||0),0);
 res.json({revenue:sum(done),today:sum(done.filter(o=>(o.done||o.created)>=d.getTime())),orders:db.orders.length,pending:db.orders.filter(o=>o.status=='pending').length,completed:done.length,topups:(db.topups||[]).filter(t=>t.status=='pending').length,users:db.users.length,resellers:db.users.filter(u=>u.reseller).length,coins:db.users.reduce((s,u)=>s+(+u.coins||0),0),products:db.products.length})});
app.get('/api/admin/autoapi',adm,(req,res)=>{const s=(db.private||{}).supplier||{};res.json({url:s.url||'https://bdpanelofficial.com/api/v1',set:!!s.key,tail:s.key?String(s.key).slice(-4):'',err:(db.private||{}).lastAutoError||null})});
app.put('/api/admin/autoapi',adm,(req,res)=>{db.private=db.private||{};const s=db.private.supplier=db.private.supplier||{};if(req.body.url!==undefined)s.url=String(req.body.url).trim().replace(/\/$/,'').slice(0,200);if(req.body.key)s.key=String(req.body.key).trim().slice(0,200);save();res.json({})});
app.post('/api/admin/autoapi/test',adm,async(req,res)=>{try{const s=(db.private||{}).supplier||{};if(!s.key)return res.json({ok:false,msg:'No API key saved yet'});const site=siteUrl(),r=await fetch(String(s.url||'https://bdpanelofficial.com/api/v1').replace(/\/$/,'')+'/me',{headers:{'X-API-Key':s.key,Origin:site,Referer:site+'/','User-Agent':'DhaneyStore/1.0'}}),j=await r.json().catch(()=>({}));res.json({ok:!!j.ok,msg:j.ok?JSON.stringify(j.data).slice(0,300):((j.error&&j.error.message)||'HTTP '+r.status)})}catch(e){res.json({ok:false,msg:e.message})}});
const kinds={orders:()=>db.orders,products:()=>db.products};
app.post('/api/admin/:k(orders|products)/:id/file',adm,(req,res)=>{const o=kinds[req.params.k]().find(o=>o.id==req.params.id);if(!o)return res.status(404).json({error:'Not found'});
 recv(req,res,async f=>{try{await rmStored(o.file);o.file=await keep(f);save();res.json({name:f.name})}catch(e){res.status(400).json({error:e.message})}})});
app.delete('/api/admin/:k(orders|products)/:id/file',adm,(req,res)=>{const o=kinds[req.params.k]().find(o=>o.id==req.params.id);if(o&&o.file){rmStored(o.file);delete o.file;save()}res.json({})});
app.use(express.static(__dirname+'/public'));
(async()=>{if(R)await loadRemote();initAdmin();db.hooks=db.hooks||{};db.settings.rates=db.settings.rates||RATE_DEF;refreshRates();setInterval(refreshRates,6*3600*1000);const srv=app.listen(process.env.PORT||3000,()=>console.log('Store running on http://localhost:'+(process.env.PORT||3000)+(R?' (online database)':' (local files)')));srv.requestTimeout=0})().catch(e=>{console.error('START FAILED:',e.message);process.exit(1)});
