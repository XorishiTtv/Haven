'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
class Element {constructor(){this.children=[];this.listeners={};this.value='';}append(...items){this.children.push(...items);}replaceChildren(){this.children=[];}addEventListener(key,fn){this.listeners[key]=fn;}setAttribute(){}set innerHTML(value){assert.fail('Render character names as plain text');}}
test('member access reads are inert; only explicit administrator save enables a character',async()=>{
 const calls=[],nodes=Object.fromEntries(['load','results','message'].map(id=>['xle-access-'+id,new Element()]));
 const context=vm.createContext({document:{getElementById:id=>nodes[id],createElement:()=>new Element()},AbortSignal,t:key=>key,fetch:async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({characters:[{id:'gnije',name:'<img>Gnije',provisioned:true,allow_members:false,member_limit:2}]})};}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-access.js'),'utf8').replace('export default','globalThis.methods='),context);
 const app={...context.methods,user:{isAdmin:true},token:'test'};app._bindXleAccess();assert.equal(calls.length,0);await app._loadXleAccess();assert.equal(calls.length,1);
 const form=nodes['xle-access-results'].children[0];assert.equal(form.children[0].textContent,'<img>Gnije');const allowed=form.children[1].children[0],limit=form.children[2].children[0];assert.equal(allowed.checked,false);
 allowed.checked=true;limit.value='1';await form.listeners.submit({preventDefault(){}});assert.equal(calls[1].options.method,'PUT');assert.deepEqual(JSON.parse(calls[1].options.body),{allow_members:true,member_limit:1});
 app.user.isAdmin=false;await form.listeners.submit({preventDefault(){}});assert.equal(calls.length,2);
});
