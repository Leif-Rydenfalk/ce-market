import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../exchange/market.js',import.meta.url),'utf8');
// Exercise the real modal handlers without booting the unrelated catalog.
class Element {
 constructor(tag){this.tag=tag;this.children=[];this.value='';this.textContent='';this.isConnected=true}
 append(e){this.children.push(e)}
 setAttribute(name,value){this[name]=value}
 replaceChildren(){for(const c of this.children)c.remove();this.children=[]}
 remove(){this.isConnected=false;this.replaceChildren()}
 showModal(){this.open=true}
 close(){this.open=false}
 get all(){return [this,...this.children.flatMap(c=>c.isConnected?c.all:[])]}
}
function fixture(){
 const panel=new Element('section'),modal=new Element('dialog'),root=new Element('nav');
 const state={account:'alpha',posts:[],messages:[]};
 const reply=(value,status=200)=>({ok:status===200,status,json:async()=>value});
 async function fetch(url,opts={}){
  if(url==='/foreman/api/me')return state.account?reply({ok:true,id:state.account}):reply({},401);
  assert.equal(url,'/foreman/api/messages');
  if(opts.method==='POST'){
   state.posts.push(JSON.parse(opts.body).text);
   if(state.post)return state.post();
   return reply({ok:true,id:'1234567890abcdef',created:123});
  }
  if(state.read)return state.read();
  return reply({ok:true,messages:state.messages});
 }
 const ctx=vm.createContext({location:{origin:'https://ce-net.com'},self:root,top:root,
  document:{querySelector:s=>s==='#panel'?panel:s==='dialog'?modal:new Element(s),createElement:t=>new Element(t)},
  addEventListener(){},fetch,AbortSignal});
 vm.runInContext(source.replace("addEventListener('hashchange',refresh);refresh()","addEventListener('hashchange',refresh);"),ctx);
 const find=label=>panel.all.find(e=>e.tag==='button'&&e.textContent===label);
 return Object.assign(state,{panel,modal,find,
  open(title){ctx.foremanButton(root,'Services',title?['s1','Services',title]:null);return root.children.at(-1).onclick()},
  note:()=>panel.all.find(e=>e.tag==='textarea'),
  write(value){const note=this.note();note.value=value;note.oninput?.()},
  text:()=>panel.all.map(e=>e.textContent).join(' '),
  async click(label){const b=find(label);assert.ok(b,label);if(!b.disabled)await b.onclick()}
 });
}
test('another listing preserves existing notes until explicitly added',async()=>{
 const app=fixture();await app.open('Repair');app.write('Keep my notes');app.modal.close();
 await app.open('Printing');assert.equal(app.note().value,'Keep my notes');
 await app.click('Add to draft');assert.match(app.note().value,/Keep my notes.*Printing/);
 assert.equal(app.posts.length,0);
});
test('a confirmed send stays confirmed when its refresh fails',async()=>{
 const app=fixture();await app.open();app.write('Question');
 app.post=()=>{app.read=()=>{throw Error()};return {ok:true,json:async()=>({ok:true,id:'0123456789abcdef'})}};
 await app.click('Send privately');assert.match(app.text(),/Queued privately/);
 assert.doesNotMatch(app.text(),/unconfirmed/i);assert.equal(app.note().value,'');
});
test('a lost response never silently retries after reopening',async()=>{
 const app=fixture();await app.open();app.write('Question');app.post=()=>{throw Error()};
 await app.click('Send privately');app.modal.close();await app.open();
 assert.equal(app.note().value,'Question');assert.ok(app.find('Send privately').disabled);
 assert.deepEqual(app.posts,['Question']);assert.match(app.text(),/unconfirmed/i);
});
test('a changed account cannot view or send the previous draft',async()=>{
 const app=fixture();await app.open();app.write('Private notes');app.account='beta';
 await app.click('Send privately');assert.equal(app.posts.length,0);
 await app.open();assert.equal(app.note().value,'');
});
test('edits made during delivery survive the receipt',async()=>{
 const app=fixture();await app.open();app.write('First');
 app.post=async()=>{app.write('Second');return {ok:true,json:async()=>({ok:true,id:'0011223344556677'})}};
 await app.click('Send privately');assert.deepEqual(app.posts,['First']);assert.equal(app.note().value,'Second');
});
test('late inbox reads cannot append controls into another dialog',async()=>{
 const app=fixture();let unblock,entered;
 const started=new Promise(resolve=>entered=resolve);
 app.read=()=>new Promise(resolve=>{unblock=resolve;entered()});
 const opening=app.open();await started;app.panel.replaceChildren();
 unblock({ok:true,json:async()=>({ok:true,messages:[]})});await opening;assert.equal(app.note(),undefined);
});
test('a late receipt updates only the active view and keeps newer edits',async()=>{
 const app=fixture();await app.open();app.write('First');
 let release,started;
 const pending=new Promise(resolve=>started=resolve);
 app.post=()=>new Promise(resolve=>{release=resolve;started()});
 const sent=app.click('Send privately');await pending;app.modal.close();
 await app.open('Next');assert.ok(app.find('Send privately').disabled);
 app.write('Second');app.messages=[{body:'First',created:1,answer:'Reply',answered:3}];
 release({ok:true,json:async()=>({ok:true,id:'1234567890abcdef'})});await sent;
 assert.equal(app.note().value,'Second');assert.match(app.text(),/Reply/);
 assert.deepEqual(app.posts,['First'])
});
test('timeline shows replies between messages and includes older questions',async()=>{
 const app=fixture();
 app.messages=Array.from({length:10},(_,i)=>({body:'message '+i,created:100-i*2}));
 app.messages[9].answer='earliest reply';app.messages[9].answered=83;
 await app.open();assert.match(app.text(),/message 9.*earliest reply.*message 8.*message 0/)
});
test('signed out sessions never see the composer or any previous messages',async()=>{
 const app=fixture();app.account=null;await app.open();assert.equal(app.note(),undefined);
 assert.match(app.text(),/sign-in/);assert.deepEqual(app.posts,[])
});
test('a malformed receipt cannot clear a draft and a retry is always deliberate',async()=>{
 const app=fixture();await app.open();app.write('Repair');
 app.post=async()=>({ok:true,json:async()=>({ok:true,id:['1234567890abcdef']})});
 await app.click('Send privately');assert.equal(app.note().value,'Repair');
 await app.click('Refresh');assert.ok(app.find('Send privately').disabled);
 await app.click('I checked my inbox · allow retry');
 assert.equal(app.find('Send privately').disabled,false);assert.equal(app.posts.length,1)
});
