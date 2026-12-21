const express=require('express'),fs=require('fs'),crypto=require('crypto');
const D=process.env.DATA_DIR||__dirname;require('fs').mkdirSync(D,{recursive:true});const F=D+'/db.json',app=express();
let db=fs.existsSync(F)?JSON.parse(fs.readFileSync(F)):{users:[],products:[],orders:[],faqs:[],settings:{brand:'DHANEY CHEATS',logo:'',whatsapp:'',bank:'',qr:{}}};
const R=process.env.SUPABASE_URL,K=process.env.SUPABASE_KEY,last={};
const sb=(path,o={})=>fetch(R+path,{...o,headers:{apikey:K,...(String(K).startsWith('eyJ')?{Authorization:'Bearer '+K}:{}),...o.headers}});
const pfv={};
async function loadRemote(){const r=await sb('/rest/v1/kv?select=k,v');if(!r.ok)throw new Error('Supabase load failed '+r.status+' '+await r.text());const proofs={};
 (await r.json()).forEach(x=>{last[x.k]=JSON.stringify(x.v);if(/^proof:[ot]:/.test(x.k)){proofs[x.k]=x.v;pfv[x.k]=x.v}else db[x.k]=x.v});
 (db.orders||[]).forEach(o=>{const p=proofs['proof:o:'+o.id];if(p&&!o.proof)o.proof=p});(db.topups||[]).forEach(o=>{const p=proofs['proof:t:'+o.id];if(p&&!o.proof)o.proof=p})}
let busy=false,again=false;
const stripP=a=>JSON.stringify((a||[]).map(({proof,...x})=>x));
async function flush(){if(busy){again=true;return}busy=true;
 try{const rows=[],keep=new Set();
  for(const k of Object.keys(db))rows.push({k,s:(k=='orders'||k=='topups')?stripP(db[k]):JSON.stringify(db[k])});
  const addP=(k,v)=>{keep.add(k);if(pfv[k]===v&&last[k]!==undefined)return;rows.push({k,s:JSON.stringify(v),pv:v})};
  for(const o of db.orders||[])if(o.proof)addP('proof:o:'+o.id,o.proof);
  for(const o of db.topups||[])if(o.proof)addP('proof:t:'+o.id,o.proof);
  const todo=rows.filter(x=>{if(last[x.k]===x.s){if(x.pv!==undefined)pfv[x.k]=x.pv;return false}return true});
  todo.sort((a,b)=>(b.k.startsWith('proof:')?1:0)-(a.k.startsWith('proof:')?1:0));
  const send=async b=>{if(!b.length)return true;const r=await sb('/rest/v1/kv',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:'['+b.map(x=>'{"k":'+JSON.stringify(x.k)+',"v":'+x.s+'}').join(',')+']'});
   if(r.ok){b.forEach(x=>{last[x.k]=x.s;if(x.pv!==undefined)pfv[x.k]=x.pv});return true}console.log('SAVE FAILED',r.status,await r.text());return false};
  let ok=true,batch=[],size=0;
  for(const x of todo){if(batch.length&&size+x.s.length>3e6){ok=await send(batch);batch=[];size=0;if(!ok)break}batch.push(x);size+=x.s.length}
  if(ok)ok=await send(batch);
  if(ok)for(const k of Object.keys(last))if(k.startsWith('proof:')&&!keep.has(k)){const r=await sb('/rest/v1/kv?k=eq.'+enc(k),{method:'DELETE'});if(r.ok){delete last[k];delete pfv[k]}}
 }catch(e){console.log('SAVE ERROR',e.message)}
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
const hs=t=>crypto.createHash('sha256').update(String(t)).digest('hex');
const sess={get(t){const s=(db.sessions||{})[hs(t)];return s&&s.exp>Date.now()?s.uid:undefined},
 set(t,uid){const now=Date.now(),S=db.sessions=db.sessions||{};for(const k in S)if(S[k].exp<now)delete S[k];S[hs(t)]={uid,exp:now+30*864e5};save()},
 touch(t){const s=(db.sessions||{})[hs(t)];if(s&&s.exp>Date.now()&&s.exp-Date.now()<25*864e5){s.exp=Date.now()+30*864e5;save();return true}return false},
 delete(t){if(t&&db.sessions&&db.sessions[hs(t)]){delete db.sessions[hs(t)];save()}},
 dropUser(uid){const S=db.sessions||{};for(const k in S)if(S[k].uid==uid)delete S[k]}};
const tries=new Map();
const UP=D+'/uploads';fs.mkdirSync(UP,{recursive:true});
function recv(req,res,done){if((+req.headers['content-length']||0)>1073741824)return res.status(413).json({error:'File too large (max 1GB)'});
 const name=decodeURIComponent(req.headers['x-filename']||'file').replace(/[^\w.\- ]/g,'_').slice(0,120),p=UP+'/'+id()+id(),w=fs.createWriteStream(p);
 req.pipe(w);w.on('finish',()=>done({name,path:p,size:fs.statSync(p).size}));w.on('error',()=>res.status(500).json({error:'Upload failed'}))}
app.use(express.json({limit:'12mb'}));
app.use((req,res,next)=>{res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin'});
 const c=(req.headers.cookie||'').match(/sid=([a-f0-9]+)/);const uid=c&&sess.get(c[1]);req.user=uid&&db.users.find(u=>u.id==uid);req.sid=c&&c[1];if(uid&&req.user&&sess.touch(c[1]))res.set('Set-Cookie',`sid=${c[1]}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${req.secure?'; Secure':''}`);next()});
const need=(req,res,next)=>req.user?next():res.status(401).json({error:'Login required'});
const adm=(req,res,next)=>req.user&&req.user.role=='admin'?next():res.status(403).json({error:'Forbidden'});
const me=u=>u&&{id:u.id,name:u.name,email:u.email,role:u.role,created:u.created,coins:+u.coins||0,reseller:!!u.reseller};
app.set('trust proxy',1);
let compression=null;try{compression=require('compression')}catch(e){console.log('compression not installed: pages are sent uncompressed')}
if(compression)app.use(compression());
const login=(req,res,u)=>{const t=crypto.randomBytes(24).toString('hex');sess.set(t,u.id);res.set('Set-Cookie',`sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${req.secure?'; Secure':''}`)};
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
app.get('/api/public',(req,res)=>res.json({settings:pubSettings(),products:pubProducts(req.user),faqs:db.faqs,reviews:(db.reviews||[]).map(r=>({id:r.id,productId:r.productId,rating:r.rating,text:r.text,name:mask(r.name),created:r.created}))}));
// ==WALLET-START==
const coinR=n=>Math.round(+n*100)/100,bal=u=>+u.coins||0;
function addTxn(u,a,type,note){(db.txns=db.txns||[]).push({id:id(),userId:u.id,amount:a,type,note:String(note||'').slice(0,160),balance:bal(u),at:Date.now()});if(db.txns.length>6000)db.txns.splice(0,db.txns.length-6000)}
function credit(u,a,type,note){u.coins=coinR(bal(u)+a);addTxn(u,a,type,note)}
function debit(u,a,type,note){if(bal(u)+1e-9<a)return false;u.coins=coinR(bal(u)-a);addTxn(u,-a,type,note);return true}
const unit=(u,p,v)=>{const rp=+(v?v.rprice:p.rprice)||0,pr=+(v?v.price:p.price)||0;return u&&u.reseller&&rp>0?rp:pr};
const pubProducts=u=>{const ad=u&&u.role=='admin';return db.products.filter(p=>ad||!p.hidden).map(({file,filePass,...p})=>{const q={...p,hasFile:!!file,imgs:(p.imgs||[]).map((s,i)=>'/img/p/'+p.id+'/'+i+'?v='+vh(s)),img:(p.imgs&&p.imgs[0])||p.img?'/img/p/'+p.id+'/0?v='+vh((p.imgs&&p.imgs[0])||p.img):''};if(!ad){delete q.autoText;delete q.rprice;delete q.pkg;q.price=unit(u,p,null);if(q.variants)q.variants=q.variants.map(v=>({label:v.label,price:unit(u,p,v),out:!!v.out}))}return q})};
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
 const o={id:'DC-'+Date.now().toString(36).toUpperCase()+id().slice(0,2).toUpperCase(),userId:req.user.id,productId:p.id,productName:p.name,img:'/img/p/'+p.id+'/0',variant:v?v.label:'',price,whatsapp:b.whatsapp,info:String(b.info||'').slice(0,200),infoLabel:p.infoLabel||'',method:b.method,proof:wallet?'':String(b.proof||'').slice(0,4e6),status:'pending',delivery:'',created:Date.now()};
 if(wallet){if(!debit(req.user,price,'purchase','Order '+o.id+' · '+p.name))return res.status(400).json({error:'Not enough coins. Please add coins to your wallet first.'});
  o.status='processing';o.paid=true;db.orders.push(o);save();
  try{await autoDeliver(o,p,v)}catch(e){db.orders=db.orders.filter(x=>x.id!=o.id);credit(req.user,price,'refund','Order '+o.id+' failed');save();console.log('auto-delivery failed for',o.id,e.message);markStockFail(p,v,e);(db.private=db.private||{}).lastAutoError={at:Date.now(),order:o.id,msg:String(e.message).slice(0,300)};return res.status(400).json({error:'This item is temporarily unavailable. Your coins were refunded. Please try again later.'})}
  if(o.status=='completed'){try{notifyDiscord(o)}catch(e){}emailOrderReady(o)}
  pushAdmins({title:'💰 Wallet order',body:o.productName+(o.variant?' · '+o.variant:'')+' · Rs '+o.price,url:'/#/admin'});save();return res.json({id:o.id,status:o.status})}
 db.orders.push(o);save();pushAdmins({title:'🛒 New order to verify',body:o.productName+(o.variant?' · '+o.variant:'')+' · Rs '+o.price+' · '+o.method.toUpperCase(),url:'/#/admin'});res.json({id:o.id,status:o.status})});
