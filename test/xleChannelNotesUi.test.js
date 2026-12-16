'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
class Element{constructor(tag){this.tag=tag;this.children=[];this.listeners={};}append(...children){this.children.push(...children);}setAttribute(){}addEventListener(key,fn){this.listeners[key]=fn;}showModal(){this.open=true;}close(){this.open=false;this.listeners.close?.();}remove(){this.removed=true;}set innerHTML(value){assert.fail('Private notes must be rendered as text');}}
test('note preview is private text and preparing a request preserves the draft without sending it',()=>{
 const calls=[],body=new Element('body'),input={value:'My draft',setRangeText(text){this.value=text+this.value;},focus(){},dispatchEvent(){}};
 const context=vm.createContext({document:{body,createElement:tag=>new Element(tag),getElementById:()=>input},Event:class{},t:key=>key});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-channel-notes.js'),'utf8').replace('export default','globalThis.methods='),context);
 const app={...context.methods,user:{id:2},currentChannel:'12345678',socket:{emit:(...args)=>calls.push(args)},_showToast(){}};
 app._reviewXleChannelNotes('gnije');assert.equal(calls.length,1);assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),['send-message',{code:'12345678',content:'/xle gnije --review-notes'}]);
 app._showXleChannelNotes({owner_id:3,character_id:'gnije',excerpt:'Other user'});assert.equal(body.children.length,0);
 app._showXleChannelNotes({owner_id:2,character_id:'gnije',name:'Gnije',excerpt:'<script>private</script>'});const dialog=body.children[0];assert.equal(dialog.open,true);assert.equal(dialog.children[2].textContent,'<script>private</script>');
 dialog.children[4].listeners.click();assert.equal(calls.length,1);assert.equal(input.value,'/xle gnije --my-notes My draft');assert.equal(dialog.removed,true);
});

test('availability checks use a private callback, preserve the draft, and ignore stale destinations',()=>{
 const calls=[],toasts=[],input={value:'My draft'};
 const context=vm.createContext({document:{getElementById:()=>input},t:(key,args)=>key+':'+args.seconds});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-channel-notes.js'),'utf8').replace('export default','globalThis.methods='),context);
 const app={...context.methods,user:{id:2},token:'session',currentChannel:'channel-a',socket:{timeout:ms=>({emit:(event,data,callback)=>calls.push({ms,event,data,callback})})},_showToast:text=>toasts.push(text)};
 app._checkXleReplyAvailability('gnije');app._checkXleReplyAvailability('gnije');assert.equal(calls.length,1);
 assert.equal(calls[0].event,'xle-reply-availability');assert.equal(calls[0].ms,10000);assert.deepEqual(JSON.parse(JSON.stringify(calls[0].data)),{id:'gnije',code:'channel-a'});
 calls[0].callback(null,{state:'member_limit',retry_after_seconds:12});assert.equal(toasts[0],'xle_availability.member_limit:12');assert.equal(input.value,'My draft');
 app._checkXleReplyAvailability('gnije');app.currentChannel='channel-b';calls[1].callback(null,{state:'ready'});assert.equal(toasts.length,1);
 app._checkXleReplyAvailability('gnije');calls[2].callback(new Error('Timed out'));assert.equal(toasts[1],'xle_availability.unavailable:60');assert.equal(app._xleAvailabilityBusy,false);
});
