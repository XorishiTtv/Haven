'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
class Element {
 constructor(tag){this.tag=tag;this.children=[];this.listeners={};this.value='';}
 append(...children){this.children.push(...children);for(const child of children)child.parent=this;}
 remove(){this.parent.children=this.parent.children.filter(child=>child!==this);}
 replaceChildren(...children){this.children=children;this.textContent='';}
 setAttribute(){} addEventListener(name,fn){this.listeners[name]=fn;} focus(){}
 set innerHTML(value){assert.fail('Memory content must be plain text');}
}
function setup(fetchImpl) {
 const nodes=Object.fromEntries(['character','scope','scope-id','search','load','older','newer','message','results'].map(id=>['xle-memory-'+id,new Element('div')]));nodes['xle-memory-character'].value='gnije';
 const sandbox={document:{getElementById:id=>nodes[id],createElement:tag=>new Element(tag)},t:(key,args)=>key+(args?.count??''),URLSearchParams,AbortSignal,AbortController,fetch:fetchImpl};
 vm.createContext(sandbox);vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-memory.js'),'utf8').replace('export default','globalThis.methods ='),sandbox);
 return {nodes,app:{...sandbox.methods,user:{isAdmin:true},token:'test'}};
}
test('memory reads happen only on request, render hostile text safely and require a separate delete confirmation',async()=>{
 const calls=[];
 const {nodes,app}=setup(async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({total:1,next_before:null,memories:[{id:1,scope:'member',scope_id:'<img>',content:'<script>secret</script>',created_at:'today'}]})};});
 app._bindXleMemory();assert.equal(calls.length,0);
 await app._loadXleMemory();assert.equal(calls.length,1);
 const card=nodes['xle-memory-results'].children[0];assert.equal(card.children[1].textContent,'<script>secret</script>');
 const remove=card.children[2],confirmation=card.children[3];remove.listeners.click();assert.equal(confirmation.hidden,false);assert.equal(calls.length,1);
 confirmation.children[2].listeners.click();assert.equal(confirmation.hidden,true);assert.equal(calls.length,1);
 remove.listeners.click();await confirmation.children[1].listeners.click();
 assert.equal(calls[1].options.method,'DELETE');assert.ok(calls[1].url.endsWith('/gnije/1'));assert.equal(calls.length,3);
});
test('closing or switching while a read is pending discards the private response',async()=>{
 let finish;const {nodes,app}=setup(()=>new Promise(resolve=>{finish=resolve;}));
 const pending=app._loadXleMemory();app._clearXleMemory();finish({ok:true,json:async()=>({total:1,memories:[{id:1,content:'private'}]})});await pending;
 assert.equal(nodes['xle-memory-results'].children.length,0);assert.equal(nodes['xle-memory-message'].textContent,'');
});
test('non-admins cannot load or retain memory results',async()=>{
 const {nodes,app}=setup(()=>assert.fail('No request allowed'));app.user.isAdmin=false;
 nodes['xle-memory-results'].append(new Element('article'));await app._loadXleMemory();assert.equal(nodes['xle-memory-results'].children.length,0);
});

test('search keeps pagination filters and changing text discards a pending response without another request',async()=>{
 let finish;const calls=[];const {nodes,app}=setup((url,options)=>{calls.push({url,options});return new Promise(resolve=>{finish=resolve;});});
 app._bindXleMemory();nodes['xle-memory-search'].value='100%_ stars';nodes['xle-memory-scope'].value='member';
 const pending=app._loadXleMemory(40);const url=new URL(calls[0].url,'http://localhost');
 assert.equal(url.searchParams.get('q'),'100%_ stars');assert.equal(url.searchParams.get('scope'),'member');assert.equal(url.searchParams.get('before'),'40');
 nodes['xle-memory-search'].value='New search';nodes['xle-memory-search'].listeners.input();assert.equal(calls.length,1);assert.equal(nodes['xle-memory-older'].hidden,true);
 finish({ok:true,json:async()=>({total:1,next_before:null,memories:[{id:1,content:'Stale match'}]})});await pending;
 assert.equal(nodes['xle-memory-results'].children.length,0);assert.equal(nodes['xle-memory-search'].value,'New search');
});

