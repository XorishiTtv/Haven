'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
class Element {
 constructor(tag){this.tag=tag;this.children=[];this.listeners={};this.value='';}
 append(...children){this.children.push(...children);if(this.tag==='select' && this.children.length===1)this.value=String(this.children[0].value);}
 replaceChildren(){this.children=[];this.value='';}addEventListener(key,fn){this.listeners[key]=fn;}setAttribute(){}
 get options(){return this.children;}
 set innerHTML(value){assert.fail('Render companion/member names as text');}
}
test('companion setup is inert on load and provisions/assigns only through explicit admin actions',async()=>{
 const calls=[],nodes=Object.fromEntries(['load','results','message'].map(id=>['xle-companions-'+id,new Element('div')]));let provisioned=false;
 const context=vm.createContext({document:{getElementById:id=>nodes[id],createElement:tag=>new Element(tag)},AbortSignal,t:key=>key,fetch:async(url,options)=>{
 calls.push({url,options});if(options.method==='POST')provisioned=true;
 return {ok:true,json:async()=>options.method==='PUT'?{user_id:2,username:'sparklesit',allow_chat:true}:url.includes('/members?')?{members:[{id:2,name:'Sparklesit',username:'sparklesit'}]}:{characters:[{id:'noxie',name:'Noxie',companion_for:'Sparklesit',provisioned,user_id:null,allow_members:false}],channels:[{id:1,name:'The Landing'}]}};
 }});vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-companions.js'),'utf8').replace('export default','globalThis.methods='),context);
 const app={...context.methods,user:{isAdmin:true},token:'test'};app._bindXleCompanions();assert.equal(calls.length,0);await app._loadXleCompanions();assert.equal(calls.length,1);
 let card=nodes['xle-companions-results'].children[0];const creating=card.children[2].listeners.click();
 assert.equal(nodes['xle-companions-load'].disabled,true);
 await card.children[2].listeners.click();
 await app._loadXleCompanions();
 await creating;
 assert.equal(calls.filter(call=>call.options.method==='POST').length,1);
 assert.equal(calls[1].options.method,'POST');assert.deepEqual(JSON.parse(calls[1].options.body),{channel_id:1});
 card=nodes['xle-companions-results'].children[0];const search=card.children[2].children[0];
 search.value=' s ';await card.children[3].listeners.click();assert.equal(calls.length,3);
 search.value=' sparkles ';await search.listeners.keydown({key:'Enter',preventDefault(){}});assert.ok(calls[3].url.includes('/members?q=sparkles'));
 assert.equal(calls.filter(call=>call.options.method==='PUT').length,0);assert.equal(card.children[5].children[0].disabled,true);card.children[4].value='2';card.children[4].listeners.change();assert.equal(card.children[5].children[0].disabled,false);card.children[5].children[0].checked=true;const saving=card.children[6].listeners.click();
 assert.equal(nodes['xle-companions-load'].disabled,true);
 await app._loadXleCompanions();
 await saving;
 assert.equal(nodes['xle-companions-load'].disabled,false);
 assert.equal(calls.length,5);
 assert.equal(card.children[6].disabled,true);
 assert.deepEqual(JSON.parse(calls[4].options.body),{user_id:2,allow_chat:true});
 assert.equal(card.children[1].textContent,'xle_companions.assigned');
});