app.get('/api/orders',need,(req,res)=>res.json(db.orders.filter(o=>o.userId==req.user.id).reverse().map(o=>{const p=db.products.find(p=>p.id==o.productId)||{},f=o.file||p.file,ok=o.status=='completed';return{...o,proof:undefined,file:undefined,supplierRef:undefined,delivery:ok?o.delivery:'',fileName:ok&&f?f.name:'',fileSize:ok&&f?f.size:0,filePass:ok&&f?(p.filePass||''):''}})));
app.get('/api/orders/:id/download',need,async(req,res)=>{const o=db.orders.find(o=>o.id==req.params.id);if(!o)return res.status(404).send('Not found');
 if(!(o.userId==req.user.id&&o.status=='completed')&&req.user.role!='admin')return res.status(403).send('Not allowed');
 const f=o.file||(db.products.find(p=>p.id==o.productId)||{}).file;if(!f)return res.status(404).send('No file');
 if(f.key){const r=await sb('/storage/v1/object/authenticated/files/'+enc(f.key));if(!r.ok)return res.status(404).send('File missing');res.set({'Content-Disposition':'attachment; filename="'+f.name+'"','Content-Type':'application/octet-stream'});return require('stream').Readable.fromWeb(r.body).pipe(res)}
 if(!fs.existsSync(f.path))return res.status(404).send('File missing');res.download(f.path,f.name)});
app.get('/api/admin/orders',adm,(req,res)=>{const q=String(req.query.q||'').trim().toLowerCase(),st=String(req.query.status||'all'),lim=Math.min(300,Math.max(10,+req.query.limit||50));
 const U=Object.fromEntries(db.users.map(u=>[u.id,u])),P=Object.fromEntries(db.products.map(p=>[p.id,p]));
 const all=db.orders.slice().reverse().filter(o=>{if(!q)return true;const u=U[o.userId]||{};return[o.id,o.productName,o.variant,o.whatsapp,o.info,o.method,u.email,u.name].join(' ').toLowerCase().includes(q)});
 const counts={all:all.length,pending:0,processing:0,completed:0,canceled:0};all.forEach(o=>{if(counts[o.status]!==undefined)counts[o.status]++});
 const list=st=='all'?all:all.filter(o=>o.status==st);
 res.json({total:list.length,counts,items:list.slice(0,lim).map(o=>({...o,proof:undefined,hasProof:!!o.proof,proofDeleted:!!o.proofDeleted,file:undefined,fileName:o.file?o.file.name:'',pFile:!!(P[o.productId]||{}).file,user:(U[o.userId]||{}).email}))})});
const privImg=(s,res)=>{const m=/^data:(image\/[\w.+-]+);base64,(.+)$/.exec(String(s||''));if(!m)return res.status(404).end();res.set({'Content-Type':m[1],'Cache-Control':'private, max-age=600'});res.end(Buffer.from(m[2],'base64'))};
app.get('/api/admin/orders/:id/proof',adm,(req,res)=>{const o=db.orders.find(o=>o.id==req.params.id);privImg(o&&o.proof,res)});
app.get('/api/admin/topups/:id/proof',adm,(req,res)=>{const o=(db.topups||[]).find(o=>o.id==req.params.id);privImg(o&&o.proof,res)});
app.put('/api/admin/orders/:id',adm,async(req,res)=>{const o=db.orders.find(o=>o.id==req.params.id);if(!o)return res.status(404).json({});const prev=o.status;
 if(['pending','processing','completed','canceled'].includes(req.body.status))o.status=req.body.status;
 const typed=String(req.body.delivery||'').trim();let auto=false,warn='';
 if(o.status=='processing'&&!o.paid&&!o.autoOk&&!typed){const p=db.products.find(p=>p.id==o.productId),v=p&&(p.variants||[]).find(v=>v.label==o.variant);
  if(p){try{const r=await autoDeliver(o,p,v);if(r=='done'){auto=true;o.autoOk=true}else warn='Payment verified. This product has no automatic delivery set up, so please deliver the key by hand.'}
   catch(e){console.log('auto-delivery failed for',o.id,e.message);markStockFail(p,v,e);(db.private=db.private||{}).lastAutoError={at:Date.now(),order:o.id,msg:String(e.message).slice(0,300)};warn='Auto-delivery failed ('+String(e.message).slice(0,120)+'). The order stays "processing". Press Save again to retry, or deliver by hand.'}}}
 if(o.status=='completed'&&!o.done)o.done=Date.now();
 if(o.status=='completed'&&prev!='completed'){try{notifyDiscord(o)}catch(e){}emailOrderReady(o);pushUser(o.userId,{title:'✅ Your order is ready',body:o.productName+(o.variant?' · '+o.variant:'')+' — open your dashboard to see your key.',url:'/#/account'})}
 if(o.status=='canceled'&&o.paid&&!o.refunded){const u=db.users.find(u=>u.id==o.userId);if(u){credit(u,+o.price||0,'refund','Order '+o.id+' canceled');o.refunded=true;pushUser(u.id,{title:'🪙 Coins refunded',body:'Rs '+o.price+' was returned to your wallet.',url:'/#/account'})}}
 if(!auto&&(typed||!o.delivery||o.status!='completed'))o.delivery=String(req.body.delivery||'').slice(0,5000);
 save();res.json({auto,warn})});
