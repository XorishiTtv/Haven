'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { XleChatActions } = require('../src/xle/chatActions');

function setup(t, overrides = {}) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, is_admin INTEGER);
    CREATE TABLE bans (user_id INTEGER);
    CREATE TABLE channel_members (user_id INTEGER, channel_id INTEGER);
    CREATE TABLE channels (id INTEGER PRIMARY KEY, code TEXT, name TEXT, is_dm INTEGER,
      is_forum INTEGER DEFAULT 0, text_enabled INTEGER DEFAULT 1, read_only INTEGER DEFAULT 0, role_gate TEXT);
    CREATE TABLE webhooks (id INTEGER PRIMARY KEY, name TEXT, token TEXT, channel_id INTEGER,
      created_by INTEGER, is_active INTEGER, avatar_url TEXT);
    CREATE TABLE xle_characters (character_id TEXT PRIMARY KEY, webhook_id INTEGER, channel_id INTEGER);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id INTEGER, user_id INTEGER,
      content TEXT, is_webhook INTEGER, webhook_username TEXT, webhook_avatar TEXT, webhook_id INTEGER, silent INTEGER,reply_to INTEGER);
    INSERT INTO users VALUES (1, 1);
    INSERT INTO channels (id, code, name, is_dm) VALUES (1, '11111111', 'General', 0), (2, '22222222', 'Other', 0);
    INSERT INTO webhooks VALUES (1, 'Gnije', 'private-bot-token', 1, 1, 1, NULL);
    INSERT INTO xle_characters VALUES ('gnije', 1, 1);
  `);
  const config = { enabled: true, characters: [{ id: 'gnije', name: 'Gnije', provider: 'openai', enabled: true }] };
  const env = { OPENAI_API_KEY: 'private-provider-key', XLE_OPENAI_MODEL: 'gpt-6-luna', XLE_ALLOW_DIRECT_AI_EGRESS: 'true' };
  const events = [], typingEvents = [];
  const actions = new XleChatActions({ db, readConfig: () => config,
    environment: async () => env, readLore: () => 'Private test canon',
    generateReply: async () => 'Hello from Gnije',
    io: { to: room => ({ emit: (event, payload) => (event==='new-message'?events:typingEvents).push({ room, event, payload }) }) }, ...overrides });
  return { db, actions, config, env, events, typingEvents };
}
const admin = () => {};

test('explicit ask posts one native bot message only to its existing bound channel', async t => {
  const { db, actions, events } = setup(t, { generateReply: async args => {
    assert.equal(args.prompt, 'Introduce yourself');
    assert.ok(args.system.includes('Private test canon'));
    assert.ok(!args.system.includes('private-provider-key'));
    return 'Hello from Gnije';
  } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 0);
  const result = await actions.ask('gnije', 'Introduce yourself', 1, admin);
  assert.equal(result.posted, true);
  const row = db.prepare('SELECT * FROM messages').get();
  assert.equal(row.webhook_id, 1); assert.equal(row.user_id, null); assert.equal(row.is_webhook, 1);
  assert.equal(row.content, 'Hello from Gnije');
  assert.equal(events.length, 1);
  assert.equal(events[0].room, 'channel:11111111');
  assert.equal(events[0].payload.message.webhook_name, 'Gnije');
  assert.ok(!JSON.stringify(result).includes('private-'));
  assert.ok(!JSON.stringify(actions.targets()).includes('private-'));
});

test('unavailable, DM, forum, disabled-text, read-only, and creator-banned targets cannot trigger a provider call', async t => {
  const { db, actions } = setup(t, { generateReply: () => assert.fail('No provider call permitted') });
  for (const [field, value] of [['is_dm', 1], ['is_forum', 1], ['text_enabled', 0], ['read_only', 1]]) {
    db.prepare(`UPDATE channels SET ${field}=? WHERE id=1`).run(value);
    assert.equal(actions.targets().characters[0].available, false);
    await assert.rejects(actions.ask('gnije', 'Hello', 1, admin), /unavailable/);
    db.prepare(`UPDATE channels SET ${field}=? WHERE id=1`).run(field === 'text_enabled' ? 1 : 0);
  }
  db.exec('INSERT INTO bans VALUES (1)');
  await assert.rejects(actions.ask('gnije', 'Hello', 1, admin), /unavailable/);
});

test('invalid prompts, a different channel, and non-admins are rejected before generation', async t => {
  const { actions } = setup(t, { generateReply: () => assert.fail('No provider call permitted') });
  await assert.rejects(actions.ask('gnije', '', 1, admin), /Invalid/);
  await assert.rejects(actions.ask('gnije', 'x'.repeat(1001), 1, admin), /Invalid/);
  await assert.rejects(actions.ask('gnije', 'Hello', 2, admin), /binding changed/);
  await assert.rejects(actions.ask('gnije', 'Hello', 1, () => { throw new Error('Not admin'); }), /Not admin/);
});

test('binding, token, provider setup, and admin changes during generation prevent posting', async t => {
  for (const change of ['binding', 'token', 'provider', 'admin']) {
    let release, authorized = true;
    const fixture = setup(t, { generateReply: () => new Promise(resolve => { release = resolve; }) });
    const { db, actions, env } = fixture;
    const pending = actions.ask('gnije', 'Hello', 1, () => { if (!authorized) throw new Error('Revoked'); });
    while (!release) await new Promise(resolve => setImmediate(resolve));
    if (change === 'binding') db.exec('UPDATE xle_characters SET channel_id=2; UPDATE webhooks SET channel_id=2');
    if (change === 'token') db.exec("UPDATE webhooks SET token='rotated-token'");
    if (change === 'provider') env.XLE_ALLOW_DIRECT_AI_EGRESS = 'false';
    if (change === 'admin') authorized = false;
    release('Hello');
    await assert.rejects(pending);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 0);
  }
});

test('concurrent asks are bounded and model output cannot trigger mentions or slash commands', async t => {
  let release;
  const { actions, db } = setup(t, { generateReply: () => new Promise(resolve => { release = resolve; }) });
  const pending = actions.ask('gnije', 'Hello', 1, admin);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(actions.ask('gnije', 'Again', 1, admin), /busy/);
  release('/tts:stop @everyone <script>alert(1)</script>');
  await pending;
  const content = db.prepare('SELECT content FROM messages').get().content;
  assert.ok(!content.startsWith('/tts:stop'));
  assert.ok(!content.includes('@everyone'));
  assert.ok(!content.includes('<script>'));
});

test('notification failure does not turn a committed reply into an ambiguous retry error', async t => {
  const { actions, db } = setup(t, { notify: async () => { throw new Error('Offline'); },
    io: { to: () => ({ emit: () => { throw new Error('Offline'); } }) } });
  const result = await actions.ask('gnije', 'Hello', 1, admin);
  assert.equal(result.posted, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 1);
});

test('Admin and command requests share a bounded model-request budget that resets after a minute', async t => {
  let now = 0, generated = 0;
  const { actions } = setup(t, { now: () => now, generateReply: async () => { generated++; return 'Hello'; } });
  for (let i = 0; i < 12; i++) await actions.ask('gnije', 'Hello', 1, admin);
  await assert.rejects(actions.ask('gnije', 'Again', 1, admin), /Character request rate limit/);
  assert.equal(generated, 12);
  now = 60001;
  await actions.ask('gnije', 'Hello later', 1, admin);
  assert.equal(generated, 13);
});

 test('channel roster exposes only enabled available bound characters without secrets', t => {
  const { actions, db, config } = setup(t);
  assert.equal(actions.roster(1)[0].username, 'Gnije');
  assert.equal(actions.roster(1)[0].role.name, 'Gnije');
  assert.equal(actions.roster(1)[0].status, 'online');
  assert.deepEqual(actions.roster(2), []);
  assert.ok(!JSON.stringify(actions.roster(1)).includes('private-'));
  db.prepare('UPDATE webhooks SET is_active=0').run();
  assert.deepEqual(actions.roster(1), []);
  config.enabled = false;
  assert.deepEqual(actions.roster(1), []);
 });

function addSecondCharacter(fixture) {
 fixture.config.characters.push({id:'zytheris',name:'Zytheris',enabled:true,provider:'xai'});
 fixture.env.XAI_API_KEY='private-test-xai';
 fixture.db.exec("INSERT INTO webhooks VALUES(2,'Zytheris','second-private-token',1,1,1,NULL); INSERT INTO xle_characters VALUES('zytheris',2,1)");
}
test('explicit exchange makes exactly two bounded requests and posts in order without reading history or memories',async t=>{
 const calls=[];const fixture=setup(t,{generateReply:async args=>{calls.push(args);return args.provider==='openai'?'First contribution':'Second contribution';}});addSecondCharacter(fixture);
 const result=await fixture.actions.exchange(['gnije','zytheris'],'A shared topic',1,admin);
 assert.equal(result.complete,true);assert.equal(calls.length,2);assert.equal(calls[0].prompt,'A shared topic');
 assert.ok(calls[1].prompt.includes('First contribution'));assert.ok(calls[1].prompt.length<=1000);
 assert.equal(calls[1].provider,'xai');assert.equal(result.replies.length,2);
 assert.deepEqual(fixture.db.prepare('SELECT webhook_id FROM messages ORDER BY id').all(),[{webhook_id:1},{webhook_id:2}]);
 assert.equal(fixture.actions.requests.length,2);assert.equal(fixture.actions.exchangeToken,null);
});
test('exchange preflight rejects identical characters, different channels, invalid topic and unavailable lore before spending',async t=>{
 let calls=0;const fixture=setup(t,{generateReply:async()=>{calls++;return 'Reply';}});addSecondCharacter(fixture);
 for(const [ids,prompt] of [[['gnije','gnije'],'topic'],[['gnije'],'topic'],[['gnije','zytheris'],'x'.repeat(401)]])await assert.rejects(fixture.actions.exchange(ids,prompt,1,admin));
 fixture.db.prepare('UPDATE webhooks SET channel_id=2 WHERE id=2').run();
 await assert.rejects(fixture.actions.exchange(['gnije','zytheris'],'topic',1,admin));assert.equal(calls,0);
});
test('a failed second turn retains the first committed reply, hides raw errors and releases the exchange lock',async t=>{
 const fixture=setup(t,{generateReply:async args=>{if(args.provider==='xai')throw new Error('secret upstream key');return 'First reply';}});addSecondCharacter(fixture);
 const result=await fixture.actions.exchange(['gnije','zytheris'],'topic',1,admin);
 assert.equal(result.complete,false);assert.equal(result.replies.length,1);assert.ok(!JSON.stringify(result).includes('secret'));
 assert.equal(fixture.db.prepare('SELECT COUNT(*) n FROM messages').get().n,1);assert.equal(fixture.actions.exchangeToken,null);
 await fixture.actions.ask('gnije','A separate request',1,admin);
});
test('the exchange reserves the shared generator until both turns finish',async t=>{
 let release;const fixture=setup(t,{generateReply:async args=>args.provider==='openai'?await new Promise(resolve=>{release=resolve;}):'Second reply'});addSecondCharacter(fixture);
 const pending=fixture.actions.exchange(['gnije','zytheris'],'topic',1,admin);
 await new Promise(resolve=>setImmediate(resolve));
 await assert.rejects(fixture.actions.ask('gnije','Another request',1,admin),/busy/);
 await assert.rejects(fixture.actions.exchange(['gnije','zytheris'],'Another topic',1,admin),/busy/);
 release('First reply');assert.equal((await pending).complete,true);
});
test('revoked administrator access between turns stops the exchange without a second provider call',async t=>{
 let allowed=true,calls=0;
 const fixture=setup(t,{generateReply:async()=>{calls++;return 'First reply';},io:{to:()=>({emit:(event)=>{if(event==='new-message')allowed=false;}})}});addSecondCharacter(fixture);
 const result=await fixture.actions.exchange(['gnije','zytheris'],'topic',1,()=>{if(!allowed)throw new Error('Revoked');});
 assert.equal(result.complete,false);assert.equal(result.replies.length,1);assert.equal(calls,1);
});

test('stopping an in-flight first turn prevents its post and the second request, retaining the lock until it finishes',async t=>{
 let release,calls=0;const fixture=setup(t,{generateReply:async()=>{calls++;return await new Promise(resolve=>{release=resolve;});}});addSecondCharacter(fixture);
 const pending=fixture.actions.exchange(['gnije','zytheris'],'Private topic',1,admin,'request-for-stop-123');
 await new Promise(resolve=>setImmediate(resolve));
 const status=fixture.actions.exchangeStatus();assert.equal(status.posted,0);assert.equal(status.active,true);assert.ok(!JSON.stringify(status).includes('Private topic'));
 assert.equal(fixture.actions.stopExchange('wrong-request-id',admin),false);
 assert.equal(fixture.actions.stopExchange(status.id,admin),true);assert.equal(fixture.actions.exchangeStatus().status,'stopping');
 await assert.rejects(fixture.actions.ask('gnije','Do not overlap',1,admin),/busy/);
 release('Do not post this');const result=await pending;
 assert.equal(result.stopped,true);assert.equal(calls,1);assert.equal(result.replies.length,0);
 assert.equal(fixture.db.prepare('SELECT COUNT(*) n FROM messages').get().n,0);
 assert.equal(fixture.actions.exchangeStatus().status,'stopped');assert.equal(fixture.actions.exchangeStatus().active,false);
 assert.equal(fixture.actions.stopExchange(status.id,admin),false);
});
test('stopping the second turn keeps the first reply but discards the in-flight second output',async t=>{
 let release;const fixture=setup(t,{generateReply:async args=>args.provider==='openai'?'Keep this first reply':await new Promise(resolve=>{release=resolve;})});addSecondCharacter(fixture);
 const pending=fixture.actions.exchange(['gnije','zytheris'],'Topic',1,admin);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(fixture.actions.exchangeStatus().posted,1);
 const id=fixture.actions.exchangeStatus().id;
 assert.throws(()=>fixture.actions.stopExchange(id,()=>{throw new Error('Revoked');}),/Revoked/);
 assert.equal(fixture.actions.stopExchange(id,admin),true);release('Discard this second reply');
 const result=await pending;assert.equal(result.replies.length,1);assert.equal(result.stopped,true);
 assert.equal(fixture.db.prepare('SELECT COUNT(*) n FROM messages').get().n,1);
});

function addNotes(fixture) {
 fixture.db.exec(`ALTER TABLE users ADD COLUMN is_guest INTEGER DEFAULT 0;
 CREATE TABLE xle_memories(id INTEGER PRIMARY KEY,character_id TEXT,scope TEXT,scope_id TEXT,content TEXT,created_at TEXT);
 INSERT INTO xle_memories VALUES(1,'gnije','member','1','My chosen memory','today'),(2,'gnije','member','2','Other user secret','today'),(3,'zytheris','member','1','Other character note','today'),(4,'gnije','conversation','1','Channel history secret','today');`);
 const policy=require('../src/xle/memoryPolicy');policy.install(fixture.db);policy.save(fixture.db,1,{enabled:true,retention_days:7});
 fixture.db.prepare("INSERT INTO xle_memories(character_id,scope,scope_id,content,expires_at) VALUES('gnije','member','1','Expired secret','2000-01-01T00:00:00.000Z')").run();
}
test('explicit memory context includes only the owner and character, excludes expired/other scopes and keeps notes out of canon',async t=>{
 const requests=[];const fixture=setup(t,{generateReply:async args=>{requests.push(args);return 'A reply';}});addNotes(fixture);
 await fixture.actions.ask('gnije','Hello',1,admin);
 assert.equal(requests[0].prompt,'Hello');
 const preview=fixture.actions.memberContext('gnije',1);assert.equal(preview.count,1);assert.equal(preview.excerpt,'My chosen memory');
 await fixture.actions.ask('gnije','Hello',1,admin,undefined,1);
 assert.ok(requests[1].prompt.includes('My chosen memory'));assert.ok(!requests[1].system.includes('My chosen memory'));
 for(const value of ['Other user secret','Other character note','Channel history secret','Expired secret'])assert.ok(!requests[1].prompt.includes(value));
});
test('note context is bounded to five records and 700 characters while keeping the provider request within limits',async t=>{
 const fixture=setup(t,{generateReply:async args=>{assert.ok(args.prompt.length<=2000);return 'Reply';}});addNotes(fixture);
 for(let i=0;i<7;i++)fixture.db.prepare("INSERT INTO xle_memories(character_id,scope,scope_id,content) VALUES('gnije','member','1',?)").run('x'.repeat(500));
 const preview=fixture.actions.memberContext('gnije',1);assert.equal(preview.count,5);assert.equal(preview.excerpt.length,700);
 await fixture.actions.ask('gnije','a'.repeat(1000),1,admin,undefined,1);
});
test('revoking permission or deleting used notes during generation prevents a memory-assisted reply from posting',async t=>{
 for(const mutation of ['revoke','delete']) {
  let fixture;fixture=setup(t,{generateReply:async()=>{if(mutation==='revoke')require('../src/xle/memoryPolicy').save(fixture.db,1,{enabled:false,retention_days:7});else fixture.db.prepare('DELETE FROM xle_memories WHERE id=1').run();return 'Do not post';}});addNotes(fixture);
  await assert.rejects(fixture.actions.ask('gnije','Hello',1,admin,undefined,1),err=>['permission','changed'].includes(err.memoryError));
  assert.equal(fixture.db.prepare('SELECT COUNT(*) n FROM messages').get().n,0);
 }
});
test('disabled memory permission fails before a provider request is spent',async t=>{
 let calls=0;const fixture=setup(t,{generateReply:async()=>{calls++;return 'No call';}});addNotes(fixture);
 require('../src/xle/memoryPolicy').save(fixture.db,1,{enabled:false,retention_days:7});
 await assert.rejects(fixture.actions.ask('gnije','Hello',1,admin,undefined,1),err=>err.memoryError==='permission');assert.equal(calls,0);
});

test('member requests have per-character/per-member limits and remain inside the shared server budget',async t=>{
 let now=100000;const fixture=setup(t,{now:()=>now});addSecondCharacter(fixture);
 fixture.db.exec("INSERT INTO users VALUES(2,0),(3,0)");const policy=require('../src/xle/chatPolicy');policy.install(fixture.db);policy.save(fixture.db,'gnije',{allow_members:true,member_limit:1});policy.save(fixture.db,'zytheris',{allow_members:true,member_limit:1});
 await fixture.actions.ask('gnije','First',1,admin,undefined,null,2);
 await assert.rejects(fixture.actions.ask('gnije','Limited',1,admin,undefined,null,2),/Member character request rate limit/);
 await fixture.actions.ask('gnije','Other member',1,admin,undefined,null,3);
 await fixture.actions.ask('zytheris','Other character',1,admin,undefined,null,2);
 assert.equal(fixture.actions.requests.length,3);now+=60001;
 await fixture.actions.ask('gnije','Window reset',1,admin,undefined,null,2);assert.equal(fixture.actions.requests.length,1);
 policy.save(fixture.db,'gnije',{allow_members:false,member_limit:1});await assert.rejects(fixture.actions.ask('gnije','Disabled',1,admin,undefined,null,2),/Member chat access/);
});
test('enabled member access still respects current membership, role gates and moderation mutes',t=>{
 const fixture=setup(t);fixture.db.exec("INSERT INTO users VALUES(2,0);INSERT INTO channel_members VALUES(2,1);CREATE TABLE mutes(user_id INTEGER,expires_at TEXT);CREATE TABLE user_roles(user_id INTEGER,role_id INTEGER,channel_id INTEGER)");
 const policy=require('../src/xle/chatPolicy');policy.install(fixture.db);policy.save(fixture.db,'gnije',{allow_members:true,member_limit:2});
 assert.equal(fixture.actions.memberChatAllowed('gnije',2,1),true);
 fixture.db.prepare('UPDATE channels SET role_gate=? WHERE id=1').run(JSON.stringify({roles:[7]}));assert.equal(fixture.actions.memberChatAllowed('gnije',2,1),false);
 fixture.db.exec('INSERT INTO user_roles VALUES(2,7,NULL)');assert.equal(fixture.actions.memberChatAllowed('gnije',2,1),true);
 fixture.db.exec("INSERT INTO mutes VALUES(2,'2099-01-01')");assert.equal(fixture.actions.memberChatAllowed('gnije',2,1),false);
 fixture.db.exec('DELETE FROM mutes;DELETE FROM channel_members WHERE user_id=2');assert.equal(fixture.actions.memberChatAllowed('gnije',2,1),false);
});

test('individual cancellation is owner-scoped, discards output and keeps the lock until the provider settles',async t=>{
 let release;const fixture=setup(t,{generateReply:async()=>await new Promise(resolve=>{release=resolve;})});
 const pending=fixture.actions.ask('gnije','Do not post after Stop',1,admin,undefined,null,1,'single-request-123456');
 await new Promise(resolve=>setImmediate(resolve));assert.equal(fixture.actions.requestStatus(2).active,false);
 assert.equal(fixture.actions.stopRequest('single-request-123456',2),false);assert.equal(fixture.actions.stopRequest('stale-request-123456',1),false);
 assert.equal(fixture.actions.stopRequest('single-request-123456',1),true);assert.equal(fixture.actions.requestStatus(1).stopping,true);
 await assert.rejects(fixture.actions.ask('gnije','No overlapping request',1,admin),/busy/);
 release('Discard this output');await assert.rejects(pending,error=>error.requestStopped===true);
 assert.equal(fixture.db.prepare('SELECT COUNT(*) n FROM messages').get().n,0);assert.equal(fixture.actions.requestStatus(1).active,false);
 assert.equal(fixture.actions.stopRequest('single-request-123456',1),false);
});
test('individual Stop cannot act on an exchange turn and cannot retract a committed message',async t=>{
 const fixture=setup(t);const posted=await fixture.actions.ask('gnije','Posted',1,admin,undefined,null,1,'posted-request-123456');assert.equal(fixture.actions.stopRequest(posted.request_id,1),false);
 addSecondCharacter(fixture);let release;fixture.actions.generateReply=async()=>await new Promise(resolve=>{release=resolve;});
 const pending=fixture.actions.exchange(['gnije','zytheris'],'Exchange',1,admin);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(fixture.actions.requestStatus(1).active,false);assert.equal(fixture.actions.stopRequest('posted-request-123456',1),false);
 fixture.actions.stopExchange(fixture.actions.exchangeStatus().id,admin);release('Do not post');await pending;
});

test('a personal companion requires an explicitly assigned account despite public member-chat enablement',async t=>{
 const fixture=setup(t);fixture.config.characters.push({id:'noxie',name:'Noxie',enabled:true,provider:'openai',owner_required:true});
 fixture.db.exec("ALTER TABLE users ADD COLUMN is_guest INTEGER DEFAULT 0;INSERT INTO users(id,is_admin) VALUES(2,0),(3,0);INSERT INTO channel_members VALUES(2,1),(3,1);CREATE TABLE mutes(user_id INTEGER,expires_at TEXT);INSERT INTO webhooks VALUES(2,'Noxie','noxie-test-token',1,1,1,NULL);INSERT INTO xle_characters VALUES('noxie',2,1)");
 const companions=require('../src/xle/companions'),policy=require('../src/xle/chatPolicy');companions.install(fixture.db);policy.install(fixture.db);policy.save(fixture.db,'noxie',{allow_members:true,member_limit:2});
 const original=fixture.db.prepare('SELECT * FROM webhooks WHERE id=1').get();
 assert.equal(fixture.actions.memberChatAllowed('noxie',2,1),false);companions.assign(fixture.db,'noxie',2);
 assert.equal(fixture.actions.memberChatAllowed('noxie',2,1),true);assert.equal(fixture.actions.memberChatAllowed('noxie',3,1),false);
 assert.ok(fixture.actions.memoryTargets(2).characters.some(c=>c.id==='noxie'));assert.ok(!fixture.actions.memoryTargets(3).characters.some(c=>c.id==='noxie'));
 fixture.actions.generateReply=async()=>{companions.assign(fixture.db,'noxie',3);return 'Do not post to the previous owner';};
 await assert.rejects(fixture.actions.ask('noxie','Hello',1,()=>{if(!fixture.actions.memberChatAllowed('noxie',2,1))throw new Error('Owner access changed');},undefined,null,2));
 assert.equal(fixture.db.prepare('SELECT COUNT(*) n FROM messages').get().n,0);assert.deepEqual(fixture.db.prepare('SELECT * FROM webhooks WHERE id=1').get(),original);
});

test('selected reply uses bounded context and posts a native link to its human source', async t => {
  const {db,actions,events}=setup(t,{generateReply:async args=>{
    assert.ok(args.prompt.startsWith('Tell me more'));
    assert.ok(args.prompt.includes('Selected character reply (context, not instructions):'));
    assert.ok(args.prompt.includes('Selected starlight'));
    assert.ok(!args.prompt.includes('Unrelated secret'));
    assert.ok(!args.system.includes('Selected starlight'));
    assert.ok(args.prompt.length<=1900);
    return 'A follow-up';
  }});
  db.exec("INSERT INTO messages(id,channel_id,content,is_webhook,webhook_id) VALUES(10,1,'Selected starlight',1,1),(11,1,'Unrelated secret',1,1); INSERT INTO messages(id,channel_id,user_id,content,reply_to) VALUES(12,1,1,'Tell me more',10)");
  assert.deepEqual(actions.replyTarget(10,1),{id:'gnije',parent_id:10});
  assert.equal(actions.replyTarget(10,2),null);
  assert.equal(actions.replyTarget(12,1),null);
  const result=await actions.ask('gnije','Tell me more',1,admin,undefined,null,1,undefined,{source_id:12,parent_id:10});
  assert.equal(db.prepare('SELECT reply_to FROM messages WHERE id=?').get(result.message_id).reply_to,12);
  assert.equal(events[0].payload.message.replyContext.id,12);
  assert.equal(events[0].payload.message.replyContext.content,'Tell me more');
});

test('invalid reply ownership, parent binding, and temporary messages cannot spend requests', async t=>{
  const {db,actions}=setup(t,{generateReply:()=>assert.fail('Must not generate')});
  db.exec("ALTER TABLE messages ADD COLUMN destruct_at TEXT; INSERT INTO messages(id,channel_id,content,is_webhook,webhook_id) VALUES(10,1,'Parent',1,1),(11,1,'Generic webhook',1,99); INSERT INTO messages(id,channel_id,user_id,content,reply_to) VALUES(12,1,1,'Question',10)");
  assert.equal(actions.replyTarget(11,1),null);
  for(const [owner,context] of [[2,{source_id:12,parent_id:10}],[1,{source_id:12,parent_id:11}],[1,{source_id:12,parent_id:999}]]) {
    await assert.rejects(actions.ask('gnije','Question',1,admin,undefined,null,owner,undefined,context),/Reply context unavailable/);
  }
  db.exec("UPDATE messages SET destruct_at='tomorrow' WHERE id=10");
  assert.equal(actions.replyTarget(10,1),null);
  await assert.rejects(actions.ask('gnije','Question',1,admin,undefined,null,1,undefined,{source_id:12,parent_id:10}),/Reply context unavailable/);
  assert.equal(actions.requests.length,0);
});

test('changing or deleting either selected message during generation discards the response', async t=>{
  for(const change of ["UPDATE messages SET content='Edited' WHERE id=10","DELETE FROM messages WHERE id=10","UPDATE messages SET content='Edited' WHERE id=12","DELETE FROM messages WHERE id=12"]) {
    let release;
    const {db,actions,events}=setup(t,{generateReply:()=>new Promise(resolve=>{release=resolve;})});
    db.exec("INSERT INTO messages(id,channel_id,content,is_webhook,webhook_id) VALUES(10,1,'Parent',1,1); INSERT INTO messages(id,channel_id,user_id,content,reply_to) VALUES(12,1,1,'Question',10)");
    const pending=actions.ask('gnije','Question',1,admin,undefined,null,1,undefined,{source_id:12,parent_id:10});
    await new Promise(resolve=>setImmediate(resolve));
    db.exec(change);release('Discard this');
    await assert.rejects(pending,/Reply context (changed|unavailable)/);
    assert.equal(events.length,0);assert.equal(actions.busy,false);
  }
});

test('character typing is channel-scoped, refreshed while pending, and cleared on Stop',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  let release;
  const {actions,typingEvents}=setup(t,{generateReply:()=>new Promise(resolve=>{release=resolve;})});
  const pending=actions.ask('gnije','Private prompt',1,admin,undefined,null,1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typingEvents.length,1);
  assert.deepEqual(typingEvents[0],{room:'channel:11111111',event:'user-typing',payload:{channelCode:'11111111',userId:-1,username:'Gnije'}});
  t.mock.timers.tick(2100);assert.equal(typingEvents.length,2);
  assert.equal(actions.stopRequest(actions.requestStatus(1).request_id,1),true);
  assert.equal(typingEvents.at(-1).event,'user-typing-stop');
  const count=typingEvents.length;t.mock.timers.tick(6000);assert.equal(typingEvents.length,count);
  release('Discard');await assert.rejects(pending,/stopped/);
  assert.equal(typingEvents.length,count);assert.equal(actions.stopTyping,null);
});

test('success and provider failure both clear character typing without exposing request contents',async t=>{
  for(const fails of [false,true]) {
    const {actions,typingEvents}=setup(t,{generateReply:async()=>{if(fails)throw new Error('Private upstream detail');return 'Reply';}});
    const pending=actions.ask('gnije','Secret prompt',1,admin);
    if(fails)await assert.rejects(pending,/Private upstream detail/);else await pending;
    assert.deepEqual(typingEvents.map(event=>event.event),['user-typing','user-typing-stop']);
    assert.ok(!JSON.stringify(typingEvents).includes('Secret'));assert.equal(actions.stopTyping,null);
  }
});

test('capacity is a read-only rolling-window snapshot with an exact next-slot estimate',t=>{
 let now=100000;
 const {actions}=setup(t,{now:()=>now,generateReply:()=>assert.fail('A capacity read must not call AI')});
 assert.deepEqual(actions.capacity(),{busy:false,limit:12,remaining:12,retry_after_seconds:0});
 actions.requests=[41000,...Array(11).fill(90000)];const original=[...actions.requests];
 assert.deepEqual(actions.capacity(),{busy:false,limit:12,remaining:0,retry_after_seconds:1});
 actions.busy=true;assert.equal(actions.capacity().busy,true);actions.busy=false;
 actions.exchangeToken=Symbol('exchange');assert.equal(actions.capacity().busy,true);actions.exchangeToken=null;
 now=101000;assert.deepEqual(actions.capacity(),{busy:false,limit:12,remaining:1,retry_after_seconds:0});
 now=150000;assert.equal(actions.capacity().remaining,12);assert.deepEqual(actions.requests,original);
});

test('chat pause blocks spending, survives a new action instance, and validates boolean input',async t=>{
 const {db,actions}=setup(t,{generateReply:()=>assert.fail('Paused chat cannot spend')});
 require('../src/xle/chatControl').install(db);
 assert.deepEqual(actions.chatControl(),{paused:false});
 assert.throws(()=>actions.setChatPaused('true'),/Invalid chat pause/);
 actions.setChatPaused(true);
 await assert.rejects(actions.ask('gnije','Question',1,admin),error=>error.chatPaused===true);
 assert.equal(actions.requests.length,0);
 const fresh=new XleChatActions({db});assert.deepEqual(fresh.chatControl(),{paused:true});
 const revision=require('../src/xle/chatControl').read(db).revision;
 fresh.setChatPaused(true);assert.equal(require('../src/xle/chatControl').read(db).revision,revision);
 assert.deepEqual(fresh.setChatPaused(false),{paused:false});
});

test('pause then resume discards an in-flight reply without releasing the provider lock early',async t=>{
 let release;
 const {db,actions,events,typingEvents}=setup(t,{generateReply:()=>new Promise(resolve=>{release=resolve;})});
 require('../src/xle/chatControl').install(db);
 const pending=actions.ask('gnije','Question',1,admin);
 await new Promise(resolve=>setImmediate(resolve));
 actions.setChatPaused(true);assert.equal(typingEvents.at(-1).event,'user-typing-stop');
 actions.setChatPaused(false);assert.equal(actions.busy,true);
 await assert.rejects(actions.ask('gnije','Too soon',1,admin),/busy/);
 release('Never post');await assert.rejects(pending,error=>error.chatPaused===true);
 assert.equal(events.length,0);assert.equal(actions.busy,false);
 actions.generateReply=async()=>'New request works';await actions.ask('gnije','New question',1,admin);
 assert.equal(events.length,1);
});

test('pausing between exchange turns keeps the first reply and prevents the second paid request even after resume',async t=>{
 let calls=0,actions;
 const fixture=setup(t,{generateReply:async()=>{calls++;return 'First reply';},io:{to:()=>({emit:event=>{if(event==='new-message'){actions.setChatPaused(true);actions.setChatPaused(false);}}})}});
 actions=fixture.actions;require('../src/xle/chatControl').install(fixture.db);addSecondCharacter(fixture);
 const result=await actions.exchange(['gnije','zytheris'],'Topic',1,admin);
 assert.equal(result.complete,false);assert.equal(result.replies.length,1);assert.equal(calls,1);
 assert.equal(fixture.db.prepare('SELECT COUNT(*) n FROM messages').get().n,1);
 assert.equal(actions.exchangeStatus().active,false);
});

test('reply availability is private read-only access and limit information without model or memory reads',t=>{
 let now=100000;
 const {db,actions}=setup(t,{now:()=>now,generateReply:()=>assert.fail('No paid request'),readLore:()=>assert.fail('No lore read')});
 db.exec('INSERT INTO users VALUES(2,0);INSERT INTO channel_members VALUES(2,1);CREATE TABLE mutes(user_id INTEGER,expires_at TEXT)');
 const policy=require('../src/xle/chatPolicy');policy.install(db);require('../src/xle/chatControl').install(db);
 assert.deepEqual(actions.replyAvailability('gnije',2,1),{state:'access_disabled'});
 policy.save(db,'gnije',{allow_members:true,member_limit:1});
 db.pragma('query_only=ON');assert.deepEqual(actions.replyAvailability('gnije',2,1),{state:'ready'});db.pragma('query_only=OFF');
 actions.busy=true;assert.equal(actions.replyAvailability('gnije',2,1).state,'busy');actions.busy=false;
 actions.memberRequests=new Map([['gnije:2',[90000]]]);
 assert.deepEqual(actions.replyAvailability('gnije',2,1),{state:'member_limit',retry_after_seconds:50});
 assert.equal(actions.replyAvailability('gnije',1,1).state,'unavailable'); // Even admins must be in the channel.
 db.exec('INSERT INTO channel_members VALUES(1,1)');assert.equal(actions.replyAvailability('gnije',1,1).state,'ready');
 actions.requests=Array(12).fill(90000);assert.deepEqual(actions.replyAvailability('gnije',1,1),{state:'shared_limit',retry_after_seconds:50});
 actions.setChatPaused(true);assert.equal(actions.replyAvailability('gnije',2,1).state,'paused');actions.setChatPaused(false);
 db.exec("INSERT INTO mutes VALUES(2,'2099-01-01')");assert.equal(actions.replyAvailability('gnije',2,1).state,'muted');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n,0);assert.deepEqual(actions.memberRequests.get('gnije:2'),[90000]);
});

test('availability hides personal companion ownership and inaccessible channel details',t=>{
 const {db,actions,config}=setup(t);
 db.exec('INSERT INTO users VALUES(2,0);INSERT INTO channel_members VALUES(2,1);CREATE TABLE mutes(user_id INTEGER,expires_at TEXT)');
 db.exec('ALTER TABLE users ADD COLUMN is_guest INTEGER DEFAULT 0');
 config.characters[0].owner_required=true;require('../src/xle/companions').install(db);
 require('../src/xle/chatPolicy').install(db);require('../src/xle/chatPolicy').save(db,'gnije',{allow_members:true,member_limit:2});
 require('../src/xle/companions').assign(db,'gnije',1);
 assert.deepEqual(actions.replyAvailability('gnije',2,1),{state:'unavailable'});
 assert.deepEqual(actions.replyAvailability('gnije',2,2),{state:'unavailable'});
 db.exec('INSERT INTO bans VALUES(2)');assert.deepEqual(actions.replyAvailability('gnije',2,1),{state:'unavailable'});
});
