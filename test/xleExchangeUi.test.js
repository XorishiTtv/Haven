'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
class Element {
 constructor(){this.children=[];this.value='';this.listeners={};}
 append(...children){this.children.push(...children);}replaceChildren(){this.children=[];}addEventListener(name,fn){this.listeners[name]=fn;}
 set innerHTML(value){assert.fail('Character output must be plain text');}
}
function setup(fetchImpl) {
 const nodes=Object.fromEntries(['load','first','second','prompt','start','message','results','destination','status','stop','state'].map(id=>['xle-exchange-'+id,new Element()]));
 const sandbox={document:{getElementById:id=>nodes[id],createElement:()=>new Element()},fetch:fetchImpl,t:key=>key,AbortSignal,crypto:{randomUUID:()=>'test-request-123456'}};vm.createContext(sandbox);
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-exchange.js'),'utf8').replace('export default','globalThis.methods ='),sandbox);
 return {nodes,app:{...sandbox.methods,user:{isAdmin:true},token:'test'}};
}
const characters=[{id:'gnije',name:'Gnije',channel_id:1,channel_name:'General',available:true},{id:'zytheris',name:'Zytheris',channel_id:1,channel_name:'General',available:true}];
test('loading exchange choices never invokes AI; explicit start sends exactly two IDs and displays safe text',async()=>{
 const calls=[];const {nodes,app}=setup(async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>options.method?{complete:true,replies:[{character_id:'gnije',response:'<script>reply</script>'},{character_id:'zytheris',response:'Second reply'}]}:{characters}};});
 app._bindXleExchange();assert.equal(calls.length,0);await app._loadXleExchange();assert.equal(calls.length,1);
 assert.equal(calls[0].url,'/api/xle/chat/targets');assert.equal(nodes['xle-exchange-start'].disabled,false);
 nodes['xle-exchange-prompt'].value='A topic';await app._startXleExchange();
 assert.deepEqual(JSON.parse(calls[1].options.body),{characters:['gnije','zytheris'],prompt:'A topic',channel_id:1,request_id:'test-request-123456'});
 assert.equal(nodes['xle-exchange-results'].children[0].children[1].textContent,'<script>reply</script>');
 assert.equal(nodes['xle-exchange-message'].textContent,'xle_exchange.complete');
});
test('invalid selections and duplicate starts cannot create extra exchanges',async()=>{
 let finish,calls=0;const {nodes,app}=setup(async()=>{calls++;return await new Promise(resolve=>{finish=resolve;});});
 app._xleExchangeTargets=characters;nodes['xle-exchange-first'].value='gnije';nodes['xle-exchange-second'].value='gnije';nodes['xle-exchange-prompt'].value='Topic';
 await app._startXleExchange();assert.equal(calls,0);
 nodes['xle-exchange-second'].value='zytheris';const pending=app._startXleExchange();await app._startXleExchange();assert.equal(calls,1);
 finish({ok:true,json:async()=>({complete:false,replies:[]})});await pending;
 assert.equal(nodes['xle-exchange-message'].textContent,'xle_exchange.partial');
 app.user.isAdmin=false;await app._startXleExchange();assert.equal(calls,1);
});

test('status reads do not start an exchange, and Stop targets the reviewed exchange ID',async()=>{
 const calls=[];const {app,nodes}=setup(async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({id:'active-exchange-123',active:true,status:options.method?'stopping':'running',posted:1,total:2})};});
 app._xleExchangeTargets=characters;nodes['xle-exchange-first'].value='gnije';nodes['xle-exchange-second'].value='zytheris';
 await app._checkXleExchange();assert.equal(calls[0].url,'/api/xle/chat/exchange/status');
 assert.equal(nodes['xle-exchange-start'].disabled,true);assert.equal(nodes['xle-exchange-stop'].disabled,false);
 await app._stopXleExchange();assert.equal(calls[1].url,'/api/xle/chat/exchange/stop');
 assert.deepEqual(JSON.parse(calls[1].options.body),{exchange_id:'active-exchange-123'});
 assert.equal(nodes['xle-exchange-stop'].disabled,true);assert.equal(nodes['xle-exchange-state'].textContent,'xle_exchange.state_stopping');
});