app.put('/api/admin/products',adm,(req,res)=>{const p=req.body,cs=String(p.category||'GENERAL').split(',').map(s=>s.trim().toUpperCase()).filter(Boolean).slice(0,10);let x=db.products.find(a=>a.id==p.id);if(!x){x={id:id()};db.products.push(x)}
 Object.assign(x,{name:String(p.name||'').slice(0,100),category:cs[0]||'GENERAL',categories:cs.length?cs:['GENERAL'],price:+p.price||0,oldPrice:+p.oldPrice||0,imgs:(Array.isArray(p.imgs)&&keepImgs(p.imgs,x).length?keepImgs(p.imgs,x):(x.imgs||[x.img].filter(Boolean))),maintenance:!!p.maintenance,popular:!!p.popular,hidden:!!p.hidden,badge:String(p.badge||'').trim().slice(0,24),badgeColor:['orange','green','blue','purple','red','pink','dark'].includes(p.badgeColor)?p.badgeColor:'orange',rprice:+p.rprice||0,pkg:String(p.pkg||'').trim().slice(0,20),autoText:String(p.autoText||'').slice(0,5000),infoLabel:String(p.infoLabel||'').slice(0,40),filePass:p.filePass?String(p.filePass).slice(0,200):(x.filePass||''),desc:String(p.desc||''),video:String(p.video||''),variants:(p.variants||[]).filter(v=>v.label).map(v=>({label:String(v.label),price:+v.price||0,rprice:+v.rprice||0,pkg:String(v.pkg||'').trim().slice(0,20),out:!!v.out}))});x.img=(x.imgs||[])[0]||'';save();res.json({id:x.id})});
app.delete('/api/admin/products/:id',adm,(req,res)=>{db.products=db.products.filter(p=>p.id!=req.params.id);save();res.json({})});
app.put('/api/admin/faqs',adm,(req,res)=>{db.faqs=(req.body||[]).map(f=>({q:String(f.q||''),a:String(f.a||''),video:String(f.video||'')}));save();res.json({})});
const RATE_DEF={INR:0.625,USDT:0.0071,BDT:0.87,PKR:2.0};
const cleanRates=x=>{x=x||{};const o={};for(const k of['INR','USDT','BDT','PKR']){const v=+x[k];o[k]=v>0&&v<1e6?v:((db.settings.rates||RATE_DEF)[k]||RATE_DEF[k])}return o};
async function refreshRates(){if(db.settings.autoRates===false)return;try{const r=await fetch('https://open.er-api.com/v6/latest/NPR'),j=await r.json(),x=j&&j.rates;
 if(x){const n={INR:x.INR,USDT:x.USD,BDT:x.BDT,PKR:x.PKR};if(Object.values(n).every(v=>v>0)){db.settings.rates=n;db.settings.ratesAt=Date.now();save()}}}catch(e){console.log('rates fetch failed:',e.message)}}
const HOOK_RX=/^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
let lastHook={},hookBusy=false;
async function hookPost(payload,proof){const HK=db.hooks||{},u=HK.relay||HK.proof;if(!u)return{ok:false,status:0,err:'no webhook saved'};
 const ua='DiscordBot ('+siteUrl()+', 1.0)',rk=HK.relay?{'X-Relay-Key':HK.rkey||''}:{};
 try{const pl={allowed_mentions:{parse:[]},...payload},m=/^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/.exec(String(proof||''));let body,headers;
  if(m){const ext=m[1]=='jpeg'?'jpg':m[1];pl.embeds=(pl.embeds||[]).map((e,i)=>i?e:{...e,image:{url:'attachment://proof.'+ext}});const fd=new FormData();fd.append('payload_json',JSON.stringify(pl));fd.append('files[0]',new Blob([Buffer.from(m[2],'base64')],{type:'image/'+m[1]}),'proof.'+ext);body=fd;headers={'User-Agent':ua,...rk}}
  else{body=JSON.stringify(pl);headers={'Content-Type':'application/json','User-Agent':ua,...rk}}
  let r=await fetch(u,{method:'POST',headers,body});
  if(r.status==429){const ra=Number(r.headers.get('retry-after'))||0;if(ra>0&&ra<=5){await new Promise(z=>setTimeout(z,ra*1000+200));r=await fetch(u,{method:'POST',headers,body})}}
  if(!r.ok){const tx=(await r.text()).slice(0,300);return{ok:false,status:r.status,body:tx,retryAfter:Number(r.headers.get('retry-after'))||0}}
  return{ok:true,status:r.status}}catch(e){return{ok:false,status:0,err:e.message}}}
const hookRetryable=r=>r.status==429||r.status>=500||(r.status==0&&r.err!='no webhook saved')||(r.status==403&&/cloudflare|1015|1010|banned|blocked/i.test(r.body||''));
function enqueueHook(payload,proof,r){const q=db.hookQueue=db.hookQueue||[];if(q.length>=40)q.shift();const wait=Math.min(Math.max((r.retryAfter||0)*1000,60000),30*60000);q.push({payload,proof:String(proof||''),tries:1,next:Date.now()+wait,at:Date.now()});save()}
async function hookSend(payload,proof,opt){const r=await hookPost(payload,proof);if(r.ok){lastHook={status:r.status};return true}
 lastHook=r;console.log('discord webhook failed',r.status||'',String(r.body||r.err||'').slice(0,200));if(hookRetryable(r)&&!(opt&&opt.noQueue))enqueueHook(payload,proof,r);return false}
async function flushHookQueue(force){if(hookBusy||!(db.hookQueue||[]).length)return 0;hookBusy=true;let sent=0;
 try{for(const it of(db.hookQueue||[]).slice()){if(!force&&it.next>Date.now())continue;const r=await hookPost(it.payload,it.proof);
   if(r.ok){db.hookQueue=db.hookQueue.filter(x=>x!==it);sent++}
   else{lastHook=r;it.tries++;if([400,401,404].includes(r.status)||it.tries>8||Date.now()-it.at>6*36e5)db.hookQueue=db.hookQueue.filter(x=>x!==it);else it.next=Date.now()+Math.min(Math.pow(2,it.tries)*60000,30*60000);if(r.status==429)break}}}
 finally{hookBusy=false;save()}return sent}
function cleanProofs(){const now=Date.now(),D=864e5;let n=0;
 for(const o of db.orders){if(!o.proof)continue;const fin=o.status=='completed'||o.status=='canceled',age=now-(fin?(o.done||o.created):o.created);if(fin?age>7*D:age>30*D){delete o.proof;o.proofDeleted=true;n++}}
 for(const o of db.topups||[]){if(!o.proof)continue;const fin=o.status!='pending',age=now-(fin?(o.done||o.created):o.created);if(fin?age>7*D:age>30*D){delete o.proof;o.proofDeleted=true;n++}}
 if(n){save();console.log('deleted '+n+' old payment screenshot'+(n==1?'':'s'))}return n}
function startMaintTimer(){setTimeout(()=>{try{cleanProofs()}catch(e){}},20000);setInterval(()=>{try{cleanProofs()}catch(e){}},6*36e5)}
function startHookTimer(){setInterval(()=>{flushHookQueue(false).catch(()=>{})},60000)}
const hookHint=h=>{const s=h.status,raw=String(h.body||''),b=raw.replace(/\s+/g,' ').slice(0,160);let ra=h.retryAfter||0;try{const j=JSON.parse(raw);if(j&&j.retry_after)ra=Math.max(ra,Math.ceil(+j.retry_after))}catch(e){}
 const q=(db.hookQueue||[]).length,keep=q?' '+q+' proof message'+(q==1?' is':'s are')+' saved and will be sent automatically as soon as Discord allows it.':'';
 if((db.hooks||{}).relay&&s==401)return'The relay refused the key. The secret word saved here must be exactly the same as the KEY variable in your relay.';
 if(s==404)return'Discord says this webhook does not exist any more (it was deleted, or the link is wrong). In Discord create a NEW webhook, copy its link, paste it here and press Save webhook.';
 if(s==401)return'Discord refused the webhook key. The link may be cut short or the webhook was re-created. Copy the full link again from Discord and save it.';
 if(s==429||(s==403&&/cloudflare|1015|1010|banned|blocked/i.test(b))){
  if(ra>60)return'Discord is blocking the hosting server\'s shared address for about '+Math.ceil(ra/60)+' minutes. It clears by itself, or use the free relay below so messages leave from a different address.'+keep;
  if(ra>0)return'Discord says wait about '+ra+' seconds, then try once more.'+keep;
  return'Discord is limiting the hosting server\'s shared address right now (status '+s+'). Wait a few minutes and press Send test once. If it keeps happening, use the free relay below.'+keep}
 if(s==403)return'Discord refused the request ('+s+'): '+b+keep;
 if(s==400)return'Discord did not accept the message: '+b;
 if(!s)return h.err=='no webhook saved'?'No webhook is saved yet. Paste the link and press Save webhook first.':'The server could not reach Discord ('+(h.err||'network error')+'). Try again in a moment.'+keep;
 return'Discord answered '+s+': '+b+keep};
