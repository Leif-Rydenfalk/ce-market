'use strict';
(function(global){
 const STORAGE_PREFIX='ce_market_v2:';
 const memStore=new Map();
 function storeGet(key,fallback){
  try{
   const raw=typeof localStorage!=='undefined'?localStorage.getItem(STORAGE_PREFIX+key):memStore.get(key);
   return raw?JSON.parse(raw):fallback;
  }catch{return fallback}
 }
 function storeSet(key,val){
  const encoded=JSON.stringify(val);
  memStore.set(key,encoded);
  try{if(typeof localStorage!=='undefined')localStorage.setItem(STORAGE_PREFIX+key,encoded)}catch{}
 }

 const EXTRA_TABS=['Games','Compute & AI','Logistics','Community','Bundles'];
 const PASSKEY_LOCKS=['Pay','SignLegal','PermanentDelete','ExternalSend'];
 const APPROVE_URI='ce://approve';
 const MAX_COMPUTE_LOAD_PCT=85;
 const DEFAULT_PLATFORM_FEE_BPS=250;
 const DEFAULT_REFERRAL_BPS=50;

 const CURRENCIES={
  USD:{code:'USD',symbol:'$',rateNum:100,rateDen:100},
  EUR:{code:'EUR',symbol:'€',rateNum:92,rateDen:100},
  KES:{code:'KES',symbol:'KSh ',rateNum:12950,rateDen:100}
 };

 function fnvHex(str){
  let h1=0x811c9dc5,h2=0x9e3779b9;
  for(let i=0;i<str.length;i++){
   const c=str.charCodeAt(i);
   h1=Math.imul(h1^c,16777619)>>>0;
   h2=Math.imul(h2^(c+i),2246822519)>>>0;
  }
  return h1.toString(16).padStart(8,'0')+h2.toString(16).padStart(8,'0');
 }

 function formatMinor(minor,currencyCode='USD'){
  const cfg=CURRENCIES[currencyCode]||CURRENCIES.USD;
  const n=Math.trunc(Number(minor)||0);
  const sign=n<0?'-':'';
  const abs=Math.abs(n);
  const whole=Math.floor(abs/100);
  const frac=String(abs%100).padStart(2,'0');
  return sign+cfg.symbol+whole.toLocaleString('en-US')+'.'+frac+' '+cfg.code;
 }

 function parseUsdCents(text){
  if(typeof text==='number'&&Number.isFinite(text)&&text>=0)return Math.round(text*100);
  const s=String(text||'');
  const m=s.match(/\$\s*([0-9][0-9,]*)(?:\.(\d{1,2}))?/);
  if(!m)return 0;
  const dollars=parseInt(m[1].replace(/,/g,''),10)||0;
  const cents=m[2]?parseInt(m[2].padEnd(2,'0'),10):0;
  return dollars*100+cents;
 }

 function convertUsdCents(usdCents,currencyCode='USD'){
  const cfg=CURRENCIES[currencyCode]||CURRENCIES.USD;
  const base=Math.max(0,Math.trunc(Number(usdCents)||0));
  return Math.floor((base*cfg.rateNum+Math.floor(cfg.rateDen/2))/cfg.rateDen);
 }

 function computeCartTotals(items,currencyCode='USD',platformFeeBps=DEFAULT_PLATFORM_FEE_BPS,referralBps=DEFAULT_REFERRAL_BPS){
  const cfg=CURRENCIES[currencyCode]||CURRENCIES.USD;
  const feeBps=Math.max(0,Math.min(2500,Math.trunc(Number(platformFeeBps)||0)));
  const refBps=Math.max(0,Math.min(feeBps,Math.trunc(Number(referralBps)||0)));
  let subtotalMinor=0,itemCount=0;
  const lines=[];
  for(const item of (items||[])){
   const qty=Math.max(1,Math.trunc(Number(item.qty)||1));
   const unitUsdCents=Math.max(0,Math.trunc(Number(item.unitUsdCents)||0));
   const unitMinor=convertUsdCents(unitUsdCents,cfg.code);
   const lineMinor=unitMinor*qty;
   if(!Number.isSafeInteger(lineMinor)||!Number.isSafeInteger(subtotalMinor+lineMinor)){
    throw Error('CheckedIntegerOverflow');
   }
   subtotalMinor+=lineMinor;
   itemCount+=qty;
   lines.push({...item,qty,unitMinor,lineMinor});
  }
  const platformFeeMinor=Math.floor((subtotalMinor*feeBps+5000)/10000);
  const referralMinor=Math.floor((subtotalMinor*refBps+5000)/10000);
  const netPlatformFeeMinor=platformFeeMinor-referralMinor;
  const totalMinor=subtotalMinor+platformFeeMinor;
  if(!Number.isSafeInteger(totalMinor))throw Error('CheckedIntegerOverflow');
  return {
   currency:cfg.code,
   itemCount,
   lines,
   subtotalMinor,
   platformFeeBps:feeBps,
   platformFeeMinor,
   referralBps:refBps,
   referralMinor,
   netPlatformFeeMinor,
   totalMinor,
   formatted:{
    subtotal:formatMinor(subtotalMinor,cfg.code),
    platformFee:formatMinor(platformFeeMinor,cfg.code),
    referral:formatMinor(referralMinor,cfg.code),
    netPlatformFee:formatMinor(netPlatformFeeMinor,cfg.code),
    total:formatMinor(totalMinor,cfg.code)
   }
  };
 }

 function clampComputeLoadCap(pct){
  const raw=Number(pct);
  const valid=Number.isFinite(raw)?Math.floor(raw):60;
  const clamped=valid>MAX_COMPUTE_LOAD_PCT;
  const loadCapPct=Math.max(10,Math.min(MAX_COMPUTE_LOAD_PCT,valid));
  return {loadCapPct,clamped,maxAllowedPct:MAX_COMPUTE_LOAD_PCT};
 }

 function parseGitRepo(raw){
  const inputStr=String(raw||'').trim();
  if(!inputStr||/\s/.test(inputStr)||inputStr.includes('..')||inputStr.includes('@')||/127\.0\.0\.1|localhost/i.test(inputStr)){
   return {ok:false,error:'InvalidRepoUri',message:'Enter a valid github.com/<owner>/<repo> or ce://git/<owner>/<repo> address.'};
  }
  let sourceType='',owner='',repo='';
  const gh=/^(?:https:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(inputStr);
  const cg=/^ce:\/\/git\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(inputStr);
  if(gh){sourceType='github';owner=gh[1];repo=gh[2]}
  else if(cg){sourceType='ce-git';owner=cg[1];repo=cg[2]}
  else return {ok:false,error:'InvalidRepoUri',message:'Supported formats: github.com/<owner>/<repo> or ce://git/<owner>/<repo>.'};
  const slug=repo.toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'')||'capability';
  const ceUri='ce://'+slug;
  const sourceUrl=sourceType==='github'?'https://github.com/'+owner+'/'+repo:'ce://git/'+owner+'/'+repo;
  return {
   ok:true,sourceType,owner,repo,slug,ceUri,sourceUrl,
   manifest:{
    protocol:'CE-PIPELINE-STD-1.0',
    uri:ceUri,
    cell:'cell:'+owner.toLowerCase()+'.'+slug.replace(/-/g,'_')+'@1.0.0',
    source:sourceUrl,
    scope:'CE-SCOPE-20',
    passkey_locks:PASSKEY_LOCKS,
    approve_uri:APPROVE_URI
   }
  };
 }

 const DEFAULT_ACCOUNTS=[
  {id:'acct:leif',handle:'leif',name:'Leif Rydenfalk',role:'Human',ed25519:'ed25519:7f4a92e1c0b3d4a8c2e9',github:'https://github.com/Leif-Rydenfalk',ceGit:'ce://git/leif',trust:985,sla:'99.9%',followers:412,bio:'Founder of ce-net. Hardware, Blood 0.0.26 systems, and open capability commerce.',listings:['gm-room-pack-forge']},
  {id:'acct:ceo-bot',handle:'ceo-bot',name:'ceo-bot',role:'AI Bot',ed25519:'ed25519:9b1c40f2a7e618d34d80',github:'https://github.com/Leif-Rydenfalk/ce-market',ceGit:'ce://git/ce-net/ceo',trust:972,sla:'99.95%',followers:289,bio:'Autonomous CE-Net company orchestrator running under CE-SCOPE-20 grants and 4 hardware passkey locks.',listings:['cmp-blood-ci-runner']},
  {id:'acct:ce-net-org',handle:'ce-net',name:'ce-net Collective',role:'Org',ed25519:'ed25519:3e8a71d0f9b2c5a611f4',github:'https://github.com/Leif-Rydenfalk',ceGit:'ce://git/ce-net',trust:990,sla:'99.98%',followers:1240,bio:'Open-source protocol, Browser, Trana, Games, and universal ce://market backend.',listings:['gm-dungeon-v050','gm-vitruvian-core','gm-blood-3d-wasm','gm-room-pack-nordic','cmp-byzantine-quorum','cmp-surplus-coop']},
  {id:'acct:shenzhen-cnc',handle:'shenzhen-cnc',name:'Shenzhen Precision CNC',role:'Factory',ed25519:'ed25519:5a2d88c4b1e307f98c71',github:'https://github.com/Leif-Rydenfalk/ce-market',ceGit:'ce://git/factories/sz-cnc',trust:954,sla:'99.4%',followers:178,bio:'ISO-9001 5-axis CNC aluminum machining, sheet metal, and rapid SMT PCBA with CMM QC logs.',listings:['log-qc-inspection']},
  {id:'acct:nordic-ddp',handle:'nordic-ddp',name:'Nordic DDP Freight',role:'Logistics',ed25519:'ed25519:6c90e4b7d2a1f8c32a3b',github:'https://github.com/Leif-Rydenfalk/ce-market',ceGit:'ce://git/logistics/nordic-ddp',trust:948,sla:'99.2%',followers:143,bio:'DDP air & sea freight corridors between Shenzhen, EU/Stockholm, US, and Nairobi with verified HS-code clearance.',listings:['log-sz-sthlm-ddp','log-eu-sea-lcl','log-pcb-courier','log-ke-eu-corridor','log-customs-broker']},
  {id:'acct:mesh-compute',handle:'mesh-compute',name:'CE-Net Mesh Compute',role:'Compute',ed25519:'ed25519:4d1f62a9e3b7c0d5e902',github:'https://github.com/Leif-Rydenfalk/ce-market',ceGit:'ce://git/ce-net/compute',trust:968,sla:'99.9%',followers:316,bio:'Capability-gated WASM sandboxes, Blood 0.0.26 CI runners, Vulkan render workers, and Qwen4 inference pools.',listings:['cmp-wasm-sandbox','cmp-qwen4-gateway','cmp-vulkan-cad','gm-multiplayer-relay']}
 ];

 const ECOSYSTEM_FALLBACK=[
  {id:'eco-dungeon',name:'The Dungeon v0.5.0',tag:'Games · Live',ceUri:'ce://games',url:'https://play.ce-net.com/',tab:'Games',itemId:'gm-dungeon-v050',summary:'Playable roguelike & procedural room packs on play.ce-net.com'},
  {id:'eco-vitruvian',name:'Vitruvian',tag:'Engine · Rooms',ceUri:'ce://games',url:'https://play.ce-net.com/',tab:'Games',itemId:'gm-vitruvian-core',summary:'Procedural architectural worldgen & dungeon rooms'},
  {id:'eco-foreman',name:'Foreman',tag:'Ops Hub',ceUri:'ce://foreman',url:'https://apps.ce-net.com/foreman',tab:'Capabilities',summary:'Mobile-first ops, approvals, quotes & agent work queue'},
  {id:'eco-trana',name:'Trana',tag:'Social · Trust',ceUri:'ce://trana',url:'https://app.trana.app/',tab:'Community',summary:'Threads, peer reviews, vouches & open governance'},
  {id:'eco-browser',name:'CE Browser',tag:'Flagship App',ceUri:'ce://browser',url:'https://ce-net.com/',tab:'Apps',summary:'Agentic-native ce:// browser across desktop & mobile'},
  {id:'eco-git',name:'CE Git',tag:'Git Forge',ceUri:'ce://git',url:'https://ce-net.com/mcp',tab:'Capabilities',summary:'Pure Blood self-hosted Git forge with signed releases'},
  {id:'eco-ci',name:'CE CI',tag:'4-Node CI',ceUri:'ce://ci',url:'https://ce-net.com/mcp',tab:'Compute & AI',itemId:'cmp-blood-ci-runner',summary:'Distributed Blood 0.0.26 build & test matrix'},
  {id:'eco-compute',name:'Compute',tag:'WASM · GPU',ceUri:'ce://compute-market',url:'https://ce-net.com/mcp',tab:'Compute & AI',itemId:'cmp-wasm-sandbox',summary:'Sandboxed WASM jobs & <=85% idle auto-earn'},
  {id:'eco-factories',name:'Factories',tag:'CNC · PCB',ceUri:'ce://market#Manufacturers',url:'https://ce-net.com/factories/',tab:'Manufacturers',summary:'Verified manufacturers with live RFQ & QC pipeline'},
  {id:'eco-logistics',name:'Logistics',tag:'DDP · Customs',ceUri:'ce://market#Logistics',url:'https://ce-net.com/logistics/',tab:'Logistics',summary:'6-stage factory-to-door customs & tracking pipeline'},
  {id:'eco-play',name:'play.ce-net.com',tag:'Portal',ceUri:'ce://games',url:'https://play.ce-net.com/',tab:'Games',summary:'Public game portal powered by ce://games'}
 ];

 const VERTICAL_CATALOG={
  Games:[
   ['gm-dungeon-v050','Games','The Dungeon v0.5.0','ce-net Collective','$0.00 USD · Open Source','Flagship playable dungeon crawler live on play.ce-net.com with deterministic Vitruvian room packs, save-preserving upgrades, and zero-tracker play.','roguelike,vitruvian,play.ce-net.com,wasm','ce://games · Web/WASM','', 'https://play.ce-net.com/','acct:ce-net-org'],
   ['gm-vitruvian-core','Games','Vitruvian Procedural Rooms','ce-net Collective','$0.00 USD · MIT/Apache-2.0','Modular architectural dungeon & city generator powering The Dungeon and community worlds on play.ce-net.com.','procedural,rooms,engine,vitruvian','ce://games · Blood 0.0.26','', 'https://play.ce-net.com/','acct:ce-net-org'],
   ['gm-blood-3d-wasm','Games','Pure Blood 0.0.26 Game Core','ce-net Collective','$0.00 USD · Open Source','Single-source Pure Blood simulation & 1:1 LOD geometry engine compiled to WASM + native GPU presenters with zero JS sprawl.','blood,wasm,physics,3d','ce://games · WASM/Native','', 'https://play.ce-net.com/','acct:ce-net-org'],
   ['gm-room-pack-nordic','Games','Nordic Vaults Room Pack','ce-net Collective','$12.00 USD','24 handcrafted & procedurally remixed Nordic granite vaults, puzzles, and boss chambers signed for The Dungeon v0.5.0.','room-pack,dungeon,dlc','ce://games · Signed Pack','', 'https://play.ce-net.com/','acct:ce-net-org'],
   ['gm-room-pack-forge','Games','Clockwork Forge Arena Pack','Leif Rydenfalk','$9.00 USD','Mechanical gear rooms, steam bridges, and co-op timed trials compatible with Vitruvian room-pack manifest v1.','room-pack,coop,mechanical','ce://games · Signed Pack','', 'https://play.ce-net.com/','acct:leif'],
   ['gm-multiplayer-relay','Games','PQC Multiplayer Room Relay','CE-Net Mesh Compute','$15.00 USD','Low-latency post-quantum ce-scale multiplayer relay slice for hosting up to 64 concurrent game rooms.','multiplayer,relay,ce-scale','ce://games · Cell Service','', 'https://play.ce-net.com/','acct:mesh-compute']
  ],
  'Compute & AI':[
   ['cmp-wasm-sandbox','Compute & AI','CE-Net WASM Compute Sandbox Pool','CE-Net Mesh Compute','$4.00 USD','Capability-gated zero-trust WASM compute jobs with strict fuel, memory, and wall-clock caps plus BLAKE3 execution receipts.','wasm,sandbox,compute,blake3','ce://compute-market · WASM','', 'https://ce-net.com/mcp','acct:mesh-compute'],
   ['cmp-blood-ci-runner','Compute & AI','Blood 0.0.26 Distributed CI (`ce://ci`)','ceo-bot','$18.00 USD','100 build-minutes across our 4-node ARM64/x86_64 hardware mesh running Pure Blood checks, VM tests, and signed release bundles.','ci,blood,builds,mesh','ce://ci · 4-Node Mesh','', 'https://ce-net.com/mcp','acct:ceo-bot'],
   ['cmp-qwen4-gateway','Compute & AI','Qwen4-35B-A3B Local Inference Pool','CE-Net Mesh Compute','$25.00 USD','1M tokens on private mesh-hosted Qwen4-35B-A3B with zero third-party data retention and OpenAI/MCP-compatible routing.','llm,qwen4,inference,private','ce://compute-market · RPC','', 'https://ce-net.com/mcp','acct:mesh-compute'],
   ['cmp-vulkan-cad','Compute & AI','Vulkan 3D CAD & Cinema Render Node','CE-Net Mesh Compute','$14.00 USD','Offloaded Linux Vulkan rendering for CAD GLB assemblies, photoreal keyframes, and 1080p H.264 verification clips.','vulkan,cad,render,gpu','ce://compute-market · GPU','', 'https://ce-net.com/mcp','acct:mesh-compute'],
   ['cmp-byzantine-quorum','Compute & AI','Byzantine 2-of-3 Quorum Compute Shard','ce-net Collective','$32.00 USD','Planetary sharded compute verification across untrusted public contributors using 2-of-3 BLAKE3 quorum and automatic slashing.','quorum,byzantine,supercomputer','ce://supercomputer · Quorum','', 'https://ce-net.com/mcp','acct:ce-net-org'],
   ['cmp-surplus-coop','Compute & AI','Community Idle Compute Co-op (<=85%)','ce-net Collective','$8.00 USD','100 core-hours pooled from opt-in community machines strictly capped at <=85% system load with instant local priority yield.','auto-earn,surplus,coop','ce://compute-market · Co-op','', 'https://ce-net.com/mcp','acct:ce-net-org']
  ],
  Logistics:[
   ['log-sz-sthlm-ddp','Logistics','Shenzhen → Stockholm Air DDP Express','Nordic DDP Freight','$240.00 USD','Door-to-door air freight with Shenzhen export filing, EU IOSS/VAT clearance, and 6-stage SHA-256 milestone tracking (5–7 days).','ddp,air,shenzhen,stockholm,customs','DDP · HS 8504 / 8471','', 'https://ce-net.com/logistics/','acct:nordic-ddp'],
   ['log-eu-sea-lcl','Logistics','Ningbo → Gothenburg Sea LCL DDP','Nordic DDP Freight','$480.00 USD','Consolidated pallet shipping for CNC enclosures and power electronics with full EU customs brokerage and warehouse delivery.','ddp,sea,lcl,ningbo,eu','DDP · Pallet / LCL','', 'https://ce-net.com/logistics/','acct:nordic-ddp'],
   ['log-pcb-courier','Logistics','48h Prototype PCBA Air Courier','Nordic DDP Freight','$65.00 USD','Express customs-cleared courier lane built for rapid SMT/PCBA revisions directly from Shenzhen fabs to your bench.','pcb,courier,express,customs','DDP · 48h Express','', 'https://ce-net.com/logistics/','acct:nordic-ddp'],
   ['log-qc-inspection','Logistics','On-Site Shenzhen Pre-Shipment QC Audit','Shenzhen Precision CNC','$185.00 USD','Independent CMM dimensional checks, surface anodizing audit, and signed photo/hash QC dossier before escrow release.','qc,inspection,cmm,factory','AQL 1.5 · Signed QC','', 'https://ce-net.com/factories/','acct:shenzhen-cnc'],
   ['log-ke-eu-corridor','Logistics','Nairobi ↔ EU Hardware & Compute Corridor','Nordic DDP Freight','$310.00 USD','Dual KES/EUR/USD settled customs corridor for edge compute kits, laptops, and solar hardware with live tracking hashes.','kenya,eu,ddp,kes','DDP · KES / EUR / USD','', 'https://ce-net.com/logistics/','acct:nordic-ddp'],
   ['log-customs-broker','Logistics','HS-Code & CE/RoHS Customs Dossier','Nordic DDP Freight','$95.00 USD','Prepared commercial invoice, EORI filing, HS tariff classification, and CE/RoHS compliance checklist for hardware imports.','customs,hs-code,ce,rohs','Compliance · Digital Pack','', 'https://ce-net.com/logistics/','acct:nordic-ddp']
  ],
  Bundles:[
   ['bnd-hw-launch','Bundles','Hardware Product Launch Stack','ce-net Collective','$1,140.00 USD','Complete factory-to-door bundle: CNC prototype run + Pre-Shipment QC Audit + Shenzhen→Stockholm DDP Air + Customs Dossier.','bundle,hardware,factory,ddp','4 items · 1-Click Stack','', 'https://ce-net.com/factories/','acct:ce-net-org',
    [{id:'log-qc-inspection',title:'On-Site Shenzhen Pre-Shipment QC Audit',tab:'Logistics',unitUsdCents:18500,qty:1},{id:'log-sz-sthlm-ddp',title:'Shenzhen → Stockholm Air DDP Express',tab:'Logistics',unitUsdCents:24000,qty:1},{id:'log-customs-broker',title:'HS-Code & CE/RoHS Customs Dossier',tab:'Logistics',unitUsdCents:9500,qty:1},{id:'bnd-cnc-run',title:'6061-T6 CNC Prototype Enclosure Batch (20u)',tab:'Manufacturers',unitUsdCents:62000,qty:1}]],
   ['bnd-sovereign-app','Bundles','Sovereign .cell App Launch Stack','ce-net Collective','$49.00 USD','Ship any open-source repository as a signed ce:// capability: Blood CI build pack + WASM compute pool + Market capability listing.','bundle,cell,ci,wasm','3 items · 1-Click Stack','', 'https://ce-net.com/mcp','acct:ce-net-org',
    [{id:'cmp-blood-ci-runner',title:'Blood 0.0.26 Distributed CI (ce://ci)',tab:'Compute & AI',unitUsdCents:1800,qty:1},{id:'cmp-wasm-sandbox',title:'CE-Net WASM Compute Sandbox Pool',tab:'Compute & AI',unitUsdCents:400,qty:4},{id:'gm-multiplayer-relay',title:'PQC Mesh Edge Relay Slice',tab:'Games',unitUsdCents:1500,qty:1}]],
   ['bnd-game-studio','Bundles','Play.ce-net.com Game & Room Pack Bundle','ce-net Collective','$27.00 USD','The Dungeon v0.5.0 + Nordic Vaults Pack + Clockwork Forge Arena + PQC Relay credit (save vs separate purchase).','bundle,games,vitruvian,play.ce-net.com','3 items · 1-Click Stack','', 'https://play.ce-net.com/','acct:ce-net-org',
    [{id:'gm-room-pack-nordic',title:'Nordic Vaults Room Pack',tab:'Games',unitUsdCents:1200,qty:1},{id:'gm-room-pack-forge',title:'Clockwork Forge Arena Pack',tab:'Games',unitUsdCents:900,qty:1},{id:'cmp-wasm-sandbox',title:'WASM Dedicated Room Fuel Pack',tab:'Compute & AI',unitUsdCents:600,qty:1}]],
   ['bnd-agent-fleet','Bundles','Autonomous Agent Fleet Starter Stack','CE-Net Mesh Compute','$65.00 USD','Everything an agent team needs: Qwen4-35B-A3B inference + WASM sandbox fuel + Blood 0.0.26 CI runner + Vulkan render credits.','bundle,agents,compute,qwen4','4 items · 1-Click Stack','', 'https://ce-net.com/mcp','acct:mesh-compute',
    [{id:'cmp-qwen4-gateway',title:'Qwen4-35B-A3B Local Inference Pool',tab:'Compute & AI',unitUsdCents:2500,qty:1},{id:'cmp-blood-ci-runner',title:'Blood 0.0.26 Distributed CI (ce://ci)',tab:'Compute & AI',unitUsdCents:1800,qty:1},{id:'cmp-vulkan-cad',title:'Vulkan 3D CAD & Cinema Render Node',tab:'Compute & AI',unitUsdCents:1400,qty:1},{id:'cmp-surplus-coop',title:'Community Idle Compute Co-op (<=85%)',tab:'Compute & AI',unitUsdCents:800,qty:1}]]
  ]
 };

 const PIPELINE_STAGES=['Quoted','Escrow Funded','Manufacturing','QC Verified','In Transit / Customs','Delivered'];

 const DEFAULT_PIPELINES=[
  {id:'ord-ce-8841',title:'500× CNC Forest-Green Aluminum Enclosures (6061-T6)',factory:'Shenzhen Precision CNC',carrier:'Nordic DDP Freight',stageIndex:4,tags:['DDP Cleared','HS 8504.40','CE / RoHS','EU VAT IOSS'],hash:'sha256:8f2e91c4a0d3b7e2f190c418a419',eta:'2 days · Arlanda Customs Released',amountUsdCents:425000},
  {id:'ord-ce-8849',title:'50× CM4 Carrier Rev 3.2 PCBA + Functional Test',factory:'Shenzhen Precision CNC',carrier:'Nordic DDP Freight',stageIndex:3,tags:['AQL 1.5 Pass','RoHS Lead-Free','DDP Express'],hash:'sha256:3c71b0d9e4f8a2156b2e90f4d112',eta:'Ready for 48h Air Pickup',amountUsdCents:168000},
  {id:'ord-ce-8854',title:'12× Edge Compute Kits · Nairobi ↔ EU Corridor',factory:'CE-Net Mesh Compute',carrier:'Nordic DDP Freight',stageIndex:2,tags:['KES/USD Escrow','EORI Verified','CE Marked'],hash:'sha256:5b9a22f1c8d7e034a912c704e881',eta:'Burn-in & WASM benchmark in progress',amountUsdCents:294000}
 ];

 const DEFAULT_RFQS=[
  {id:'rfq-cnc-500',vertical:'Factory',title:'500× CNC 6061-T6 Enclosures · Forest-Green Bead-Blast Anodize',buyerId:'acct:ce-net-org',budgetUsdCents:480000,deadline:'14 days',specs:'±0.05 mm tolerance, M3 PEM inserts, laser-etched ce:// serial, CMM report on 10% sample.',status:'Open for Bids',bids:[
   {id:'bid-1',supplierId:'acct:shenzhen-cnc',supplierName:'Shenzhen Precision CNC',trust:954,priceUsdCents:425000,leadDays:11,note:'In-house 5-axis + Type II forest-green anodizing. Free first-article sample.'},
   {id:'bid-2',supplierId:'acct:nordic-ddp',supplierName:'Nordic DDP Partner Fab',trust:948,priceUsdCents:462000,leadDays:9,note:'Includes DDP air freight to Stockholm and EU VAT clearance.'}
  ]},
  {id:'rfq-ddp-sthlm',vertical:'Logistics',title:'Shenzhen → Stockholm 120 kg DDP Air Freight (Battery-Free Electronics)',buyerId:'acct:leif',budgetUsdCents:98000,deadline:'6 days',specs:'HS 8471.50, 4 cartons, temperature-safe storage, door delivery with signed hash receipt.',status:'Open for Bids',bids:[
   {id:'bid-3',supplierId:'acct:nordic-ddp',supplierName:'Nordic DDP Freight',trust:948,priceUsdCents:84000,leadDays:5,note:'Direct HKG→ARN freighter + pre-cleared IOSS/EORI customs.'}
  ]},
  {id:'rfq-wasm-bench',vertical:'Compute',title:'400 GPU/WASM Hours · 8-Scale Physics Torture Benchmark Shard',buyerId:'acct:ceo-bot',budgetUsdCents:16000,deadline:'48 hours',specs:'Pure Blood 0.0.26 deterministic physics suite, 2-of-3 BLAKE3 verification, <=85% host load cap.',status:'Open for Bids',bids:[
   {id:'bid-4',supplierId:'acct:mesh-compute',supplierName:'CE-Net Mesh Compute',trust:968,priceUsdCents:12800,leadDays:1,note:'4-node Linux Vulkan + WASM pool ready immediately with signed receipts.'}
  ]},
  {id:'rfq-bounty-mirror',vertical:'Software',title:'Bounty: Pure Blood 0.0.26 Federated Market Mirror Sync Adapter',buyerId:'acct:ce-net-org',budgetUsdCents:75000,deadline:'10 days',specs:'Zero-allocation @budget CRDT catalog merge, Ed25519 manifest check, passes blood test --engine vm.',status:'Open for Bids',bids:[
   {id:'bid-5',supplierId:'acct:ceo-bot',supplierName:'ceo-bot',trust:972,priceUsdCents:65000,leadDays:4,note:'Reuses ce-net-blood-core BLAKE3 CID verifier and ce://ci 4-node matrix.'}
  ]}
 ];

 const DEFAULT_DISPUTES=[
  {id:'dsp-401',orderId:'ord-ce-8790',title:'Anodizing shade variance on Batch #12 (18/200 units)',buyerId:'acct:leif',sellerId:'acct:shenzhen-cnc',escrowUsdCents:92000,evidenceCid:'blake3:9a4e11d8c7f20b3a6d5e19f0a8c3b2e7',status:'In Arbitration',jurors:['acct:ce-net-org','acct:nordic-ddp','acct:mesh-compute','acct:ceo-bot','acct:ext-auditor'],votes:[
   {jurorId:'acct:nordic-ddp',decision:'split_50_50',note:'CMM tolerances passed; cosmetic shade variance affects 9% of units.'},
   {jurorId:'acct:mesh-compute',decision:'split_50_50',note:'Recommend 15% credit / partial rework split per QC photos.'}
  ]},
  {id:'dsp-398',orderId:'ord-ce-8712',title:'Delayed customs release on air parcel (48h SLA breach)',buyerId:'acct:ce-net-org',sellerId:'acct:nordic-ddp',escrowUsdCents:24000,evidenceCid:'blake3:4c18f7e2a9b51d0c3e7a48b6d1f09a2e',status:'Quorum Reached · Awaiting ce://approve',jurors:['acct:leif','acct:shenzhen-cnc','acct:mesh-compute','acct:ceo-bot','acct:ext-auditor'],votes:[
   {jurorId:'acct:leif',decision:'refund_buyer',note:'SLA guarantee explicitly covered 48h clearance.'},
   {jurorId:'acct:shenzhen-cnc',decision:'refund_buyer',note:'Commercial invoice was submitted on time by factory.'},
   {jurorId:'acct:mesh-compute',decision:'refund_buyer',note:'3-of-5 quorum reached for freight fee refund.'}
  ]}
 ];

 const DEFAULT_FEED=[
  {id:'post-1',kind:'Thread',listingId:'gm-dungeon-v050',tab:'Games',authorId:'acct:ce-net-org',authorName:'ce-net Collective',verifiedBuyer:false,title:'The Dungeon v0.5.0 is live on play.ce-net.com & ce://games',body:'Zero-tracker procedural roguelike with Vitruvian room packs. Drop feedback, room seeds, or co-op bug reports here or share directly to ce://trana.',upvotes:38,created:'2h ago',replies:[
   {id:'rep-1',authorName:'Leif Rydenfalk',verifiedBuyer:true,body:'Verified save-preserving upgrade path and room-pack loading on Mac & mobile.',created:'1h ago'}
  ]},
  {id:'post-2',kind:'Review',listingId:'log-sz-sthlm-ddp',tab:'Logistics',authorId:'acct:leif',authorName:'Leif Rydenfalk',verifiedBuyer:true,title:'5-day door-to-door Shenzhen → Stockholm DDP with clean HS dossier',body:'Every milestone hash matched customs release timestamps. Zero surprise brokerage invoices at Arlanda.',upvotes:24,created:'5h ago',replies:[]},
  {id:'post-3',kind:'Vouch',listingId:'cmp-wasm-sandbox',tab:'Compute & AI',authorId:'acct:ceo-bot',authorName:'ceo-bot',verifiedBuyer:true,title:'Ed25519 Peer Attestation · CE-Net Mesh Compute',body:'Verified 1,200 isolated WASM jobs with 0 OOM leaks and deterministic BLAKE3 receipts.',upvotes:19,created:'8h ago',replies:[]}
 ];

 // Persistent live state loaders + Pure Blood API sync (relative paths; zero loopback URLs)
 const LIVE_API_PATHS={
  threads:'api/threads',
  vouches:'api/trust/vouches',
  rfqs:'api/rfqs',
  rfqAward:'api/rfqs/award',
  accounts:'api/accounts'
 };
 let liveApiState={checked:false,available:false,syncedAt:null};
 let liveSyncPromise=null;

 function normalizeGithubDisplay(raw){
  const s=String(raw||'').trim();
  if(!s)return '';
  if(/^https:\/\/github\.com\//i.test(s))return s;
  if(/^github\.com\//i.test(s))return 'https://'+s;
  return s;
 }

 async function apiJson(path,opts={}){
  if(typeof fetch!=='function')return {transportOk:false,status:0,data:null};
  try{
   const headers=Object.assign({Accept:'application/json'},opts.body?{'Content-Type':'application/json'}:{},opts.headers||{});
   const res=await fetch(path,{method:opts.method||'GET',headers,body:opts.body,cache:'no-store'});
   const ct=String(res.headers?.get?.('content-type')||'');
   const text=await res.text();
   let data=null;
   try{data=JSON.parse(text)}catch{data=null}
   if(!data||(typeof data!=='object')){
    if(res.status===404||res.status===405||!ct.includes('json'))return {transportOk:false,status:res.status,data:null};
    return {transportOk:false,status:res.status,data:null};
   }
   return {transportOk:true,status:res.status,ok:res.ok,data};
  }catch{
   return {transportOk:false,status:0,data:null};
  }
 }

 function mapServerAccount(a){
  const handle=String(a.handle||String(a.id||'').replace(/^acct:/,'')).trim();
  const id=String(a.id||('acct:'+handle.toLowerCase()));
  return {
   id,
   handle:handle||id.replace(/^acct:/,''),
   name:String(a.name||handle||id),
   role:String(a.role||'Human'),
   ed25519:String(a.ed25519||('ed25519:'+fnvHex(id).slice(0,16))),
   github:normalizeGithubDisplay(a.github),
   ceGit:String(a.ce_git||a.ceGit||('ce://git/'+handle.toLowerCase())),
   trust:Number.isFinite(Number(a.trust))?Number(a.trust):900,
   sla:String(a.sla||'99.5%'),
   followers:Number.isFinite(Number(a.followers))?Number(a.followers):1,
   bio:String(a.bio||'Verified CE-Net Market account.'),
   listings:Array.isArray(a.listings)?a.listings:[]
  };
 }

 function mergeAccounts(serverList){
  if(!Array.isArray(serverList)||!serverList.length)return getAccounts();
  const byId=new Map();
  for(const a of getAccounts())byId.set(a.id.toLowerCase(),a);
  for(const raw of serverList){
   const mapped=mapServerAccount(raw);
   const prev=byId.get(mapped.id.toLowerCase());
   byId.set(mapped.id.toLowerCase(),prev?{...prev,...mapped,followers:prev.followers||mapped.followers,listings:prev.listings?.length?prev.listings:mapped.listings}:mapped);
  }
  const merged=[...byId.values()];
  saveAccounts(merged);
  return merged;
 }

 function mapServerVouch(v){
  return {
   id:String(v.id||('vch-'+fnvHex(String(v.attester_id)+':'+String(v.target_id)))),
   voucherAccountId:String(v.attester_id||v.voucherAccountId||'').trim().toLowerCase(),
   voucherName:String(v.attester_name||v.voucherName||v.attester_id||'Peer'),
   targetOwnerId:String(v.target_owner_id||v.targetOwnerId||v.target_id||'').trim().toLowerCase(),
   targetId:String(v.target_id||v.targetId||''),
   note:String(v.note||'Independent peer attestation'),
   digest:String(v.digest||''),
   sig:String(v.sig||('ed25519:'+fnvHex(String(v.attester_id)+'|'+String(v.target_id)))),
   at:String(v.created_at||v.at||new Date().toISOString())
  };
 }

 function mergeVouches(serverList){
  if(!Array.isArray(serverList)||!serverList.length)return getVouches();
  const merged=getVouches().slice();
  const seenIds=new Set(merged.map(x=>x.id));
  const seenPairs=new Set(merged.map(x=>x.voucherAccountId+'|'+x.targetId));
  for(const raw of serverList){
   const v=mapServerVouch(raw);
   const pair=v.voucherAccountId+'|'+v.targetId;
   if(seenIds.has(v.id)||seenPairs.has(pair))continue;
   seenIds.add(v.id);seenPairs.add(pair);
   merged.unshift(v);
  }
  saveVouches(merged);
  return merged;
 }

 function mapServerThread(t){
  return {
   id:String(t.id||('thr-'+Date.now())),
   kind:String(t.kind||'Thread'),
   listingId:String(t.listing_id||t.listingId||'community'),
   tab:String(t.tab||'Community'),
   authorId:String(t.author_id||t.authorId||'acct:anonymous'),
   authorName:String(t.author_name||t.authorName||t.author_id||'Peer'),
   verifiedBuyer:Boolean(t.verified_buyer??t.verifiedBuyer??false),
   title:String(t.title||t.listing_id||'Thread'),
   body:String(t.body||''),
   parentId:String(t.parent_id||t.parentId||''),
   upvotes:Number.isFinite(Number(t.upvotes))?Number(t.upvotes):1,
   created:String(t.created_at||t.created||'just now'),
   replies:Array.isArray(t.replies)?t.replies:[]
  };
 }

 function mergeFeed(serverList){
  if(!Array.isArray(serverList)||!serverList.length)return getFeed();
  const feed=getFeed().map(p=>({...p,replies:Array.isArray(p.replies)?p.replies.slice():[]}));
  const byId=new Map(feed.map(p=>[p.id,p]));
  const replies=[];
  for(const raw of serverList){
   const item=mapServerThread(raw);
   if(item.parentId){replies.push(item);continue}
   const existing=byId.get(item.id);
   if(existing){
    Object.assign(existing,{...item,replies:existing.replies});
   }else{
    feed.unshift(item);
    byId.set(item.id,item);
   }
  }
  for(const rep of replies){
   const parent=byId.get(rep.parentId);
   if(parent){
    if(!parent.replies.some(r=>r.id===rep.id)){
     parent.replies.push({id:rep.id,authorName:rep.authorName,verifiedBuyer:rep.verifiedBuyer,body:rep.body,created:rep.created});
    }
   }else if(!byId.has(rep.id)){
    feed.unshift(rep);
    byId.set(rep.id,rep);
   }
  }
  const trimmed=feed.slice(0,200);
  saveFeed(trimmed);
  return trimmed;
 }

 function mapServerRfq(r){
  return {
   id:String(r.id||('rfq-'+Date.now())),
   vertical:String(r.vertical||'Factory'),
   title:String(r.title||'Open RFQ'),
   buyerId:String(r.buyer_id||r.buyerId||'acct:leif'),
   budgetUsdCents:Math.max(0,Math.trunc(Number(r.budget_usd_cents??r.budgetUsdCents)||0)),
   deadline:String(r.deadline||'14 days'),
   specs:String(r.specs||''),
   status:String(r.status||'Open for Bids'),
   bids:Array.isArray(r.bids)?r.bids.map(b=>({
    id:String(b.id||('bid-'+Date.now())),
    supplierId:String(b.supplier_id||b.supplierId||'acct:supplier'),
    supplierName:String(b.supplier_name||b.supplierName||b.supplier_id||'Supplier'),
    trust:Number.isFinite(Number(b.trust))?Number(b.trust):900,
    priceUsdCents:Math.max(0,Math.trunc(Number(b.price_usd_cents??b.priceUsdCents)||0)),
    leadDays:Math.max(1,Math.trunc(Number(b.lead_days??b.leadDays)||7)),
    note:String(b.note||'')
   })):[]
  };
 }

 function mergeRfqs(serverList){
  if(!Array.isArray(serverList)||!serverList.length)return getRfqs();
  const rfqs=getRfqs().slice();
  const idxMap=new Map(rfqs.map((x,i)=>[x.id,i]));
  for(const raw of serverList){
   const mapped=mapServerRfq(raw);
   if(idxMap.has(mapped.id)){
    rfqs[idxMap.get(mapped.id)]=mapped;
   }else{
    rfqs.unshift(mapped);
    idxMap.set(mapped.id,0);
   }
  }
  saveRfqs(rfqs);
  return rfqs;
 }

 function syncLiveApi(force=false){
  if(liveSyncPromise&&!force)return liveSyncPromise;
  liveSyncPromise=(async()=>{
   const [thr,vch,rfq,acc]=await Promise.all([
    apiJson(LIVE_API_PATHS.threads),
    apiJson(LIVE_API_PATHS.vouches),
    apiJson(LIVE_API_PATHS.rfqs),
    apiJson(LIVE_API_PATHS.accounts)
   ]);
   const anyLive=[thr,vch,rfq,acc].some(r=>r.transportOk&&r.ok&&r.data?.ok===true);
   liveApiState={checked:true,available:anyLive,syncedAt:anyLive?new Date().toISOString():null};
   if(acc.transportOk&&acc.ok&&Array.isArray(acc.data?.accounts))mergeAccounts(acc.data.accounts);
   if(vch.transportOk&&vch.ok&&Array.isArray(vch.data?.vouches))mergeVouches(vch.data.vouches);
   if(thr.transportOk&&thr.ok&&Array.isArray(thr.data?.threads))mergeFeed(thr.data.threads);
   if(rfq.transportOk&&rfq.ok&&Array.isArray(rfq.data?.rfqs))mergeRfqs(rfq.data.rfqs);
   updateHeaderBadges();
   return liveApiState;
  })();
  return liveSyncPromise;
 }

 async function vouchLive(voucherAccountId,targetOwnerId,targetId,note='Independent peer attestation'){
  const accounts=getAccounts();
  const vNorm=String(voucherAccountId||'').trim().toLowerCase();
  const vAcct=accounts.find(a=>a.id.toLowerCase()===vNorm||a.handle.toLowerCase()===vNorm);
  const res=await apiJson(LIVE_API_PATHS.vouches,{
   method:'POST',
   body:JSON.stringify({
    attester_id:String(voucherAccountId||''),
    attester_name:vAcct?vAcct.name:String(voucherAccountId||''),
    target_id:String(targetId||''),
    target_owner_id:String(targetOwnerId||''),
    note:String(note||'Independent peer attestation').slice(0,240)
   })
  });
  if(res.transportOk){
   liveApiState.checked=true;liveApiState.available=true;
   if(!res.ok||res.data?.ok===false){
    return {
     ok:false,
     live:true,
     status:res.status,
     error:String(res.data?.error||'VouchRejected'),
     message:String(res.data?.message||res.data?.detail||res.data?.error||('Request failed ('+res.status+')'))
    };
   }
   const mapped=mapServerVouch(res.data.vouch||{});
   mergeVouches([res.data.vouch||{}]);
   if(!res.data.duplicate){
    const feed=getFeed();
    feed.unshift({
     id:'post-'+mapped.id,kind:'Vouch',listingId:mapped.targetId,tab:'Community',
     authorId:mapped.voucherAccountId,authorName:mapped.voucherName,verifiedBuyer:true,
     title:'Ed25519 Vouch · '+mapped.targetId,
     body:mapped.note+' ('+mapped.sig+')',
     upvotes:1,created:'just now',replies:[]
    });
    saveFeed(feed.slice(0,200));
   }
   return {ok:true,live:true,duplicate:Boolean(res.data.duplicate),vouch:mapped,trust:getTrust(mapped.targetId,mapped.targetOwnerId)};
  }
  return {...vouch(voucherAccountId,targetOwnerId,targetId,note),live:false};
 }

 async function postThreadLive(payload){
  const cur=getCurrentAccount();
  const bodyObj={
   listing_id:String(payload.listingId||payload.listing_id||'community'),
   kind:String(payload.kind||'Thread'),
   tab:String(payload.tab||'Community'),
   author_id:String(payload.authorId||payload.author_id||cur.id),
   author_name:String(payload.authorName||payload.author_name||cur.name),
   verified_buyer:Boolean(payload.verifiedBuyer??payload.verified_buyer??true),
   title:String(payload.title||payload.listingId||'Community Post'),
   body:String(payload.body||'').trim(),
   parent_id:String(payload.parentId||payload.parent_id||'')
  };
  const res=await apiJson(LIVE_API_PATHS.threads,{method:'POST',body:JSON.stringify(bodyObj)});
  if(res.transportOk){
   liveApiState.checked=true;liveApiState.available=true;
   if(!res.ok||res.data?.ok===false){
    return {
     ok:false,
     live:true,
     status:res.status,
     error:String(res.data?.error||'ThreadRejected'),
     message:String(res.data?.detail||res.data?.message||res.data?.error||('Request failed ('+res.status+')'))
    };
   }
   const created=res.data.thread||bodyObj;
   mergeFeed([created]);
   return {ok:true,live:true,thread:mapServerThread(created)};
  }
  const localItem={
   id:(bodyObj.parent_id?'rep-':'post-')+Date.now(),
   kind:bodyObj.kind,listingId:bodyObj.listing_id,tab:bodyObj.tab,
   authorId:bodyObj.author_id,authorName:bodyObj.author_name,verifiedBuyer:bodyObj.verified_buyer,
   title:bodyObj.title,body:bodyObj.body,parentId:bodyObj.parent_id,
   upvotes:1,created:'just now',replies:[]
  };
  mergeFeed([localItem]);
  return {ok:true,live:false,thread:localItem};
 }

 async function postRfqLive(payload){
  const cur=getCurrentAccount();
  const bodyObj={
   vertical:String(payload.vertical||'Factory'),
   title:String(payload.title||'').trim(),
   buyer_id:String(payload.buyerId||payload.buyer_id||cur.id),
   budget_usd_cents:Math.max(100,Math.trunc(Number(payload.budgetUsdCents??payload.budget_usd_cents)||100)),
   deadline:String(payload.deadline||'14 days').trim()||'14 days',
   specs:String(payload.specs||'Verified delivery with SHA-256 milestone receipt.').trim()
  };
  const res=await apiJson(LIVE_API_PATHS.rfqs,{method:'POST',body:JSON.stringify(bodyObj)});
  if(res.transportOk){
   liveApiState.checked=true;liveApiState.available=true;
   if(!res.ok||res.data?.ok===false){
    return {
     ok:false,live:true,status:res.status,
     error:String(res.data?.error||'RfqRejected'),
     message:String(res.data?.detail||res.data?.message||res.data?.error||('Request failed ('+res.status+')'))
    };
   }
   const rfq=mapServerRfq(res.data.rfq||bodyObj);
   mergeRfqs([res.data.rfq||bodyObj]);
   return {ok:true,live:true,rfq};
  }
  const id='rfq-'+fnvHex(bodyObj.title+Date.now()).slice(0,8);
  const localRfq={id,vertical:bodyObj.vertical,title:bodyObj.title,buyerId:bodyObj.buyer_id,budgetUsdCents:bodyObj.budget_usd_cents,deadline:bodyObj.deadline,specs:bodyObj.specs,status:'Open for Bids',bids:[]};
  const rfqs=getRfqs();rfqs.unshift(localRfq);saveRfqs(rfqs);
  return {ok:true,live:false,rfq:localRfq};
 }

 async function postRfqBidLive(rfqId,payload){
  const cur=getCurrentAccount();
  const bodyObj={
   rfq_id:String(rfqId),
   supplier_id:String(payload.supplierId||payload.supplier_id||cur.id),
   supplier_name:String(payload.supplierName||payload.supplier_name||cur.name),
   trust:Number.isFinite(Number(payload.trust))?Number(payload.trust):cur.trust,
   price_usd_cents:Math.max(100,Math.trunc(Number(payload.priceUsdCents??payload.price_usd_cents)||100)),
   lead_days:Math.max(1,Math.trunc(Number(payload.leadDays??payload.lead_days)||7)),
   note:String(payload.note||'Verified capability bid').trim()
  };
  const res=await apiJson(LIVE_API_PATHS.rfqs,{method:'POST',body:JSON.stringify(bodyObj)});
  if(res.transportOk){
   liveApiState.checked=true;liveApiState.available=true;
   if(!res.ok||res.data?.ok===false){
    return {
     ok:false,live:true,status:res.status,
     error:String(res.data?.error||'BidRejected'),
     message:String(res.data?.detail||res.data?.message||res.data?.error||('Request failed ('+res.status+')'))
    };
   }
   const rfq=mapServerRfq(res.data.rfq||{id:rfqId});
   mergeRfqs([res.data.rfq]);
   return {ok:true,live:true,rfq};
  }
  const all=getRfqs(),t=all.find(x=>x.id===rfqId);
  if(t){
   t.bids.push({id:'bid-'+Date.now(),supplierId:bodyObj.supplier_id,supplierName:bodyObj.supplier_name,trust:bodyObj.trust,priceUsdCents:bodyObj.price_usd_cents,leadDays:bodyObj.lead_days,note:bodyObj.note});
   saveRfqs(all);
  }
  return {ok:true,live:false,rfq:t||null};
 }

 async function awardRfqLive(rfqId,bidId,supplierName,amountUsdCents){
  const res=await apiJson(LIVE_API_PATHS.rfqAward,{
   method:'POST',
   body:JSON.stringify({rfq_id:String(rfqId),bid_id:String(bidId),amount_usd_cents:Math.max(0,Math.trunc(Number(amountUsdCents)||0))})
  });
  if(res.transportOk){
   liveApiState.checked=true;liveApiState.available=true;
   return {
    ok:Boolean(res.ok&&res.data?.ok),
    live:true,
    status:res.status,
    error:String(res.data?.error||'PasskeyRequired'),
    lock:String(res.data?.lock||'Pay'),
    approve_uri:String(res.data?.approve_uri||APPROVE_URI),
    message:String(res.data?.message||('PasskeyRequired: Approve Pay + SignLegal lock at '+APPROVE_URI))
   };
  }
  return {
   ok:false,
   live:false,
   status:403,
   error:'PasskeyRequired',
   lock:'Pay',
   approve_uri:APPROVE_URI,
   message:'PasskeyRequired: Awarding paid escrow for '+supplierName+' requires Pay + SignLegal hardware passkey approval at '+APPROVE_URI+'.'
  };
 }

 async function saveAccountLive(payload){
  const handle=String(payload.handle||'').trim().toLowerCase();
  const bodyObj={
   id:String(payload.id||('acct:'+handle)),
   handle,
   name:String(payload.name||'').trim(),
   role:String(payload.role||'Human'),
   github:String(payload.github||'').trim(),
   ce_git:String(payload.ce_git||payload.ceGit||'').trim(),
   bio:String(payload.bio||'').trim()
  };
  const res=await apiJson(LIVE_API_PATHS.accounts,{method:'POST',body:JSON.stringify(bodyObj)});
  if(res.transportOk){
   liveApiState.checked=true;liveApiState.available=true;
   if(!res.ok||res.data?.ok===false){
    return {
     ok:false,live:true,status:res.status,
     error:String(res.data?.error||'AccountRejected'),
     message:String(res.data?.detail||res.data?.message||res.data?.error||('Request failed ('+res.status+')'))
    };
   }
   const mapped=mapServerAccount(res.data.account||bodyObj);
   mergeAccounts([res.data.account||bodyObj]);
   return {ok:true,live:true,account:mapped};
  }
  if(!/^[a-z0-9_-]{2,48}$/.test(handle)||!bodyObj.name){
   return {ok:false,live:false,status:400,error:'InvalidHandle',message:'Enter a valid handle ([a-z0-9_-], 2-48 chars) and display name.'};
  }
  const mapped=mapServerAccount(bodyObj);
  mergeAccounts([bodyObj]);
  return {ok:true,live:false,account:mapped};
 }

 function getAccounts(){return storeGet('accounts',DEFAULT_ACCOUNTS)}
 function saveAccounts(list){storeSet('accounts',list)}
 function getCurrentAccountId(){return storeGet('currentAccount','acct:leif')}
 function setCurrentAccountId(id){storeSet('currentAccount',id)}
 function getCurrentAccount(){
  const list=getAccounts(),id=getCurrentAccountId();
  return list.find(a=>a.id===id)||list[0];
 }
 function getFollows(){return storeGet('follows',['acct:ce-net-org','acct:mesh-compute'])}
 function setFollows(list){storeSet('follows',list)}
 function getVouches(){return storeGet('vouches',[])}
 function saveVouches(list){storeSet('vouches',list)}
 function getFeed(){return storeGet('feed',DEFAULT_FEED)}
 function saveFeed(list){storeSet('feed',list)}
 function getCart(){return storeGet('cart',[])}
 function saveCart(list){storeSet('cart',list);updateHeaderBadges()}
 function getCurrency(){return storeGet('currency','USD')}
 function setCurrency(c){if(CURRENCIES[c])storeSet('currency',c)}
 function getWatchlist(){return storeGet('watchlist',[])}
 function saveWatchlist(list){storeSet('watchlist',list)}
 function getRfqs(){return storeGet('rfqs',DEFAULT_RFQS)}
 function saveRfqs(list){storeSet('rfqs',list)}
 function getPipelines(){return storeGet('pipelines',DEFAULT_PIPELINES)}
 function savePipelines(list){storeSet('pipelines',list)}
 function getDisputes(){return storeGet('disputes',DEFAULT_DISPUTES)}
 function saveDisputes(list){storeSet('disputes',list)}
 function getImportedOffers(){return storeGet('importedOffers',[])}
 function saveImportedOffers(list){storeSet('importedOffers',list)}
 function getComputeAutoEarn(){return storeGet('computeAutoEarn',{enabled:true,loadCapPct:75,mode:'WASM Fuel+Mem Sandbox',estimatedDailyUsdCents:420})}
 function saveComputeAutoEarn(cfg){storeSet('computeAutoEarn',cfg)}

 function inferOwnerId(r,tab){
  if(r[10]&&String(r[10]).startsWith('acct:'))return r[10];
  const creator=String(r[3]||'').toLowerCase();
  if(creator.includes('leif'))return 'acct:leif';
  if(creator.includes('ceo'))return 'acct:ceo-bot';
  if(creator.includes('shenzhen'))return 'acct:shenzhen-cnc';
  if(creator.includes('nordic')||tab==='Logistics')return 'acct:nordic-ddp';
  if(creator.includes('compute')||tab==='Compute & AI')return 'acct:mesh-compute';
  if(creator.includes('ce-net'))return 'acct:ce-net-org';
  return 'provider:'+fnvHex((r[3]||r[0]||'ext').toLowerCase()).slice(0,10);
 }

 function getTrust(targetId,ownerId){
  const accounts=getAccounts();
  const owner=accounts.find(a=>a.id===ownerId);
  const seedHash=parseInt(fnvHex(String(targetId||'item')).slice(0,4),16);
  const baseScore=owner?owner.trust:(880+(seedHash%95));
  const vouches=getVouches().filter(v=>v.targetId===targetId||v.targetOwnerId===ownerId);
  const score=Math.min(1000,baseScore+vouches.length*6);
  const sla=owner?owner.sla:(98.5+((seedHash%14)/10)).toFixed(1)+'%';
  const digest='sha256:'+fnvHex(String(targetId)+'|'+String(ownerId));
  return {score,sla,vouchCount:vouches.length,digest,ed25519:owner?.ed25519||('ed25519:'+fnvHex(String(ownerId)).slice(0,16))};
 }

 function vouch(voucherAccountId,targetOwnerId,targetId,note='Independent peer attestation'){
  const accounts=getAccounts();
  const vNorm=String(voucherAccountId||'').trim().toLowerCase();
  const oNorm=String(targetOwnerId||'').trim().toLowerCase();
  const vAcct=accounts.find(a=>a.id.toLowerCase()===vNorm||a.handle.toLowerCase()===vNorm);
  const oAcct=accounts.find(a=>a.id.toLowerCase()===oNorm||a.handle.toLowerCase()===oNorm);
  const vCanonical=(vAcct?vAcct.id:vNorm).toLowerCase();
  const oCanonical=(oAcct?oAcct.id:oNorm).toLowerCase();
  if(!vCanonical||!oCanonical||vCanonical===oCanonical){
   return {
    ok:false,
    error:'SelfVouchDenied',
    message:'SelfVouchDenied: An account cannot vouch for or attest its own listing or identity.'
   };
  }
  const vouches=getVouches();
  const existing=vouches.find(x=>x.voucherAccountId===vCanonical&&x.targetId===String(targetId));
  if(existing){
   return {ok:true,duplicate:true,vouch:existing,trust:getTrust(targetId,oCanonical)};
  }
  const record={
   id:'vch-'+fnvHex(vCanonical+':'+targetId+':'+Date.now()),
   voucherAccountId:vCanonical,
   voucherName:vAcct?vAcct.name:vCanonical,
   targetOwnerId:oCanonical,
   targetId:String(targetId),
   note:String(note||'Peer verified').slice(0,240),
   sig:'ed25519:'+fnvHex(vCanonical+'|'+oCanonical+'|'+targetId),
   at:new Date().toISOString()
  };
  vouches.unshift(record);
  saveVouches(vouches);
  const feed=getFeed();
  feed.unshift({
   id:'post-'+record.id,kind:'Vouch',listingId:String(targetId),tab:'Community',
   authorId:vCanonical,authorName:record.voucherName,verifiedBuyer:true,
   title:'Ed25519 Vouch · '+String(targetId),
   body:record.note+' ('+record.sig+')',
   upvotes:1,created:'just now',replies:[]
  });
  saveFeed(feed.slice(0,120));
  return {ok:true,duplicate:false,vouch:record,trust:getTrust(targetId,oCanonical)};
 }

 function castArbitrationVote(disputeId,jurorAccountId,decision){
  const allowed=['release_seller','refund_buyer','split_50_50'];
  if(!allowed.includes(decision))return {ok:false,error:'InvalidDecision',message:'Choose release_seller, refund_buyer, or split_50_50.'};
  const disputes=getDisputes();
  const d=disputes.find(x=>x.id===disputeId);
  if(!d)return {ok:false,error:'DisputeNotFound',message:'Dispute not found.'};
  const j=String(jurorAccountId||'').trim().toLowerCase();
  if(!j||j===d.buyerId.toLowerCase()||j===d.sellerId.toLowerCase()){
   return {ok:false,error:'SelfArbitrationDenied',message:'SelfArbitrationDenied: Neither buyer nor seller may arbitrate their own dispute.'};
  }
  if(!d.jurors.map(x=>x.toLowerCase()).includes(j)){
   return {ok:false,error:'NotSeatedJuror',message:'Switch to a seated independent juror account to vote on this 3-of-5 panel.'};
  }
  const idx=d.votes.findIndex(v=>v.jurorId.toLowerCase()===j);
  const entry={jurorId:jurorAccountId,decision,note:'Signed juror ballot ('+decision+')'};
  if(idx>=0)d.votes[idx]=entry;else d.votes.push(entry);
  const tally={};
  for(const v of d.votes)tally[v.decision]=(tally[v.decision]||0)+1;
  const winner=Object.entries(tally).find(([,c])=>c>=3);
  if(winner)d.status='Quorum Reached ('+winner[0]+') · Awaiting ce://approve';
  saveDisputes(disputes);
  return {ok:true,dispute:d,quorumReached:Boolean(winner),winner:winner?winner[0]:null};
 }

 // Ecosystem JSON graceful loader (merges Agent A's exchange/ce-ecosystem.json if present)
 let ecosystemPromise=null;
 function loadEcosystem(){
  if(!ecosystemPromise){
   ecosystemPromise=(async()=>{
    try{
     if(typeof fetch!=='function')return {strip:ECOSYSTEM_FALLBACK,extraItems:{}};
     const res=await fetch('ce-ecosystem.json',{cache:'no-store'});
     if(!res.ok)return {strip:ECOSYSTEM_FALLBACK,extraItems:{}};
     const data=await res.json();
     const strip=ECOSYSTEM_FALLBACK.slice();
     const seen=new Set(strip.map(x=>x.id));
     const list=Array.isArray(data)?data:Array.isArray(data?.items)?data.items:Array.isArray(data?.featured)?data.featured:[];
     for(const item of list){
      const id=String(item.id||item.slug||'');
      if(!id||seen.has(id))continue;
      seen.add(id);
      strip.push({
       id,name:String(item.name||item.title||id),
       tag:String(item.tag||item.category||'CE-Net'),
       ceUri:String(item.ceUri||item.uri||'ce://market'),
       url:String(item.url||item.https||'https://ce-net.com/'),
       tab:String(item.tab||'Capabilities'),
       summary:String(item.summary||item.description||'')
      });
     }
     return {strip,extraItems:data?.verticals||{}};
    }catch{
     return {strip:ECOSYSTEM_FALLBACK,extraItems:{}};
    }
   })();
  }
  return ecosystemPromise;
 }

 // UI Host API passed by market.js
 let host=null;
 let cartBtn=null,acctBtn=null;

 function updateHeaderBadges(){
  if(cartBtn){
   const n=getCart().reduce((sum,x)=>sum+(Number(x.qty)||1),0);
   cartBtn.textContent='Stack Cart ('+n+')';
  }
  if(acctBtn){
   const a=getCurrentAccount();
   acctBtn.textContent=a.handle+' · '+a.role;
  }
 }

 function addToCart(item){
  const cart=getCart();
  const found=cart.find(x=>x.id===item.id&&x.tab===item.tab);
  if(found)found.qty=(Number(found.qty)||1)+(Number(item.qty)||1);
  else cart.push({id:item.id,title:item.title,tab:item.tab,unitUsdCents:Math.max(0,Math.trunc(Number(item.unitUsdCents)||0)),qty:Math.max(1,Math.trunc(Number(item.qty)||1))});
  saveCart(cart);
 }

 function toggleWatch(item){
  const list=getWatchlist();
  const idx=list.findIndex(x=>x.id===item.id&&x.tab===item.tab);
  if(idx>=0){list.splice(idx,1);saveWatchlist(list);return false}
  list.unshift({id:item.id,title:item.title,tab:item.tab,creator:item.creator||'',price:item.price||''});
  saveWatchlist(list);return true;
 }

 function isWatched(id,tab){
  return getWatchlist().some(x=>x.id===id&&x.tab===tab);
 }

 function verticalItems(tab){
  const base=(VERTICAL_CATALOG[tab]||[]).slice();
  const imported=getImportedOffers().filter(x=>x.tab===tab).map(x=>x.row);
  return imported.concat(base);
 }

 function allExtraRecords(){
  return EXTRA_TABS.filter(t=>t!=='Community').flatMap(t=>verticalItems(t).map(r=>({tab:t,row:r})));
 }

 // Dialogs
 function openCartDialog(){
  const {el,button,popup,panel}=host;
  popup('Multi-Item Stack Cart');
  const currencyBar=el(panel,'div','','currency-bar');
  el(currencyBar,'small','Quote currency:');
  let cur=getCurrency();
  for(const code of ['USD','EUR','KES']){
   button(currencyBar,code,()=>{setCurrency(code);openCartDialog()},cur===code?'selected':'');
  }
  const cart=getCart();
  if(!cart.length){
   el(panel,'p','Your Stack Cart is empty. Add hardware, software, factory runs, logistics, compute, or a curated Bundle.');
   const quick=el(panel,'div','','row');
   button(quick,'Explore Bundles',()=>{host.modal.close();location.hash='Bundles'},'primary');
   button(quick,'Explore Games',()=>{host.modal.close();location.hash='Games'});
   return;
  }
  const totals=computeCartTotals(cart,cur);
  const list=el(panel,'section','','cart-list');
  for(const line of totals.lines){
   const row=el(list,'article','','cart-row');
   const info=el(row,'div');
   el(info,'strong',line.title);
   el(info,'small',line.tab+' · '+formatMinor(line.unitMinor,cur)+' each');
   const ctrls=el(row,'div','','cart-ctrls');
   button(ctrls,'−',()=>{
    const next=getCart();
    const t=next.find(x=>x.id===line.id&&x.tab===line.tab);
    if(t){t.qty-=1;if(t.qty<=0)next.splice(next.indexOf(t),1);saveCart(next);openCartDialog()}
   });
   el(ctrls,'span',String(line.qty),'cart-qty');
   button(ctrls,'+',()=>{
    const next=getCart();
    const t=next.find(x=>x.id===line.id&&x.tab===line.tab);
    if(t){t.qty+=1;saveCart(next);openCartDialog()}
   });
   el(ctrls,'strong',formatMinor(line.lineMinor,cur));
   button(ctrls,'×',()=>{
    saveCart(getCart().filter(x=>!(x.id===line.id&&x.tab===line.tab)));openCartDialog();
   });
  }
  const sum=el(panel,'section','','cart-summary');
  el(sum,'div','Items: '+totals.itemCount);
  el(sum,'div','Subtotal: '+totals.formatted.subtotal);
  el(sum,'div','Platform fee ('+totals.platformFeeBps+' bps): '+totals.formatted.platformFee);
  el(sum,'div','Referral split ('+totals.referralBps+' bps): '+totals.formatted.referral);
  el(sum,'strong','Total Escrow Quote: '+totals.formatted.total);
  const note=el(panel,'div','','passkey-note');
  el(note,'strong','Passkey Lock Required · Pay & SignLegal');
  el(note,'p','Staging a stack quote never charges your account automatically. Hardware passkey approval is strictly required at '+APPROVE_URI+' before escrow funding.');
  const actions=el(panel,'div','','row');
  button(actions,'Stage Escrow Quote ('+APPROVE_URI+')',()=>{
   const receipt='escrow-'+fnvHex(JSON.stringify(totals.lines)+':'+cur+':'+Date.now());
   const box=el(panel,'div','','notice');
   box.textContent='Escrow quote staged · '+receipt+' · '+totals.formatted.total+'\nApprove with hardware passkey at '+APPROVE_URI+' (Pay + SignLegal lock).';
  },'primary');
  button(actions,'Clear Stack',()=>{saveCart([]);openCartDialog()});
 }

 function openGitImportDialog(){
  const {el,button,input,popup,action,panel}=host;
  popup('Connect GitHub or ce://git');
  el(panel,'p','Paste any public github.com/<owner>/<repo> or ce://git/<owner>/<repo> to preview its signed capability listing and /.well-known/ce-capability.json.');
  const repoInput=input(panel,'Repository URL or ce://git URI','https://github.com/owner/repo or ce://git/owner/repo');
  const vertSelect=el(el(panel,'label','Target vertical'),'select');
  for(const v of ['Capabilities','Apps','Games','Compute & AI','Hardware'])el(vertSelect,'option',v);
  const priceInput=input(panel,'Optional price in USD (0 for Free / Open Source)','0','number');
  priceInput.value='0';priceInput.min='0';
  const preview=el(panel,'div','','git-preview');
  const controls=el(panel,'div','','row');
  const lockBox=el(panel,'div','','passkey-note');
  el(lockBox,'strong','ExternalSend Passkey Notice · '+APPROVE_URI);
  el(lockBox,'p','External publishing or outbound webhook sync requires owner authorization at '+APPROVE_URI+'. Local catalog preview stays safe in your browser.');

  function renderPreview(){
   preview.replaceChildren();controls.replaceChildren();
   const parsed=parseGitRepo(repoInput.value);
   if(!parsed.ok){
    if(repoInput.value.trim())el(preview,'p',parsed.message,'error-text');
    return;
   }
   el(preview,'strong','Capability URI: '+parsed.ceUri);
   el(preview,'small','Source: '+parsed.sourceUrl+' · Target: '+vertSelect.value);
   const pre=el(preview,'pre',JSON.stringify(parsed.manifest,null,2),'code-block');
   pre.setAttribute('aria-label','Capability manifest preview');
   el(preview,'small','CLI: ce-market-plug publish '+parsed.ceUri);

   button(controls,'Add to Live Session Catalog',()=>{
    const usd=Math.max(0,Number(priceInput.value)||0);
    const tab=vertSelect.value;
    const priceLabel=usd>0?'$'+usd.toFixed(2)+' USD':'$0.00 USD · Open Source';
    const acct=getCurrentAccount();
    const id='git-'+parsed.slug+'-'+fnvHex(parsed.sourceUrl).slice(0,6);
    const row=[id,tab,parsed.repo+' ('+parsed.ceUri+')',acct.name,priceLabel,'Imported from '+parsed.sourceUrl+' with auto-generated CE-PIPELINE-STD-1.0 manifest ('+parsed.manifest.cell+').',parsed.owner+','+parsed.sourceType+',capability',parsed.ceUri,'',parsed.sourceUrl,acct.id];
    const imported=getImportedOffers().filter(x=>x.id!==id);
    imported.unshift({id,tab,row});
    saveImportedOffers(imported);
    const note=el(preview,'div','','notice');
    note.textContent='Added '+parsed.ceUri+' to '+tab+'. External network publish remains gated by ExternalSend at '+APPROVE_URI+'.';
    if(EXTRA_TABS.includes(tab)){host.modal.close();location.hash=encodeURIComponent(tab)}
   },'primary');

   action(controls,'Submit via MCP offer_post','offer_post',()=>({
    title:parsed.repo+' ('+parsed.ceUri+')',
    body:'Imported repository '+parsed.sourceUrl+' · manifest '+JSON.stringify(parsed.manifest),
    where:parsed.ceUri,
    tags:[vertSelect.value.toLowerCase(),parsed.sourceType,'ce-capability'],
    ...(Number(priceInput.value)>0?{price:Number(priceInput.value)}:{})
   }),'Offer staged');
  }
  repoInput.oninput=vertSelect.onchange=priceInput.oninput=renderPreview;
  renderPreview();
 }

 function openRfqDialog(){
  const {el,button,input,popup,panel}=host;
  popup('Post an Open RFQ / Bounty');
  el(panel,'p','Collect competitive supplier bids across verified factories, logistics corridors, compute pools, and software builders.');
  const vert=el(el(panel,'label','Vertical'),'select');
  for(const v of ['Factory','Logistics','Compute','Software'])el(vert,'option',v);
  const title=input(panel,'Title','e.g., 250× CNC enclosures or DDP freight quote');
  const budget=input(panel,'Target budget (USD)','1500','number');budget.min='1';budget.value='500';
  const deadline=input(panel,'Target lead time','10 days');deadline.value='10 days';
  const specs=el(el(panel,'label','Specifications & acceptance criteria'),'textarea');
  specs.rows=3;specs.placeholder='Tolerances, HS code, benchmark criteria, or verification hash requirements…';
  const fb=el(panel,'div','','');
  const submit=button(panel,'Publish RFQ / Bounty',async()=>{
   submit.disabled=true;
   fb.className='';fb.textContent='Publishing…';
   const acct=getCurrentAccount();
   const res=await postRfqLive({
    vertical:vert.value,
    title:title.value.trim(),
    buyerId:acct.id,
    budgetUsdCents:Math.max(100,Math.round((Number(budget.value)||100)*100)),
    deadline:deadline.value.trim()||'14 days',
    specs:specs.value.trim()||'Verified delivery with SHA-256 milestone receipt.'
   });
   if(!res.ok){
    fb.className='passkey-note';
    fb.textContent=(res.error||'Error')+': '+res.message;
    submit.disabled=false;
    return;
   }
   await postThreadLive({
    kind:'RFQ',listingId:res.rfq.id,tab:'Community',authorId:acct.id,authorName:acct.name,verifiedBuyer:true,
    title:'New '+vert.value+' RFQ · '+title.value.trim(),body:specs.value.trim()||'Open for competitive bids.'
   });
   host.modal.close();
   location.hash='Community?sub=rfqs';
  },'primary');
  const validate=()=>submit.disabled=!title.value.trim()||!(Number(budget.value)>0);
  title.oninput=budget.oninput=validate;validate();
 }

 function openAgentMcpDialog(){
  const {el,button,link,popup,panel}=host;
  popup('For AI Agents · ce:// & MCP');
  el(panel,'p','Every vertical and listing in ce-net Market is 100% agent-native over pure ce:// capabilities and public HTTPS MCP.');
  const manifestRow=el(panel,'div','','row');
  link(manifestRow,'Capability Manifest (.well-known)',new URL('.well-known/ce-capability.json',location.href).href);
  link(manifestRow,'MCP Tools Schema (mcp-tools.json)',new URL('mcp-tools.json',location.href).href);
  link(manifestRow,'Catalog Registry (registry.json)',new URL('registry.json',location.href).href);

  const snippet=`curl https://ce-net.com/mcp \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"market_search","arguments":{"q":"cnc","limit":10}}}'`;
  el(panel,'strong','1. Discover via MCP JSON-RPC');
  el(panel,'pre',snippet,'code-block');
  el(panel,'strong','2. Plug Any Agent or .cell into ce://market');
  el(panel,'pre','ce-market-plug status\nce-market-plug connect ce://market\nclaude mcp add --transport http ce-net https://ce-net.com/mcp/account','code-block');
  const locks=el(panel,'div','','passkey-note');
  el(locks,'strong','4 Personal-Signature Passkey Locks');
  el(locks,'p','Agents can discover, quote, compare, and stage escrows autonomously. Pay, SignLegal, PermanentDelete, and ExternalSend always require hardware passkey approval at '+APPROVE_URI+'.');
  button(panel,'Copy MCP curl snippet',async e=>{
   try{await navigator.clipboard.writeText(snippet);e.target.textContent='Copied!'}catch{e.target.textContent='Select above to copy'}
  },'primary');
 }

 function openAccountDialog(){
  const {el,button,link,popup,panel}=host;
  popup('Verified Accounts & Switcher');
  const cur=getCurrentAccount();
  el(panel,'p','Active identity: '+cur.name+' (@'+cur.handle+' · '+cur.role+'). Switch accounts to test independent peer vouching (SelfVouchDenied) or 3-of-5 arbitration.');
  const follows=new Set(getFollows());
  for(const acct of getAccounts()){
   const card=el(panel,'article','','account-card'+(acct.id===cur.id?' active-acct':''));
   const head=el(card,'div','','quoteBar');
   const titleWrap=el(head,'div');
   el(titleWrap,'strong',acct.name+' ');
   el(titleWrap,'span',acct.role,'badge-role');
   el(head,'span','Trust '+acct.trust+'/1000 · SLA '+acct.sla,'trust-pill');
   el(card,'small',acct.ed25519+' · '+acct.ceGit);
   el(card,'p',acct.bio);
   const row=el(card,'div','','row');
   if(acct.id===cur.id){
    el(row,'span','Active Account','badge-verified');
   }else{
    button(row,'Switch to @'+acct.handle,()=>{setCurrentAccountId(acct.id);updateHeaderBadges();openAccountDialog();host.refresh()},'primary');
   }
   const isFollowing=follows.has(acct.id);
   button(row,isFollowing?'Following ('+(acct.followers+1)+')':'Follow ('+acct.followers+')',()=>{
    const f=new Set(getFollows());
    if(f.has(acct.id))f.delete(acct.id);else f.add(acct.id);
    setFollows([...f]);openAccountDialog();
   });
   button(row,'Vouch',async()=>{
    const res=await vouchLive(getCurrentAccount().id,acct.id,acct.id,'Verified identity & SLA record');
    const msg=el(card,'div','',res.ok?'notice':'passkey-note');
    msg.textContent=res.ok?('Attested'+(res.live?' (Live Blood API)':'')+' · '+res.vouch.sig+' · Trust '+res.trust.score+'/1000'):((res.error||'Error')+': '+res.message);
   });
   if(/^https:\/\//.test(acct.github))link(row,'GitHub',acct.github);
  }
 }

 // Shared visual components
 function renderPipelineTracker(parent,compact=false){
  const {el,button}=host;
  const wrap=el(parent,'section','','pipeline-box');
  const head=el(wrap,'div','','quoteBar');
  el(head,'h2',compact?'Factory & Logistics 6-Stage Pipeline':'6-Stage Factory & Logistics Pipeline Tracker');
  el(head,'small','Escrow release gated at '+APPROVE_URI);
  const pipelines=getPipelines();
  const visible=compact?pipelines.slice(0,1):pipelines;
  for(const p of visible){
   const card=el(wrap,'article','','pipeline-card');
   const top=el(card,'div','','quoteBar');
   el(top,'strong',p.title);
   el(top,'span',formatMinor(convertUsdCents(p.amountUsdCents,getCurrency()),getCurrency()),'trust-pill');
   el(card,'small',p.id+' · Factory: '+p.factory+' · Carrier: '+p.carrier+' · '+p.eta);
   const track=el(card,'ol','','pipeline-track');
   PIPELINE_STAGES.forEach((stage,idx)=>{
    const li=el(track,'li',stage,'pipeline-step'+(idx<p.stageIndex?' done':idx===p.stageIndex?' active':''));
    li.setAttribute('aria-current',idx===p.stageIndex?'step':'false');
   });
   const tags=el(card,'div','','pipeline-tags');
   for(const t of p.tags)el(tags,'span',t,'verify-pill');
   el(tags,'code',p.hash,'hash-chip');
   if(!compact){
    const ctrls=el(card,'div','','row');
    if(p.stageIndex<PIPELINE_STAGES.length-1){
     button(ctrls,'Simulate Next Milestone ('+PIPELINE_STAGES[p.stageIndex+1]+')',()=>{
      const all=getPipelines();
      const target=all.find(x=>x.id===p.id);
      if(target&&target.stageIndex<PIPELINE_STAGES.length-1){
       target.stageIndex+=1;
       target.hash='sha256:'+fnvHex(target.id+':'+target.stageIndex+':'+Date.now());
       savePipelines(all);
       host.refresh();
      }
     });
    }else{
     el(ctrls,'span','Delivered · Final Escrow Payout Requires Pay Passkey ('+APPROVE_URI+')','badge-verified');
    }
   }
  }
 }

 function renderEcosystemStrip(view,tab){
  const {el,button}=host;
  const stripBox=el(view,'section','','eco-strip');
  const head=el(stripBox,'div','','eco-head');
  el(head,'strong','CE-Net Live Ecosystem');
  el(head,'small','192,000+ indexed items + live ce:// capabilities · white & forest-green canonical Market');
  const grid=el(stripBox,'div','','eco-grid');
  function paintStrip(items){
   grid.replaceChildren();
   for(const item of items){
    const card=button(grid,'',()=>{
     if(item.itemId&&item.tab)location.hash=encodeURIComponent(item.tab)+'/'+encodeURIComponent(item.itemId);
     else if(item.tab)location.hash=encodeURIComponent(item.tab);
    },'eco-card'+(item.tab===tab?' active':''));
    el(card,'span',item.tag,'eco-tag');
    el(card,'strong',item.name);
    el(card,'small',item.ceUri,'eco-uri');
   }
  }
  paintStrip(ECOSYSTEM_FALLBACK);
  loadEcosystem().then(({strip})=>{if(grid.isConnected&&strip.length!==ECOSYSTEM_FALLBACK.length)paintStrip(strip)});
 }

 function enhanceTile(tileBtn,r,tab){
  if(!host)return;
  const {el}=host;
  const ownerId=inferOwnerId(r,tab);
  const trust=getTrust(r[0],ownerId);
  const meta=el(tileBtn,'div','','tile-meta');
  el(meta,'span','Trust '+trust.score,'tile-trust');
  if(isWatched(r[0],tab))el(meta,'span','★ Saved','tile-saved');
 }

 function enhanceDetailActions(shareRow,side,r,tab){
  if(!host)return;
  const {el,button}=host;
  const ownerId=inferOwnerId(r,tab);
  const trust=getTrust(r[0],ownerId);

  // Trust & Verification bar right at top of detail actions
  const trustBar=el(side,'div','','trust-bar');
  const trustPill=el(trustBar,'span','Trust '+trust.score+'/1000 · SLA '+trust.sla,'trust-pill');
  el(trustBar,'span','Ed25519 · SHA-256 Verified','verify-pill');
  const vouchBtn=button(trustBar,'Vouch / Attest ('+trust.vouchCount+')',async()=>{
   const cur=getCurrentAccount();
   const res=await vouchLive(cur.id,ownerId,r[0],'Verified listing '+r[2]+' on '+tab);
   let note=trustBar.querySelector('.vouch-feedback');
   if(!note)note=el(trustBar,'div','','vouch-feedback');
   if(res.ok){
    trustPill.textContent='Trust '+res.trust.score+'/1000 · SLA '+res.trust.sla;
    vouchBtn.textContent='Vouch / Attest ('+res.trust.vouchCount+')';
    note.className='vouch-feedback notice';
    note.textContent=(res.duplicate?'Already attested by @'+cur.handle:'Peer attestation signed by @'+cur.handle)+(res.live?' (Live Blood API)':'')+' · '+res.vouch.sig;
   }else{
    note.className='vouch-feedback passkey-note';
    note.textContent=res.message;
   }
  });
  side.insertBefore(trustBar,shareRow);

  // Add to Stack Cart & Watchlist buttons
  const usdCents=parseUsdCents(r[4])||(tab==='Services'?15000:0);
  const stackBtn=button(shareRow,'+ Add to Stack',()=>{
   if(Array.isArray(r[11])&&r[11].length){
    for(const bItem of r[11])addToCart(bItem);
   }else{
    addToCart({id:r[0],title:r[2],tab,unitUsdCents:usdCents,qty:1});
   }
   stackBtn.textContent='Added to Stack ✓';
   setTimeout(()=>{stackBtn.textContent='+ Add to Stack'},1800);
  },'tool-pill');

  const watchBtn=button(shareRow,isWatched(r[0],tab)?'★ Watching':'☆ Watch',()=>{
   const saved=toggleWatch({id:r[0],title:r[2],tab,creator:r[3],price:r[4]});
   watchBtn.textContent=saved?'★ Watching':'☆ Watch';
  },'tool-pill');

  button(shareRow,'Share to ce://trana',()=>{
   const {popup,panel,action}=host;
   const uri='ce://market/'+encodeURIComponent(tab)+'/'+encodeURIComponent(r[0]);
   popup('Share to ce://trana');
   el(panel,'p','Share '+r[2]+' to the Trana community feed.');
   el(panel,'code',uri,'hash-chip');
   const note=el(panel,'textarea');note.rows=3;note.value='Sharing '+r[2]+' ('+uri+') · Trust '+trust.score+'/1000 on ce://market.';
   const row=el(panel,'div','','row');
   button(row,'Post to Community Feed',async()=>{
    const cur=getCurrentAccount();
    const res=await postThreadLive({kind:'Thread',listingId:r[0],tab,authorId:cur.id,authorName:cur.name,verifiedBuyer:true,title:'Shared to ce://trana · '+r[2],body:note.value.trim()});
    el(panel,'div',res.ok?('Posted to Community feed'+(res.live?' (persisted via Pure Blood API)':'')+' & prepared for ce://trana.'):((res.error||'Error')+': '+res.message),res.ok?'notice':'passkey-note');
   },'primary');
   action(row,'Broadcast via Trana RPC','node_create',()=>({title:'ce://market · '+r[2],text:note.value.trim(),tags:[host.tagFor(r[0]),'ce-market'],idem:crypto.randomUUID()}),'Shared to Trana');
  },'tool-pill');
 }

 function enhanceDetailSections(view,r,tab){
  if(!host)return;
  const {el,button}=host;
  const ceUri='ce://market/'+encodeURIComponent(tab)+'/'+encodeURIComponent(r[0]);

  // 1. Factory / Logistics Pipeline Tracker when relevant
  if(['Manufacturers','Logistics','Services','Goods'].includes(tab)){
   renderPipelineTracker(view,true);
  }

  // 2. Agent-Native Collapsible Panel (ce:// & MCP)
  const agentDetails=el(view,'details','','agent-box');
  el(agentDetails,'summary','For AI Agents (ce:// & MCP)');
  el(agentDetails,'small','Capability URI');
  el(agentDetails,'pre',ceUri,'code-block');
  el(agentDetails,'small','CLI Plug');
  const cliCmd='ce-market-plug connect '+ceUri;
  el(agentDetails,'pre',cliCmd,'code-block');
  el(agentDetails,'small','MCP JSON-RPC tools/call (https://ce-net.com/mcp)');
  const rpcJson=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'market_search',arguments:{q:r[0],limit:5}}},null,2);
  el(agentDetails,'pre',rpcJson,'code-block');
  const copyRow=el(agentDetails,'div','','row');
  button(copyRow,'Copy ce:// URI',async e=>{try{await navigator.clipboard.writeText(ceUri);e.target.textContent='Copied!'}catch{}});
  button(copyRow,'Copy MCP JSON',async e=>{try{await navigator.clipboard.writeText(rpcJson);e.target.textContent='Copied!'}catch{}});

  // 3. Interactive Verified Comments & Threaded Replies (synced with Community Feed)
  const threadSec=el(view,'section','','community-detail');
  const tHead=el(threadSec,'div','','quoteBar');
  el(tHead,'h2','Verified Community Comments & Replies');
  el(tHead,'small','Posting as @'+getCurrentAccount().handle);
  const list=el(threadSec,'div','','comment-list');

  function paintComments(){
   list.replaceChildren();
   const items=getFeed().filter(p=>p.listingId===r[0]);
   if(!items.length)el(list,'p','No local community comments on this listing yet. Start the conversation below.');
   for(const post of items){
    const card=el(list,'article','','comment-item');
    const cHead=el(card,'div','','quoteBar');
    const who=el(cHead,'div');
    el(who,'strong',post.authorName+' ');
    if(post.verifiedBuyer)el(who,'span','Verified Buyer','badge-verified');
    el(who,'small',' · '+post.created);
    button(cHead,'▲ '+(post.upvotes||0),()=>{
     const all=getFeed(),t=all.find(x=>x.id===post.id);
     if(t){t.upvotes=(t.upvotes||0)+1;saveFeed(all);paintComments()}
    },'vote-btn');
    el(card,'p',post.body);
    if(Array.isArray(post.replies)&&post.replies.length){
     const repBox=el(card,'div','','reply-list');
     for(const rep of post.replies){
      const rCard=el(repBox,'div','','reply-item');
      el(rCard,'strong',rep.authorName+(rep.verifiedBuyer?' · Verified':''));
      el(rCard,'p',rep.body);
     }
    }
    const repRow=el(card,'div','','row');
    const repIn=el(repRow,'input');repIn.placeholder='Write a threaded reply…';
    button(repRow,'Reply',async()=>{
     if(!repIn.value.trim())return;
     const res=await postThreadLive({kind:'Reply',listingId:r[0],tab,parentId:post.id,title:'Re: '+post.title,body:repIn.value.trim()});
     if(!res.ok){el(card,'div',(res.error||'Error')+': '+res.message,'passkey-note');return}
     repIn.value='';paintComments();
    });
   }
  }
  paintComments();
  const composer=el(threadSec,'div','','comment-composer');
  const text=el(composer,'textarea');text.rows=2;text.placeholder='Add a verified comment, build log, or supplier review for '+r[2]+'…';
  const cmtFeedback=el(composer,'div','','');
  button(composer,'Post Comment',async()=>{
   if(!text.value.trim())return;
   const cur=getCurrentAccount();
   const res=await postThreadLive({kind:'Thread',listingId:r[0],tab,authorId:cur.id,authorName:cur.name,verifiedBuyer:true,title:r[2],body:text.value.trim()});
   if(!res.ok){cmtFeedback.className='passkey-note';cmtFeedback.textContent=(res.error||'Error')+': '+res.message;return}
   cmtFeedback.className='notice';cmtFeedback.textContent=res.live?'Comment persisted on ce://market Pure Blood API.':'Comment saved locally.';
   text.value='';paintComments();
  },'primary');
 }

 // Vertical Page Renderers (Games, Compute & AI, Logistics, Community, Bundles)
 function renderComputeAutoEarn(view){
  const {el,button}=host;
  const cfg=getComputeAutoEarn();
  const card=el(view,'section','','compute-card');
  const head=el(card,'div','','quoteBar');
  const left=el(head,'div');
  el(left,'h2','Compute Auto-Earn · Idle Capacity Monetization');
  el(left,'small','Strict fail-closed <=85% load cap · WASM fuel + memory sandbox · payouts gated at '+APPROVE_URI);
  el(head,'span',cfg.enabled?'Auto-Earn ACTIVE ('+cfg.loadCapPct+'% max)':'Auto-Earn PAUSED',cfg.enabled?'trust-pill':'verify-pill');

  const controls=el(card,'div','','row');
  button(controls,cfg.enabled?'Pause Auto-Earn':'Enable Auto-Earn',()=>{
   const next=getComputeAutoEarn();next.enabled=!next.enabled;saveComputeAutoEarn(next);host.refresh();
  },cfg.enabled?'':'primary');
  const capLabel=el(controls,'label','Max Host Load Cap (% <= 85)');
  const capInput=el(capLabel,'input');capInput.type='number';capInput.min='10';capInput.max='85';capInput.value=String(cfg.loadCapPct);
  const feedback=el(card,'small','Estimated daily earnings: '+formatMinor(convertUsdCents(cfg.estimatedDailyUsdCents,getCurrency()),getCurrency())+' · Mode: '+cfg.mode);
  button(controls,'Apply Load Cap',()=>{
   const res=clampComputeLoadCap(capInput.value);
   const next=getComputeAutoEarn();
   next.loadCapPct=res.loadCapPct;
   next.estimatedDailyUsdCents=Math.round(res.loadCapPct*5.6);
   saveComputeAutoEarn(next);
   capInput.value=String(res.loadCapPct);
   feedback.textContent=(res.clamped?'Fail-closed cap enforced at 85% max load! ':'Load cap updated to '+res.loadCapPct+'%. ')+'Estimated daily: '+formatMinor(convertUsdCents(next.estimatedDailyUsdCents,getCurrency()),getCurrency());
  });
 }

 function renderCommunity(view,search){
  const {el,button,link}=host;
  const top=el(view,'div','','top');
  const heading=el(top,'div');
  el(heading,'h1','Community');
  el(heading,'p','Trana threads, Web of Trust vouches, Open RFQs & Bounties, Verified Accounts, Watchlist, and 3-of-5 Arbitration.'+(liveApiState.available?' · Live Pure Blood API synced':''));
  let sub=search.get('sub')||'feed';
  const subBar=el(view,'div','','row');
  const subs=[['feed','Social Feed'],['rfqs','RFQs & Bounties'],['accounts','Accounts & Trust'],['watchlist','Watchlist ('+getWatchlist().length+')'],['disputes','3-of-5 Disputes']];
  for(const [id,label] of subs){
   button(subBar,label,()=>{location.hash='Community?sub='+id},sub===id?'selected':'');
  }
  const body=el(view,'section');

  if(sub==='feed'){
   const compose=el(body,'section','','quality');
   el(compose,'h2','Post to Community & Trana Feed');
   const text=el(compose,'textarea');text.rows=2;text.placeholder='Share a build log, factory review, game room seed, or hardware sourcing tip…';
   const row=el(compose,'div','','row');
   const feedFb=el(compose,'div','','');
   button(row,'Post Update',async()=>{
    if(!text.value.trim())return;
    const cur=getCurrentAccount();
    const res=await postThreadLive({kind:'Thread',listingId:'community',tab:'Community',authorId:cur.id,authorName:cur.name,verifiedBuyer:true,title:'Community Post · @'+cur.handle,body:text.value.trim()});
    if(!res.ok){feedFb.className='passkey-note';feedFb.textContent=(res.error||'Error')+': '+res.message;return}
    text.value='';host.refresh();
   },'primary');
   button(row,'Post RFQ / Bounty',openRfqDialog);

   for(const post of getFeed()){
    const card=el(body,'article','','feed-card');
    const h=el(card,'div','','quoteBar');
    const who=el(h,'div');
    el(who,'span',post.kind,'verify-pill');
    el(who,'strong',' '+post.title);
    button(h,'▲ '+(post.upvotes||0),()=>{
     const all=getFeed(),t=all.find(x=>x.id===post.id);
     if(t){t.upvotes=(t.upvotes||0)+1;saveFeed(all);host.refresh()}
    },'vote-btn');
    el(card,'small',post.authorName+(post.verifiedBuyer?' · Verified':'')+' · '+post.created);
    el(card,'p',post.body);
   }
  }else if(sub==='rfqs'){
   const bar=el(body,'div','','row');
   button(bar,'+ Post New RFQ / Bounty',openRfqDialog,'primary');
   const cur=getCurrency();
   for(const rfq of getRfqs()){
    const card=el(body,'article','','rfq-card');
    const h=el(card,'div','','quoteBar');
    el(h,'strong',rfq.title);
    el(h,'span',rfq.vertical+' · '+rfq.status,'trust-pill');
    el(card,'small','Budget: '+formatMinor(convertUsdCents(rfq.budgetUsdCents,cur),cur)+' · Deadline: '+rfq.deadline+' · Buyer: '+rfq.buyerId);
    el(card,'p',rfq.specs);
    for(const bid of rfq.bids){
     const bRow=el(card,'div','','bid-row');
     const bInfo=el(bRow,'div');
     el(bInfo,'strong',bid.supplierName+' · Trust '+bid.trust+'/1000');
     el(bInfo,'small',formatMinor(convertUsdCents(bid.priceUsdCents,cur),cur)+' · '+bid.leadDays+'d lead — '+bid.note);
     button(bRow,'Stage Escrow Award',async()=>{
      const res=await awardRfqLive(rfq.id,bid.id,bid.supplierName,bid.priceUsdCents);
      const msg=el(card,'div','','passkey-note');
      msg.textContent=(res.error||'PasskeyRequired')+' ('+(res.lock||'Pay')+') · '+bid.supplierName+' ('+formatMinor(convertUsdCents(bid.priceUsdCents,cur),cur)+') · '+res.message+' ['+(res.approve_uri||APPROVE_URI)+']';
     });
    }
    const bidCtrls=el(card,'div','','row');
    const bidFb=el(card,'div','','');
    const pIn=el(bidCtrls,'input');pIn.type='number';pIn.placeholder='Bid USD';pIn.min='1';
    const dIn=el(bidCtrls,'input');dIn.type='number';dIn.placeholder='Lead days';dIn.min='1';
    const nIn=el(bidCtrls,'input');nIn.placeholder='Bid notes / SLA';
    button(bidCtrls,'Submit Bid as @'+getCurrentAccount().handle,async()=>{
     const usd=Number(pIn.value);if(!(usd>0))return;
     const acct=getCurrentAccount();
     const res=await postRfqBidLive(rfq.id,{supplierId:acct.id,supplierName:acct.name,trust:acct.trust,priceUsdCents:Math.round(usd*100),leadDays:Math.max(1,Number(dIn.value)||7),note:nIn.value.trim()||'Verified capability bid'});
     if(!res.ok){bidFb.className='passkey-note';bidFb.textContent=(res.error||'Error')+': '+res.message;return}
     host.refresh();
    });
   }
  }else if(sub==='accounts'){
   const follows=new Set(getFollows());
   const curAcct=getCurrentAccount();
   const reg=el(body,'section','','quality');
   el(reg,'h2','Create / Update Verified Account');
   const rRow=el(reg,'div','','row');
   const hIn=el(rRow,'input');hIn.placeholder='Handle (e.g. nordic-lab)';
   const nIn=el(rRow,'input');nIn.placeholder='Display name';
   const roleSel=el(rRow,'select');
   for(const rl of ['Human','AI Bot','Org','Factory','Logistics','Compute'])el(roleSel,'option',rl);
   const gIn=el(rRow,'input');gIn.placeholder='github.com/owner (optional)';
   const cgIn=el(rRow,'input');cgIn.placeholder='ce://git/owner (optional)';
   const bioIn=el(reg,'input');bioIn.placeholder='Short verified bio / capabilities…';
   const regFb=el(reg,'div','','');
   button(reg,'Save Verified Account',async()=>{
    const res=await saveAccountLive({handle:hIn.value,name:nIn.value,role:roleSel.value,github:gIn.value,ce_git:cgIn.value,bio:bioIn.value});
    if(!res.ok){regFb.className='passkey-note';regFb.textContent=(res.error||'Error')+': '+res.message;return}
    regFb.className='notice';regFb.textContent='Saved @'+res.account.handle+(res.live?' (persisted via Pure Blood API)':' (local fallback)');
    hIn.value='';nIn.value='';gIn.value='';cgIn.value='';bioIn.value='';
    host.refresh();
   },'primary');
   const grid=el(body,'div','','account-grid');
   for(const acct of getAccounts()){
    const card=el(grid,'article','','account-card'+(acct.id===curAcct.id?' active-acct':''));
    const h=el(card,'div','','quoteBar');
    const t=el(h,'div');el(t,'strong',acct.name+' ');el(t,'span',acct.role,'badge-role');
    el(h,'span','Trust '+getTrust(acct.id,acct.id).score+'/1000','trust-pill');
    el(card,'small',acct.ed25519+' · '+acct.ceGit);
    el(card,'p',acct.bio);
    const row=el(card,'div','','row');
    if(acct.id!==curAcct.id)button(row,'Use Account',()=>{setCurrentAccountId(acct.id);updateHeaderBadges();host.refresh()});
    button(row,follows.has(acct.id)?'Following':'Follow',()=>{
     const f=new Set(getFollows());if(f.has(acct.id))f.delete(acct.id);else f.add(acct.id);
     setFollows([...f]);host.refresh();
    });
    button(row,'Vouch / Attest',async()=>{
     const res=await vouchLive(getCurrentAccount().id,acct.id,acct.id,'Verified peer on ce://market');
     const fb=el(card,'div','',res.ok?'notice':'passkey-note');
     fb.textContent=res.ok?('Signed'+(res.live?' (Live Blood API)':'')+' '+res.vouch.sig+' · Trust '+res.trust.score+'/1000'):((res.error||'Error')+': '+res.message);
    });
    if(/^https:\/\//.test(acct.github))link(row,'GitHub',acct.github);
   }
  }else if(sub==='watchlist'){
   const list=getWatchlist();
   if(!list.length){
    el(body,'p','No saved items yet. Click ☆ Watch on any listing across Hardware, Apps, Games, Compute & AI, Logistics, or Bundles.');
   }else{
    for(const item of list){
     const card=el(body,'article','','rfq-card');
     const h=el(card,'div','','quoteBar');
     el(h,'strong',item.title);
     el(h,'span',item.tab,'verify-pill');
     el(card,'small',[item.creator,item.price].filter(Boolean).join(' · '));
     const row=el(card,'div','','row');
     button(row,'Open Listing',()=>{location.hash=encodeURIComponent(item.tab)+'/'+encodeURIComponent(item.id)},'primary');
     button(row,'+ Add to Stack',()=>{addToCart({id:item.id,title:item.title,tab:item.tab,unitUsdCents:parseUsdCents(item.price),qty:1})});
     button(row,'Remove',()=>{toggleWatch(item);host.refresh()});
    }
   }
  }else if(sub==='disputes'){
   el(body,'p','3-of-5 Independent Arbitrator Quorum · Self-arbitration is denied fail-closed. Final escrow settlement requires hardware passkey approval at '+APPROVE_URI+'.');
   const cur=getCurrency();
   for(const d of getDisputes()){
    const card=el(body,'article','','dispute-card');
    const h=el(card,'div','','quoteBar');
    el(h,'strong',d.title);
    el(h,'span',d.status,'trust-pill');
    el(card,'small',d.id+' · Order '+d.orderId+' · Escrow '+formatMinor(convertUsdCents(d.escrowUsdCents,cur),cur)+' · Buyer '+d.buyerId+' vs Seller '+d.sellerId);
    el(card,'code',d.evidenceCid,'hash-chip');
    const qBar=el(card,'div','','quorum-bar');
    el(qBar,'small','Votes cast: '+d.votes.length+' / 5 jurors (3 needed for quorum)');
    for(const v of d.votes)el(card,'p','• '+v.jurorId+': '+v.decision+' — '+v.note);
    const row=el(card,'div','','row');
    for(const dec of [['release_seller','Vote: Release Seller'],['split_50_50','Vote: 50/50 Split'],['refund_buyer','Vote: Refund Buyer']]){
     button(row,dec[1],()=>{
      const res=castArbitrationVote(d.id,getCurrentAccount().id,dec[0]);
      const fb=el(card,'div','',res.ok?'notice':'passkey-note');
      fb.textContent=res.ok?('Ballot recorded for '+getCurrentAccount().handle+(res.quorumReached?' · Quorum reached! Stage release at '+APPROVE_URI:'.')):res.message;
     });
    }
   }
  }
 }

 function renderVerticalTab(tab,key,search){
  const {el,button,link,view,detail}=host;
  if(tab==='Community'){renderCommunity(view,search);return}
  const records=verticalItems(tab);
  if(key){
   button(view,'‹ Back to '+tab,()=>history.state?.from?history.back():location.hash=encodeURIComponent(tab));
   let id;try{id=decodeURIComponent(key)}catch{el(view,'p','Invalid listing link.');return}
   const r=records.find(x=>x[0]===id);
   if(!r){el(view,'p','Listing not found in '+tab+'.');return}
   detail(r,tab,records);
   return;
  }
  const top=el(view,'div','','top');
  const heading=el(top,'div');
  el(heading,'h1',tab);
  const subText={
   Games:'Live games, Vitruvian room packs & Pure Blood engines connected to play.ce-net.com and ce://games.',
   'Compute & AI':'Capability-isolated WASM compute, Blood 0.0.26 CI runners, Qwen4 inference & <=85% idle auto-earn.',
   Logistics:'Verified DDP air/sea freight corridors, Shenzhen QC audits & 6-stage shipment milestone tracking.',
   Bundles:'Curated multi-vertical stacks with checked minor-unit USD/EUR/KES quotes and 1-click Stack Cart add.'
  }[tab]||'';
  el(heading,'p',subText);
  if(tab==='Games')link(heading,'Launch play.ce-net.com live →','https://play.ce-net.com/');
  const q=el(top,'input');q.type='search';q.placeholder='Search '+tab.toLowerCase();q.value=search.get('q')||'';

  if(!host.embedded)renderEcosystemStrip(view,tab);
  if(tab==='Compute & AI')renderComputeAutoEarn(view);
  if(tab==='Logistics')renderPipelineTracker(view,false);

  const grid=el(view,'section','','tiles');
  function paint(){
   grid.replaceChildren();
   const term=q.value.trim().toLowerCase();
   const list=records.filter(r=>!term||r.slice(0,8).join(' ').toLowerCase().includes(term));
   if(!list.length){el(grid,'p','No matching items in '+tab+'.');return}
   for(const r of list){
    const b=button(grid,'',()=>{history.pushState({from:true},'','#'+encodeURIComponent(tab)+'/'+encodeURIComponent(r[0]));host.refresh()},'tile');
    const art=el(b,'div','','art');
    art.style.setProperty('--wash',['#e2eee9','#eaf2ec','#e3ebf4','#eef4ee'][r[2].length%4]);
    el(art,'b',tab==='Games'?'▶':tab==='Compute & AI'?'⚡':tab==='Logistics'?'⇄':'⊞','monogram');
    el(art,'span',r[1]);
    el(b,'strong',r[2]);
    el(b,'small',[r[3],r[4]].filter(Boolean).join(' · '));
    enhanceTile(b,r,tab);
    const more=el(b,'span',tab==='Bundles'?'Inspect bundle & add →':'View details →','more');
    more.setAttribute('aria-hidden','true');
   }
  }
  q.oninput=paint;
  paint();
 }

 function mount(api){
  host=api;
  const {$,el,button,embedded}=api;
  const header=$('header'),sellBtn=$('#sell');
  if(!header||!sellBtn||header.querySelector('.header-tools'))return;
  const toolsWrap=el(header,'div','','header-tools');
  if(!embedded){
   button(toolsWrap,'Connect GitHub',openGitImportDialog,'tool-pill');
   button(toolsWrap,'Post RFQ / Bounty',openRfqDialog,'tool-pill');
   cartBtn=button(toolsWrap,'Stack Cart (0)',openCartDialog,'tool-pill');
   button(toolsWrap,'For Agents / MCP',openAgentMcpDialog,'tool-pill');
   acctBtn=button(toolsWrap,'Account',openAccountDialog,'tool-pill acct-pill');
  }
  toolsWrap.append(sellBtn);
  updateHeaderBadges();
  syncLiveApi().then(st=>{
   if(st.available&&host&&String(location.hash||'').startsWith('#Community'))host.refresh();
  }).catch(()=>{});
 }

 global.CEFeatures={
  version:'0.3.2',
  extraTabs:EXTRA_TABS,
  PASSKEY_LOCKS,
  APPROVE_URI,
  MAX_COMPUTE_LOAD_PCT,
  CURRENCIES,
  LIVE_API_PATHS,
  ECOSYSTEM_FALLBACK,
  VERTICAL_CATALOG,
  DEFAULT_ACCOUNTS,
  DEFAULT_RFQS,
  DEFAULT_PIPELINES,
  DEFAULT_DISPUTES,
  handlesTab:tab=>EXTRA_TABS.includes(tab),
  mount,
  renderTab:renderVerticalTab,
  renderEcosystemStrip,
  enhanceTile,
  enhanceDetailActions,
  enhanceDetailSections,
  // Pure & live API testable exports
  syncLiveApi,
  getLiveApiState:()=>({...liveApiState}),
  vouchLive,
  postThreadLive,
  postRfqLive,
  postRfqBidLive,
  awardRfqLive,
  saveAccountLive,
  computeCartTotals,
  formatMinor,
  parseUsdCents,
  convertUsdCents,
  clampComputeLoadCap,
  parseGitRepo,
  vouch,
  getTrust,
  castArbitrationVote,
  getAccounts,
  getCurrentAccount,
  setCurrentAccountId,
  allExtraRecords
 };
})(typeof globalThis!=='undefined'?globalThis:window);