test('newer navigation returns through previous cursors and keeps the search filter',async()=>{
 const calls=[];
 const {nodes,app}=setup(async url=>{
  const params=new URL(url,'http://localhost').searchParams;
  calls.push([params.get('before'),params.get('q')]);
  return {ok:true,json:async()=>({total:60,memories:[],next_before:params.get('before')==='50'?null:params.has('before')?50:75})};
 });
 app._bindXleMemory();
 nodes['xle-memory-search'].value='stars';
 await app._loadXleMemory();
 await nodes['xle-memory-older'].listeners.click();
 await nodes['xle-memory-older'].listeners.click();
 await nodes['xle-memory-newer'].listeners.click();
 await nodes['xle-memory-newer'].listeners.click();
 assert.deepEqual(calls,[[null,'stars'],['75','stars'],['50','stars'],['75','stars'],[null,'stars']]);
 assert.equal(nodes['xle-memory-newer'].hidden,true);
});

test('a failed older page preserves the current records and allows retrying the same cursor',async()=>{
 const calls=[];
 const {nodes,app}=setup(async url=>{
  calls.push(new URL(url,'http://localhost').searchParams.get('before'));
  if(calls.length===2)return {ok:false,status:429};
  return {ok:true,json:async()=>({total:30,next_before:calls.length===1?25:null,memories:[{id:calls.length===1?30:24,scope:'member',scope_id:'42',content:'Note',created_at:'today'}]})};
 });
 app._bindXleMemory();
 await app._loadXleMemory();
 const original=nodes['xle-memory-results'].children[0];
 await nodes['xle-memory-older'].listeners.click();
 assert.equal(nodes['xle-memory-results'].children[0],original);
 assert.equal(nodes['xle-memory-older'].hidden,false);
 assert.equal(nodes['xle-memory-message'].textContent,'xle_memory.limited');
 await nodes['xle-memory-older'].listeners.click();
 assert.deepEqual(calls,[null,'25','25']);
 assert.equal(nodes['xle-memory-newer'].hidden,false);
});

test('pending deletion blocks duplicate deletes and page loads until the list refreshes',async()=>{
 const calls=[];
 let finishDelete;
 const {nodes,app}=setup(async(url,options)=>{
  calls.push(options.method || 'GET');
  if(options.method==='DELETE')return new Promise(resolve=>{finishDelete=resolve;});
  return {ok:true,json:async()=>({total:1,next_before:25,memories:[{id:30,scope:'member',scope_id:'42',content:'Note',created_at:'today'}]})};
 });
 app._bindXleMemory();
 await app._loadXleMemory();
 const confirm=nodes['xle-memory-results'].children[0].children[3].children[1];
 const pending=confirm.listeners.click();
 assert.equal(nodes['xle-memory-load'].disabled,true);
 assert.equal(nodes['xle-memory-older'].disabled,true);
 assert.equal(nodes['xle-memory-newer'].disabled,true);
 await confirm.listeners.click();
 await nodes['xle-memory-older'].listeners.click();
 assert.deepEqual(calls,['GET','DELETE']);
 finishDelete({ok:true});
 await pending;
 assert.deepEqual(calls,['GET','DELETE','GET']);
 assert.equal(nodes['xle-memory-load'].disabled,false);
 assert.equal(nodes['xle-memory-older'].disabled,false);
 assert.equal(nodes['xle-memory-newer'].disabled,false);
});

test('deleting the last record on an older page retains the cursor and the way back',async()=>{
 const calls=[];
 let deleted=false;
 const {nodes,app}=setup(async(url,options)=>{
  const before=new URL(url,'http://localhost').searchParams.get('before');
  calls.push([options.method || 'GET',before]);
  if(options.method==='DELETE'){deleted=true;return {ok:true};}
  const memories=before && deleted?[]:[{id:before?24:30,scope:'member',scope_id:'42',content:'Note',created_at:'today'}];
  return {ok:true,json:async()=>({total:deleted?25:26,next_before:before || deleted?null:25,memories})};
 });
 app._bindXleMemory();
 await app._loadXleMemory();
 await nodes['xle-memory-older'].listeners.click();
 await nodes['xle-memory-results'].children[0].children[3].children[1].listeners.click();
 assert.deepEqual(calls,[['GET',null],['GET','25'],['DELETE',null],['GET','25']]);
 assert.equal(nodes['xle-memory-newer'].hidden,false);
 assert.match(nodes['xle-memory-message'].textContent,/empty_page/);
 await nodes['xle-memory-newer'].listeners.click();
 assert.deepEqual(calls.at(-1),['GET',null]);
});