const proofMsg=o=>({username:String(db.settings.brand||'Dhaney Cheats').slice(0,80),embeds:[{title:'🧾 Website Payment Proof',color:0x22c55e,description:'**'+String(o.productName||'').slice(0,100)+'**'+(o.variant?'\n⏱ '+String(o.variant).slice(0,60):'')+'\n💰 Price — **'+Number(o.price).toLocaleString('en-US')+' NPR**',footer:{text:'✅ Completed • '+String(db.settings.brand||'Dhaney Cheats').slice(0,60)},timestamp:new Date().toISOString()}]});
const notifyDiscord=o=>hookSend(proofMsg(o),o.proof);
app.get('/api/admin/hooks',adm,(req,res)=>{const u=(db.hooks||{}).proof||'';res.json({proof:!!u,tail:u.slice(-6),relay:!!(db.hooks||{}).relay,queued:(db.hookQueue||[]).length})});
app.put('/api/admin/hooks',adm,(req,res)=>{db.hooks=db.hooks||{};
 if(req.body.relay!==undefined){const u=String(req.body.relay||'').trim();if(!u){delete db.hooks.relay;delete db.hooks.rkey}else{if(!/^https:\/\/[\w.-]+(\/\S*)?$/.test(u))return res.status(400).json({error:'The relay address must start with https://'});db.hooks.relay=u;db.hooks.rkey=String(req.body.rkey||'').trim().slice(0,100)}save();return res.json({})}if(req.body.remove){delete db.hooks.proof}else{const u=String(req.body.proof||'').trim();if(!HOOK_RX.test(u))return res.status(400).json({error:'That is not a valid Discord webhook URL'});db.hooks.proof=u}save();res.json({})});
