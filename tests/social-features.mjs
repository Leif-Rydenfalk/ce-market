import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const readText=rel=>readFileSync(new URL('../exchange/'+rel,import.meta.url),'utf8');

function loadFeatures(){
 const store=new Map();
 const ctx=vm.createContext({
  localStorage:{
   getItem:k=>store.has(k)?store.get(k):null,
   setItem:(k,v)=>store.set(k,String(v))
  },
  URL,crypto:{randomUUID:()=>'00000000-0000-4000-8000-000000000001'},
  location:{href:'https://market.ce-net.com/',hash:'#Hardware',origin:'https://market.ce-net.com'}
 });
 vm.runInContext(readText('features.js'),ctx);
 return ctx.CEFeatures;
}

test('original white & forest-green branding preserved with zero dark-clone colors',()=>{
 const css=readText('market.css');
 assert.match(css,/background:white/);
 assert.match(css,/#174a35/);
 assert.match(css,/#166040/);
 assert.match(css,/#182820/);
 assert.match(css,/#f4f6f4/);
 assert.doesNotMatch(css,/#090909/i);
 assert.doesNotMatch(css,/#0a0a0a/i);
});

test('zero duplicate IDs across verticals, ecosystem strip, accounts, RFQs, pipelines, and disputes',()=>{
 const F=loadFeatures();
 assert.deepEqual(Array.from(F.extraTabs),['Games','Compute & AI','Logistics','Community','Bundles']);
 const seen=new Set();
 for(const item of F.ECOSYSTEM_FALLBACK){
  assert.ok(item.id&&!seen.has(item.id),'Duplicate ecosystem ID: '+item.id);
  seen.add(item.id);
 }
 for(const [tab,rows] of Object.entries(F.VERTICAL_CATALOG)){
  assert.ok(rows.length>=4,tab+' should have at least 4 items');
  for(const r of rows){
   assert.ok(r[0]&&!seen.has(r[0]),'Duplicate vertical ID: '+r[0]);
   seen.add(r[0]);
   assert.equal(r[1],tab);
   assert.ok(r[2]&&r[3]);
  }
 }
 for(const list of [F.DEFAULT_ACCOUNTS,F.DEFAULT_RFQS,F.DEFAULT_PIPELINES,F.DEFAULT_DISPUTES]){
  for(const x of list){
   assert.ok(x.id&&!seen.has(x.id),'Duplicate entity ID: '+x.id);
   seen.add(x.id);
  }
 }
});

test('fail-closed SelfVouchDenied blocks self-attestation and allows independent peer vouch',()=>{
 const F=loadFeatures();
 const denyExact=F.vouch('acct:leif','acct:leif','gm-room-pack-forge','Self test');
 assert.equal(denyExact.ok,false);
 assert.equal(denyExact.error,'SelfVouchDenied');

 const denyAlias=F.vouch('leif','acct:leif','gm-room-pack-forge','Alias self test');
 assert.equal(denyAlias.ok,false);
 assert.equal(denyAlias.error,'SelfVouchDenied');

 const before=F.getTrust('gm-room-pack-forge','acct:leif').score;
 const okRes=F.vouch('acct:ceo-bot','acct:leif','gm-room-pack-forge','Independent CI verification');
 assert.equal(okRes.ok,true);
 assert.match(okRes.vouch.sig,/^ed25519:/);
 assert.ok(okRes.trust.score>=before);
});

test('multi-item Stack Cart uses exact checked-integer minor-unit math across USD, EUR, and KES',()=>{
 const F=loadFeatures();
 const items=[
  {id:'gm-room-pack-nordic',title:'Nordic Vaults',tab:'Games',unitUsdCents:1200,qty:2},
  {id:'log-pcb-courier',title:'PCB Courier',tab:'Logistics',unitUsdCents:6500,qty:1}
 ];
 const usd=F.computeCartTotals(items,'USD',250,50);
 assert.equal(usd.subtotalMinor,8900);
 assert.equal(usd.platformFeeMinor,223);
 assert.equal(usd.referralMinor,45);
 assert.equal(usd.netPlatformFeeMinor,178);
 assert.equal(usd.totalMinor,9123);
 assert.equal(usd.formatted.total,'$91.23 USD');

 const eur=F.computeCartTotals(items,'EUR',250,50);
 assert.equal(eur.currency,'EUR');
 assert.ok(Number.isSafeInteger(eur.totalMinor)&&eur.totalMinor>0);
 assert.match(eur.formatted.total,/^€.* EUR$/);

 const kes=F.computeCartTotals(items,'KES',250,50);
 assert.equal(kes.currency,'KES');
 assert.ok(Number.isSafeInteger(kes.totalMinor)&&kes.totalMinor>usd.totalMinor);
 assert.match(kes.formatted.total,/^KSh .* KES$/);
});

test('GitHub and ce://git importer parses valid repos and fails closed on unsafe URIs',()=>{
 const F=loadFeatures();
 const gh=F.parseGitRepo('https://github.com/Leif-Rydenfalk/ce-market');
 assert.equal(gh.ok,true);
 assert.equal(gh.ceUri,'ce://ce-market');
 assert.equal(gh.manifest.protocol,'CE-PIPELINE-STD-1.0');
 assert.equal(gh.manifest.approve_uri,'ce://approve');

 const cg=F.parseGitRepo('ce://git/ce-net/trana-blood');
 assert.equal(cg.ok,true);
 assert.equal(cg.ceUri,'ce://trana-blood');

 for(const bad of ['http://127.0.0.1:8080/a/b','https://user:pass@github.com/a/b','github.com/a/../b','not a repo']){
  const res=F.parseGitRepo(bad);
  assert.equal(res.ok,false,bad);
  assert.equal(res.error,'InvalidRepoUri');
 }
});

test('Compute Auto-Earn enforces <=85% load cap and 3-of-5 arbitration denies self-arbitration',()=>{
 const F=loadFeatures();
 const clamped=F.clampComputeLoadCap(99);
 assert.equal(clamped.loadCapPct,85);
 assert.equal(clamped.clamped,true);

 const safe=F.clampComputeLoadCap(70);
 assert.equal(safe.loadCapPct,70);
 assert.equal(safe.clamped,false);

 const selfArb=F.castArbitrationVote('dsp-401','acct:leif','refund_buyer');
 assert.equal(selfArb.ok,false);
 assert.equal(selfArb.error,'SelfArbitrationDenied');

 const jurorVote=F.castArbitrationVote('dsp-401','acct:ce-net-org','split_50_50');
 assert.equal(jurorVote.ok,true);
 assert.equal(jurorVote.quorumReached,true);
 assert.equal(jurorVote.winner,'split_50_50');
});

test('capability manifest and MCP tools manifest are valid JSON with passkey locks',()=>{
 const cap=JSON.parse(readText('.well-known/ce-capability.json'));
 assert.equal(cap.protocol,'CE-PIPELINE-STD-1.0');
 assert.equal(cap.uri,'ce://market');
 assert.equal(cap.approve_uri,'ce://approve');
 assert.equal(cap.trust_policy.self_vouch_denied,true);
 assert.equal(cap.trust_policy.compute_auto_earn_max_load_pct,85);
 assert.deepEqual(cap.passkey_locks,['Pay','SignLegal','PermanentDelete','ExternalSend']);
 for(const t of ['Hardware','Apps','Services','Goods','Manufacturers','SaaS','Capabilities','Games','Compute & AI','Logistics','Community','Bundles']){
  assert.ok(cap.verticals.includes(t),'Missing vertical in manifest: '+t);
 }

 const mcp=JSON.parse(readText('mcp-tools.json'));
 assert.equal(mcp.capability_uri,'ce://market');
 assert.equal(mcp.endpoint,'https://ce-net.com/mcp');
 assert.ok(Array.isArray(mcp.tools)&&mcp.tools.length>=14);
 const names=new Set(mcp.tools.map(t=>t.name));
 for(const req of ['market_search','listing_search','factories_search','node_list','node_create','request','buy_now','offer_post','trust_vouch','stack_quote']){
  assert.ok(names.has(req),'Missing MCP tool: '+req);
 }
});

test('zero secrets, zero personal paths, and zero loopback URLs in new and updated web assets',()=>{
 const files=['index.html','market.css','features.js','.well-known/ce-capability.json','mcp-tools.json'];
 for(const file of files){
  const text=readText(file);
  assert.doesNotMatch(text,/\/Users\/|\/home\//,file+' contains personal path');
  assert.doesNotMatch(text,/https?:\/\/(127\.0\.0\.1|localhost)/i,file+' contains loopback URL');
  assert.doesNotMatch(text,/sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY/,file+' contains secret pattern');
 }
});

test('DOM integration mounts header controls and renders all 5 new verticals without errors',()=>{
 class El{
  constructor(tag){this.tag=tag;this.children=[];this.style={setProperty(){}};this.textContent='';this.className='';this.isConnected=true;this.dataset={}}
  append(...nodes){for(const n of nodes)this.children.push(n)}
  insertBefore(node,ref){const i=this.children.indexOf(ref);if(i>=0)this.children.splice(i,0,node);else this.children.push(node)}
  replaceChildren(){this.children=[]}
  setAttribute(k,v){this[k]=v}
  querySelector(sel){if(sel.startsWith('.')){const cls=sel.slice(1);return this.all.find(e=>String(e.className||'').split(/\s+/).includes(cls))||null}return null}
  get all(){return [this,...this.children.flatMap(c=>c&&c.all?c.all:[])]}
 }
 const store=new Map();
 const header=new El('header'),sell=new El('button'),view=new El('div'),panel=new El('div'),modal=new El('dialog');
 modal.showModal=()=>{modal.open=true};modal.close=()=>{modal.open=false};
 header.append(sell);
 const doc={
  createElement:t=>new El(t),
  querySelector:s=>s==='header'?header:s==='#sell'?sell:s==='#view'?view:s==='#panel'?panel:s==='dialog'?modal:new El(s)
 };
 const loc={href:'https://market.ce-net.com/',hash:'#Hardware',origin:'https://market.ce-net.com'};
 const ctx=vm.createContext({
  document:doc,location:loc,URL,URLSearchParams,
  history:{pushState(){},replaceState(){}},
  localStorage:{getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v))},
  crypto:{randomUUID:()=>'00000000-0000-4000-8000-000000000002'}
 });
 vm.runInContext(readText('features.js'),ctx);
 const F=ctx.CEFeatures;
 const el=(p,t,v='',c='')=>{const e=doc.createElement(t);e.textContent=v;e.className=c;p.append(e);return e};
 const button=(p,l,fn,c='')=>{const b=el(p,'button',l,c);b.onclick=fn;return b};
 const link=(p,l,u)=>{const a=el(p,'a',l);a.href=u;return a};
 const input=(p,l,ph='',tp='text')=>{const e=el(el(p,'label',l),'input');e.placeholder=ph;e.type=tp;return e};
 const popup=t=>{panel.replaceChildren();el(panel,'h2',t);modal.showModal()};
 const action=(p,l)=>button(p,l,()=>{},'primary');
 F.mount({$:s=>doc.querySelector(s),el,button,link,input,popup,action,rpc:async()=>({}),panel,modal,view,tabs:['Hardware','Apps','Services','Goods','Manufacturers','SaaS','Capabilities'],allTabs:()=>['Hardware','Apps','Services','Goods','Manufacturers','SaaS','Capabilities',...F.extraTabs],catalog:async()=>({records:[],index:new Map()}),source:()=>'',tagFor:id=>'market-'+id,refresh(){},detail(){},embedded:false});

 const headerButtons=header.all.filter(e=>e.tag==='button').map(e=>e.textContent);
 assert.ok(headerButtons.includes('Connect GitHub'));
 assert.ok(headerButtons.includes('Post RFQ / Bounty'));
 assert.ok(headerButtons.some(t=>t.startsWith('Stack Cart (')));
 assert.ok(headerButtons.includes('For Agents / MCP'));

 for(const tab of ['Games','Compute & AI','Logistics','Bundles']){
  view.replaceChildren();
  F.renderTab(tab,undefined,new URLSearchParams(''));
  assert.ok(view.all.some(e=>e.tag==='h1'&&e.textContent===tab),tab+' rendered heading');
 }
 for(const sub of ['feed','rfqs','accounts','watchlist','disputes']){
  view.replaceChildren();
  F.renderTab('Community',undefined,new URLSearchParams('sub='+sub));
  assert.ok(view.all.some(e=>e.tag==='h1'&&e.textContent==='Community'),'Community sub='+sub+' rendered');
 }
 const side=new El('section'),share=new El('div');side.append(share);
 const sampleRow=F.VERTICAL_CATALOG.Games[0];
 F.enhanceDetailActions(share,side,sampleRow,'Games');
 F.enhanceDetailSections(view,sampleRow,'Games');
 assert.ok(side.all.some(e=>String(e.textContent).includes('Trust ')));
 assert.ok(share.all.some(e=>e.textContent==='+ Add to Stack'));
 assert.ok(share.all.some(e=>e.textContent==='Share to ce://trana'));
 assert.ok(view.all.some(e=>e.textContent==='For AI Agents (ce:// & MCP)'));
});

test('v0.3.2 live Pure Blood API wiring syncs, surfaces fail-closed errors, and falls back offline',async()=>{
 const store=new Map();
 const calls=[];
 const mockFetch=async(path,opts={})=>{
  const method=opts.method||'GET';
  const body=opts.body?JSON.parse(opts.body):null;
  calls.push({path,method,body});
  const json=(status,obj)=>({
   ok:status>=200&&status<300,
   status,
   headers:{get:k=>k.toLowerCase()==='content-type'?'application/json':''},
   text:async()=>JSON.stringify(obj)
  });
  if(path==='api/threads'&&method==='GET')return json(200,{ok:true,count:1,threads:[{id:'thr-live-1',kind:'Thread',listing_id:'gm-dungeon-v050',tab:'Games',author_id:'acct:ceo-bot',author_name:'ceo-bot',verified_buyer:true,title:'Live Blood Thread',body:'Persisted across devices',parent_id:'',upvotes:3,created_at:'live'}]});
  if(path==='api/trust/vouches'&&method==='GET')return json(200,{ok:true,count:1,vouches:[{id:'vch-live-1',attester_id:'acct:ceo-bot',attester_name:'ceo-bot',target_id:'gm-room-pack-forge',target_owner_id:'acct:leif',note:'Live vouch',digest:'sha256:0123456789abcdef',sig:'ed25519:livebeef',created_at:'live'}]});
  if(path==='api/rfqs'&&method==='GET')return json(200,{ok:true,count:1,rfqs:[{id:'rfq-live-1',vertical:'Compute',title:'Live Blood RFQ',buyer_id:'acct:leif',budget_usd_cents:42000,deadline:'5 days',specs:'Pure Blood verified',status:'Open for Bids',bids:[]}]});
  if(path==='api/accounts'&&method==='GET')return json(200,{ok:true,count:1,accounts:[{id:'acct:nordic-lab',handle:'nordic-lab',name:'Nordic Lab',role:'Factory',ed25519:'ed25519:aaaa1111',github:'github.com/ce-net/nordic-lab',ce_git:'ce://git/ce-net/nordic-lab',trust:940,sla:'99.6%',bio:'Nordic rapid CNC'}]});
  if(path==='api/trust/vouches'&&method==='POST'){
   if(String(body.attester_id).trim().toLowerCase()===String(body.target_owner_id||body.target_id).trim().toLowerCase()){
    return json(403,{ok:false,error:'SelfVouchDenied',message:'SelfVouchDenied: server rejected self-vouch'});
   }
   return json(200,{ok:true,duplicate:false,vouch:{id:'vch-live-2',attester_id:body.attester_id,attester_name:body.attester_name,target_id:body.target_id,target_owner_id:body.target_owner_id,note:body.note,digest:'sha256:abcdef0123456789',sig:'ed25519:peerok',created_at:'live'}});
  }
  if(path==='api/threads'&&method==='POST'){
   if(String(body.body||'').includes('SECRET_REJECT_MARKER'))return json(400,{ok:false,error:'SecretOrLeakRejected',detail:'secret token blocked'});
   return json(200,{ok:true,thread:{id:'thr-live-2',...body,upvotes:1,created_at:'live'}});
  }
  if(path==='api/rfqs'&&method==='POST'){
   if(body.rfq_id)return json(200,{ok:true,rfq:{id:body.rfq_id,vertical:'Compute',title:'Live Blood RFQ',buyer_id:'acct:leif',budget_usd_cents:42000,deadline:'5 days',specs:'Pure Blood verified',status:'Open for Bids',bids:[{id:'bid-live-1',supplier_id:body.supplier_id,supplier_name:body.supplier_name,trust:950,price_usd_cents:body.price_usd_cents,lead_days:body.lead_days,note:body.note}]}});
   return json(200,{ok:true,rfq:{id:'rfq-live-2',vertical:body.vertical,title:body.title,buyer_id:body.buyer_id,budget_usd_cents:body.budget_usd_cents,deadline:body.deadline,specs:body.specs,status:'Open for Bids',bids:[]}});
  }
  if(path==='api/rfqs/award'&&method==='POST'){
   return json(403,{ok:false,error:'PasskeyRequired',lock:'Pay',approve_uri:'ce://approve',message:'Hardware Pay passkey required'});
  }
  if(path==='api/accounts'&&method==='POST'){
   return json(200,{ok:true,account:{...body,ed25519:'ed25519:bbbb2222',trust:910,sla:'99.5%'}});
  }
  return {ok:false,status:404,headers:{get:()=>'text/plain'},text:async()=>'not found'};
 };
 const ctx=vm.createContext({
  fetch:mockFetch,
  localStorage:{getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v))},
  URL,crypto:{randomUUID:()=>'00000000-0000-4000-8000-000000000003'},
  location:{href:'https://market.ce-net.com/',hash:'#Community',origin:'https://market.ce-net.com'}
 });
 vm.runInContext(readText('features.js'),ctx);
 const F=ctx.CEFeatures;
 assert.equal(F.version,'0.3.2');

 const st=await F.syncLiveApi(true);
 assert.equal(st.available,true);
 assert.ok(F.getAccounts().some(a=>a.id==='acct:nordic-lab'));

 const selfDeny=await F.vouchLive('acct:leif','acct:leif','gm-room-pack-forge','self');
 assert.equal(selfDeny.ok,false);
 assert.equal(selfDeny.live,true);
 assert.equal(selfDeny.error,'SelfVouchDenied');

 const peerOk=await F.vouchLive('acct:ceo-bot','acct:leif','gm-dungeon-v050','peer check');
 assert.equal(peerOk.ok,true);
 assert.equal(peerOk.live,true);

 const secDeny=await F.postThreadLive({listingId:'gm-dungeon-v050',body:'contains SECRET_REJECT_MARKER'});
 assert.equal(secDeny.ok,false);
 assert.equal(secDeny.error,'SecretOrLeakRejected');

 const thrOk=await F.postThreadLive({listingId:'gm-dungeon-v050',title:'Clean comment',body:'Verified on second device'});
 assert.equal(thrOk.ok,true);
 assert.equal(thrOk.live,true);

 const rfqOk=await F.postRfqLive({vertical:'Factory',title:'100x anodized plates',budgetUsdCents:95000});
 assert.equal(rfqOk.ok,true);
 assert.equal(rfqOk.live,true);

 const bidOk=await F.postRfqBidLive('rfq-live-1',{priceUsdCents:38000,leadDays:3,note:'Ready'});
 assert.equal(bidOk.ok,true);
 assert.equal(bidOk.rfq.bids.length,1);

 const awdDeny=await F.awardRfqLive('rfq-live-1','bid-live-1','Shenzhen Precision CNC',38000);
 assert.equal(awdDeny.ok,false);
 assert.equal(awdDeny.error,'PasskeyRequired');
 assert.equal(awdDeny.lock,'Pay');
 assert.equal(awdDeny.approve_uri,'ce://approve');

 const acctOk=await F.saveAccountLive({handle:'wave5-bot',name:'Wave5 Bot',role:'AI Bot',github:'github.com/ce-net/wave5',ce_git:'ce://git/ce-net/wave5',bio:'Verified'});
 assert.equal(acctOk.ok,true);
 assert.equal(acctOk.live,true);
 assert.ok(F.getAccounts().some(a=>a.handle==='wave5-bot'));

 // Verify all API requests used clean relative paths (zero loopback URLs)
 for(const c of calls){
  assert.ok(c.path.startsWith('api/'),'Expected relative path, got '+c.path);
 }

 // Verify static-host offline fallback (404 HTML response)
 const offlineStore=new Map();
 const offCtx=vm.createContext({
  fetch:async()=>({ok:false,status:404,headers:{get:()=>'text/html'},text:async()=>'<html>404</html>'}),
  localStorage:{getItem:k=>offlineStore.has(k)?offlineStore.get(k):null,setItem:(k,v)=>offlineStore.set(k,String(v))},
  URL,location:{href:'https://market.ce-net.com/',hash:'#Community',origin:'https://market.ce-net.com'}
 });
 vm.runInContext(readText('features.js'),offCtx);
 const offSt=await offCtx.CEFeatures.syncLiveApi(true);
 assert.equal(offSt.available,false);
 const offThr=await offCtx.CEFeatures.postThreadLive({listingId:'community',body:'Offline fallback post'});
 assert.equal(offThr.ok,true);
 assert.equal(offThr.live,false);
 const offAwd=await offCtx.CEFeatures.awardRfqLive('rfq-1','bid-1','Supplier',1000);
 assert.equal(offAwd.ok,false);
 assert.equal(offAwd.error,'PasskeyRequired');
});

test('capability manifest and MCP tools include persistent social-commerce endpoints',()=>{
 const cap=JSON.parse(readText('.well-known/ce-capability.json'));
 assert.ok(Array.isArray(cap.social_commerce_apis)&&cap.social_commerce_apis.length>=9);
 const paths=new Set(cap.social_commerce_apis.map(x=>x.method+' '+x.path));
 for(const req of ['GET /api/threads','POST /api/threads','GET /api/trust/vouches','POST /api/trust/vouches','GET /api/rfqs','POST /api/rfqs','POST /api/rfqs/award','GET /api/accounts','POST /api/accounts']){
  assert.ok(paths.has(req),'Missing social API op: '+req);
 }
 const awardOp=cap.social_commerce_apis.find(x=>x.path==='/api/rfqs/award');
 assert.equal(awardOp.passkey,'Pay');

 const mcp=JSON.parse(readText('mcp-tools.json'));
 const names=new Set(mcp.tools.map(t=>t.name));
 for(const req of ['threads_list','threads_post','rfq_list','rfq_post','rfq_award','accounts_list','accounts_upsert']){
  assert.ok(names.has(req),'Missing social MCP tool: '+req);
 }
});
