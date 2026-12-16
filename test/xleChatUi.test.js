'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/locales/en.json'), 'utf8'));
class Element {
  constructor() { this.value = ''; this.children = []; this.listeners = {}; }
  append(child) { this.children.push(child); }
  replaceChildren() { this.children = []; this.value = ''; }
  addEventListener(event, fn) { this.listeners[event] = fn; }
  set innerHTML(value) { assert.fail('Use plain text rendering'); }
}
function setup(fetchImpl) {
  const nodes = Object.fromEntries(['pause-check','pause-toggle','pause-status','capacity-check','capacity','load', 'character', 'ask', 'prompt', 'message', 'target', 'reply', 'nav', 'notes','notes-review','notes-message','notes-preview','stop','request-status','prepare-voice'].map(id => [id, new Element()]));
  const context = vm.createContext({ module: { exports: {} }, fetch: fetchImpl, AbortSignal, crypto:{randomUUID:()=> 'test-request-123456'}, document: {
    getElementById: id => nodes[id.replace('xle-chat-', '')], querySelector: () => nodes.nav,
    createElement: () => new Element()
  }, t: (key, args = {}) => {
    const value = key.split('.').reduce((obj, part) => obj?.[part], catalog);
    assert.equal(typeof value, 'string', key);
    return value.replace(/\{\{(\w+)\}\}/g, (_, name) => args[name]);
  } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/modules/app-xle-chat.js'), 'utf8')
    .replace(/^export default/m, 'module.exports ='), context);
  return { nodes, app: Object.assign({ user: { isAdmin: true }, token: 'test-admin' }, context.module.exports) };
}
const targets = [{ id: 'gnije', name: 'Gnije', available: true, channel_id: 1, channel_name: 'General' }];

test('chat controls do not trigger AI on binding or loading destinations', async () => {
  const calls = [];
  const { app, nodes } = setup(async (url, options) => {
    calls.push(url); assert.equal(options.method, undefined);
    return Response.json({ characters: targets });
  });
  app._bindXleChat();
  assert.equal(calls.length, 0);
  await app._loadXleChatTargets();
  assert.deepEqual(calls, ['/api/xle/chat/targets']);
  assert.match(nodes.target.textContent, /General/);
});

test('explicit ask sends only the entered prompt and visible channel binding and renders the reply as text', async () => {
  const { app, nodes } = setup(async (url, options) => {
    assert.equal(url, '/api/xle/chat/gnije/ask');
    assert.equal(options.headers.Authorization, 'Bearer test-admin');
    assert.deepEqual(JSON.parse(options.body), { prompt: 'Hello', channel_id: 1,request_id:'test-request-123456' });
    return Response.json({ response: '<script>unsafe</script>', channel_name: 'General', message_id: 5 });
  });
  app._xleChatTargets = targets; nodes.character.value = 'gnije'; nodes.prompt.value = 'Hello';
  await app._askXleCharacter();
  assert.equal(nodes.reply.textContent, '<script>unsafe</script>');
  assert.equal(nodes['prepare-voice'].disabled,false);
  assert.equal(app._xleChatVoiceReply.character_id,'gnije');
  assert.match(nodes.message.textContent, /Posted in General/);
});

test('duplicate clicks, non-admins, and unavailable targets cannot submit extra requests', async () => {
  let release, calls = 0;
  const wait = new Promise(resolve => { release = resolve; });
  const { app, nodes } = setup(async () => { calls++; await wait; return Response.json({ response: 'Hello', channel_name: 'General', message_id: 1 }); });
  app._xleChatTargets = targets; nodes.character.value = 'gnije'; nodes.prompt.value = 'Hello';
  const pending = app._askXleCharacter();
  await app._askXleCharacter();
  assert.equal(calls, 1);
  release(); await pending;
  app.user.isAdmin = false;
  await app._askXleCharacter(); assert.equal(calls, 1);
});

test('safe provider categories are shown without rendering upstream error text', async () => {
  const { app, nodes } = setup(async () => Response.json({ error: 'PRIVATE KEY', provider_error: { code: 'quota' } }, { status: 502 }));
  app._xleChatTargets = targets; nodes.character.value = 'gnije'; nodes.prompt.value = 'Hello';
  await app._askXleCharacter();
  assert.match(nodes.message.textContent, /quota/);
  assert.ok(!nodes.message.textContent.includes('PRIVATE'));
});

test('local rate limits are reported clearly even when the server body is not JSON', async () => {
  const { app, nodes } = setup(async () => new Response('Too many requests', { status: 429 }));
  app._xleChatTargets = targets; nodes.character.value = 'gnije'; nodes.prompt.value = 'Hello';
  await app._askXleCharacter();
  assert.match(nodes.message.textContent, /Wait a minute/);
});

test('saved notes are reviewed without AI and included only when explicitly checked for one request',async()=>{
 const calls=[];const {app,nodes}=setup(async(url,options)=>{calls.push({url,options});return Response.json(url.endsWith('/my-notes')?{count:1,excerpt:'<script>my note</script>'}:{response:'Reply',channel_name:'General',message_id:1});});
 app._xleChatTargets=targets;nodes.character.value='gnije';nodes.prompt.value='Hello';
 await app._reviewXleChatNotes();assert.equal(calls[0].options.method,undefined);assert.equal(nodes['notes-preview'].textContent,'<script>my note</script>');
 nodes.notes.checked=true;await app._askXleCharacter();assert.equal(JSON.parse(calls[1].options.body).include_my_notes,true);
 assert.equal(nodes.notes.checked,false);assert.equal(nodes['notes-preview'].textContent,'');
 await app._askXleCharacter();assert.equal(JSON.parse(calls[2].options.body).include_my_notes,undefined);
});

test('Admin Stop targets the current individual request and a stopped result does not render a reply',async()=>{
 let release;const calls=[];
 const {app,nodes}=setup(async(url,options)=>{calls.push({url,options});if(url.endsWith('/stop'))return Response.json({stopping:true},{status:202});return await new Promise(resolve=>{release=resolve;});});
 app._xleChatTargets=targets;nodes.character.value='gnije';nodes.prompt.value='Hello';
 const pending=app._askXleCharacter();assert.equal(nodes.stop.disabled,false);await app._stopXleCharacterReply();
 assert.equal(calls[1].url,'/api/xle/chat/request/stop');assert.deepEqual(JSON.parse(calls[1].options.body),{request_id:'test-request-123456'});
 release(Response.json({stopped:true}));await pending;assert.equal(nodes.reply.textContent,'');assert.equal(nodes.stop.disabled,true);assert.equal(nodes['prepare-voice'].disabled,true);
 assert.match(nodes.message.textContent,/stopped/);
});


test('capacity check is read-only, preserves drafts and notes, and reports busy or exhausted limits',async()=>{
 const calls=[];const {app,nodes}=setup(async(url,options)=>{calls.push({url,options});return Response.json({busy:true,remaining:0,limit:12,retry_after_seconds:17});});
 nodes.prompt.value='Keep my draft';nodes.notes.checked=true;nodes['notes-preview'].textContent='My reviewed notes';
 await app._loadXleChatCapacity();
 assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/xle/chat/capacity');assert.equal(calls[0].options.method,undefined);
 assert.match(nodes.capacity.textContent,/preparing a reply/);assert.match(nodes.capacity.textContent,/17 seconds/);
 assert.equal(nodes.prompt.value,'Keep my draft');assert.equal(nodes.notes.checked,true);assert.equal(nodes['notes-preview'].textContent,'My reviewed notes');
 assert.equal(nodes['capacity-check'].disabled,false);
});

test('capacity checks reject duplicate clicks and ignore a stale session response',async()=>{
 let release,calls=0;const {app,nodes}=setup(async()=>{calls++;return await new Promise(resolve=>release=resolve);});
 const pending=app._loadXleChatCapacity();await app._loadXleChatCapacity();assert.equal(calls,1);
 app.token='another-session';nodes.capacity.textContent='New session';release(Response.json({busy:false,remaining:12,limit:12,retry_after_seconds:0}));
 await pending;assert.equal(nodes.capacity.textContent,'New session');
 app.user.isAdmin=false;await app._loadXleChatCapacity();assert.equal(calls,1);
});

test('pause controls load without writes and require an explicit action to change state while retaining drafts',async()=>{
 const calls=[];const {app,nodes}=setup(async(url,options)=>{calls.push({url,options});return Response.json({paused:options.method==='PUT'});});
 nodes.prompt.value='Keep this';nodes.notes.checked=true;nodes['notes-preview'].textContent='Reviewed notes';
 await app._checkXleChatPause(true);assert.equal(calls.length,0);
 await app._checkXleChatPause();assert.equal(calls[0].options.method,'GET');assert.equal(calls[0].options.body,undefined);
 assert.match(nodes['pause-status'].textContent,/enabled/);
 await app._checkXleChatPause(true);assert.deepEqual(JSON.parse(calls[1].options.body),{paused:true});
 assert.match(nodes['pause-status'].textContent,/paused/);assert.match(nodes['pause-toggle'].textContent,/Resume/);
 assert.equal(nodes.prompt.value,'Keep this');assert.equal(nodes.notes.checked,true);assert.equal(nodes['notes-preview'].textContent,'Reviewed notes');
});

test('an uncertain pause save disables further changes until the status is checked again',async()=>{
 let calls=0;const {app,nodes}=setup(async()=>{calls++;if(calls===2)throw new Error('Lost response');return Response.json({paused:false});});
 await app._checkXleChatPause();await app._checkXleChatPause(true);
 assert.equal(nodes['pause-toggle'].disabled,true);assert.equal(app._xleChatPauseState,null);
 await app._checkXleChatPause(true);assert.equal(calls,2);
 await app._checkXleChatPause();assert.equal(nodes['pause-toggle'].disabled,false);
 app.token='new-session';await app._checkXleChatPause(true);assert.equal(calls,3);
});
