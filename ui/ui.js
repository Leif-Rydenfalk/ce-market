'use strict';
const $=s=>document.querySelector(s),page=$('#page'),q=$('#q');
let apps=[],lookup=new Map(),devices={local:'',installed:{}},screen='Browse',notice;
const svg={Devices:'M3 4h18v13H3zM8 21h8M12 17v4',Boards:'M4 5h16v16H4zM8 12l3 3 5-6',Library:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",Compute:'M6 6h12v12H6zM9 9h6v6H9zM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3',Packages:"M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7 5l9 5",Categories:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',Games:'M6 7h12q2 0 3 5l1 5q0 4-4 1l-3-3H9l-3 3q-4 3-4-1l1-5q1-5 3-5M6 11h4M8 9v4m7-1h.5m2-2h.5',Sources:'M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18',Browse:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',Installed:'M4 5h16v12H4zM8 21h8M12 17v4m-4-10 3 3 5-6',Apps:'M3 5h18v14H3zM3 10h18M7 8h1',Cells:'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',ArtCraft:'M15 4l5 5-11 11H4v-5zM12 7l5 5',CadCraft:'M5 20 12 3l7 17M8 13h8M3 15q9 6 18 0',Projects:'M4 4h16v16H4zM4 10h16M10 10v10',Resources:'M2 13h5l3-9 4 16 3-10 2 3h3',Publish:'M4 14v6h16v-6M12 16V3m-5 5 5-5 5 5',Hosted:'M3 5h18v6H3zM3 14h18v6H3zM6 8h1M6 17h1',Agents:'M7 6l6 6-6 6M14 18h6',Recent:'M3 12a9 9 0 1 0 3-7L3 8m0-5v5h5m4-1v5l3 2'};
function add(p,t,s='',c=''){let e=document.createElement(t);e.textContent=s;e.className=c;p.append(e);return e}
function btn(p,s,fn,c=''){let b=add(p,'button',s,c);b.type='button';b.onclick=fn;return b}
function glyph(p,key,w=18){let g=document.createElementNS('http://www.w3.org/2000/svg','svg'),d=document.createElementNS(g.namespaceURI,'path');d.setAttribute('d',svg[key]||svg.Apps);g.setAttribute('viewBox','0 0 24 24');for(let k of ['width','height'])g.setAttribute(k,w);g.append(d);p.append(g)}
function toast(s){let t=$('#toast');t.hidden=false;t.textContent=s;clearTimeout(notice);notice=setTimeout(()=>t.hidden=true,6500)}
async function api(path,data){let r=await fetch('/'+path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});let v=await r.json();if(!r.ok){
 if(['install','update','uninstall','open','estimate','play','versions','select','terminal','projects','publish','reviews','post','tools','inventory','item','directory','cancel'].includes(path))explain(path,v.error);
 throw Error(v.error||'Request failed')
 }return v}
const helper=add(document.body,'dialog','','helpPanel'),helpButton=btn($('aside'),'Ask ce-net AI',toggleHelp,'helpButton');
helper.ariaLabel='ce-net AI help';
const heading=add(helper,'div','','row');add(heading,'h2','ce-net AI');
const closeHelp=btn(heading,'×',()=>helper.close(),'hide');closeHelp.ariaLabel='Close help';
const toggleLabel=add(helper,'label','','autoHelp'),automatic=add(toggleLabel,'input');
automatic.type='checkbox';automatic.disabled=true;add(toggleLabel,'span','Explain errors automatically');
add(helper,'p','Up to 6 help requests per 10 minutes. Automatic help uses error categories only.','fine');
const context=add(helper,'strong','Ask about Market'),reply=add(helper,'p','Open an app page and ask me to install it, open it, or prepare its source in VS Code.','answer');
const ask=add(helper,'form'),question=add(ask,'textarea');question.placeholder='What do you need help with?';question.maxLength=350;question.required=true;
const send=add(ask,'button','Ask ce-net AI','primary');
const helpLinks=add(helper,'div','','row');
btn(helpLinks,'Clear context',()=>{helpSequence++;question.value='';context.textContent='Ask about Market';reply.textContent='';helpEvent='help';helpCategory='';question.focus()},'link');
btn(helpLinks,'See service health',()=>{helper.close();location.hash='Resources'},'link');
let helpSequence=0,helpEvent='help',helpCategory='';
function toggleHelp(){
 if(meshBox.open)meshBox.close();
 if(helper.open)return helper.close();
 if(task.open)task.close();
 helper.show();helpButton.textContent='Ask ce-net AI';question.focus()
}
function presentHelp(v,title,event){
 if(!v||v.state==='off')return;
 if(event){helpEvent=event;helpCategory=v.category||''}
 context.textContent=title;
 const label={controls:'Market controls',local:'ce-net AI',cached:'Saved guidance',busy:'Model busy',limited:'Limit reached',offline:'Model unavailable'}[v.state]||'Help';
 reply.textContent=label+' · '+(v.answer||v.hint)+(v.retry_seconds?' Try again in '+Math.ceil(v.retry_seconds/60)+' min.':'');
 if(!helper.open)helpButton.textContent='View guidance'
}
api('auto-help',{}).then(v=>{automatic.checked=v.enabled;automatic.disabled=false}).catch(()=>{});
automatic.onchange=async()=>{
 automatic.disabled=true;
 try{const v=await api('auto-help',{enabled:automatic.checked});automatic.checked=v.enabled}
 catch(e){automatic.checked=!automatic.checked;toast(e.message)}
 finally{automatic.disabled=false}
};
async function explain(event,error){
 if(!automatic.checked||send.disabled)return;
 const n=++helpSequence;
 try{
 const v=await api('diagnose',{event,error:String(error).slice(0,700)});
 if(n===helpSequence&&automatic.checked)presentHelp(v,({open:'App didn’t open',estimate:'Download estimate unavailable',install:'Install failed',uninstall:'Removal failed',update:'Update failed'})[event]||'Market needs attention',event)
 }catch{}
}
ask.onsubmit=async e=>{
 e.preventDefault();const value=question.value.trim();if(!value||send.disabled)return;
 send.disabled=true;const n=++helpSequence;context.textContent='Your question';reply.textContent='Asking ce-net AI…';
 try{
 const selected=screen.startsWith('item/')?pick(decodeURIComponent(screen.slice(5))):null;
 const candidates=apps.filter(a=>a.name?.length>=3&&value.toLowerCase().includes(a.name.toLowerCase())&&commandIntent(value,a));
 const subject=candidates.length===1?candidates[0]:selected;
 if(candidates.length>1&&!candidates.includes(selected)){reply.textContent='Several listings match. Open the app page you want, then ask again.';return}
 if(!subject&&commandIntent(value,null)){reply.textContent='Choose an app page or use its full name, such as “install PhotoCraft”.';return}
 if(subject){
   const selected=subject;
   const answer=await talk(selected,value);
   if(n===helpSequence){context.textContent=selected.name;reply.textContent=answer;question.value=''}
   return
 }
 const v=await api('copilot',{id:'repo:leif-rydenfalk__ce-market',question:value,grant:'help'});if(n===helpSequence){context.textContent='ce-net AI · Pi';reply.textContent=v.answer;question.value=''}}
 catch(e){reply.textContent=e.message}
 finally{send.disabled=false}
};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&helper.open)helper.close()});

