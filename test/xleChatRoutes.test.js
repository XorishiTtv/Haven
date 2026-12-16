'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const { once } = require('node:events');
test('character chat API requires current admin and delegates only explicit prompts', async t => {
  let admin = true;
  const calls = [];
  const actions = { capacity:()=>({busy:false,limit:12,remaining:12,retry_after_seconds:0}), targets: () => ({ characters: [] }), ask: async (id, prompt, channelId, check) => {
    check(); calls.push({ id, prompt, channelId }); return { posted: true, message_id: 1 };
  } };
  const context = vm.createContext({ module: { exports: {} }, console,
    require: id => id.startsWith('../') ? {} : require(id) });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/routes/xle.js'), 'utf8'), context);
  const app = express();
  context.module.exports({ app, getChatActions: () => actions,
    verifyToken: token => token === 'admin' ? { id: 1 } : null, verifyAdminFromDb: () => admin });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/xle/chat/`;
  assert.equal((await fetch(base + 'targets')).status, 401);
  const headers = { Authorization: 'Bearer admin', 'Content-Type': 'application/json' };
  admin = false;
  assert.equal((await fetch(base + 'gnije/ask', { headers, method: 'POST', body: '{}' })).status, 403);
  assert.equal((await fetch(base+'capacity')).status,401);
  assert.equal((await fetch(base+'capacity',{headers})).status,403);
  assert.equal(calls.length, 0);
  admin = true;
  const capacity=await fetch(base+'capacity',{headers});
  assert.equal(capacity.headers.get('cache-control'),'no-store');
  assert.deepEqual(await capacity.json(),{busy:false,limit:12,remaining:12,retry_after_seconds:0});
  const listing = await fetch(base + 'targets', { headers });
  assert.equal(listing.status, 200); assert.equal(listing.headers.get('cache-control'), 'no-store');
  const posted = await fetch(base + 'gnije/ask', { headers, method: 'POST', body: JSON.stringify({ prompt: 'Hello', channel_id: 1 }) });
  assert.equal(posted.status, 200);
  assert.deepEqual(calls, [{ id: 'gnije', prompt: 'Hello', channelId: 1 }]);
});

test('note preview and assisted asks derive memory ownership only from the current administrator',async t=>{
 let admin=true;const owners=[];
 const stops=[];
 const actions={requestStatus:owner=>({active:owner===7,request_id:'active-request-123456'}),stopRequest:(id,owner)=>{stops.push({id,owner});return id==='active-request-123456' && owner===7;},resolve:()=>({}),memberContext:(id,owner)=>{owners.push(owner);return {count:1,excerpt:'My note',signature:'internal-only'};},ask:async(id,prompt,channel,check,exchangeToken,owner)=>{check();owners.push(owner);return {posted:true,response:'Reply'};}};
 const context=vm.createContext({module:{exports:{}},console,require:id=>id.startsWith('../')?{}:require(id)});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/routes/xle.js'),'utf8'),context);
 const app=express();context.module.exports({app,getChatActions:()=>actions,verifyToken:token=>token==='admin'?{id:7}:null,verifyAdminFromDb:()=>admin});
 const server=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/api/xle/chat/gnije';const headers={Authorization:'Bearer admin','Content-Type':'application/json'};
 const preview=await (await fetch(base+'/my-notes?user_id=999',{headers})).json();assert.deepEqual(preview,{count:1,excerpt:'My note'});
 for(const include of [true,false,'true'])assert.equal((await fetch(base+'/ask',{method:'POST',headers,body:JSON.stringify({prompt:'Hi',channel_id:1,include_my_notes:include,memory_owner:999,user_id:999})})).status,200);
 assert.deepEqual(owners,[7,7,null,null]);
 const root=base.replace('/gnije','');const status=await (await fetch(root+'/request/status',{headers})).json();assert.equal(status.active,true);
 assert.equal((await fetch(root+'/request/stop',{method:'POST',headers,body:JSON.stringify({request_id:'active-request-123456',user_id:999})})).status,202);
 assert.deepEqual(stops,[{id:'active-request-123456',owner:7}]);
 assert.equal((await fetch(root+'/request/stop',{method:'POST',headers,body:JSON.stringify({request_id:'stale-request-123456'})})).status,409);

 admin=false;assert.equal((await fetch(base+'/my-notes',{headers})).status,403);assert.equal(owners.length,4);
});

test('chat pause API is admin-only, validates input, and returns an explicit paused reply failure',async t=>{
 let admin=true,paused=false;const writes=[];
 const actions={chatControl:()=>({paused}),setChatPaused:value=>{writes.push(value);paused=value;return {paused};},ask:async()=>{const error=new Error('Hidden internal state');error.chatPaused=true;throw error;}};
 const context=vm.createContext({module:{exports:{}},console,require:id=>id.startsWith('../')?{}:require(id)});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/routes/xle.js'),'utf8'),context);
 const app=express();context.module.exports({app,getChatActions:()=>actions,verifyToken:token=>token==='admin'?{id:1}:null,verifyAdminFromDb:()=>admin});
 const server=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/api/xle/chat';const headers={Authorization:'Bearer admin','Content-Type':'application/json'};
 assert.equal((await fetch(base+'/control')).status,401);
 const initial=await fetch(base+'/control',{headers});assert.equal(initial.headers.get('cache-control'),'no-store');assert.deepEqual(await initial.json(),{paused:false});assert.equal(writes.length,0);
 assert.equal((await fetch(base+'/control',{method:'PUT',headers,body:JSON.stringify({paused:'true'})})).status,400);assert.equal(writes.length,0);
 const saved=await fetch(base+'/control',{method:'PUT',headers,body:JSON.stringify({paused:true})});assert.deepEqual(await saved.json(),{paused:true});
 const refused=await fetch(base+'/gnije/ask',{method:'POST',headers,body:JSON.stringify({prompt:'Hello',channel_id:1})});assert.equal(refused.status,409);assert.equal((await refused.json()).chat_paused,true);
 admin=false;assert.equal((await fetch(base+'/control',{method:'PUT',headers,body:JSON.stringify({paused:false})})).status,403);assert.deepEqual(writes,[true]);
});
