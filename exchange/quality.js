'use strict';
const statusHosts={"github.com":"www.githubstatus.com","openai.com":"status.openai.com","figma.com":"status.figma.com","discord.com":"discordstatus.com","asana.com":"status.asana.com","dropbox.com":"status.dropbox.com","hubspot.com":"status.hubspot.com","twilio.com":"status.twilio.com","zoom.com":"status.zoom.us","trello.com":"status.trello.com","bitbucket.org":"bitbucket.status.atlassian.com"};
function evidence(id){
 try{return JSON.parse(localStorage.getItem('quality:'+id))||{samples:[],reviews:[]}}
 catch{return {samples:[],reviews:[]}}
}
function saveEvidence(id,data){
 try{localStorage.setItem('quality:'+id,JSON.stringify(data));return true}catch{return false}
}
function rating(data){
 const stars=data.reviews.map(r=>r.stars).filter(n=>Number.isInteger(n)&&n>=1&&n<=5);
 const sum=stars.reduce((a,b)=>a+b,0);
 return {count:stars.length,average:stars.length?(sum/stars.length).toFixed(1):null,rank:(15+sum)/(5+stars.length)}
}
function rankMatches(list,term){
 const scored=list.map(r=>{
  const name=r[2].toLowerCase();
  const relevance=term?(name===term?3:name.startsWith(term)?2:name.includes(term)?1:0):0;
  return [r,relevance,rating(evidence(r[0])).rank];
 });
 return scored.sort((a,b)=>b[1]-a[1]||b[2]-a[2]).map(x=>x[0])
}
function reviewPanel(parent,r){
 const id=r[0],card=el(parent,'section','','quality');
 el(card,'h2','Reviews');
 const summary=el(card,'p'),reviews=el(card,'div');
 function drawReviews(){
  const data=evidence(id),score=rating(data);reviews.replaceChildren();
  summary.textContent=score.count?score.average+' / 5 · '+score.count+' community ratings · purchases unverified':'No community ratings loaded';
  for(const item of data.reviews.slice(0,8))el(reviews,'p','★ '+item.stars+' · '+item.note);
 }
 drawReviews();
 button(card,'Write a review',()=>{
  popup('Review '+r[2]);el(panel,'p','Your review will be public on Trana.');
  const stars=el(panel,'select');stars.ariaLabel='Rating';el(stars,'option','Choose a rating').value='';
  for(let i=5;i>=1;i--)el(stars,'option',i+' / 5').value=i;
  const note=el(panel,'textarea');note.placeholder='What worked? What should change?';note.rows=4;note.maxLength=1200;
  const idem=crypto.randomUUID();
  const b=action(panel,'Publish review','node_create',()=>({title:'Review · '+r[2],tags:[tagFor(id),'market-review'],text:JSON.stringify({listing:id,stars:Number(stars.value),note:note.value.trim()}),idem}),'Review submitted');
  stars.onchange=note.oninput=()=>b.disabled=!stars.value||!note.value.trim();b.disabled=true
 });
 return nodes=>{
  const seen=new Set(),reviews=[];
  for(const node of nodes){
   const who=node.author_id||node.by||node.author?.id||node.author;
   if(typeof who!=='string'||!who.trim()||seen.has(who))continue;
   try{
    const x=JSON.parse(node.text||node.body);
    if(x.listing!==id||!Number.isInteger(x.stars)||x.stars<1||x.stars>5||typeof x.note!=='string'||!x.note.trim())continue;
    reviews.push({stars:x.stars,note:x.note.slice(0,1200)});seen.add(who)
   }catch{}
  }
  const data=evidence(id);data.reviews=reviews;
  if(saveEvidence(id,data))drawReviews();else summary.textContent='Review storage unavailable.'
 }
}
async function statusPanel(parent,r){
 const host=statusHosts[r[3]],card=el(parent,'section','','quality');
 el(card,'h2','Provider reports');
 if(!host){el(card,'p','No public status feed connected for this provider.');return}
 const url='https://'+host;
 const latest=el(card,'strong'),info=el(card,'p'),log=el(card,'div');
 link(card,'Official status page',url);
 function show(){
  const {samples}=evidence(r[0]);log.replaceChildren();
  latest.textContent=samples[0]?.description||'Checking published status…';
  info.textContent='Snapshots on visit · saved on this device · these samples do not measure uptime';
  for(const s of samples.slice(0,5))el(log,'p',new Date(s.time).toLocaleString()+' · '+s.indicator+' · '+s.incidents+' open incidents')
 }
 show();
 if(Date.now()-(evidence(r[0]).samples[0]?.time||0)<3600000)return;
 try{
  const res=await fetch(url+'/api/v2/summary.json',{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(7500)});
  if(!res.ok)throw Error();
  const {status,incidents}=await res.json();
  if(typeof status.description!=='string'||!['none','minor','major','critical','maintenance'].includes(status.indicator)||!Array.isArray(incidents))throw Error();
  const data=evidence(r[0]);
  data.samples=[{time:Date.now(),description:status.description.slice(0,160),indicator:status.indicator,incidents:incidents.filter(x=>!['resolved','postmortem'].includes(x.status)).length},...data.samples].slice(0,90);
  if(!saveEvidence(r[0],data))throw Error();show()
 }catch{latest.textContent='Current status unavailable';info.textContent='No new observation saved.'}
}

