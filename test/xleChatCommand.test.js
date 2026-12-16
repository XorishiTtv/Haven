'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { createXleCommand } = require('../src/xle/chatCommand');
const settle = () => new Promise(resolve => setImmediate(resolve));
function setup(t) {
  const db = new Database(':memory:'); t.after(() => db.close());
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, is_admin INTEGER);
    CREATE TABLE bans (user_id INTEGER);
    CREATE TABLE channel_members (user_id INTEGER, channel_id INTEGER);
    CREATE TABLE channels (id INTEGER PRIMARY KEY, code TEXT, is_dm INTEGER, is_forum INTEGER);
    INSERT INTO users VALUES (1, 'owner', 1);
    INSERT INTO channel_members VALUES (1,1);
    INSERT INTO channels VALUES (1,'11111111',0,0);`);
  const events = [], calls = [], handlers = {};
  const socket = { on:(event,fn)=>{handlers[event]=fn;}, connected: true, user: { id: 1, username: 'owner' }, emit: (event, data) => events.push({ event, data }) };
  const actions = { resolve: () => ({ bot: { channel_id: 1, channel_code: '11111111' } }),
    ask: async (id, prompt, channelId, check) => { check(); calls.push({ id, prompt, channelId }); return { message_id: 5 }; } };
  const handle = createXleCommand({ socket, db, getActions: () => actions });
  return { db, events, calls, socket, actions, handle, handlers };
}
test('explicit command forwards only the prompt to the bound action and gives private status', async t => {
  const { handle, calls, events } = setup(t);
  handle('GNIJE Hello A/B\nsecond line', 1, '11111111'); await settle();
  assert.deepEqual(calls, [{ id: 'gnije', prompt: 'Hello A/B\nsecond line', channelId: 1 }]);
  assert.deepEqual(events.map(e => e.event), ['xle-command-status', 'xle-command-status']);
  assert.equal(events[1].data.state, 'posted');
});
test('commands reject non-admins, banned senders, missing membership, and private channels without AI calls', async t => {
  for (const change of ['admin', 'banned', 'member', 'dm', 'forum', 'bot']) {
    const fixture = setup(t); const { db, socket, handle, calls, events } = fixture;
    if (change === 'admin') db.exec('UPDATE users SET is_admin=0');
    if (change === 'banned') db.exec('INSERT INTO bans VALUES (1)');
    if (change === 'member') db.exec('DELETE FROM channel_members');
    if (change === 'dm') db.exec('UPDATE channels SET is_dm=1');
    if (change === 'forum') db.exec('UPDATE channels SET is_forum=1');
    if (change === 'bot') socket.user.isBot = true;
    handle('gnije Hello', 1, '11111111'); await settle();
    assert.equal(calls.length, 0); assert.equal(events[0].event, 'error-msg');
  }
});
test('usage and different-channel commands do not spend model requests', async t => {
  const { handle, calls, actions, events } = setup(t);
  handle('gnije', 1, '11111111');
  handle('gnije ' + 'x'.repeat(1001), 1, '11111111');
  actions.resolve = () => ({ bot: { channel_id: 2, channel_code: '22222222' } });
  handle('gnije Hello', 1, '11111111'); await settle();
  assert.equal(calls.length, 0); assert.ok(events.every(e => e.event === 'error-msg'));
});
test('authorization is rechecked when the shared action runs; raw failure details are hidden', async t => {
  const { db, handle, calls, events } = setup(t);
  handle('gnije Hello', 1, '11111111');
  db.exec('UPDATE users SET is_admin=0'); await settle();
  assert.equal(calls.length, 0); assert.equal(events.at(-1).event, 'error-msg');
});

test('registered members can address an explicitly enabled character, and revocation is rechecked',async t=>{
 const {db,actions,handle,calls,socket}=setup(t);db.exec('UPDATE users SET is_admin=0');let enabled=true;
 actions.memberChatAllowed=()=>enabled;
 handle('gnije Hello',1,'11111111');await settle();assert.equal(calls.length,1);
 handle('gnije Do not post after revocation',1,'11111111');enabled=false;await settle();assert.equal(calls.length,1);
 enabled=true;socket.user.isGuest=true;handle('gnije No guests',1,'11111111');await settle();assert.equal(calls.length,1);
});

test('private note review reads only the sender context and never generates or posts a reply',async t=>{
 const {handle,actions,calls,events}=setup(t);const owners=[];
 actions.memberContext=(id,owner)=>{owners.push(owner);return {count:1,excerpt:'My note',signature:'server-only'};};
 handle('gnije --review-notes',1,'11111111');await settle();
 assert.deepEqual(owners,[1]);assert.equal(calls.length,0);assert.equal(events.length,1);assert.equal(events[0].event,'xle-notes-preview');
 assert.equal(events[0].data.owner_id,1);assert.equal(events[0].data.excerpt,'My note');assert.equal(events[0].data.signature,undefined);
});
test('explicit note-assisted commands strip the flag and pass only the current sender as memory owner',async t=>{
 const {handle,actions}=setup(t);const requests=[];
 actions.ask=async(id,prompt,channel,check,exchange,owner,requester)=>{check();requests.push({id,prompt,owner,requester});return {message_id:1};};
 handle('gnije --my-notes Hello',1,'11111111');await settle();handle('gnije Hello',1,'11111111');await settle();
 assert.deepEqual(requests,[{id:'gnije',prompt:'Hello',owner:1,requester:1},{id:'gnije',prompt:'Hello',owner:null,requester:1}]);
});
test('malformed note flags and non-string input cannot spend a model request',async t=>{
 const {handle,calls,actions}=setup(t);actions.memberContext=()=>assert.fail('No preview');
 for(const input of [null,{},'gnije --review-notes extra','gnije --my-notes','gnije --my-notes '+'a'.repeat(1001)])handle(input,1,'11111111');
 await settle();assert.equal(calls.length,0);
});

test('paused chat commands show the pause reason without exposing internal errors',async t=>{
 const {actions,handle,events}=setup(t);
 actions.ask=async()=>{const error=new Error('Private setup details');error.chatPaused=true;throw error;};
 handle('gnije Hello',1,'11111111');await settle();
 const failure=events.find(event=>event.event==='error-msg');assert.match(failure.data,/chat is paused/);assert.ok(!failure.data.includes('Private'));
});

test('private availability derives the requester and channel server-side and throttles repeated checks',t=>{
 const {actions,handlers,events}=setup(t);const checks=[];
 actions.replyAvailability=(id,userId,channelId)=>{checks.push({id,userId,channelId});return {state:'ready'};};
 let result;handlers['xle-reply-availability']({id:'gnije',code:'11111111',user_id:999,channel_id:999},data=>{result=data;});
 assert.deepEqual(result,{state:'ready'});assert.deepEqual(checks,[{id:'gnije',userId:1,channelId:1}]);assert.equal(events.length,0);
 handlers['xle-reply-availability']({id:'gnije',code:'11111111'},data=>{result=data;});assert.equal(result.state,'check_limited');assert.equal(checks.length,1);
});

test('availability rejects banned, disconnected, guest and invalid accounts without querying character state',t=>{
 for(const mode of ['banned','disconnected','guest','invalid']) {
  const {actions,handlers,socket,db}=setup(t);actions.replyAvailability=()=>assert.fail('Account must be checked first');
  if(mode==='banned')db.exec('INSERT INTO bans VALUES(1)');
  if(mode==='disconnected')socket.connected=false;
  if(mode==='guest')socket.user.isGuest=true;
  if(mode==='invalid')socket.user.id=-1;
  let result;handlers['xle-reply-availability']({id:'gnije',code:'11111111'},data=>{result=data;});assert.equal(result.state,'unavailable');
 }
});