const routes=['Browse','Installed','Library','Devices','Compute','Categories','Games','Apps','Cells','Sources','Packages','ArtCraft','Agents'];
const route=a=>'#item/'+encodeURIComponent(a.id), uri=a=>a.kind==='pkg'?'ce://market/pkg/'+a.key:a.kind==='repo'?'ce://market/repo/'+a.key:a.kind==='site'?'ce://site/'+a.key:'ce://app/'+a.kind+'/'+a.key;
const kind=a=>({pkg:'Package record',game:'Local game',repo:'Source repository',system:'System app',flatpak:'Flathub',cell:'Backend cell',app:'CE app',web:'Web app',craft:'ArtCraft',site:'Hosted site'})[a.kind];
const where=a=>devices.installed[a.id]||[];
function deviceLabel(id){
 if(!/^[a-f0-9]{64}$/.test(id))return id;
 const device=devices.targets?.find(d=>d.id===id);
 return (device?.name||'Device')+' · '+id.slice(0,10)
}
const installedLabel=a=>'Installed on '+where(a).map(deviceLabel).join(', ');
function reportRemote(a,node,installed){
 const hosts=where(a).filter(n=>n!==node);
 if(installed)hosts.push(node);
 devices.installed[a.id]=hosts;
 if(location.hash===route(a)||location.hash==='#item/'+a.id)refreshActions(a)
}
function refreshActions(a){
 if(!a||!$('#controls'))return;
 $('#controls').replaceChildren();actions($('#controls'),a);
 let line=$('.lead .installed');
 if(!where(a).length){line?.remove();return}
 if(!line)line=add($('.lead h1').parentNode,'div','','installed');
 line.textContent=installedLabel(a);line.title=where(a).join(', ')
}
const pick=slug=>lookup.get(slug);
const topics=Object.create(null);
function classify(a){
 if(a.kind==='web')return 'Architecture & engineering';
 if(a.kind==='repo')return a.tags?.includes('games')?'Games':'Source projects';
 if(a.kind==='craft')return ['soundcraft','filmcraft','effectcraft','anicraft'].includes(a.key)?'Audio & video':['wordcraft','pdfcraft','gridcraft','deckcraft'].includes(a.key)?'Productivity':['cadcraft','pcbcraft'].includes(a.key)?'Architecture & engineering':'Design & graphics';
 return ({Game:'Games',Utility:'Utilities',Graphics:'Design & graphics',AudioVideo:'Audio & video',Network:'Internet & communication',Office:'Productivity','CE apps':'CE applications','On this device':'Desktop',Other:'More tools'})[a.category]||a.category;
}
function centerTab(){
 const p=$('#nav'),active=p.querySelector('.active');
 if(active&&matchMedia('(max-width:650px)').matches)p.scrollLeft=active.offsetLeft-p.offsetLeft-(p.clientWidth-active.offsetWidth)/2
}
window.addEventListener('resize',centerTab);
function nav(){
 let p=$('#nav');p.replaceChildren();for(let name of routes){
   if(name==='ArtCraft')add(p,'h3','Creators');if(name==='Agents')add(p,'h3','For developers');
   let b=btn(p,'',()=>{q.value='';location.hash=name;draw()},screen===name?'active':'');
   glyph(b,name);add(b,'span',({Library:'Private apps',Apps:'Applications',Cells:'Backend cells',Agents:'Agent tools',Sources:'Source projects'})[name]||name)
 }
 add(p,'h3','Workspace');for(let n of ['Boards','Projects','Hosted','Resources','Publish']){
 let b=btn(p,'',()=>{q.value='';location.hash=n},screen===n?'active':'');
 glyph(b,n);add(b,'span',n==='Boards'?'Shared tasks':n==='Hosted'?'Hosted sites':n)}
 centerTab()
}
function icon(parent,a){
 const fallback=()=>glyph(add(parent,'div','','icon glyph '+a.kind),a.kind==='cell'?'Cells':a.kind==='web'?'CadCraft':a.kind==='site'?'Hosted':'Apps',27);
 if(!a.icon)return fallback();let img=add(parent,'img','','icon');img.alt='';img.loading='lazy';img.onerror=()=>{img.remove();fallback()};img.src=a.icon
}
function recent(){try{return JSON.parse(localStorage.getItem('recent')||'[]')}catch{return []}}
function track(a){localStorage.setItem('recent',JSON.stringify([a.id,...recent().filter(x=>x!==a.id)].slice(0,9)))}
function section(s,more){let r=add(page,'div','','section');add(r,'h2',s);if(more)btn(r,'See all',()=>location.hash=more,'link')}
function card(grid,a){
 if(!a)return;
 let tile=add(grid,'article','','tile'),link=add(tile,'a');tile.dataset.id=a.id;link.href=route(a);icon(link,a);
 let m=add(link,'div','','meta');add(m,'h3',a.name).title=a.name;
 let hosts=where(a);
 if(hosts.length)add(m,'p',installedLabel(a),'installed').title=hosts.join(', ');
 else add(m,'p',a.category+'  ·  '+a.summary).title=a.summary;
 if(hosts.length)btn(tile,a.kind==='game'?'Play':'Open',e=>launch(a,'open',e.currentTarget));
 else if(installable(a)){
   const go=btn(tile,devices.local?'Install':'Checking…',()=>transaction(a,'install'),'quickInstall');
   go.disabled=!devices.local
 }
 else btn(tile,'View',()=>location.hash=route(a))
}
function shelf(rows){let g=add(page,'div','','grid');for(let a of rows.filter(Boolean))card(g,a);return g}
function feature(p,id,label,heading,desc,img){
 let a=pick(id);if(!a)return;let b=btn(p,'',()=>location.hash=route(a),'feature');
 add(b,'span',label);add(b,'h2',heading);add(b,'p',desc);add(b,'strong','Explore  →');
 let i=add(b,'img');i.src=img||a.images[0];i.alt=a.name+' preview'
}
const personal={node:'',space:'personal'};
let libraryChoice=personal,addingPrivate=false;
function collections(){
 try{return JSON.parse(localStorage.getItem('libraries')||'[]').filter(x=>/^[a-z0-9-]{1,40}$/.test(x.space)&&(!x.node||/^[a-f0-9]{64}$/.test(x.node)))}catch{return []}
}
function rememberLibrary(src){
 libraryChoice=src;
 const rest=collections().filter(x=>x.node!==src.node||x.space!==src.space);
 if(src.node||src.space!=='personal')rest.unshift(src);
 try{localStorage.setItem('libraries',JSON.stringify(rest.slice(0,20)))}catch{}
}
async function privateApps(){
 const src=libraryChoice,personalView=!src.node&&src.space==='personal';
 const pane=add(page,'div','','library');
 const title=add(pane,'div','','libTitle');add(title,'h1','Private apps');
 const tools=add(title,'div','','row');
 const tabs=add(pane,'div','','libTabs');
 for(const x of [personal,...collections()]){
   const label=(!x.node&&x.space==='personal'?'My apps':x.space)+(x.node?' · '+x.node.slice(0,6):'');
   btn(tabs,label,()=>{libraryChoice=x;draw()},src.node===x.node&&src.space===x.space?'primary':'')
 }
 const panel=add(pane,'div','','libPanel');
 const badge=add(panel,'div','','libBadge');glyph(badge,'Library',26);
 const intro=add(panel,'div');add(intro,'strong',personalView?'Only in your library':src.space+'  ·  Shared library');
 add(intro,'p',personalView?'Install a private web app or connect a ce-net app. Nothing here is published to the public store.':'People and devices need a grant to browse this collection. Opening a CE app also requires its own permission.');
 const status=add(pane,'p','','libStatus');status.setAttribute('role','status');
 const area=add(pane,'div');
 const note=error=>{status.textContent=error.message||error};
 const call=(op,details={})=>api('library',{...src,op,...details});
 function edit(join){
   area.replaceChildren();status.textContent='';
   let form=add(area,'form','','libForm');
   function field(label,placeholder,max){
     const host=add(form,'label',label),input=add(host,'input');
     input.placeholder=placeholder;input.maxLength=max;input.required=true;input.autocomplete='off';return input
   }
   let link,name,url,space;
   if(join){
     link=field('Library address','ce://library/…',130);
     const online=(devices.targets||[]).filter(d=>d.online);
     if(online.length){
       const target=add(form,'select');target.ariaLabel='Library device';
       add(target,'option','Choose a device or paste a link').value='';
       for(const d of online)add(target,'option',d.name+' · '+d.id.slice(0,10)).value=d.id;
       link.parentElement.before(target);
       target.onchange=()=>{
         if(!target.value)return;
         link.value='ce://library/'+target.value+'/personal';
         link.focus();link.setSelectionRange(link.value.length-8,link.value.length)
       };
       link.oninput=()=>{if(!link.value.startsWith('ce://library/'+target.value+'/'))target.value=''}
     }
     add(form,'p','Paste the library link from another device. Your ce-net wallet must hold its list permission.','fine');
   }else{
     name=field('App name','Design review',70);
     url=field('App address','ce://app/name or https://…',512);
     space=field('Library','personal or an organization name',40);
     space.value=src.node?'personal':src.space;
     add(form,'p','Use personal for this device, or enter a team name to create a shared library. Use an app address without passwords or access tokens.','fine')
   }
   const row=add(form,'div','','row'),save=add(row,'button',join?'Connect':'Add & install','primary');
   const rename=()=>{save.textContent=space.value.toLowerCase().trim()==='personal'?'Add & install':'Add to library'};
   if(space){space.oninput=rename;rename()}
   btn(row,'Cancel',()=>draw());(link||name).focus();
   form.onsubmit=async e=>{
     e.preventDefault();save.disabled=true;status.textContent='';
     try{
       if(join){
         const match=link.value.trim().match(/^ce:\/\/library\/([a-f0-9]{64})\/([a-z0-9-]{1,40})$/);
         if(!match)throw Error('Use the complete ce-net library link.');
         const dest={node:match[1],space:match[2]};
         const home=await api('library',{...personal,op:'list'});if(home.node===dest.node)dest.node='';
         await api('library',{...dest,op:'list'});rememberLibrary(dest)
       }else{
         const dest={node:'',space:space.value.toLowerCase().trim().replace(/\s+/g,'-')};
         await api('library',{...dest,op:'add',name:name.value.trim(),target:url.value.trim()});rememberLibrary(dest)
       }
       draw()
     }catch(err){note(err);save.disabled=false}
   }
 }
 btn(tools,'Connect library',()=>edit(true));btn(tools,'+ Add app',()=>edit(false),'primary');
 const saved=collections();
 api('library',{...personal,op:'spaces'}).then(({spaces})=>{
   if(!tabs.isConnected)return;
   for(const space of spaces)if(!saved.some(x=>!x.node&&x.space===space))btn(tabs,space,()=>{libraryChoice={space,node:''};draw()},!src.node&&src.space===space?'primary':'')
 }).catch(()=>{});
 if(addingPrivate){addingPrivate=false;edit(false);return}
 const results=add(area,'div','','libResults');add(results,'p','Checking access…','fine');
 try{
   const [v,own]=await Promise.all([call('list'),personalView?null:api('library',{...personal,op:'list'})]);
   if(!results.isConnected)return;
   const address='ce://library/'+v.node+'/'+src.space;
   btn(panel,'Copy link',async()=>{try{await navigator.clipboard.writeText(address);toast('Library link copied. Access still requires a grant.')}catch{note(address)}});
   results.replaceChildren();add(results,'h2',personalView?'Installed here':'Available apps');
   if(!v.apps.length){
     let empty=add(results,'div','','libEmpty');
     add(empty,'h3',personalView?'Add your first private app':'This library is empty');
     add(empty,'p',personalView?'Give it a name and paste its address. You can also connect your organization’s library.':'Apps shared with this library will appear here.','fine');
     if(!src.node)btn(empty,'Add app',()=>edit(false),'primary')
   }
   for(const a of v.apps){
     const ref=address+'/'+a.key,pin=own?.apps.find(x=>x.target===ref),installed=personalView||pin;
     const line=add(results,'div','','libLine');
     const linked=a.target.match(/^ce:\/\/app\/market\.craft\.([a-z0-9-]+)$/),known=linked&&pick('craft:'+linked[1]);
     if(known)icon(line,known);else glyph(add(line,'div','','libIcon'),a.target.startsWith('https://')?'Hosted':'Cells',22);
     const m=add(line,'div','','meta');add(m,'h3',a.name);add(m,'p',a.target.startsWith('ce://library/')?'Connected library':a.target).title=a.target;
     const action=btn(line,installed?'Open':'Install',async()=>{
       action.disabled=true;status.textContent='';
       try{await call(installed?'open':'install',{key:a.key});if(installed)toast('Launch requested');else{toast('Installed in My apps');draw()}}
       catch(e){note(e)}finally{action.disabled=false}
     },installed?'':'primary');
     if(!src.node||pin){
       const remove=btn(line,personalView||pin?'Uninstall':'Remove',async()=>{
         if(!confirm((personalView||pin?'Remove the shortcut to ':'Remove this listing for everyone in '+src.space+' — ')+a.name+'? The original app and its data will stay in place.'))return;
         remove.disabled=true;
         try{await api('library',{...(pin?personal:src),op:'remove',key:(pin||a).key});draw()}catch(e){note(e);remove.disabled=false}
       },'link')
     }
   }
 }catch(e){if(results.isConnected){results.replaceChildren();note(e)}}
}
function home(){
 const title=add(page,'div','','libTitle');add(title,'h1','Discover');btn(title,'+ Add private app',()=>{addingPrivate=true;location.hash='Library'});let p=add(page,'div','','features');
 feature(p,'craft:photocraft','Photo editing','PhotoCraft','Work with layers, masks and filters.');
 feature(p,'craft:cadcraft','Drafting','CADCraft','Draw and edit precise floor plans.');
 let viewed=recent().map(pick).filter(Boolean);if(viewed.length>2){section('Recently viewed');shelf(viewed.slice(0,4))}
 section('Creative tools','ArtCraft');shelf(['vectorcraft','filmcraft','figcraft','anicraft','soundcraft','designcraft'].map(x=>pick('craft:'+x)));
 section('Desktop essentials','Apps');shelf(['org.blender.Blender','org.kde.krita','org.gimp.GIMP','org.inkscape.Inkscape','org.freecad.FreeCAD','org.kde.kdenlive','com.obsproject.Studio','org.audacityteam.Audacity'].map(x=>pick('flatpak:'+x)));
 section('On this device','Installed');shelf(apps.filter(a=>a.kind==='system'&&where(a).includes(devices.local)));
 section('Backend cells','Cells');shelf(apps.filter(a=>a.kind==='cell'&&where(a).length).slice(0,8));
 section('Games','Games');shelf(['game:emberwild','game:spacegame','flatpak:org.supertuxkart.SuperTuxKart','flatpak:org.openttd.OpenTTD'].map(pick));
 section('Architecture & engineering','category/Architecture');shelf(apps.filter(a=>a.kind==='web'));
 discover()
}
let observer,packageObserver,bookmark;
function watchMore(button,fn,packages=false){
 (packages?packageObserver:observer)?.disconnect();
 if(window.IntersectionObserver){
 const next=new IntersectionObserver(entries=>{
 if(entries.some(e=>e.isIntersecting)&&button.isConnected&&!button.hidden)fn();
 },{rootMargin:'750px 0px'});
 if(packages)packageObserver=next;else observer=next;
 next.observe(button);
 }
}
function discover(){
 const shown=new Set([...page.querySelectorAll('.tile')].map(t=>t.dataset.id));
 const groups=new Map();
 for(const a of apps){
 if(shown.has(a.id))continue;
 const category=a.category;
 if(!groups.has(category))groups.set(category,[]);
 groups.get(category).push(a)
 }
 const buckets=[...groups].filter(([,list])=>list.length);
 for(const [,list] of buckets)list.sort((a,b)=>a.name.localeCompare(b.name));
 let entries=[],i=0;
 while(buckets.length){
 const [heading,list]=buckets[i];entries.push({heading,items:list.splice(0,12)});
 if(!list.length)buckets.splice(i,1);else i++;
 if(i>=buckets.length)i=0
 }
 const feed=add(page,'div','','discover'),more=btn(page,'Load more',append);more.id='more';
 let n=0;
 function append(){
 for(let end=Math.min(n+3,entries.length);n<end;n++){
 let {heading,items}=entries[n],group=add(feed,'section','','batch');
 add(group,'h2',heading);let g=add(group,'div','','grid');
 for(let a of items)card(g,a)
 }
 more.hidden=n>=entries.length;
 if(more.hidden)directoryResults('');
 }
 append();watchMore(more,append);
}
function workspace(name){
 add(page,'h1',name==='Hosted'?'Hosted sites':name);
 const panel=add(page,'section','','workspace');
 if(name==='Hosted'){
 let sites=apps.filter(a=>a.kind==='site');add(panel,'p',sites.length?'Open a site or copy its address to share on the mesh.':'No hosted sites on this device.','fine');
 let grid=add(panel,'div','','grid');for(let a of sites)card(grid,a);
 btn(panel,'Publish a site',()=>location.hash='Publish','primary');return;
 }
 if(name==='Resources'){
 let summary=add(panel,'p','Reading device…','fine'),grid=add(panel,'div','','metrics');
 async function stats(){
 try{let v=await api('stats',{});if(!panel.isConnected)return;
 summary.textContent=v.name+'   ·   '+v.os+'   ·   '+Math.floor(v.uptime_s/3600)+' h uptime';grid.replaceChildren();
 for(let [label,metric,n]of [['Processor',v.cpus+' cores',v.cpu_some_avg10],['Memory',Math.round(v.mem_avail_mb/102.4)/10+' GB free',100*(1-v.mem_avail_mb/v.mem_total_mb)],['Storage',Math.round(v.disk_free_gb)+' GB free',100*(1-v.disk_free_gb/v.disk_total_gb)]]){
 let item=add(grid,'div');add(item,'p',label,'fine');add(item,'h2',metric);let meter=add(item,'progress');meter.max=100;meter.value=n;add(item,'p',Math.round(n)+'% '+(label==='Processor'?'CPU pressure':'used'),'fine')
 }
 }catch(e){summary.textContent=e.message}
 if(panel.isConnected)setTimeout(()=>panel.isConnected&&stats(),10000);
 }
 stats();
 const health=add(panel,'section','','health'),heading=add(health,'div','','row');
 add(heading,'h2','Service health');const stamp=add(heading,'small','Checking…','fine');
 const events=add(health,'div');
 async function refreshHealth(){
   if(!panel.isConnected)return;
   try{
     const snapshot=await api('incidents',{});
     stamp.textContent=snapshot.checked?'Checked '+new Date(snapshot.checked*1000).toLocaleTimeString():'Waiting for device';
     events.replaceChildren();
     if(snapshot.state!=='ready')add(events,'p','Service status unavailable. Market will retry.','fine');
     else if(!snapshot.events.length)add(events,'p','No CE services are reporting failures or restart loops.','fine');
     for(const r of snapshot.events){
       const event=add(events,'article'),label=add(event,'div','','row');
       add(label,'strong',r.group);add(label,'span',r.count+' '+r.state,'signal');
       if(r.advice){
         add(event,'p',r.advice.hint);
         if(r.advice.answer&&r.advice.answer!==r.advice.hint){
           let advice=add(event,'details');add(advice,'summary','ce-net AI explanation');add(advice,'p',r.advice.answer);
           advice.open=opened.has(r.group+r.state);advice.ontoggle=()=>{if(advice.isConnected){if(advice.open)opened.add(r.group+r.state);else opened.delete(r.group+r.state)}}
         }
       }else add(event,'p',automatic.checked?'Checking for guidance…':'Automatic help is off.','fine')
     }
   }catch(e){stamp.textContent='Service status unavailable'}
   setTimeout(refreshHealth,12000)
 }
 const opened=new Set();refreshHealth();
 add(panel,'h2','Desktop grid');add(panel,'p','Arrange windows on the current workspace in a balanced grid.','fine');
 btn(panel,'Tile windows',async()=>{try{await api('tools',{id:'tile'});toast('Layout applied')}catch(e){toast(e.message)}});
 add(panel,'h2','Agent tasks');let output=add(panel,'pre','Loading…');
 const refresh=async()=>{try{output.textContent=(await api('tools',{id:'agents'})).result||'No active tasks'}catch(e){output.textContent=e.message}};
 btn(panel,'Refresh tasks',refresh);refresh();
 add(panel,'h2','Installed cells');shelf(apps.filter(a=>a.kind==='cell'&&where(a).includes(devices.local)));return;
 }
 const key='draft-'+name,form=add(panel,'form'),fields={};let draft={};try{draft=JSON.parse(localStorage.getItem(key)||'{}')}catch{}
 function field(k,label,max,type='input',choices=[]){let wrap=add(form,'label',label),el=fields[k]=add(wrap,type);el.required=true;if(type!=='select')el.maxLength=max;for(let c of choices)add(el,'option',c).value=c;el.value=draft[k]||choices[0]||'';return el}
 const read=()=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]));form.oninput=()=>localStorage.setItem(key,JSON.stringify(read()));
 let save=add(form,'button','','primary');let status=add(panel,'p','','fine');
 if(name==='Publish'){
 field('slug','Site name',60).placeholder='my-project';field('replicas','Device copies',2,'select',Array.from({length:12},(_,i)=>String(i+1)));
 form.append(save);save.textContent='Choose folder…';status.textContent='Choose a built site with index.html. Review all files before confirming publication.';
 form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{status.textContent=(await api('publish',{...read(),replicas:+fields.replicas.value})).result}catch(e){status.textContent=e.message}finally{save.disabled=false}};return;
 }
 field('project','Project',80);field('by','Name or team',48);field('category','Post type',10,'select',['request','offer']);field('body','What do you need or offer?',200,'textarea');save.textContent='Share with mesh';form.append(save);
 status.textContent='Draft saved on this device. Shared posts are visible to peers.';
 let board=add(panel,'div','','board');
 async function refresh(){try{let v=await api('projects',{});board.replaceChildren();
 for(let row of v.records||[]){if(!row.data?.project)continue;let item=add(board,'article','','post');add(item,'strong',row.data.project+' · '+row.category);add(item,'p',row.title);add(item,'p',row.data.by,'fine')}
 if(!board.children.length)add(board,'p','No requests or offers yet.','fine')
 }catch(e){status.textContent=e.message}}
 form.onsubmit=async(e)=>{e.preventDefault();save.disabled=true;try{await api('projects',{id:'post',...read()});fields.body.value='';form.oninput();status.textContent='Saved locally. Peer delivery pending.';await refresh()}catch(e){status.textContent=e.message}finally{save.disabled=false}};
 refresh();btn(panel,'Refresh board',refresh)
}
function agents(){
 add(page,'h1','Agent tools');section('Search and inspect');add(page,'p','People and agents use the same catalog and device list. Paste a GitHub repository URL in search to find a matching package.');
 section('Shared tasks');add(page,'p','Use market:board:team:read for the team board. Replace team with your board name. Adding tasks requires add. Completing or reopening a task requires check and its current version.');
 add(page,'pre','app-control market board --on DEVICE_ID --arg space=team --arg op=read');
 add(page,'pre','ce-store search "vector drawing"\nce-store search https://github.com/tchx84/Flatseal\nce-store list\nce-store inventory\nce-store show cell:machine.stats');
 section('Install and open');add(page,'p','Install shows a plan until you pass --yes. Flatpak manages desktop packages. The CE installer enforces the device’s build and capability policies. A GitHub link selects a published package. It never runs repository scripts.');
 add(page,'pre','ce-store install flatpak:org.inkscape.Inkscape\nce-store install flatpak:org.inkscape.Inkscape --yes\nce-store open ce://app/system/files\nce-store open ce://app/flatpak/com.github.tchx84.Flatseal --on DEVICE');
 section('Remote installs');add(page,'p','A deployment grant is specific to one app on one destination. The sender can inspect and cancel only their own ticket.');
 add(page,'pre','app-control market deploy --on DEVICE_ID --arg action=estimate --arg id=flatpak:org.kde.krita\napp-control market compute');
 section('Call an installed cell');add(page,'p','Check the operation and its required right. A cell can be installed without granting you permission to use it.');
 add(page,'pre','ce cell ops machine.stats --json\nce cell call machine.stats Read null --on DEVICE')
}
async function launch(a,op,b,node){
 if(op==='open'&&a.kind==='cell'){if(location.hash!==route(a)){location.hash=route(a);return}}
 let local=where(a).includes(devices.local);node=node||(!local&&where(a)[0])||'';
 let old=b.textContent;b.disabled=true;b.textContent=op==='install'?'Installing…':'Opening…';
 try{
   let v=await api(op,{id:op==='open'&&a.kind!=='site'?uri(a):a.id,node});
   if(op==='install'){await inventory();toast(where(a).includes(devices.local)?'Installed on '+devices.local:v.result||'Installation requested. Refresh to check status.');}
   else if(a.kind==='cell'){let pre=$('#schema');if(pre)pre.textContent=v.result;toast('Cell operations loaded');}
   else toast(node?'Requested on '+deviceLabel(node):'Opening '+a.name)
 }catch(e){toast(e.message)}finally{b.disabled=false;b.textContent=old}
}
async function compute(){
 const panel=add(page,'div','','exchange'),header=add(panel,'div','','row');
 add(header,'h1','Compute');btn(header,'Refresh',draw);
 const board=add(panel,'section','','silicon'),copy=add(board,'div');
 add(copy,'small','ce-net   /   COMPUTE EXCHANGE');
 const title=add(copy,'h2','Reading this device…');
 const meta=add(copy,'p','','fine');
 const stack=add(board,'div','','siliconArt');stack.ariaHidden='true';
 for(let i=0;i<4;i++)add(stack,'i');
 const policy=add(panel,'p','Connecting to the local exchange…','fine');
 const area=add(panel,'section','','ratePlan');
 api('stats',{}).then(v=>{
 title.textContent=v.name;
 meta.textContent=v.cpus+' CPU cores   ·   '+(v.mem_avail_mb/1024).toFixed(1)+' GiB free   ·   '+v.os
 }).catch(()=>title.textContent=devices.local||'Device readings unavailable');
 try{
 const v=await api('compute',{});if(!panel.isConnected)return;
 const options=[['llm_infer','Inference','1,000 tokens','Agents'],['build_task','Build','CPU minute','Sources'],['rpc_slice','Shared memory','GB-hour','Cells']];
 let draft;try{draft=JSON.parse(localStorage.getItem('compute-plan')||'{}')}catch{draft={}}
 let choice=options.find(x=>x[0]===draft.kind)||options[0];
 policy.textContent='Policy on this device · '+({manual_approve_all:'Owner review for every request',org_auto_external_manual:'Owner review for external requests',auto_below_cap:'Automatic approval below the configured limit'})[v.mode]||'Approval policy unavailable';
 const menu=add(area,'div','','rates');add(menu,'h2','Choose a workload');
 const editor=add(area,'div','','bill');add(editor,'small','COST ESTIMATE');
 const price=add(editor,'h2'),formula=add(editor,'p','','fine');
 const qty=add(editor,'label','Quantity'),amount=add(qty,'input');amount.type='number';amount.min='0.01';amount.max='1000000';amount.step='0.01';amount.value=draft.units||10;
 let save=btn(editor,'Save draft',()=>{localStorage.setItem('compute-plan',JSON.stringify({kind:choice[0],units:amount.value}));save.textContent='Saved on this device'},'primary');
 add(editor,'p','Estimates use the device’s configured rates. Saving a draft creates no order or payment.','fine');
 function total(){
 const n=amount.valueAsNumber,r=v.rates[choice[0]];save.disabled=!Number.isFinite(n)||!amount.validity.valid;
 price.textContent=save.disabled?'—':v.currency+' '+(Math.round(n*r*100)/100).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
 formula.textContent=save.disabled?'Enter 0.01 to 1,000,000 units.':n+' × '+v.currency+' '+r+' per '+choice[2];
 save.textContent='Save draft'
 }
 amount.oninput=total;
 for(const opt of options){
 let button=btn(menu,'',()=>{choice=opt;for(const b of menu.querySelectorAll('button'))b.setAttribute('aria-pressed',String(button===b));total()},'rate');
 button.setAttribute('aria-pressed',String(choice===opt));glyph(button,opt[3],23);
 let label=add(button,'div');add(label,'strong',opt[1]);add(label,'p','per '+opt[2],'fine');
 add(button,'strong',v.currency+' '+v.rates[opt[0]].toFixed(2))
 }
 total()
 }catch(e){policy.textContent=e.message;btn(area,'Retry',draw)}
 add(panel,'h2','Install on a device');
 add(panel,'p','Choose an app, then choose Install on device. Access depends on the grant provided by the destination owner.','fine');
 btn(panel,'Browse applications',()=>location.hash='Apps','link')
}
const meshBox=add(document.body,'dialog','','helpPanel meshBox');
meshBox.ariaLabel='Install on device';
const meshActivity=btn($('aside'),'Remote installs',()=>{if(meshBox.open)meshBox.close();else showMesh()},'meshActivity');
let meshTask,meshTimer;
try{meshTask=JSON.parse(localStorage.getItem('meshTask'))}catch{}
meshActivity.hidden=!meshTask;
function showMesh(){
 if(helper.open)helper.close();
 if(task.open)task.close();
 if(!meshBox.open)meshBox.show()
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&meshBox.open)meshBox.close()});
function meshHeader(a){
 meshBox.replaceChildren();
 let row=add(meshBox,'div','','row');add(row,'h2','Install on device');
 let x=btn(row,'×',()=>meshBox.close(),'hide');x.ariaLabel='Close deployment';
 const app=add(meshBox,'div','','meshApp');icon(app,a);
 let name=add(app,'div');add(name,'strong',a.name);add(name,'p',a.key,'fine')
}
function rememberMesh(){
 meshActivity.hidden=!meshTask;
 if(meshTask)localStorage.setItem('meshTask',JSON.stringify(meshTask));else localStorage.removeItem('meshTask')
}
function deploy(a){
 showMesh();
 if(meshTask)return;
 meshHeader(a);
 let form=add(meshBox,'form'),label=add(form,'label','Destination');
 let target=add(label,'select');target.ariaLabel='Destination';
 add(target,'option','Enter ce-net device ID').value='';
 for(let d of devices.targets||[]){
   let item=add(target,'option',d.name+' · '+d.id.slice(0,10)+(d.online?' · Online':d.online===false?' · No reply':''));
   item.value=d.id
 }
 let node=add(form,'input');node.placeholder='64-character ce-net ID';node.ariaLabel='ce-net ID';node.maxLength=64;
 let info=add(form,'p','','fine');
 const policy=add(form,'div','','grant');
 add(policy,'strong','Device owner approval required');
 add(policy,'p','The grant covers this app only. Opening it requires a separate grant.','fine');
 add(policy,'code','market:deploy:'+a.id);
 const submit=add(form,'button','Check access','primary');
 let plan=null;
 function clear(){plan=null;node.hidden=!!target.value;info.textContent=target.value;submit.textContent='Check access'}
 node.oninput=target.onchange=clear;clear();
 form.onsubmit=async e=>{
 e.preventDefault();if(submit.disabled)return;
 const dest=target.value||node.value.trim().toLowerCase();
 if(!/^[0-9a-f]{64}$/.test(dest)){info.textContent='Enter the full ce-net device ID.';return}
 if(plan==='open:'+dest){await launch(a,'open',submit,dest);return}
 const sending=plan===dest;
 target.disabled=node.disabled=submit.disabled=true;info.textContent=sending?'Requesting install…':'Checking the destination and its grant…';
 meshActivity.hidden=false;meshActivity.textContent='Checking device…';
 const job={node:dest,id:a.id};
 meshTask=job;
 try{
 const v=await api('deployment',{...job,action:sending?'install':'estimate'});
 if(!sending){
 reportRemote(a,dest,!!v.installed);
 plan=dest;info.textContent=(v.installed?'Already installed on this device.':(v.download||'Size unknown')+(v.runtime?' + '+v.runtime+' runtime':'')+' · '+(v.disk||'Unknown size')+' on disk')+' · '+v.reference;
 submit.textContent=v.installed?'Open on device':'Install on device';
 if(v.installed)plan='open:'+dest;
 }else{
 job.ticket=v.ticket;rememberMesh();trackMesh(job,v);return
 }
 }catch(e){info.textContent=/no capability|not authorized/i.test(e.message)?'This account has no grant for this app on that device. Nothing was installed.':e.message;plan=null;submit.textContent='Check access'}
 finally{if(!job.ticket){meshTask=null;meshActivity.hidden=true;target.disabled=node.disabled=submit.disabled=false;target.onchange=()=>{submit.hidden=false;clear()};node.oninput=target.onchange}}
 }
}
function trackMesh(job,v){
 clearTimeout(meshTimer);
 const a=pick(job.id);if(!a)return;
 meshHeader(a);add(meshBox,'p','Destination · '+deviceLabel(job.node),'fine').title=job.node;
 const status=add(meshBox,'p','Checking remote install…'),bar=add(meshBox,'progress');bar.max=100;
 const buttons=add(meshBox,'div','','row');btn(buttons,'Hide',()=>meshBox.close());
 const cancel=btn(buttons,'Cancel download',()=>update('cancel'),'danger');
 const retry=btn(buttons,'Reconnect',()=>update('status'));retry.hidden=true;
 function render(r){
 bar.hidden=false;
 const label=({running:'Installing',cancelling:'Cancelling…',cancelled:'Cancelled',error:'Install failed',done:'Installed'})[r.state]||'Waiting';
 meshActivity.textContent=label+' · '+a.name;status.textContent=r.phase==='Downloading'?downloadText(bar,a,r.percent):(r.phase||label)+(r.percent!=null?' · '+r.percent+'%':'');
 if(r.percent!=null)bar.value=r.percent;else bar.removeAttribute('value');
 cancel.hidden=r.state!=='running';retry.hidden=true;
 if(active(r)){meshTimer=setTimeout(()=>update('status'),2500);return}
 bar.hidden=true;buttons.replaceChildren();
 btn(buttons,'Dismiss',()=>{meshTask=null;rememberMesh();meshBox.close()});
 if(r.state==='done')reportRemote(a,job.node,true);
 if(r.state==='done')btn(buttons,'Open',e=>launch(a,'open',e.currentTarget,job.node),'primary');
 if(r.state==='error')add(meshBox,'p','The owner can inspect the install log on the destination.','fine')
 }
 async function update(action){
 clearTimeout(meshTimer);cancel.disabled=retry.disabled=true;
 try{render(await api('deployment',{...job,action}))}
 catch(e){status.textContent=e.message;retry.hidden=false;bar.hidden=true;meshActivity.textContent='Check remote install'}
 finally{cancel.disabled=retry.disabled=false}
 }
 if(v)render(v);else update('status')
}
async function recipes(a){
 let box=add(page,'section','','package'),top=add(box,'div','','row');add(top,'strong','Install options');
 let note=add(box,'p','Looking for a package published for this project…','fine');
 let retry=btn(top,'Check again',check);retry.hidden=true;
 async function check(){
 retry.hidden=true;
 try{
 let r=await api('recipe',{id:a.id});if(!box.isConnected)return;
 let matches=r.ids.map(pick).filter(Boolean);
 note.textContent=({source:'Same GitHub project · Installs the Flathub edition. Review the publisher before installing.',pi:'ce-net AI suggestions · Similar names only. Check each project before choosing.',similar:'Similar names · Source identity has not been confirmed.',unavailable:'No matching desktop package. This source needs an isolated build recipe.'})[r.mode];
 if(r.mode==='unavailable'&&editable(a)&&a.tags?.includes('rust')){
   top.querySelector('strong').textContent='Build from source';
   note.textContent='Test build downloads the locked dependencies and compiles your checkout offline. Compiler work stays in a private cache on this device for faster retries.';
 }
 for(const app of matches){
 const row=add(box,'div','','row');btn(row,app.name+' · '+app.key,()=>location.hash=route(app),'link');
 if(r.mode==='source')actions(row,app);else btn(row,'Inspect',()=>location.hash=route(app))
 }
 }catch(e){note.textContent=e.message;retry.hidden=false}
 }
 return check()
}
function actions(parent,a){
 let hosts=where(a),local=hosts.includes(devices.local),buttons=add(parent,'div','','actions');
 if(active(current)&&current.id===a.id&&current.op==='install'){
   btn(buttons,current.state==='cancelling'?'Cancelling…':'View download',()=>{if(!task.open)activity.click()},'primary');
   return
 }
 const openable=hosts.length||a.onlineOnly||a.kind==='web'||(a.kind==='craft'&&!a.nativeBytes);
 let chooser;if(hosts.length>1){chooser=add(buttons,'select');chooser.ariaLabel='Device';for(let n of hosts)add(chooser,'option',deviceLabel(n)).value=n;chooser.value=local?devices.local:hosts[0]}
 if(openable)btn(buttons,a.kind==='game'?'Play':a.kind==='craft'&&!hosts.length?'Visit publisher':a.kind==='web'?'Open in browser':'Open',e=>launch(a,'open',e.currentTarget,chooser?.value),'primary');
 if(!local&&installable(a))btn(buttons,hosts.length?'Install locally':'Install',()=>transaction(a,'install'),openable?'':'primary');
 if(a.nativeBytes&&local)btn(buttons,'Uninstall',()=>transaction(a,'uninstall'));
 if(editable(a))btn(buttons,'Edit in VS Code',()=>transaction(a,'edit'));
 if(installable(a))btn(buttons,'Install on device',()=>deploy(a));
 if(editable(a)&&(a.nativeBytes||a.tags?.includes('rust')))btn(buttons,'Test build',()=>transaction(a,'build')).title='Compile offline and save the compiler cache on this device';
 if(a.kind==='flatpak'&&devices.managed?.includes(a.id)){
   btn(buttons,'Update',()=>transaction(a,'update'));
   btn(buttons,'Uninstall',()=>transaction(a,'uninstall'));
 }
 if(!local&&['cell','app'].includes(a.kind))add(buttons,'span','Requires an isolated adapter','fine');
}
async function social(p,a){
 let title=add(p,'h2','Reviews & discussion'),summary=add(p,'p','Loading…','fine'),thread=add(p,'div'),form=add(p,'form'),mode=add(form,'div','','row');
 let by=add(mode,'input');by.required=true;by.maxLength=48;by.placeholder='Name or team';by.value=localStorage.getItem('review-by')||'';
 let rating=add(mode,'select');rating.ariaLabel='Rating';for(let n of [0,5,4,3,2,1])add(rating,'option',n?'★'.repeat(n)+'   '+n:'Discussion').value=n;
 let body=add(form,'textarea');body.maxLength=200;body.required=true;body.rows=3;body.placeholder='Ask a question or share your experience…';
 let info=add(form,'p','Shared with the mesh. Names are self-reported. Keep private details out.','fine'),buttons=add(form,'div','','row'),submit=add(buttons,'button','Post','primary');
 const draftKey='review-draft:'+a.id;
 try{const d=JSON.parse(localStorage.getItem(draftKey));if(d){body.value=d.body;rating.value=d.rating}}catch{}
 const saveDraft=()=>{if(!parent)localStorage.setItem(draftKey,JSON.stringify({body:body.value,rating:rating.value}))};
 body.oninput=rating.onchange=saveDraft;
 let parent='';let cancel=btn(buttons,'Cancel reply',()=>reply(null));cancel.hidden=true;
 function reply(r){if(r&&!parent){saveDraft();body.value=''}parent=r?.rec_id||'';rating.disabled=cancel.hidden=!!r;cancel.hidden=!r;rating.value=0;if(!r){try{let saved=JSON.parse(localStorage.getItem(draftKey));body.value=saved?.body||'';rating.value=saved?.rating||0}catch{body.value=''}}body.placeholder=r?'Reply to '+r.data.by:'Ask a question or share your experience…';body.focus()}
 async function refresh(){
   let rows=await api('reviews',{id:a.id});let ratings=rows.filter(x=>!x.data.parent&&Number.isInteger(x.data.stars)&&x.data.stars>=1&&x.data.stars<=5);
   title.textContent='Reviews & discussion';summary.textContent=ratings.length?(ratings.reduce((n,x)=>n+Number(x.data.stars),0)/ratings.length).toFixed(1)+' ★  ·  '+ratings.length+' ratings':'No ratings yet';
   thread.replaceChildren();
   if(ratings.length){
     let dist=add(thread,'div','','distribution');
     for(let stars of [5,4,3,2,1]){
       let n=ratings.filter(r=>r.data.stars===stars).length;
       add(dist,'span',stars+' ★');let bar=add(dist,'progress');bar.max=ratings.length;bar.value=n;bar.ariaLabel=stars+' stars';add(dist,'span',n)
     }
   }
   for(let row of rows.filter(x=>!x.data.parent||!rows.some(y=>y.rec_id===x.data.parent))){
     let box=add(thread,'article','','post');add(box,'strong',row.data.by+(row.data.stars?'    '+'★'.repeat(Math.min(5,Math.max(0,+row.data.stars||0))):''));if(row.data.version)add(box,'small','  ·  '+row.data.version,'fine');add(box,'p',row.title);
     btn(box,'Reply',()=>reply(row),'link');
     for(let r of rows.filter(x=>x.data.parent===row.rec_id).reverse()){let item=add(box,'div','','reply');add(item,'strong',r.data.by);add(item,'p',r.title)}
   }
 }
 form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;try{await api('post',{id:a.id,by:by.value,body:body.value,parent,version:a.version||'',stars:+rating.value});localStorage.setItem('review-by',by.value);if(!parent)localStorage.removeItem(draftKey);body.value='';reply(null);await refresh();toast('Saved to the local board. Peer delivery is best effort.')}catch(e){info.textContent=e.message}finally{submit.disabled=false}};
 try{await refresh()}catch(e){summary.textContent=e.message}
}
function bytes(s){let m=/([\d.]+)\s*([kKMGT]?B)/.exec(s||'');return m?Number(m[1])*({B:1,kB:1e3,KB:1e3,MB:1e6,GB:1e9,TB:1e12}[m[2]]||0):0}
function packageInfo(a){
 let p=add(page,'div','','package'),top=add(p,'div','','row'),name=add(top,'strong','Checking download…'),estimate=add(top,'span','','fine');
 let speed=add(p,'input');speed.type='range';speed.min=1;speed.max=200;speed.value=localStorage.getItem('networkSpeed')||25;speed.setAttribute('aria-label','Estimate connection speed in Mbps');
 let info=add(p,'p','','fine');
 (async()=>{try{
 const pending=a.estimate??=api('estimate',{id:a.id});
 let v;try{v=await pending}finally{if(a.estimate===pending)delete a.estimate}
 a.plan=v;
 name.textContent=(v.download||'Size unavailable')+(v.runtime?' + '+v.runtime+' runtime':'')+'   ·   '+(v.disk||'Unknown')+' on disk';
 speed.oninput=()=>{localStorage.setItem('networkSpeed',speed.value);let n=bytes(v.download)+bytes(v.runtime),t=Math.ceil(n*8/1e6/speed.value);estimate.textContent=speed.value+' Mbps · '+(t?'about '+(t>90?Math.ceil(t/60)+' min':t+' s')+' before setup':'No estimate')};speed.oninput();
 info.textContent='User container  ·  '+v.right+'  ·  Access requires a grant';

 }catch(e){name.textContent=e.message;speed.hidden=true}})();
 return p
}
const task=$('#transaction'),activity=btn($('header'),'Downloads',()=>{if(helper.open)helper.close();if(meshBox.open)meshBox.close();if(task.open)task.close();else{task.show();if(view?.details.open)view.log.scrollTop=view.log.scrollHeight}},'activity');
activity.hidden=true;
let current=null,view=null,checking=false,submitting=false,refreshTask;
const active=j=>j&&['running','cancelling'].includes(j.state);
const verbs={build:'Test build',edit:'Prepare source',install:'Install',update:'Update',uninstall:'Uninstall'};
function makeTask(a,op){
 task.replaceChildren();let head=add(task,'div','','taskHead');icon(head,a);
 let col=add(head,'div');add(col,'strong',a.name);let status=add(col,'p',verbs[op]+' on this device','fine');
 let clock,steps,unit;
 if(op==='build'){
   clock=add(head,'time','','buildTime');clock.title='Elapsed time';
   steps=add(task,'ol','','buildSteps');steps.ariaLabel='Build stages';
   for(const stage of ['Source','Dependencies','Compile'])add(steps,'li',stage)
 }
 let hide=btn(head,'×',()=>task.close(),'hide');hide.ariaLabel='Close';
 let message=add(task,'p','','message'),bar=add(task,'progress');bar.max=100;bar.hidden=true;
 if(steps){unit=add(task,'code','','buildUnit');unit.hidden=true}
 let details=add(task,'details');add(details,'summary','Command & details');let log=add(details,'pre');
 details.ontoggle=()=>{if(details.open)log.scrollTop=log.scrollHeight};
 let row=add(task,'div','','taskActions');
 return {status,message,bar,details,log,row,clock,steps,unit}
}
function buildProgress(ui,j,lines=[]){
 const running=j.state==='running';
 if(!ui.steps)return;
 ui.bar.hidden=true;
 const start=Number(j.ticket.slice(0,-6)),seconds=Math.floor((Date.now()-start)/1000);
 ui.clock.hidden=!running||!Number.isFinite(seconds)||seconds<0;
 if(!ui.clock.hidden)ui.clock.textContent=Math.floor(seconds/60)+'m '+String(seconds%60).padStart(2,'0')+'s';
 let phase=ui.phase||0;
 for(const entry of lines){
   if(/Checking Cargo.lock|cargo fetch --locked|Updating crates.io|Updating git repository|^ +Downloaded /.test(entry))phase=Math.max(phase,1);
   if(/cargo build --frozen|^ +Compiling /.test(entry))phase=2;
   const match=entry.match(/^ +(?:Compiling|Downloaded) ([\w.+-]+ v[\w.+-]+)/);
   if(match)ui.latest=match[1]
 }
 ui.phase=phase;
 ui.steps.hidden=!running&&j.state!=='done';
 [...ui.steps.children].forEach((step,i)=>{
   step.className=i<phase||j.state==='done'?'passed':phase===i?'now':'';
   if(running&&i===phase)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current')
 });
 ui.unit.hidden=true;
 if(running){
   ui.message.textContent=['Preparing the checkout…','Preparing locked dependencies…','Compiling offline'][phase];
   if(ui.latest){ui.unit.textContent=ui.latest;ui.unit.hidden=false}
 }else if(j.state==='error'){
   const cause=lines.find(line=>/^error(?:\[\w+\])?:/.test(line));
   if(cause){ui.unit.textContent=cause.slice(0,220);ui.unit.hidden=false}
 }
}
async function transaction(a,op){
 if(meshBox.open)meshBox.close();
 if(helper.open)helper.close();
 if(submitting||active(current)){if(!task.open)task.show();return}
 if(current){localStorage.setItem('finished',current.ticket);current=null;activity.hidden=true}
 const ui=makeTask(a,op);view=ui;
 if(!task.open)task.show();
 if(op==='install'||op==='edit'||op==='build'){
   submitting=true;ui.message.textContent=op==='build'?'Preparing an isolated build…':op==='edit'?'Preparing source…':'Starting install…';btn(ui.row,'Hide',()=>task.close());
   try{
     const j=await api(op,{id:a.id});view=null;renderTask(j);if(automatic.checked)coachTask(a,j)
   }catch(e){
     ui.message.textContent=e.message;ui.row.replaceChildren();btn(ui.row,'Dismiss',()=>task.close());btn(ui.row,'Try again',()=>transaction(a,op),'primary')
   }finally{submitting=false;pollTask()}
   return
 }
 ui.message.textContent='Checking package…';
 btn(ui.row,'Dismiss',()=>task.close());
 try{
 const v=op==='uninstall'?{reference:a.plan?.reference||a.key}:await (a.estimate||api('estimate',{id:a.id}));
 if(view!==ui)return;
 ui.message.textContent=op==='uninstall'?'Remove this installation and keep your app data. Copies on other devices stay in place.':'Download · '+(v.download||'Unknown')+(v.runtime?' + '+v.runtime+' runtime':'')+'. Graphics drivers and language packs can add to the total.';
 ui.log.textContent=a.nativeBytes?'Archive the installed release. Projects and app data are kept.':'$ flatpak '+op+' --user --assumeyes '+(op==='install'?'flathub ':'')+v.reference;
 let start=btn(ui.row,verbs[op],async()=>{
 start.disabled=true;submitting=true;
 ui.message.textContent='Starting '+verbs[op].toLowerCase()+'…';
 try{
 const j=await api(op,{id:a.id});
 view=null;renderTask(j);pollTask()
 }catch(e){ui.message.textContent=e.message;start.disabled=false;pollTask()}finally{submitting=false}
 },op==='uninstall'?'danger':'primary')
 }catch(e){ui.message.textContent=e.message}
}
async function coachTask(a,j){
 if(a.kind==='pkg'||!['install','edit'].includes(j.op))return;
 try{
 const q=j.op==='edit'?'I requested an editable source checkout. In one short sentence explain what to inspect first in this project. Do not claim any task succeeded.':'I requested installation. Suggest the first useful thing to do in this app in one short sentence. Do not claim installation succeeded.';
 const result=await api('copilot',{id:a.id,question:q});
 if(result.tool==='status'||current?.ticket===j.ticket&&['cancelled','error'].includes(current.state))return;
 remember(a,'ce-net AI',result.answer);
 if(current?.ticket===j.ticket&&view){
 const hint=add(task,'div','','advice');add(hint,'strong','ce-net AI · '+a.name);add(hint,'p',result.answer)
 }
 }catch{}
}
function downloadText(bar,app,pct){
 if(pct==null)return 'Downloading…';
 const parts=['Downloading',pct+'%'];
 const now=performance.now(),size=app?.nativeBytes;
 if(size){
   parts.push((size*pct/1e8).toFixed(1)+' / '+(size/1e6).toFixed(1)+' MB');
   if(!bar.sample||pct<bar.sample.last)bar.sample={start:pct,last:pct,at:now};
   const sample=bar.sample;
   sample.last=pct;
   const elapsed=(now-sample.at)/1000,delta=pct-sample.start;
   if(elapsed>=1&&delta>0&&pct<100){
     const seconds=Math.ceil((100-pct)*elapsed/delta);
     parts.push('About '+(seconds<60?seconds+'s':Math.ceil(seconds/60)+' min')+' left')
   }
 }
 return parts.join(' · ')
}
function renderTask(j){
 let fresh=current?.ticket!==j.ticket||!view,changed=current?.state!==j.state;
 if(fresh){view=makeTask(pick(j.id)||j,j.op);view.log.textContent='Waiting for the worker…';view.details.open=j.op==='build'||j.op==='edit'||!!pick(j.id)?.nativeBytes}
 if(j.advice&&j.advice.state!=='off'&&(fresh||!current?.advice)){
   presentHelp(j.advice,j.name+' · '+verbs[j.op],j.op);
   const advice=add(task,'div','','advice');add(advice,'strong',j.advice.answer?'ce-net AI guidance':'Suggested check');add(advice,'p',j.advice.answer||j.advice.hint);
   btn(advice,'Ask a follow-up',toggleHelp,'link')
 }
 current=j;activity.hidden=false;
 let {row,status,message,log,bar}=view;
 let running=active(j);
 const label={running:{build:'Testing build',edit:'Preparing source',install:'Installing',update:'Updating',uninstall:'Removing'}[j.op],cancelling:'Cancelling…',cancelled:'Cancelled',error:'Couldn’t finish',done:{build:'Build passed',edit:'Source ready',install:'Installed',update:'Updated',uninstall:'Uninstalled'}[j.op]}[j.state];
 activity.textContent=label+' · '+j.name;
 if(fresh||changed){
 if(j.op==='install'&&screen.startsWith('item/')&&pick(j.id)&&decodeURIComponent(screen.slice(5))===j.id)refreshActions(pick(j.id));
 status.textContent=label;message.textContent=running?(j.op==='build'?'Checking locked dependencies…':j.op==='edit'?'Preparing your workspace…':'Preparing packages…'):(j.state==='error'?j.result:j.state==='cancelled'?'Stopped. You can try again at any time.':j.op==='uninstall'?'Saved data was kept.':['edit','build'].includes(j.op)?j.result:'Finished on this device.');
 bar.hidden=!running;bar.removeAttribute('value');row.replaceChildren();
 if(running){
 btn(row,'Hide',()=>task.close());
 if(j.state==='running'){
 let cancel=btn(row,'Cancel download',async()=>{
 cancel.disabled=true;try{const v=await api('cancel',{id:j.id,ticket:j.ticket});renderTask(v)}catch(e){message.textContent=e.message;cancel.disabled=false}
 },'danger');
 if(j.op==='uninstall')cancel.textContent='Cancel removal';if(j.op==='build'){cancel.textContent='Cancel build';cancel.title='Stop compilation and keep completed work for the next build'}if(j.op==='edit')cancel.textContent='Cancel checkout';
 }
 }else{
 btn(row,'Dismiss',()=>{localStorage.setItem('finished',j.ticket);task.close();activity.hidden=true;current=null;view=null});
 if(j.state!=='done'&&pick(j.id))btn(row,j.op==='build'&&j.state==='cancelled'?'Resume build':'Try again',()=>transaction(pick(j.id),j.op),'primary');
 if(j.state==='done'&&j.op==='install'&&pick(j.id))btn(row,'Open',e=>launch(pick(j.id),'open',e.currentTarget),'primary');
 }
 if(j.op==='build'&&['error','done'].includes(j.state)&&editable(pick(j.id)||{}))btn(row,'Edit in VS Code',()=>transaction(pick(j.id),'edit'));
 if(!view.details.querySelector('button'))btn(view.details,'Open terminal',()=>api('terminal',{id:j.id}).catch(e=>toast(e.message)));
 }
 if(j.op==='build')buildProgress(view,j)
}
async function pollTask(){
 if(checking)return;
 clearTimeout(refreshTask);checking=true;
 try{
 const previous=current;
 let j=await api('job',{});
 if(submitting||current!==previous)return;
 if(!j||j.ticket===localStorage.getItem('finished'))return;
 if(!active(j)&&current?.ticket===j.ticket&&!active(current)&&(!j.advice||current.advice))return;
 const finished=active(current)&&!active(j);
 renderTask(j);
 if(finished&&pick(j.id))remember(pick(j.id),'Market',j.state==='done'?j.result:j.state==='cancelled'?'Cancelled.':j.result||j.state);
 if(finished&&j.op!=='edit')inventory().then(()=>{
   if(pick(j.id)?.kind==='flatpak'&&screen.startsWith('item/')&&decodeURIComponent(screen.slice(5))===j.id){
     const old=$('.lead + .package');
     if(old){const updated=packageInfo(pick(j.id));old.replaceWith(updated)}
   }
 }).catch(e=>toast(e.message));
 const ui=view;
 let progress=await api('progress',{id:j.id});
 if(ui!==view||!progress.lines.length)return;
 const follow=ui.log.scrollHeight-ui.log.scrollTop-ui.log.clientHeight<12;
 const text=progress.lines.filter(line=>!/^\s*#*\s*\d+(?:\.\d+)?%\s*$/.test(line)).join('\n')||progress.phase||'Working…';
 if(ui.log.textContent!==text){ui.log.textContent=text;if(ui.details.open&&follow)ui.log.scrollTop=ui.log.scrollHeight}
 if(j.op==='build'){if(current.state===j.state)buildProgress(ui,j,progress.lines);return}
 if(j.state==='running'&&current.state==='running'){
 const line=progress.lines.at(-1),step=line.match(/(\d+)\/(\d+)/),speed=line.match(/([\d.]+)\s*([kKMGT]?B\/s)/),eta=line.match(/\d+:\d+\s*$/);
 if(progress.phase==='Downloading'&&progress.percent!=null){
   ui.bar.value=progress.percent;ui.message.textContent=downloadText(ui.bar,pick(j.id),progress.percent);return
 }
 if(progress.phase&&progress.percent==null){ui.bar.removeAttribute('value');ui.message.textContent=progress.phase}
 if(progress.percent!=null){ui.bar.value=progress.percent;ui.message.textContent=[step?'Step '+step[1]+' of '+step[2]:'Downloading',progress.percent+'%',speed?speed[1]+' '+speed[2]:'',eta?eta[0]+' left in step':''].filter(Boolean).join('  ·  ')}
 }

 }catch(e){if(view&&active(current))view.message.textContent='Reconnecting to Market…'}
 finally{checking=false;refreshTask=setTimeout(pollTask,active(current)?800:6000)}
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&task.open)task.close()});
function versions(a){
 let panel=add(page,'div','','package');add(panel,'strong','Versions');
 api('versions',{id:a.id}).then(v=>{for(let release of v.versions){if(release.active)a.version=release.version;
 let row=add(panel,'div','','row');add(row,'span',release.label+(release.active?'   ·   Default':''));btn(row,release.online?'Play online':'Play',()=>api('play',{id:a.id,version:release.version}).catch(e=>toast(e.message)));
 if(!release.active)btn(row,'Make default',()=>api('select',{id:a.id,version:release.version}).then(draw).catch(e=>toast(e.message)))
 }}).catch(e=>add(panel,'p',e.message,'fine'))
}
function commandIntent(input,a){
 let s=input.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ').replace(/^(?:please,? |(?:could|can|would|will) you (?:please )?|i want you to |help me )+/,'').replace(/(?:,? (?:please|for me|now|on this (?:device|computer|machine)|using ai))+$/,'');
 // Match a whole target after the verb, never the verb or a fragment of another listing.
 if(a)for(const label of [a.name,a.key]){
   if(!label)continue;
   const name=label.toLowerCase(),i=s.lastIndexOf(' '+name);
   if(i<0)continue;
   const rest=s.slice(i+1+name.length);
   if(rest&&!rest.startsWith(' '))continue;
   s=s.slice(0,i)+' it'+rest;break
 }
 s=s.replace(/^get (it|this app|this) installed$/,'install $1').replace(/^(?:set|setup) (it|this app|this) up$/,'install $1').replace(/^(?:clone|download|get) (?:the )?(?:source ?code|source|repo) (?:of|for) it$/,'download the source');
 if(/^(?:test build|test the build|build|compile|check the build)(?: it| this| the app| this app| the project| from source| it from source)?$/.test(s))return 'build';
 if(/^(?:install|instal|isntall|download and install|setup|set up)(?: (?:it|this|this app|the app|this application|it locally|it here))?$/.test(s))return 'install';
 if(/^(?:download|clone|get) (?:the |its )?(?:source ?code|source|repo)(?: and|,)? (?:open|edit)(?: it)? (?:in|with) (?:vs ?code|visual studio code)$/.test(s))return 'edit';
 if(/^(?:open|launch|start)(?: (?:it|this|this app|the app))?$/.test(s))return 'open';
 if(/^(?:(?:open|edit|clone|download|get|show)(?: (?:it|this|this app|the app|the source|source|source code|the source code|its source code|the project|the repo))? (?:in|with) (?:vs ?code|visual studio code)|(?:clone|download|get|edit|open|show) (?:the |its )?(?:source|source code|repository|repo)|edit it|edit|vs ?code)$/.test(s))return 'edit';
 if(/^(?:cancel|stop)(?: (?:it|download|the download|installation|the installation))?$/.test(s))return 'cancel';
 if(/^(?:show|open)(?: me)?(?: the| its)? terminal$/.test(s))return 'terminal';
 if(/^(?:show|open)(?: the)? (?:log|progress|download)$/.test(s))return 'progress';
 return ''
}
function messages(a){
 try{return JSON.parse(localStorage.getItem('conversation:'+a.id)||'[]')}catch{return []}
}
function remember(a,role,value){
 const rows=messages(a);rows.push({role,value});
 try{localStorage.setItem('conversation:'+a.id,JSON.stringify(rows.slice(-24)))}catch{}
 for(const list of document.querySelectorAll('.conversation'))if(list.dataset.id===a.id)renderChat(list,a)
}
function renderChat(list,a){
 list.replaceChildren();
 for(const r of messages(a)){
 let item=add(list,'div','',r.role==='You'?'utterance mine':'utterance');add(item,'small',['Pi · local','Local AI'].includes(r.role)?'ce-net AI':r.role.replace(/^ce-net /i,'ce-net '));add(item,'p',r.value)
 }
 list.scrollTop=list.scrollHeight
}
async function talk(a,value){
 const op=commandIntent(value,a);
 remember(a,'You',value);
 let response;
 try{
 if(['cancel','progress','terminal'].includes(op)){
   if(!current||current.id!==a.id)response='No active task for '+a.name+'.';
   else if(op==='terminal'){await api('terminal',{id:a.id});response='Requested the task log in Terminal.'}
   else if(op==='cancel'&&current.state==='running'){
     renderTask(await api('cancel',{id:a.id,ticket:current.ticket}));response='Cancellation requested.'
   }else{
     if(helper.open)helper.close();if(!task.open)task.show();view.details.open=true;response='Showing the task log.'
   }
 }else if(op==='open'){
   if(a.kind==='pkg'||a.kind==='repo')response='Choose a published app under Install options, or ask me to open the source in VS Code.';
   else{const result=await api('open',{id:a.id});response=result.result||'Launch requested.'}
 }else{
   if(op==='install'&&where(a).includes(devices.local))response=a.name+' is already installed here. Say “open it” to launch.';
   else{
     const result=await api('copilot',{id:a.id,question:value,grant:op||'owner'});
     if(result.job){
       if(helper.open)helper.close();
       const latest=await api('job',{});
       if(latest?.ticket===result.job.ticket){
         renderTask(latest);
         view.details.open=true;
         if(!task.open)task.show();
         await pollTask()
       }
     }
     if(result.job&&current?.ticket===result.job.ticket&&!active(current)){result.answer=current.result||current.state;inventory().catch(e=>toast(e.message))}
     remember(a,result.tool?'ce-net AI · Pi · '+result.tool:'ce-net AI · Pi',result.answer);
     return result.answer
   }
 }
 }catch(e){response=e.message}
 remember(a,'Market',response);return response
}
const installable=a=>a.kind==='flatpak'||!!a.nativeBytes;
const editable=a=>a.kind!=='pkg'&&a.github?.length===1;
function conversation(box,a){
 const list=add(box,'div','','conversation');list.dataset.id=a.id;list.setAttribute('aria-live','polite');renderChat(list,a);
 const form=add(box,'form'),input=add(form,'input');input.placeholder='Install it, open in VS Code, or ask a question…';input.maxLength=500;input.required=true;
 const send=add(form,'button','Ask ce-net AI'),state=add(box,'small','','fine');
 form.onsubmit=async e=>{
   e.preventDefault();let value=input.value.trim();if(!value||send.disabled)return;
   input.value='';send.disabled=true;state.textContent='ce-net AI · Running Pi through ai.agents…';
   try{await talk(a,value)}finally{send.disabled=false;state.textContent='';input.focus()}
 }
}
function guide(a,ready){
 let box=add(page,'div','','package'),top=add(box,'div','','row');add(top,'strong',a.kind==='pkg'?'App guide':'ce-net AI · '+a.name);
 const toggle=btn(top,'',()=>{localStorage.setItem('guides',enabled()?'off':'on');draw()});
 function enabled(){return localStorage.getItem('guides')!=='off'}
 toggle.textContent=enabled()?'Turn off':'Enable ce-net AI';
 if(!enabled()){conversation(box,a);return}
 let copy=add(box,'p','Checking saved guides…'),tags=add(box,'div','','row'),status=add(box,'small','','fine');
 const start=setTimeout(async()=>{await ready;if(!box.isConnected)return;
 try{let v=await api('assist',{mode:'guide',id:a.id});copy.textContent=v.guide.summary+' '+v.guide.first_step;
 status.textContent='AI-generated   ·   '+v.source;for(let tag of v.guide.tags)add(tags,'span',tag,'pill');
 a.search+=' '+v.guide.tags.join(' ').toLowerCase()
 }catch(e){copy.textContent=e.message}},650);
 conversation(box,a)
}
function detail(a){
 if(!a){add(page,'h1','App unavailable');return}
 track(a);let lead=add(page,'div','','lead');icon(lead,a);
 let text=add(lead,'div');add(text,'p',kind(a)+'   /   '+a.category,'fine');add(text,'h1',a.name);add(text,'p',a.summary);
 if(where(a).length)add(text,'div',installedLabel(a),'installed');
 let controls=add(lead,'div');controls.id='controls';actions(controls,a);
 if(a.kind==='flatpak')packageInfo(a);
 if(a.nativeBytes){
   const release=add(page,'div','','release');add(release,'strong',a.version+' · '+Math.ceil(a.nativeBytes/1e6)+' MB');
   add(release,'span','Linux x86-64 · Signature checked at install · Private display · No network','fine');
 }
 if(['emberwild','spacegame'].includes(a.key))versions(a);
 if(a.kind==='pkg')add(page,'p',(a.version||'Version unknown')+' · Distribution package','fine');
 const ready=['repo','pkg'].includes(a.kind)?recipes(a):null;
 if(['flatpak','pkg','repo','web','craft','game'].includes(a.kind))guide(a,ready);
 else{const thread=add(page,'section','','package');add(thread,'strong','ce-net AI · '+a.name);conversation(thread,a)}
 if(a.github?.length){
 const url='/readme/'+a.github[0].replace('/','__')+'.png', preview=add(page,'details');
 preview.hidden=true;add(preview,'summary','GitHub README preview');
 const img=add(preview,'img');img.alt='Isolated capture of the project README';img.style.maxWidth='100%';img.onload=()=>{preview.hidden=false;preview.open=!a.images.length};img.src=url;
 }
 if(a.images.length){
   let shots=add(page,'div','','shots');
   for(let url of a.images){let b=btn(shots,'',()=>{$('#full').src=url;$('#lightbox').showModal()});let i=add(b,'img');b.className='loadingShot';i.onload=()=>b.className='';i.alt=a.name+' screenshot';i.loading='lazy';i.onerror=()=>{b.remove();if(!shots.children.length)shots.textContent='Screenshots unavailable offline.'};i.src=url}
 }
 let tags=add(page,'div','','row');for(let t of [a.license,...(a.tags||[])].filter(Boolean).slice(0,7))add(tags,'span',t,'pill');
 if(a.related&&pick(a.related))btn(tags,'View backend cell',()=>location.hash=route(pick(a.related)),'link');
 if(a.ops?.length){section('Capabilities');let r=add(page,'div','','row');for(let op of a.ops)if(typeof op==='string')add(r,'span',op,'pill')}
 if(a.kind==='cell'&&where(a).length){let pre=add(page,'pre','Open to inspect the operation schema and required rights.');pre.id='schema'}
 let columns=add(page,'section','','split');columns.style.marginTop='28px';let reviews=add(columns,'div');social(reviews,a);
 let tech=add(columns,'div');add(tech,'h2','Details');
 let code=add(tech,'pre',uri(a)+'\n'+a.id);btn(tech,'Copy link',async()=>{await navigator.clipboard.writeText(uri(a));toast('Copied '+uri(a))});
 if(a.url){let src=add(tech,'a','Publisher ↗','link');src.href=a.url;src.target='_blank';src.rel='noopener noreferrer'}
 if(a.repo)add(tech,'p','Source · repo:'+a.repo,'fine');
 for(let repo of a.github||[]){let link=add(tech,'a','Source · '+repo+' ↗','link');link.href='https://github.com/'+repo;link.target='_blank';link.rel='noopener noreferrer'}
 sectionAgent(tech,a);
}
function sectionAgent(p,a){
 add(p,'h3','For agents').style.marginTop='22px';
 let lines=['ce-store show '+a.id];if(installable(a))lines.push('ce-store install '+a.id+' --yes');
 if(editable(a))lines.push('app-control market edit --arg id='+a.id);
 if(a.kind==='cell'){lines.push('ce cell ops '+a.key);if(where(a).length)lines.push('ce cell call '+a.key+' <OP> <JSON> --on '+where(a)[0])}
 else if(!['pkg','repo'].includes(a.kind))lines.push('ce-store open '+uri(a));add(p,'pre',lines.join('\n'));
}
function directoryResults(query){
 const block=add(page,'section');add(block,'h2','Distribution packages');
 const hint=add(block,'p','Searching Debian and Nixpkgs…','fine');
 const grid=add(block,'div','','grid'),more=btn(block,'Load more packages',append);
 let offset=0;
 async function append(){
   if(more.disabled||!block.isConnected)return;
   more.disabled=true;
   try{
     const data=await api('directory',{query,offset});
     if(!block.isConnected)return;
     for(const a of data.rows)card(grid,a);
     offset=data.next;
     hint.textContent=grid.childElementCount?'Debian and Nixpkgs · '+data.total.toLocaleString()+' indexed · Package information only':'No matching packages';
     more.hidden=!data.more;
     more.textContent='Load more packages';
     if(data.more)watchMore(more,append,true);
   }catch(e){hint.textContent=e.message;more.textContent='Retry'}
   finally{more.disabled=false}
 }
 append()
}
let boardDestination='';
function deviceDirectory(){
 const view=add(page,'div','','deviceDirectory');
 const heading=add(view,'div','','libTitle');add(heading,'h1','Devices');
 const targets=devices.targets||[],online=targets.filter(t=>t.online);
 if(!devices.local)return add(view,'p','Looking for app-control devices…','fine');
 const summary=add(view,'div','','deviceSummary');
 const mark=add(summary,'div','','deviceMark');glyph(mark,'Devices',30);
 const summaryText=add(summary,'div');
 add(summaryText,'strong',devices.local);
 add(summaryText,'p','This device · '+online.length+' remote '+(online.length===1?'device':'devices')+' online');
 function copy(parent,id){
   btn(parent,'Copy ID',async()=>{
     try{await navigator.clipboard.writeText(id);toast('Device ID copied')}
     catch{window.prompt('Device ID',id)}
   }).title=id
 }
 if(devices.localId)copy(summary,devices.localId);
 const grid=add(view,'div','','deviceList');
 for(const target of [...online,...targets.filter(t=>!t.online)]){
   const card=add(grid,'section','','deviceCard');
   const row=add(card,'div','','libTitle');
   const state=add(row,'span',target.online?'Online':target.online===false?'No reply':'Registered',target.online?'presence present':'presence');
   state.title=target.online?'App control answered with this device ID':'No verified app-control reply';
   add(row,'span',({darwin:'macOS',linux:'Linux',windows:'Windows'})[target.platform]||'ce-net','fine');
   add(card,'h2',target.name||'Device');
   const id=add(card,'code',target.id);id.title='Check the full ID before sharing access.';
   const tools=add(card,'div','','deviceActions');
   if(target.online)btn(tools,'Open a board',()=>{
     boardDestination=target.id;location.hash='Boards'
   },'primary');
   copy(tools,target.id)
 }
 if(!targets.length)add(view,'p',devices.localId?'No other devices found. Refresh after another device starts app-control.':'Device discovery is unavailable. Check app-control and refresh.');
 if(devices.remaining)add(view,'p',devices.remaining+' more devices advertised. Only 16 are checked per refresh.','fine');
 const help=add(view,'div','','deviceHelp');
 add(help,'h2','Access and permissions');
 add(help,'p','Device names are self-reported. Check the ID with the owner. Each board, private library or installation needs its own ce-net grant.');
 btn(help,'Shared tasks',()=>location.hash='Boards');btn(help,'Private apps',()=>location.hash='Library')
}
function sharedBoard(){
 const container=add(page,'div','','boardView'),head=add(container,'div','','libTitle');
 add(head,'h1','Shared tasks');
 const copy=btn(head,'Copy board link',async()=>{
   try{await navigator.clipboard.writeText(address);toast('Link copied. Anyone joining needs a board grant.')}
   catch{window.prompt('Copy board link',address)}
 });
 const bar=add(container,'form','','boardRow boardPicker'),destination=add(bar,'select'),picker=add(bar,'input');
 destination.ariaLabel='Board device';
 function destinations(){
   const current=destination.value;
   destination.replaceChildren();
   add(destination,'option','This device').value='';
   for(const d of devices.targets||[])if(d.online)add(destination,'option',d.name+' · '+d.id.slice(0,10)).value=d.id;
   if(current&&![...destination.options].some(o=>o.value===current))add(destination,'option','Device · '+current.slice(0,12)).value=current;
   destination.value=current
 }
 destinations();destination.onfocus=destinations;
 destination.onchange=()=>{
   picker.value=picker.value.trim().split('/').pop()||'team';
   picker.focus();picker.select()
 };
 function reflectDevice(id){
   if(id&&![...destination.options].some(o=>o.value===id))add(destination,'option','Device · '+id.slice(0,12)).value=id;
   destination.value=id
 }
 function boardAddress(){
   const name=picker.value.trim();
   return destination.value&&!name.includes('/')?'ce://board/'+destination.value+'/'+name:name
 }
 picker.oninput=()=>{
   const link=picker.value.trim().match(/^ce:\/\/board\/([a-f0-9]{64})\/([a-z0-9][a-z0-9-]{0,39})$/);
   if(link){reflectDevice(link[1]);picker.value=link[2]}
 };
 picker.placeholder='Board name or ce://board/…';picker.ariaLabel='Board name or link';picker.maxLength=120;
 const open=add(bar,'button','Open board');open.type='submit';
 const summary=add(container,'div','','boardSummary'),info=add(summary,'div');
 const title=add(info,'h2'),host=add(info,'p'),count=add(summary,'strong'),progress=add(summary,'progress');
 progress.ariaLabel='Completed tasks';
 const entry=add(container,'div','','boardRow'),input=add(entry,'textarea');
 input.ariaLabel='New tasks';input.placeholder='Add a task or paste a list from Studio, one per line';input.rows=2;
 const submit=btn(entry,'Add tasks',send,'primary');
 const tools=add(container,'div','','libTitle'),status=add(tools,'span','','fine');
 status.role='status';
 const refresh=btn(tools,'Refresh',()=>sync());
 const list=add(container,'div','','taskRows');
 add(container,'p','Read, add and complete each require a separate ce-net grant. A board link only identifies the device and board.','fine');
 let src,address,selected,busy=false,previous='',pending,timeout,attempts=0;
 function choose(value){
   const m=value.match(/^(?:ce:\/\/board\/([a-f0-9]{64})\/)?([a-z0-9][a-z0-9-]{0,39})$/);
   if(!m){toast('Use a lowercase board name, numbers and hyphens, or paste a board link.');return false}
   src={node:m[1]||'',space:m[2]};selected=value;picker.value=title.textContent=m[2];reflectDevice(src.node);
   address='';copy.disabled=true;previous='';pending=null;attempts=0;
   list.replaceChildren();host.textContent=m[1]?'Checking device…':'This device';count.textContent='';progress.hidden=true;
   sync();return true
 }
 bar.onsubmit=e=>{e.preventDefault();if(busy||input.value.trim()&&!confirm('Switch boards and discard the tasks you haven’t added?'))return;
   if(choose(boardAddress()))input.value=''
 };
 function send(){
   const items=input.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
   if(!items.length||items.length>12||items.some(s=>new TextEncoder().encode(s).length>240))return toast('Add 1–12 tasks of up to 240 bytes each.');
   if(new TextEncoder().encode(JSON.stringify(items)).length>3800)return toast('Split this list into smaller batches.');
   if(!pending||JSON.stringify(items)!==JSON.stringify(pending.items))pending={op:'add',items,request:crypto.randomUUID().replaceAll('-','')};
   sync(pending)
 }
 input.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter')send()};
 function paint(tasks,node){
   const state=JSON.stringify(tasks);if(previous===state)return;previous=state;
   const done=tasks.filter(t=>t.done).length;
   count.textContent=done+' of '+tasks.length+' complete';progress.hidden=false;progress.max=tasks.length||1;progress.value=done;
   list.replaceChildren();
   if(!tasks.length)add(list,'p','No tasks yet. Add the first one above.','fine');
   for(const task of tasks){
     const row=add(list,'label'),check=add(row,'input');check.type='checkbox';check.checked=task.done;
     add(row,'span',task.text);const by=add(row,'small',task.changed===node?'Board device':task.changed.slice(0,10)+'…');by.title=task.changed;
     check.onchange=()=>{const done=check.checked;check.checked=task.done;sync({op:'check',key:task.key,version:task.version,done})}
   }
 }
 async function sync(write){
   if(busy||!container.isConnected)return;
   if(write&&boardAddress()!==selected)return toast('Open the new board or restore the current board name before editing.');
   clearTimeout(timeout);busy=open.disabled=submit.disabled=refresh.disabled=true;
   input.readOnly=!!write;list.inert=true;
   try{
     let warning='';
     if(write){
       status.textContent='Saving…';
       try{await api('board',{...src,...write});if(write.op==='add'){input.value='';pending=null}}
       catch(e){warning=e.message;toast(warning)}
     }
     const result=await api('board',{...src,op:'read'});
     if(!container.isConnected)return;
     if(!Array.isArray(result.tasks))throw Error('Board unavailable');
     address='ce://board/'+result.node+'/'+src.space;copy.disabled=false;
     host.textContent=(!src.node?'This device · ':'Device · ')+result.node.slice(0,12)+'…';host.title=result.node;
     paint(result.tasks,result.node);attempts=0;
     status.textContent=warning||'Updated '+new Date().toLocaleTimeString();
     try{localStorage.setItem('ce.lastBoard',src.node?address:src.space)}catch{}
   }catch(e){attempts++;status.textContent='Could not refresh · '+e.message;list.inert=true}
   finally{
     busy=open.disabled=refresh.disabled=input.readOnly=false;list.inert=submit.disabled=!!attempts;input.disabled=!!attempts;
     if(container.isConnected&&attempts<3)timeout=setTimeout(function poll(){
       if(!container.isConnected)return;
       if(document.hidden){timeout=setTimeout(poll,5000);return}
       sync()
     },attempts?30000:8000)
   }
 }
 let last;try{last=localStorage.getItem('ce.lastBoard')}catch{}
 if(boardDestination){
   const device=boardDestination;boardDestination='';
   picker.value='team';reflectDevice(device);picker.focus();picker.select();
   title.textContent='Choose a board';host.textContent='Device · '+device.slice(0,12)+'…';host.title=device;
   input.disabled=submit.disabled=copy.disabled=refresh.disabled=progress.hidden=true;
   status.textContent='Replace team with the board name, then choose Open board.'
 }else if(!choose(last||'team'))choose('team')
}
function draw(){
 packageObserver?.disconnect();observer?.disconnect();
 page.replaceChildren();
 const hash=location.hash.slice(1)||'Browse';screen=hash;nav();
 if(hash.startsWith('item/')){try{
 const id=decodeURIComponent(hash.slice(5));
 if(id.startsWith('pkg:')&&!pick(id)){
 const loading=add(page,'p','Loading package…','fine');
 api('item',{id}).then(a=>{if(loading.isConnected){loading.remove();lookup.set(id,a);detail(a)}}).catch(e=>loading.textContent=e.message)
 }else detail(pick(id))
 }catch(e){add(page,'p',e.message)}return}
 if(screen==='Devices')return deviceDirectory();
 if(screen==='Boards')return sharedBoard();
 if(screen==='Library')return privateApps();
 if(screen==='Compute')return compute();
 if(screen==='Packages')return directoryResults(q.value.trim());
 if(screen==='Agents')return agents();
 if(['Projects','Resources','Publish','Hosted'].includes(screen))return workspace(screen);
 if(screen==='Categories'&&!q.value){
 add(page,'h1','Categories');
 const grid=add(page,'div','','topics');
 for(const [name,rows] of Object.entries(topics)){
 let button=btn(grid,'',()=>location.hash='category/'+encodeURIComponent(name));
 const stack=add(button,'div','','stack');for(let a of rows.filter(x=>x.icon).slice(0,3))icon(stack,a);
 if(!stack.children.length)glyph(stack,name==='Backend cells'?'Cells':name==='Source projects'?'Sources':'Apps',30);
 add(button,'h2',name);add(button,'p',rows.length.toLocaleString()+' entries','fine');
 }
 return;
 }
 let topic=screen.startsWith('category/')?decodeURIComponent(screen.slice(9)):'';
 if(topic==='Architecture')topic='Architecture & engineering';
 if(!q.value&&screen==='Browse')return home();
 let query=q.value.trim().toLowerCase(),words=query.split(/\s+/),github=query.replace(/^https:\/\/(www\.)?github.com\//,'').replace(/\/$/,'').replace(/\.git$/,'');
 let list=apps.filter(a=>{
   if(query){if(/^[\w.-]+\/[\w.-]+$/.test(github))return a.github?.includes(github);return words.every(w=>a.search.includes(w))}
   if(topic)return a.category===topic;
   switch(screen){case 'Sources':return a.kind==='repo';case 'Games':return a.category==='Games';case 'Installed':return where(a).length;case 'ArtCraft':return ['craft','web'].includes(a.kind);case 'Cells':return a.kind==='cell';case 'Apps':return !['cell','repo'].includes(a.kind);default:return true}
 });
 list.sort((a,b)=>Number(b.name.toLowerCase().startsWith(query))-Number(a.name.toLowerCase().startsWith(query))||Number(!!where(b).length)-Number(!!where(a).length)||a.name.localeCompare(b.name));
 let top=add(page,'div','','row');add(top,'h1',query?'Search results':topic||({Apps:'Applications',Cells:'Backend cells',Installed:'Installed',Sources:'Source projects'})[screen]||screen);
 let count=add(top,'span',list.length.toLocaleString()+' entries','fine');
 if(screen==='ArtCraft')add(page,'p','Creative applications and the CADCraft engineering suite.','fine');
 if((screen==='Games'||topic==='Games')&&!query){let f=add(page,'div','','features');
 feature(f,'game:emberwild','Survival sandbox','Emberwild','Explore a world of ruins and hidden vaults.');
 feature(f,'game:spacegame','Space simulation','Spacegame','Build a factory and head into orbit.');}
 let bar=add(page,'div','','row');bar.style.margin='18px 0';let container=add(page,'div'),more=btn(page,'Load more',append);more.id='more';
 let rows=list,n=0,g;
 function append(){for(let a of rows.slice(n,n+48))card(g,a);n+=48;more.hidden=n>=rows.length}
 function render(filter){
   rows=filter?list.filter(a=>a.category===filter):list;count.textContent=rows.length.toLocaleString()+' entries';n=0;container.replaceChildren();
   for(let b of bar.children)b.className=b.textContent===(filter||'All')?'active':'';
   if(!rows.length)add(container,'p',github.includes('/')?'No matching published package. This repository needs a compatible build and capability definition.':'No matches. Try another search.');
   g=add(container,'div','','grid');append()
 }
 let cats=[...new Set(list.map(a=>a.category))].sort();if(cats.length>1)for(let cat of ['All',...cats])btn(bar,cat,()=>render(cat==='All'?'':cat));
 render('');watchMore(more,append);if(query)directoryResults(query)
}
async function inventory(){
 devices=await api('inventory');let missed=devices.unavailable||[];$('#machine').textContent=devices.local+' · '+apps.length.toLocaleString()+' entries'+(missed.length?' · Unavailable: '+missed.join(', '):'');
 if(screen.startsWith('item/'))refreshActions(pick(decodeURIComponent(screen.slice(5))))
 else if(screen!=='Boards'&&screen!=='Compute'&&!(screen==='Library'&&$('.libForm')))draw()
}
$('#back').onclick=()=>{if(screen.startsWith('item/')){if(bookmark)history.back();else location.hash='Browse'}else if(q.value){q.value='';draw()}else if(history.length>1)history.back();else location.hash='Browse'};
$('#close').onclick=()=>$('#lightbox').close();
$('#sync').onclick=()=>inventory().catch(e=>toast(e.message));
let timer;
q.oninput=()=>{if(screen!=='Browse'&&screen!=='Packages')history.replaceState(null,'','#Browse');clearTimeout(timer);timer=setTimeout(()=>{draw();scrollTo(0,0)},90)};
window.onhashchange=()=>{
 if(location.hash.startsWith('#item/')&&!screen.startsWith('item/'))bookmark={screen,y:scrollY,query:q.value,n:$('.discover')?.children.length||0,count:page.querySelectorAll('.tile').length};
 const saved=bookmark?.screen===(location.hash.slice(1)||'Browse')?bookmark:null;
 if(!location.hash.startsWith('#item/'))q.value=saved?.query||'';
 draw();
 if(saved){
 const more=$('#more');while(more&&!more.hidden&&(saved.n?$('.discover')?.children.length<saved.n:page.querySelectorAll('.tile').length<saved.count))more.click();
 bookmark=null;
 }
 scrollTo(0,saved?.y||0)
};
document.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();q.focus();q.select()}};
(async()=>{try{apps=await api('catalog');for(let a of apps){a.category=classify(a);(topics[a.category]??=[]).push(a);lookup.set(a.id,a);a.search=[a.name,a.id,a.summary,a.category,...(a.tags||[]),...(Array.isArray(a.ops)?a.ops:[]),...(a.github||[])].join(' ').toLowerCase()}draw();pollTask();if(meshTask?.ticket&&pick(meshTask.id))trackMesh(meshTask);await inventory()}catch(e){toast(e.message)}})();