app.post('/api/admin/hooks/test',adm,async(req,res)=>{const ok=await hookSend(proofMsg({productName:'TEST PRODUCT',variant:'3 HOURS',price:100}),'',{noQueue:true});if(ok)await flushHookQueue(true).catch(()=>{});res.json(ok?{ok:true,queued:(db.hookQueue||[]).length}:{ok:false,status:lastHook.status||0,msg:hookHint(lastHook)})});
app.post('/api/admin/hooks/flush',adm,async(req,res)=>{const sent=await flushHookQueue(true);res.json({sent,left:(db.hookQueue||[]).length,msg:sent||!(db.hookQueue||[]).length?'':hookHint(lastHook)})});
app.put('/api/admin/settings',adm,(req,res)=>{Object.assign(db.settings,{brand:req.body.brand||'DHANEY CHEATS',logo:keepData(req.body.logo,db.settings.logo),whatsapp:req.body.whatsapp||'',bank:req.body.bank||'',qr:keepMap(req.body.qr,db.settings.qr),popup:{telegram:keepData((req.body.popup||{}).telegram,(db.settings.popup||{}).telegram),whatsapp:keepData((req.body.popup||{}).whatsapp,(db.settings.popup||{}).whatsapp)},rates:cleanRates(req.body.rates),autoRates:req.body.autoRates!==false,googleClientId:String(req.body.googleClientId||'').trim().slice(0,200),social:Object.fromEntries(Object.entries(req.body.social||{}).filter(([k,v])=>/^https?:\/\//.test(v)).map(([k,v])=>[k,String(v).slice(0,300)]))});save();res.json({})});
const spentOf=uid=>db.orders.filter(o=>o.userId==uid&&(o.status=='completed'||(o.paid&&o.status=='processing'))).reduce((s,o)=>s+(+o.price||0),0);
app.get('/api/admin/users',adm,(req,res)=>res.json(db.users.map(u=>({...me(u),orders:db.orders.filter(o=>o.userId==u.id).length,spent:spentOf(u.id)}))));
app.get('/api/admin/users/:id/summary',adm,(req,res)=>{const u=db.users.find(u=>u.id==req.params.id);if(!u)return res.status(404).json({error:'User not found'});
 const os=db.orders.filter(o=>o.userId==u.id),tp=(db.topups||[]).filter(t=>t.userId==u.id);
 res.json({user:me(u),spent:spentOf(u.id),orders:os.length,completed:os.filter(o=>o.status=='completed').length,pending:os.filter(o=>o.status=='pending'||o.status=='processing').length,canceled:os.filter(o=>o.status=='canceled').length,topped:tp.filter(x=>x.status=='approved').reduce((s,x)=>s+x.amount,0),
  recent:os.slice(-10).reverse().map(o=>({id:o.id,productName:o.productName,variant:o.variant,price:o.price,status:o.status,method:o.method,created:o.created})),txns:(db.txns||[]).filter(x=>x.userId==u.id).slice(-12).reverse()})});
app.put('/api/admin/products/:id/maintenance',adm,(req,res)=>{const p=db.products.find(p=>p.id==req.params.id);if(!p)return res.status(404).json({});p.maintenance=!!req.body.on;save();res.json({})});
app.get('/api/admin/backup',adm,(req,res)=>{res.set('Content-Disposition','attachment; filename=dhaney-backup-'+new Date().toISOString().slice(0,10)+'.json');res.type('json').send(JSON.stringify({...db,private:undefined,hooks:undefined,subs:undefined,resets:undefined,sessions:undefined,hookQueue:undefined}))});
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
 (db.topups=db.topups||[]).push({id:'TP-'+Date.now().toString(36).toUpperCase()+id().slice(0,2).toUpperCase(),userId:req.user.id,amount:amt,method:b.method,proof:String(b.proof).slice(0,4e6),status:'pending',created:Date.now()});save();pushAdmins({title:'🪙 New top-up request',body:'Rs '+amt+' via '+b.method.toUpperCase()+' from '+req.user.name,url:'/#/admin'});res.json({})});
app.get('/api/topups',need,(req,res)=>res.json((db.topups||[]).filter(t=>t.userId==req.user.id).reverse().slice(0,20).map(({proof,...t})=>t)));
app.get('/api/wallet',need,(req,res)=>res.json((db.txns||[]).filter(t=>t.userId==req.user.id).reverse().slice(0,30)));
app.get('/api/admin/topups',adm,(req,res)=>res.json((db.topups||[]).slice().reverse().slice(0,100).map(t=>{const u=db.users.find(u=>u.id==t.userId)||{};return{...t,proof:undefined,hasProof:!!t.proof,proofDeleted:!!t.proofDeleted,user:u.email,name:u.name}})));
app.put('/api/admin/topups/:id',adm,(req,res)=>{const t=(db.topups||[]).find(t=>t.id==req.params.id);if(!t)return res.status(404).json({error:'Not found'});if(t.status!='pending')return res.status(400).json({error:'Already '+t.status});
 if(req.body.action=='approve'){const u=db.users.find(u=>u.id==t.userId);if(!u)return res.status(400).json({error:'User not found'});credit(u,t.amount,'topup','Top-up '+t.id+' ('+t.method+')');t.status='approved';pushUser(u.id,{title:'🪙 Coins added',body:t.amount+' coins were added to your wallet.',url:'/#/account'})}
 else if(req.body.action=='reject')t.status='rejected';else return res.status(400).json({error:'Bad action'});t.done=Date.now();save();res.json({})});
app.post('/api/admin/users/:id/coins',adm,(req,res)=>{const u=db.users.find(u=>u.id==req.params.id);if(!u)return res.status(404).json({error:'User not found'});const a=coinR(req.body.amount);if(!a||Math.abs(a)>1e6)return res.status(400).json({error:'Enter a valid amount'});const note=String(req.body.note||'').slice(0,120)||'Admin adjustment';
 if(a>0){credit(u,a,'admin',note);pushUser(u.id,{title:'🪙 Coins added',body:a+' coins were added to your wallet.',url:'/#/account'})}else if(!debit(u,-a,'admin',note))return res.status(400).json({error:'User has only '+bal(u)+' coins'});save();res.json({coins:u.coins})});
app.put('/api/admin/users/:id/reseller',adm,(req,res)=>{const u=db.users.find(u=>u.id==req.params.id);if(!u)return res.status(404).json({error:'User not found'});u.reseller=!!req.body.on;save();res.json({})});
app.put('/api/admin/products/:id/hidden',adm,(req,res)=>{const p=db.products.find(p=>p.id==req.params.id);if(!p)return res.status(404).json({});p.hidden=!!req.body.on;save();res.json({})});
app.get('/api/admin/stats',adm,(req,res)=>{const d=new Date();d.setHours(0,0,0,0);const done=db.orders.filter(o=>o.status=='completed'),sum=a=>a.reduce((s,o)=>s+(+o.price||0),0);
 res.json({revenue:sum(done),today:sum(done.filter(o=>(o.done||o.created)>=d.getTime())),orders:db.orders.length,pending:db.orders.filter(o=>o.status=='pending').length,completed:done.length,topups:(db.topups||[]).filter(t=>t.status=='pending').length,users:db.users.length,resellers:db.users.filter(u=>u.reseller).length,coins:db.users.reduce((s,u)=>s+(+u.coins||0),0),products:db.products.length})});
app.get('/api/admin/autoapi',adm,(req,res)=>{const s=(db.private||{}).supplier||{};res.json({url:s.url||'https://bdpanelofficial.com/api/v1',set:!!s.key,tail:s.key?String(s.key).slice(-4):'',err:(db.private||{}).lastAutoError||null,auto:!!s.autoSync,last:s.lastSync||null})});
app.put('/api/admin/autoapi',adm,(req,res)=>{db.private=db.private||{};const s=db.private.supplier=db.private.supplier||{};if(req.body.url!==undefined)s.url=String(req.body.url).trim().replace(/\/$/,'').slice(0,200);if(req.body.key)s.key=String(req.body.key).trim().slice(0,200);if(req.body.autoSync!==undefined)s.autoSync=!!req.body.autoSync;save();res.json({})});
app.post('/api/admin/autoapi/test',adm,async(req,res)=>{try{const s=(db.private||{}).supplier||{};if(!s.key)return res.json({ok:false,msg:'No API key saved yet'});const site=siteUrl(),r=await fetch(String(s.url||'https://bdpanelofficial.com/api/v1').replace(/\/$/,'')+'/me',{headers:{'X-API-Key':s.key,Origin:site,Referer:site+'/','User-Agent':'DhaneyStore/1.0'}}),j=await r.json().catch(()=>({}));res.json({ok:!!j.ok,msg:j.ok?JSON.stringify(j.data).slice(0,300):((j.error&&j.error.message)||'HTTP '+r.status)})}catch(e){res.json({ok:false,msg:e.message})}});
// ==MAIL-SEO-PUSH-START==
let webpush=null;try{webpush=require('web-push')}catch(e){console.log('web-push is not installed: browser alerts are off')}
const vh=s=>crypto.createHash('md5').update(String(s).length+String(s).slice(-48)).digest('hex').slice(0,8);
const esc2=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const keepData=(v,old)=>/^data:image\//.test(v||'')?v:(v?old||'':'');
const keepImgs=(arr,x)=>arr.filter(Boolean).slice(0,3).map(s=>{const m=/^\/img\/p\/([^\/?]+)\/(\d+)/.exec(String(s));if(!m)return s;const q=db.products.find(z=>z.id==m[1]);return q&&((q.imgs&&q.imgs[+m[2]])||(+m[2]==0?q.img:''))||null}).filter(Boolean);
const pubSettings=()=>{const s=db.settings,q={},po={};for(const k in(s.qr||{}))if(s.qr[k])q[k]='/img/s/qr-'+k+'?v='+vh(s.qr[k]);for(const k in(s.popup||{}))if(s.popup[k])po[k]='/img/s/pop-'+k+'?v='+vh(s.popup[k]);return{...s,logo:s.logo?'/img/logo?v='+vh(s.logo):'',qr:q,popup:po}};
const keepMap=(n,o)=>{const r={};for(const k in(n||{}))r[k]=keepData(n[k],(o||{})[k]);return r};
const brandName=()=>db.settings.brand||'Dhaney Cheats';
// ---------- email (HTTPS API, works on free hosting; SMTP ports are blocked there)
const MAIL_URL=process.env.MAIL_API_URL||'https://api.resend.com/emails';
const mailCfg=()=>{const m=(db.private||{}).mail||{};return{key:m.key||process.env.RESEND_API_KEY||'',from:m.from||process.env.MAIL_FROM||''}};
async function sendMail(to,subject,text,html){const c=mailCfg();if(!c.key||!c.from)throw new Error('Email is not set up yet');
 const r=await fetch(MAIL_URL,{method:'POST',headers:{Authorization:'Bearer '+c.key,'Content-Type':'application/json'},body:JSON.stringify({from:c.from,to:[to],subject,text,html})});
 const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.message||('email service error '+r.status));return j}
const otpMail=code=>({subject:code+' is your '+brandName()+' password reset code',
 text:'Your '+brandName()+' password reset code is '+code+'.\n\nIt expires in 10 minutes. If you did not ask for this, you can safely ignore this email.',
 html:'<div style="font-family:Arial,Helvetica,sans-serif;max-width:440px;margin:auto;padding:20px;color:#111"><h2 style="margin:0 0 12px">Reset your password</h2><p>Use this code to reset your password on '+esc2(brandName())+':</p><p style="font-size:32px;letter-spacing:8px;font-weight:bold;margin:16px 0">'+code+'</p><p style="color:#555">This code expires in 10 minutes. If you did not ask for it, you can ignore this email.</p></div>'});
function emailOrderReady(o){try{const mc=(db.private||{}).mail||{};if(mc.orderMail===false)return;const c=mailCfg();if(!c.key||!c.from)return;const u=db.users.find(u=>u.id==o.userId);if(!u||!u.email)return;
 const b=brandName(),link=siteUrl()+'/#/account',item=o.productName+(o.variant?' · '+o.variant:'');
 sendMail(u.email,'Your order '+o.id+' is ready – '+b,'Hi '+u.name+',\n\nYour order is ready: '+item+' (order '+o.id+').\n\nOpen your dashboard to see your key or download your file:\n'+link+'\n\nThank you for shopping with '+b+'.',
  '<div style="font-family:Arial,Helvetica,sans-serif;max-width:460px;margin:auto;padding:20px;color:#111"><h2 style="margin:0 0 12px">Your order is ready ✅</h2><p>Hi '+esc2(u.name)+', your order <b>'+esc2(item)+'</b> (order '+esc2(o.id)+') is ready.</p><p><a href="'+esc2(link)+'" style="display:inline-block;background:#e11d48;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Open my dashboard</a></p><p style="color:#555">Your key or file is waiting there. Thank you for shopping with '+esc2(b)+'.</p></div>').catch(e=>console.log('order email failed:',e.message))}catch(e){}}
app.post('/api/forgot',async(req,res)=>{const email=String(req.body.email||'').trim().toLowerCase();
 if(!/^\S+@\S+\.\S+$/.test(email))return res.status(400).json({error:'Enter a valid email address'});
 const k='f:'+req.ip,tt=tries.get(k)||{n:0,at:Date.now()};if(Date.now()-tt.at>36e5){tt.n=0;tt.at=Date.now()}if(tt.n>=8)return res.status(429).json({error:'Too many requests. Please try again in an hour.'});tt.n++;tries.set(k,tt);
 const c=mailCfg();if(!c.key||!c.from)return res.status(503).json({error:'Password reset by email is not available right now. Please contact us on WhatsApp.'});
 const u=db.users.find(u=>u.email==email),now=Date.now();db.resets=db.resets||{};for(const e in db.resets)if(db.resets[e].exp<now)delete db.resets[e];
 if(!u)return res.json({ok:true});
 const old=db.resets[email];if(old&&now-old.at<60000)return res.json({ok:true});
 const code=String(crypto.randomInt(100000,1000000)),salt=id();
 try{const m=otpMail(code);await sendMail(email,m.subject,m.text,m.html)}catch(e){console.log('reset email failed:',e.message);return res.status(502).json({error:'We could not send the email. Please try again, or contact us on WhatsApp.'})}
 db.resets[email]={h:hash(code,salt),salt,exp:now+6e5,at:now,tries:0};save();res.json({ok:true})});
app.post('/api/reset',(req,res)=>{const email=String(req.body.email||'').trim().toLowerCase(),code=String(req.body.code||'').trim(),pw=String(req.body.password||'');
 if(pw.length<6)return res.status(400).json({error:'New password must be at least 6 characters'});
 const r=(db.resets||{})[email];if(!r||Date.now()>r.exp)return res.status(400).json({error:'This code has expired. Please ask for a new one.'});
 if(r.tries>=5){delete db.resets[email];save();return res.status(400).json({error:'Too many wrong tries. Please ask for a new code.'})}
 if(hash(code,r.salt)!==r.h){r.tries++;save();return res.status(400).json({error:'That code is not correct'})}
 const u=db.users.find(u=>u.email==email);if(!u)return res.status(400).json({error:'Account not found'});
 const salt=id();u.salt=salt;u.hash=hash(pw,salt);delete db.resets[email];sess.dropUser(u.id);save();login(req,res,u);res.json(me(u))});
app.get('/api/admin/mail',adm,(req,res)=>{const m=(db.private||{}).mail||{},c=mailCfg();res.json({set:!!c.key,tail:c.key?String(c.key).slice(-4):'',from:c.from||'',orderMail:m.orderMail!==false})});
app.put('/api/admin/mail',adm,(req,res)=>{db.private=db.private||{};const m=db.private.mail=db.private.mail||{};if(req.body.from!==undefined)m.from=String(req.body.from).trim().slice(0,200);if(req.body.key)m.key=String(req.body.key).trim().slice(0,200);if(req.body.orderMail!==undefined)m.orderMail=!!req.body.orderMail;save();res.json({})});
app.post('/api/admin/mail/test',adm,async(req,res)=>{try{const m=otpMail('123456');await sendMail(req.user.email,'Test: '+m.subject,'This is a test email from '+brandName()+'. If you can read this, password reset emails are working.',m.html);res.json({ok:true,msg:'Sent to '+req.user.email+'. Check your inbox.'})}catch(e){res.json({ok:false,msg:e.message})}});
// ---------- browser (desktop / phone) alerts
function vapid(){if(!webpush)return;db.private=db.private||{};if(!db.private.vapid){db.private.vapid=webpush.generateVAPIDKeys();save()}try{webpush.setVapidDetails('mailto:'+(process.env.ADMIN_EMAIL||'admin@dhaneycheats.shop'),db.private.vapid.publicKey,db.private.vapid.privateKey)}catch(e){console.log('push key error',e.message)}}
async function pushTo(match,payload){if(!webpush||!db.subs)return;for(const s of db.subs.filter(match)){try{await webpush.sendNotification({endpoint:s.endpoint,keys:s.keys},JSON.stringify(payload),{TTL:3600})}catch(e){if(e.statusCode==404||e.statusCode==410){db.subs=db.subs.filter(x=>x.endpoint!=s.endpoint);save()}else console.log('push error',e.statusCode||e.message)}}}
const pushUser=(uid,p)=>pushTo(s=>s.userId==uid,p).catch(()=>{});
const pushAdmins=p=>pushTo(s=>((db.users.find(u=>u.id==s.userId)||{}).role)=='admin',p).catch(()=>{});
app.get('/api/push/key',need,(req,res)=>res.json({key:webpush&&db.private&&db.private.vapid?db.private.vapid.publicKey:''}));
app.post('/api/push/subscribe',need,(req,res)=>{const s=req.body;if(!s||!/^https:\/\//.test(s.endpoint||'')||!s.keys||!s.keys.p256dh||!s.keys.auth)return res.status(400).json({error:'Bad subscription'});
 db.subs=(db.subs||[]).filter(x=>x.endpoint!=s.endpoint);db.subs.push({userId:req.user.id,endpoint:s.endpoint,keys:{p256dh:s.keys.p256dh,auth:s.keys.auth},at:Date.now()});if(db.subs.length>3000)db.subs.shift();save();res.json({})});
// ---------- Google-friendly pages
let TPL='';try{TPL=fs.readFileSync(__dirname+'/public/index.html','utf8')}catch(e){}
const slug=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)||'item';
const pHref=p=>'/product/'+slug(p.name)+'-'+p.id;
const clip=(s,n)=>String(s||'').replace(/\s+/g,' ').trim().slice(0,n);
const ldJson=o=>'<script type="application/ld+json">'+JSON.stringify(o).replace(/</g,'\\u003c')+'</script>';
const pubList=()=>db.products.filter(p=>!p.hidden);
const priceRange=p=>{const a=(p.variants&&p.variants.length?p.variants.map(v=>+v.price||0):[+p.price||0]).filter(x=>x>0);return a.length?[Math.min(...a),Math.max(...a)]:[0,0]};
const soldOut=p=>!!(p.maintenance||(p.variants&&p.variants.length&&p.variants.every(v=>v.out)));
const logoPath=()=>db.settings.logo?'/img/logo?v='+vh(db.settings.logo):'';
function renderPage({title,desc,path,img,type,ld=[],pre='',noindex}){const site=siteUrl(),url=site+path;
 const meta='<meta name="description" content="'+esc2(desc)+'"><link rel="canonical" href="'+esc2(url)+'"><meta name="robots" content="'+(noindex?'noindex,follow':'index,follow,max-image-preview:large')+'"><meta property="og:type" content="'+(type||'website')+'"><meta property="og:site_name" content="'+esc2(brandName())+'"><meta property="og:title" content="'+esc2(title)+'"><meta property="og:description" content="'+esc2(desc)+'"><meta property="og:url" content="'+esc2(url)+'">'+(img?'<meta property="og:image" content="'+esc2(site+img)+'">':'')+'<meta name="twitter:card" content="'+(img?'summary_large_image':'summary')+'"><meta name="twitter:title" content="'+esc2(title)+'"><meta name="twitter:description" content="'+esc2(desc)+'">'+(img?'<meta name="twitter:image" content="'+esc2(site+img)+'">':'')+ld.map(ldJson).join('');
 return TPL.replace('<title>Dhaney Cheats</title>',()=>'<title>'+esc2(title)+'</title>').replace('<!--SEO-->',()=>meta).replace('<!--PRE-->',()=>pre)}
const orgLd=()=>{const s=db.settings.social||{},wa=String(db.settings.whatsapp||'').replace(/\D/g,'');return{'@context':'https://schema.org','@type':'Organization',name:brandName(),url:siteUrl(),logo:db.settings.logo?siteUrl()+'/img/logo':undefined,sameAs:Object.values(s).filter(x=>/^https?:/.test(x)),contactPoint:wa?[{'@type':'ContactPoint',telephone:'+'+wa,contactType:'customer support',availableLanguage:['English','Nepali']}]:undefined}};
const siteLd=()=>({'@context':'https://schema.org','@type':'WebSite',name:brandName(),url:siteUrl()});
const productLd=p=>{const[lo,hi]=priceRange(p),rv=(db.reviews||[]).filter(r=>r.productId==p.id),url=siteUrl()+pHref(p),av=soldOut(p)?'https://schema.org/OutOfStock':'https://schema.org/InStock';
 const o={'@context':'https://schema.org','@type':'Product',name:p.name,description:clip(p.desc,500)||p.name,sku:p.id,image:((p.imgs&&p.imgs.length)?p.imgs:[p.img]).filter(Boolean).map((s,i)=>siteUrl()+'/img/p/'+p.id+'/'+i),brand:{'@type':'Brand',name:brandName()},url};
 if(lo>0)o.offers=lo!=hi?{'@type':'AggregateOffer',priceCurrency:'NPR',lowPrice:lo,highPrice:hi,offerCount:(p.variants||[]).length,availability:av,url}:{'@type':'Offer',priceCurrency:'NPR',price:lo,availability:av,url};
 if(rv.length)o.aggregateRating={'@type':'AggregateRating',ratingValue:+(rv.reduce((s,r)=>s+r.rating,0)/rv.length).toFixed(1),reviewCount:rv.length};return o};
const crumbLd=p=>({'@context':'https://schema.org','@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Home',item:siteUrl()+'/'},{'@type':'ListItem',position:2,name:'Shop',item:siteUrl()+'/shop'},{'@type':'ListItem',position:3,name:p.name,item:siteUrl()+pHref(p)}]});
const HOME_DESC='Buy Free Fire, PUBG and PC game panels, bots and tools in Nepal. Pay with eSewa, Khalti, bank QR or wallet. Instant key delivery to your dashboard.';
const homePre=h=>'<h1>'+esc2(h)+'</h1><p>'+esc2(HOME_DESC)+'</p><h2>Products</h2><ul>'+pubList().map(p=>'<li><a href="'+pHref(p)+'">'+esc2(p.name)+'</a> — '+esc2(clip(p.desc,90))+'</li>').join('')+'</ul><p><a href="/shop">Shop</a> · <a href="/faq">FAQ &amp; tutorials</a></p>';
const sendPage=(res,o,code)=>res.status(code||200).type('html').send(renderPage(o));
app.get('/',(req,res)=>sendPage(res,{title:brandName()+' – Game Panels, Bots & Tools in Nepal',desc:HOME_DESC,path:'/',img:logoPath(),ld:[orgLd(),siteLd()],pre:homePre(brandName()+' — game panels, bots & tools in Nepal')}));
app.get('/shop',(req,res)=>sendPage(res,{title:'Shop – All Panels, Bots & Tools | '+brandName(),desc:HOME_DESC,path:'/shop',img:logoPath(),ld:[orgLd()],pre:homePre('Shop all panels, bots & tools')}));
app.get('/faq',(req,res)=>{const f=db.faqs||[];sendPage(res,{title:'FAQ & Tutorials – How to Buy | '+brandName(),desc:'Step-by-step help: how to buy, pay with eSewa, Khalti or wallet, and set up your product.',path:'/faq',img:logoPath(),ld:f.length?[{'@context':'https://schema.org','@type':'FAQPage',mainEntity:f.map(x=>({'@type':'Question',name:x.q,acceptedAnswer:{'@type':'Answer',text:x.a}}))}]:[],pre:'<h1>FAQ &amp; Tutorials</h1>'+f.map(x=>'<h2>'+esc2(x.q)+'</h2><p>'+esc2(x.a)+'</p>').join('')})});
app.get('/product/:s',(req,res)=>{const idp=String(req.params.s).split('-').pop(),p=pubList().find(x=>x.id==idp);
 if(!p)return sendPage(res,{title:'Product not found – '+brandName(),desc:'This product is not available.',path:req.path,noindex:true,pre:'<h1>Product not found</h1><p><a href="/shop">Browse all products</a></p>'},404);
 const[lo]=priceRange(p);sendPage(res,{title:p.name+' – Buy in Nepal | '+brandName(),desc:clip(p.desc,150)||('Buy '+p.name+' in Nepal. Pay with eSewa, Khalti or wallet.'),path:pHref(p),img:'/img/p/'+p.id+'/0',type:'product',ld:[productLd(p),crumbLd(p)],
  pre:'<h1>'+esc2(p.name)+'</h1>'+(lo?'<p>From Rs '+lo+'</p>':'')+'<p>'+esc2(clip(p.desc,600))+'</p>'+((p.variants||[]).length?'<ul>'+p.variants.map(v=>'<li>'+esc2(v.label)+' — Rs '+(+v.price||0)+'</li>').join('')+'</ul>':'')+'<p><a href="/shop">All products</a></p>'})});
app.get('/robots.txt',(req,res)=>res.type('text/plain').send('User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: '+siteUrl()+'/sitemap.xml\n'));
app.get('/sitemap.xml',(req,res)=>{const u=siteUrl(),urls=['/','/shop','/faq',...pubList().map(pHref)];res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.map(x=>'<url><loc>'+esc2(u+x)+'</loc></url>').join('')+'</urlset>')});
const dataImg=(s,res)=>{const m=/^data:(image\/[\w.+-]+);base64,(.+)$/.exec(String(s||''));if(!m)return res.status(404).end();res.set({'Content-Type':m[1],'Cache-Control':'public, max-age=31536000, immutable'});res.end(Buffer.from(m[2],'base64'))};
app.get('/img/p/:id/:n',(req,res)=>{const p=db.products.find(x=>x.id==req.params.id);if(!p)return res.status(404).end();const n=+req.params.n||0;dataImg((p.imgs&&p.imgs[n])||(n==0?p.img:''),res)});
app.get('/img/logo',(req,res)=>dataImg(db.settings.logo,res));
app.get('/img/s/:k',(req,res)=>{const k=String(req.params.k),s=db.settings;dataImg(k.startsWith('qr-')?(s.qr||{})[k.slice(3)]:k.startsWith('pop-')?(s.popup||{})[k.slice(4)]:'',res)});
// ==MAIL-SEO-PUSH-END==
// ==STOCK-SYNC-START==
// Reads the provider's product list and keeps options "out of stock" / products "under maintenance" up to date.
function stockState(o){const yes=v=>v===true||v===1||v==='1'||/^(true|yes|on|active|enabled|available|in[ _-]?stock|live|online|open)$/i.test(String(v)),no=v=>v===false||v===0||v==='0'||/^(false|no|off|inactive|disabled|unavailable|out[ _-]?of[ _-]?stock|sold[ _-]?out|offline|closed|empty)$/i.test(String(v));
 for(const k of['maintenance','under_maintenance','is_maintenance','updating'])if(k in o&&typeof o[k]!='object'&&yes(o[k]))return'maint';
 for(const k of['paused','is_paused','pause'])if(k in o&&typeof o[k]!='object'){if(yes(o[k]))return'maint';if(no(o[k]))return'in'}
 for(const k of['status','state','availability','stock_status'])if(typeof o[k]=='string'){const s=o[k];if(/maint|updat|down|paused/i.test(s))return'maint';if(no(s))return'out';if(yes(s))return'in'}
 for(const k of['stock','quantity','qty','available_stock','keys_left','remaining','in_stock_count'])if(k in o&&o[k]!==null&&o[k]!==''&&typeof o[k]!='object'&&!isNaN(+o[k]))return+o[k]>0?'in':'out';
 for(const k of['in_stock','available','is_available','active','is_active','enabled','is_enabled','status'])if(k in o&&typeof o[k]!='object'){if(no(o[k]))return'out';if(yes(o[k]))return'in'}
 return undefined}
