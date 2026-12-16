'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
class Element{constructor(){this.children=[];this.listeners={};this.value='';}append(...items){this.children.push(...items);}replaceChildren(){this.children=[];this.textContent='';}setAttribute(){}addEventListener(key,fn){this.listeners[key]=fn;}focus(){}set innerHTML(value){assert.fail('Memory content must be plain text');}}
function setup(fetchImpl){const nodes=Object.fromEntries(['load','older','character','results','message','policy-load','policy-save','policy-message','allowed','retention','note-load','note-save','note-character','note-text','note-message'].map(id=>['xle-member-memory-'+id,new Element()]));const sandbox={document:{getElementById:id=>nodes[id],createElement:()=>new Element()},URLSearchParams,AbortSignal,t:key=>key,fetch:fetchImpl};vm.createContext(sandbox);vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-member-memory.js'),'utf8').replace('export default','globalThis.methods ='),sandbox);return {nodes,app:{...sandbox.methods,user:{id:2,isAdmin:false},token:'test'}};}
test('regular members explicitly load safe text and confirm one deletion without sending an account ID',async()=>{
 const calls=[];const {nodes,app}=setup(async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({total:1,characters:['gnije'],next_before:null,memories:[{id:1,character_id:'gnije',content:'<script>private</script>',created_at:'today'}]})};});
 app._bindXleMemberMemory();assert.equal(calls.length,0);await app._loadXleMemberMemory();assert.equal(calls.length,1);assert.ok(!calls[0].url.includes('user'));
 const card=nodes['xle-member-memory-results'].children[0];assert.equal(card.children[1].textContent,'<script>private</script>');card.children[2].listeners.click();assert.equal(calls.length,1);const confirmation=card.children[3];confirmation.children[2].listeners.click();assert.equal(calls.length,1);
 card.children[2].listeners.click();await confirmation.children[1].listeners.click();assert.equal(calls[1].url,'/api/xle/member-memories/1');assert.equal(calls[1].options.method,'DELETE');
});
test('closing Settings or switching accounts discards a pending private response',async()=>{
 let finish;const {nodes,app}=setup(()=>new Promise(resolve=>{finish=resolve;}));const pending=app._loadXleMemberMemory();app._clearXleMemberMemory();app.user.id=3;finish({ok:true,json:async()=>({total:1,characters:['gnije'],memories:[{id:1,content:'private'}]})});await pending;assert.equal(nodes['xle-member-memory-results'].children.length,0);
});
test('guest sessions cannot initiate member memory reads',async()=>{
 const {nodes,app}=setup(()=>assert.fail('No guest request'));app.user.isGuest=true;await app._loadXleMemberMemory();assert.equal(nodes['xle-member-memory-message'].textContent,'xle_member_memory.account_required');
});

test('memory permission loads explicitly and saves only the current account preferences',async()=>{
 const calls=[];const {nodes,app}=setup(async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({enabled:false,retention_days:30})};});
 app._bindXleMemberMemory();assert.equal(calls.length,0);await app._saveXleMemoryPolicy();assert.equal(calls.length,0);
 await app._loadXleMemoryPolicy();assert.equal(calls.length,1);assert.equal(nodes['xle-member-memory-allowed'].checked,false);
 nodes['xle-member-memory-allowed'].checked=true;nodes['xle-member-memory-retention'].value='7';await app._saveXleMemoryPolicy();
 assert.equal(calls[1].options.method,'PUT');assert.deepEqual(JSON.parse(calls[1].options.body),{enabled:true,retention_days:7});
 assert.equal(nodes['xle-member-memory-policy-message'].textContent,'xle_member_memory.policy_saved');
 app.user.id=3;await app._saveXleMemoryPolicy();assert.equal(calls.length,2);
});
test('closing Settings invalidates pending permission reads and keeps consent controls disabled',async()=>{
 let finish;const {nodes,app}=setup(()=>new Promise(resolve=>{finish=resolve;}));
 const pending=app._loadXleMemoryPolicy();app._clearXleMemoryPolicy();finish({ok:true,json:async()=>({enabled:true,retention_days:90})});await pending;
 assert.equal(nodes['xle-member-memory-allowed'].checked,false);assert.equal(nodes['xle-member-memory-policy-save'].disabled,true);
 assert.equal(app._xleMemoryPolicyLoaded,false);
});

test('manual note entry loads destinations without storage and sends only explicitly entered content',async()=>{
 const calls=[];const {nodes,app}=setup(async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>url.endsWith('/characters')?{characters:[{id:'gnije',name:'Gnije'}]}:{created:true}};});
 app._loadXleMemberMemory=async()=>{};app._bindXleMemberMemory();assert.equal(calls.length,0);
 await app._loadXleNoteCharacters();assert.equal(calls.length,1);assert.equal(nodes['xle-member-memory-note-save'].disabled,false);
 nodes['xle-member-memory-note-character'].value='gnije';nodes['xle-member-memory-note-text'].value='My chosen note';await app._saveXleMemberNote();
 assert.equal(calls[1].options.method,'POST');assert.deepEqual(JSON.parse(calls[1].options.body),{character_id:'gnije',content:'My chosen note'});
 assert.equal(nodes['xle-member-memory-note-text'].value,'');assert.equal(nodes['xle-member-memory-note-message'].textContent,'xle_member_memory.note_saved');
});
test('closing Settings invalidates destination loads and clears an unsaved private note',async()=>{
 let finish;const {nodes,app}=setup(()=>new Promise(resolve=>{finish=resolve;}));nodes['xle-member-memory-note-text'].value='Private draft';
 const pending=app._loadXleNoteCharacters();app._clearXleMemberNote();finish({ok:true,json:async()=>({characters:[{id:'gnije',name:'Gnije'}]})});await pending;
 assert.equal(nodes['xle-member-memory-note-text'].value,'');assert.equal(nodes['xle-member-memory-note-save'].disabled,true);
});