test('a failed refresh after deletion keeps surviving records and page navigation',async()=>{
 let reads=0;
 const {nodes,app}=setup(async(url,options)=>{
  if(options.method==='DELETE')return {ok:true};
  if(++reads===3)return {ok:false,status:429};
  const memories=[24,23].map(id=>({id,scope:'member',scope_id:'42',content:'Note '+id,created_at:'today'}));
  return {ok:true,json:async()=>({total:27,next_before:reads===1?25:null,memories})};
 });
 app._bindXleMemory();
 await app._loadXleMemory();
 await nodes['xle-memory-older'].listeners.click();
 const results=nodes['xle-memory-results'];
 const [deleted,survivor]=results.children;
 await deleted.children[3].children[1].listeners.click();
 assert.deepEqual(results.children,[survivor]);
 assert.equal(nodes['xle-memory-newer'].hidden,false);
 assert.equal(nodes['xle-memory-message'].textContent,'xle_memory.limited');
});

test('the load button refreshes the current page and starts over after a filter edit',async()=>{
 const cursors=[];
 const {nodes,app}=setup(async url=>{
  const before=new URL(url,'http://localhost').searchParams.get('before');
  cursors.push(before);
  return {ok:true,json:async()=>({total:26,next_before:before?null:25,memories:[]})};
 });
 app._bindXleMemory();
 await nodes['xle-memory-load'].listeners.click();
 await nodes['xle-memory-older'].listeners.click();
 await nodes['xle-memory-load'].listeners.click();
 assert.equal(nodes['xle-memory-newer'].hidden,false);
 nodes['xle-memory-search'].value='stars';
 nodes['xle-memory-search'].listeners.input();
 await nodes['xle-memory-load'].listeners.click();
 assert.deepEqual(cursors,[null,'25','25',null]);
});

test('a memory already removed elsewhere disappears and the list refreshes',async()=>{
 let reads=0;
 const {nodes,app}=setup(async(url,options)=>{
  if(options.method==='DELETE')return {ok:false,status:404,json:async()=>({code:'memory_missing'})};
  const memories=++reads===1?[{id:30,scope:'member',scope_id:'42',content:'Note',created_at:'today'}]:[];
  return {ok:true,json:async()=>({total:memories.length,next_before:null,memories})};
 });
 await app._loadXleMemory();
 await nodes['xle-memory-results'].children[0].children[3].children[1].listeners.click();
 assert.equal(reads,2);
 assert.equal(nodes['xle-memory-results'].children.length,0);
});

test('editing a filter cancels the old read and lets a new read start immediately',async()=>{
 const reads=[];
 const {nodes,app}=setup((url,options)=>new Promise(resolve=>reads.push({url,signal:options.signal,resolve})));
 app._bindXleMemory();
 const old=app._loadXleMemory();
 nodes['xle-memory-search'].value='stars';
 nodes['xle-memory-search'].listeners.input();
 assert.equal(reads[0].signal.aborted,true);
 const next=nodes['xle-memory-load'].listeners.click();
 assert.equal(reads.length,2);
 const empty={ok:true,json:async()=>({total:0,next_before:null,memories:[]})};
 reads[0].resolve(empty);
 await old;
 assert.equal(nodes['xle-memory-load'].disabled,true);
 reads[1].resolve(empty);
 await next;
 assert.equal(nodes['xle-memory-load'].disabled,false);
});

test('filtering from a card uses its exact type and ID and preserves text search',async()=>{
 const calls=[];
 const {nodes,app}=setup(async url=>{
  calls.push(new URL(url,'http://localhost').searchParams);
  return {ok:true,json:async()=>({total:1,next_before:null,memories:[{id:1,scope:'member',scope_id:'42',content:'stars',created_at:'today'}]})};
 });
 nodes['xle-memory-search'].value='stars';
 await app._loadXleMemory(25);
 await nodes['xle-memory-results'].children[0].children.at(-1).listeners.click();
 assert.deepEqual(Object.fromEntries(calls[1]),{scope:'member',q:'stars',scope_id:'42'});
});