const STOCK_PARENT=/^(packages?|plans?|options?|variants?|items?|durations?|prices?|skus?)$/i;
function stockWalk(node,out,pk,inherit){if(Array.isArray(node)){node.forEach(n=>stockWalk(n,out,pk,inherit));return}if(!node||typeof node!='object')return;
 const own=stockState(node);let id;for(const k of['package_id','pkg_id','packageId'])if(node[k]!=null&&typeof node[k]!='object'){id=node[k];break}
 if(id==null&&node.id!=null&&typeof node.id!='object'&&STOCK_PARENT.test(pk||''))id=node.id;
 const st=own!==undefined?own:inherit;if(id!=null&&st!==undefined)out[String(id)]=st;
 for(const k in node)if(/^\d+$/.test(k)&&node[k]&&typeof node[k]=='object'&&!Array.isArray(node[k])){const s=stockState(node[k]);if(s!==undefined&&out[k]===undefined)out[k]=s}
 const next=own!==undefined?own:inherit;for(const k in node)if(node[k]&&typeof node[k]=='object')stockWalk(node[k],out,k,next)}
async function syncStock(dry){const S=(db.private||{}).supplier||{};if(!S.key)return{ok:false,msg:'No API key saved yet'};
 const base=String(S.url||'https://bdpanelofficial.com/api/v1').replace(/\/$/,''),site=siteUrl();
 const r=await fetch(base+'/products',{headers:{'X-API-Key':S.key,Origin:site,Referer:site+'/','User-Agent':'DhaneyStore/1.0'}});
 const txt=await r.text();let j=null;try{j=JSON.parse(txt)}catch(e){}
 if(!r.ok||!j||j.ok===false)return{ok:false,msg:(j&&j.error&&j.error.message)||('the API answered HTTP '+r.status),sample:txt.slice(0,1200)};
 const st={};stockWalk(j.data!==undefined?j.data:j,st,'',undefined);const now=Date.now(),changes=[],report=[];let mapped=0,matched=0;
 for(const p of db.products){const vs=[];
  for(const v of(p.variants||[])){if(!v.pkg)continue;mapped++;const s=st[String(v.pkg)];if(s===undefined)continue;matched++;vs.push([v,s])}
  const allM=vs.length>0&&vs.every(x=>x[1]=='maint');
  for(const[v,s]of vs){
   if(allM||s=='in'){if(v.out&&v.autoOut){changes.push({name:p.name,option:v.label,to:'back in stock'});if(!dry){v.out=false;delete v.autoOut;delete v.autoSrc}}}
   else if(!v.out){changes.push({name:p.name,option:v.label,to:s=='maint'?'maintenance':'out of stock'});if(!dry){v.out=true;v.autoOut=now;v.autoSrc='api'}}
   else if(v.autoOut&&!dry){v.autoOut=now;v.autoSrc='api'}}
  if(p.pkg&&!(p.variants||[]).length){mapped++;const s=st[String(p.pkg)];if(s!==undefined){matched++;
   if(s!='in'){if(!p.maintenance){changes.push({name:p.name,option:'(whole product)',to:'maintenance'});if(!dry){p.maintenance=true;p.autoMaint=now;p.autoSrc='api'}}}
   else if(p.maintenance&&p.autoMaint&&p.autoSrc=='api'){changes.push({name:p.name,option:'(whole product)',to:'back online'});if(!dry){p.maintenance=false;delete p.autoMaint;delete p.autoSrc}}}}
  const hasMap=(p.variants||[]).some(v=>v.pkg)||(p.pkg&&!(p.variants||[]).length);
  if(vs.length&&(p.variants||[]).length){
   if(allM&&!p.maintenance){changes.push({name:p.name,option:'(whole product)',to:'maintenance'});if(!dry){p.maintenance=true;p.autoMaint=now;p.autoSrc='api'}}
   else if(!allM&&p.maintenance&&p.autoMaint&&p.autoSrc=='api'){changes.push({name:p.name,option:'(whole product)',to:'back online'});if(!dry){p.maintenance=false;delete p.autoMaint;delete p.autoSrc}}}
  if(hasMap){const sts=vs.map(x=>x[1]);if(p.pkg&&!(p.variants||[]).length&&st[String(p.pkg)]!==undefined)sts.push(st[String(p.pkg)]);
   const prov=!sts.length?'not found in the provider list':sts.every(x=>x=='maint')?'paused (maintenance)':sts.every(x=>x=='in')?'online':'mixed',outN=(p.variants||[]).filter(v=>v.out).length;
   report.push({name:p.name,provider:prov,site:p.maintenance?(p.autoMaint?'under maintenance (automatic)':'under maintenance (set by you)'):outN?outN+' option'+(outN>1?'s':'')+' out of stock':'online'})}
 }
 const msg=matched?('checked '+matched+' of '+mapped+' options with an API ID, '+changes.length+' change'+(changes.length==1?'':'s')):(mapped?'the API answer has no status information for your '+mapped+' options':'no option has an API package ID yet');
 if(!dry){db.private.supplier.lastSync={at:now,msg};save();if(changes.length)pushAdmins({title:'🔄 Stock updated automatically',body:changes.slice(0,3).map(c=>c.name+' → '+c.to).join(' · ')+(changes.length>3?' …':''),url:'/#/admin'})}
 return{ok:true,msg,changes,report,mapped,matched,sample:matched?'':txt.slice(0,1200)}}
