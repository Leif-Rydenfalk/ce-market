import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import vm from 'node:vm';
const read=name=>readFileSync(new URL('../exchange/'+name,import.meta.url));
const manifest=JSON.parse(read('registry.json'));
for(const [file,counts] of Object.entries(manifest.files))test(file,()=>{
 const ids=new Set();
 for(const line of gunzipSync(read(file)).toString().replace(/\n+$/,"").split('\n')){
  const fields=line.split('\t');
  assert.ok(fields.length>=8&&fields[0]&&fields[2],fields[0]);
  assert.ok(!ids.has(fields[0]),fields[0]);ids.add(fields[0]);
  if(file==='goods.bin')assert.match(fields[4],/^\$[0-9,.]+ USD$/)
 }
 assert.equal(ids.size,Object.values(counts).reduce((n,x)=>n+x,0))
});
test('sparse ratings and exact matches',()=>{
 const ctx=vm.createContext({localStorage:{getItem:id=>id==='quality:x'?JSON.stringify({reviews:[{stars:5}]}):null}});
 vm.runInContext(read('quality.js').toString(),ctx);
 const r=n=>ctx.rating({reviews:Array(n).fill({stars:5})});
 assert.equal(r(0).average,null);assert.ok(r(1).rank<r(10).rank);
 const offers=[['x','','Repair kits'],['y','','Repair']];
 assert.equal(ctx.rankMatches(offers,'repair')[0][0],'y');
 assert.equal(ctx.rankMatches(offers,'')[0][0],'x')
});
