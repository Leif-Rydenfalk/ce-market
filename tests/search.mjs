import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=file=>readFileSync(new URL('../exchange/'+file,import.meta.url));
const js=read('market.js').toString();
const part=(start,end)=>{
 const a=js.indexOf(start),b=js.indexOf(end,a);
 assert.ok(a>=0&&b>a);
 return js.slice(a,b)
};
class Element {
 children=[];style={};
 append(e){this.children.push(e)}
 replaceChildren(){this.children=[]}
 remove(){}
 get all(){return [this,...this.children.flatMap(e=>e.all)]}
}
function browser(){
 const view=new Element(),location={hash:''};
 const scheduled=[];
 const ctx=vm.createContext({
  document:{querySelector:s=>s==='#view'?view:new Element(),createElement:()=>new Element(),body:{dataset:{}}},
  self:null,top:null,location,URLSearchParams,URL,Response,DecompressionStream,
  history:{pushState(_,title,hash){location.hash=hash},replaceState(_,title,hash){location.hash=hash}},
  fetch:async file=>new Response(read(file)),IntersectionObserver:class{observe(){}disconnect(){}},
  bundledPhoto:()=>'',setTimeout(fn){scheduled.push(fn)},image(){},foremanButton(){},
  refresh:()=>ctx.draw(),detail:r=>{ctx.opened=r}
 });
 vm.runInContext(read('quality.js').toString(),ctx);
 vm.runInContext(part("'use strict';",'async function rpc')+
  part('function catalog(','const lines=')+part('function tile(','function providerRow(')+
  part(js.includes('function searchRows(')?'function searchRows(':'async function draw()', "$('#close').onclick"),ctx);
 const tiles=()=>view.all.filter(e=>e.className==='tile');
 async function search(tab,q){
  location.hash='#'+tab+'?'+new URLSearchParams({q});
  await ctx.draw();
  return tiles()
 }
 return {ctx,location,view,tiles,search,scheduled}
}
test('pasted links stay local and discard private URL fields before recording history',async()=>{
 const {ctx,location,scheduled,search}=browser();
 const results=await search('Services','https://example:sample@ce-net.com/print/?private=example#test');
 assert.equal(scheduled.length,0);
 assert.equal(new URLSearchParams(location.hash.split('?')[1]).get('q'),'https://ce-net.com/print/');
 assert.equal(results.length,1);
 await results[0].onclick();
 assert.equal(ctx.opened[0],'sprint');
 await search('Services','printing');
 assert.equal(scheduled.length,1)
});
for(const tab of ['Hardware','Apps','Services','Goods','Manufacturers','SaaS','Capabilities']){
 test(tab+' opens its first catalog item by ID',async()=>{
  const {ctx,search}=browser();
  const [row]=(await ctx.catalog(tab)).records;
  const results=await search(tab,row[0]);
  assert.ok(results.length);
  await results[0].onclick();
  assert.equal(ctx.opened[0],row[0])
 })
}
test('pasted source links and mixed keywords find the same design',async()=>{
 const {ctx,search}=browser();
 const [row]=(await ctx.catalog('Hardware')).records;
 for(const term of [ctx.source(row)+'/',row[3]+' '+row[2]]){
  const [tile]=await search('Hardware',term);
  assert.ok(tile);await tile.onclick();assert.equal(ctx.opened[0],row[0])
 }
});
test('click during decompression keeps the selected category',async()=>{
 const {view,search,location}=browser();
 const pending=search('Hardware','');
 view.all.find(e=>e.textContent==='Machines').onclick();
 await pending;assert.match(location.hash,/category=Machines/)
});
test('malformed deep link leaves a usable return path',async()=>{
 const {ctx,location,view}=browser();
 location.hash='#Apps/%ZZ';await ctx.draw();
 view.all.find(e=>e.textContent?.includes('Back to Apps')).onclick();
 assert.equal(location.hash,'Apps')
});
test('unrelated firm profile is excluded from Google details and search',async()=>{
 const {ctx,search}=browser();
 const data=await ctx.catalog('SaaS');
 const row=data.records[data.index.get('vgoogle.com')];
 assert.doesNotMatch(row.join(' '),/Zukerberg|law firm|retirement/);
 assert.equal((await search('SaaS','Zukerberg')).length,0)
});
for(const tab of ['Services','Manufacturers']){
 test(tab+' opens every listing by ID and keeps all shared source matches',async()=>{
  const {ctx,search}=browser();
  const {records}=await ctx.catalog(tab);
  const links=new Map();
  for(const row of records){
   const url=ctx.source(row);
   assert.ok(url,row[0]);
   if(!links.has(url))links.set(url,[]);
   links.get(url).push(row[0]);
   const [tile]=await search(tab,row[0]);
   assert.ok(tile,row[0]);
   ctx.opened=null;
   await tile.onclick();
   assert.equal(ctx.opened?.[0],row[0])
  }
  for(const [url,ids] of links){
   const actual=[];
   for(const tile of await search(tab,url)){
    ctx.opened=null;
    await tile.onclick();
    actual.push(ctx.opened?.[0])
   }
   assert.deepEqual(actual.sort(),ids.sort(),url)
  }
 })
}