function markStockFail(p,v,e){try{const m=String(e&&e.message||e);
 if(/balance|insufficient|funds|credit/i.test(m)){pushAdmins({title:'⚠️ Provider wallet may be empty',body:'A purchase failed: '+m.slice(0,80)+'. Top up your provider balance.',url:'/#/admin'});return}
 if(!/stock|unavailable|sold|empty|not available|no key|out of/i.test(m))return;
 if(v&&v.pkg){if(!v.out){v.out=true;v.autoOut=Date.now();v.autoSrc='fail';save();pushAdmins({title:'⚠️ Marked out of stock',body:p.name+' · '+v.label+' — the provider has no stock. It is tried again after 30 minutes.',url:'/#/admin'})}}
 else if(p&&p.pkg&&!p.maintenance){p.maintenance=true;p.autoMaint=Date.now();p.autoSrc='fail';save();pushAdmins({title:'⚠️ Put under maintenance',body:p.name+' — the provider has no stock. It is tried again after 30 minutes.',url:'/#/admin'})}}catch(x){}}
function expireAutoStock(){let ch=false;const now=Date.now(),L=30*60*1000;for(const p of db.products){(p.variants||[]).forEach(v=>{if(v.out&&v.autoOut&&v.autoSrc=='fail'&&now-v.autoOut>L){v.out=false;delete v.autoOut;delete v.autoSrc;ch=true}});if(p.maintenance&&p.autoMaint&&p.autoSrc=='fail'&&now-p.autoMaint>L){p.maintenance=false;delete p.autoMaint;delete p.autoSrc;ch=true}}if(ch)save();return ch}
function startStockTimer(){setInterval(()=>{try{expireAutoStock()}catch(e){}const S=(db.private||{}).supplier||{};if(S.key&&S.autoSync)syncStock(false).catch(e=>console.log('stock sync failed:',e.message))},5*60*1000)}
app.post('/api/admin/autoapi/stock',adm,async(req,res)=>{try{res.json(await syncStock(!!req.body.dry))}catch(e){res.json({ok:false,msg:e.message})}});
// ==STOCK-SYNC-END==
const kinds={orders:()=>db.orders,products:()=>db.products};
app.post('/api/admin/:k(orders|products)/:id/file',adm,(req,res)=>{const o=kinds[req.params.k]().find(o=>o.id==req.params.id);if(!o)return res.status(404).json({error:'Not found'});
 recv(req,res,async f=>{try{await rmStored(o.file);o.file=await keep(f);save();res.json({name:f.name})}catch(e){res.status(400).json({error:e.message})}})});
app.delete('/api/admin/:k(orders|products)/:id/file',adm,(req,res)=>{const o=kinds[req.params.k]().find(o=>o.id==req.params.id);if(o&&o.file){rmStored(o.file);delete o.file;save()}res.json({})});
app.use(express.static(__dirname+'/public'));
(async()=>{if(R)await loadRemote();initAdmin();db.hooks=db.hooks||{};db.subs=db.subs||[];vapid();{let ch=false;db.orders.forEach(o=>{if(String(o.img||'').startsWith('data:')){o.img='/img/p/'+o.productId+'/0';ch=true}});if(ch)save()}db.settings.rates=db.settings.rates||RATE_DEF;refreshRates();setInterval(refreshRates,6*3600*1000);const srv=app.listen(process.env.PORT||3000,()=>console.log('Store running on http://localhost:'+(process.env.PORT||3000)+(R?' (online database)':' (local files)')));srv.requestTimeout=0;startStockTimer();startHookTimer();startMaintTimer()})().catch(e=>{console.error('START FAILED:',e.message);process.exit(1)});
