'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { io } = require('socket.io-client');
const Database = require('better-sqlite3');
const { provision } = require('../src/xle/storage');

async function port() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const value = server.address().port;
  await new Promise(resolve => server.close(resolve)); return value;
}
function event(socket, name, filter = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off(name, handler); reject(new Error('Timed out waiting for ' + name)); }, 6000);
    const handler = data => { if (filter(data)) { clearTimeout(timer); socket.off(name, handler); resolve(data); } };
    socket.on(name, handler);
  });
}
test('standalone /xle commands traverse Haven checks, post only a mocked bot reply, and reject non-admins', async t => {
  const root = path.join(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haven-xle-command-'));
  const preload = path.join(dir, 'mock-provider.js');
  fs.writeFileSync(preload, `
    const registry=require(require('path').join(process.cwd(),'src/xle/registry'));
    registry.readConfig=()=>({ enabled:true, characters:[{ id:'gnije', name:'Gnije', enabled:true, provider:'openai' },{id:'zytheris',name:'Zytheris',enabled:true,provider:'xai'}] });
    registry.readPersonality=()=>'Test canon';
    const original=global.fetch;
    global.fetch=(url, options)=> /^https:\\/\\/(api\\.openai\\.com|api\\.x\\.ai)\\//.test(String(url))
      ? new Promise(resolve=>setTimeout(()=>resolve(Response.json({ choices:[{message:{content:'Mocked XLE channel reply'}}] })), options?.body?.includes('Cancellable test')?400:0))
      : original(url,options);
  `);
  const listenPort = await port(), base = `http://127.0.0.1:${listenPort}`;
  let logs = '', db;
  const sockets = [];
  const child = spawn(process.execPath, ['--require', preload, 'server.js'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HAVEN_DATA_DIR: dir, FORCE_HTTP: 'true', HOST: '127.0.0.1', PORT: String(listenPort),
      ADMIN_USERNAME: 'admin', XLE_ALLOW_DIRECT_AI_EGRESS: 'true', XLE_GATEWAY_URL: '', XLE_GATEWAY_TOKEN: '',
      OPENAI_API_KEY: 'fake-test-key-only', XAI_API_KEY: 'fake-test-key-only', XLE_OPENAI_MODEL: 'mock-model', XLE_XAI_MODEL:'mock-model' } });
  child.stdout.on('data', data => { logs += data; }); child.stderr.on('data', data => { logs += data; });
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect()); db?.close();
    if (child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve)); child.kill(); await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('Test server exited: ' + logs);
    try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, logs);
  const register = async username => {
    const result = await (await fetch(base + '/api/auth/register', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username,
        password: 'test-password-only-123', eulaVersion: '2.0', ageVerified: true }) })).json();
    assert.ok(result.token, 'Test registration should return a token'); return result;
  };
  const admin = await register('admin'), member = await register('member');
  db = new Database(path.join(dir, 'haven.db'));
  const channel = Number(db.prepare(`INSERT INTO channels (name, code, created_by, is_dm, text_enabled, is_forum)
    VALUES ('XLE test','abcde123',?,0,1,0)`).run(admin.user.id).lastInsertRowid);
  for (const user of [admin, member]) db.prepare('INSERT INTO channel_members (channel_id,user_id) VALUES (?,?)').run(channel, user.user.id);
  provision(db, { id: 'gnije', name: 'Gnije' }, channel, admin.user.id);
  provision(db, { id: 'zytheris', name: 'Zytheris' }, channel, admin.user.id);
  const connect = async token => {
    const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false, autoConnect: false });
    sockets.push(socket); const connected = event(socket, 'connect'); socket.connect(); await connected; return socket;
  };
  const ownerSocket = await connect(admin.token);
  const entered = event(ownerSocket, 'channel-members');
  ownerSocket.emit('enter-channel', {code:'abcde123'});
  ownerSocket.emit('get-channel-members', {code:'abcde123'});
  const initialRoster=await entered;
  assert.equal(initialRoster.members.find(m=>m.isXleBot).role.name,'Gnije');
  const botId=provisionedId();
  function provisionedId() { return -db.prepare("SELECT webhook_id FROM xle_characters WHERE character_id='gnije'").get().webhook_id; }
  const availability=await new Promise(resolve=>ownerSocket.emit('xle-reply-availability',{id:'gnije',code:'abcde123'},resolve));
  assert.deepEqual(availability,{state:'ready'});
  const profileEvent=event(ownerSocket,'user-profile');
  ownerSocket.emit('get-user-profile',{userId:botId});
  const profile=await profileEvent;
  assert.equal(profile.displayName,'Gnije');
  assert.equal(profile.roles[0].name,'Gnije');
  assert.equal(profile.status,'online');
  const headers={Authorization:'Bearer '+admin.token,'Content-Type':'application/json'};
  const profileUpdate=event(ownerSocket,'xle-profile-updated');
  const saved=await fetch(base+'/api/xle/profiles/gnije',{method:'PUT',headers,body:JSON.stringify({color:'#ff77aa',status:'away',status_text:'Among the stars',bio:'A character profile',avatar_shape:'rounded'})});
  assert.equal(saved.status,200);
  assert.equal((await profileUpdate).profile.statusText,'Among the stars');
  assert.equal(db.prepare('SELECT color FROM roles WHERE id=(SELECT role_id FROM xle_profiles WHERE character_id=?)').get('gnije').color,'#ff77aa');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM role_permissions WHERE role_id=(SELECT role_id FROM xle_profiles WHERE character_id=?)').get('gnije').n,0);
  const originalAvatar=db.prepare('SELECT avatar FROM users WHERE id=?').get(admin.user.id).avatar;
  const upload=new FormData();upload.append('webhookId',String(-botId));
  upload.append('avatar',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')],{type:'image/png'}),'character.png');
  const pictureUpdate=event(ownerSocket,'xle-profile-updated');
  const uploaded=await fetch(base+'/api/upload-webhook-avatar',{method:'POST',headers:{Authorization:'Bearer '+admin.token},body:upload});
  assert.equal(uploaded.status,200);
  const avatarUrl=(await uploaded.json()).url;
  assert.equal((await pictureUpdate).profile.avatar,avatarUrl);
  assert.equal(db.prepare('SELECT avatar_url FROM webhooks WHERE id=?').get(-botId).avatar_url,avatarUrl);
  assert.equal(db.prepare('SELECT avatar FROM users WHERE id=?').get(admin.user.id).avatar,originalAvatar);
  const forbidden=await fetch(base+'/api/xle/profiles/gnije',{method:'PUT',headers:{Authorization:'Bearer '+member.token,'Content-Type':'application/json'},body:JSON.stringify({color:'#000000'})});
  assert.equal(forbidden.status,403);
  const characterTyping=event(ownerSocket,'user-typing',data=>data.userId===botId);
  const characterStopped=event(ownerSocket,'user-typing-stop',data=>data.userId===botId);
  const posted = event(ownerSocket, 'xle-command-status', data => data.state === 'posted');
  ownerSocket.emit('send-message', { code: 'abcde123', content: '/xle gnije Hello A/B\nsecond line' });
  assert.deepEqual(await characterTyping,{channelCode:'abcde123',userId:botId,username:'Gnije'});
  assert.equal((await characterStopped).channelCode,'abcde123');
  await posted;
  const rows = db.prepare('SELECT content,is_webhook,webhook_username FROM messages WHERE channel_id=?').all(channel);
  assert.deepEqual(rows, [{ content: 'Mocked XLE channel reply', is_webhook: 1, webhook_username: 'Gnije' }]);
  const historyEvent=event(ownerSocket,'message-history');
  ownerSocket.emit('get-messages',{code:'abcde123'});
  const history=await historyEvent;
  assert.equal(history.messages[0].username,'Gnije');
  assert.equal(history.messages[0].avatar_shape,'rounded');
  assert.equal(history.messages[0].avatar,avatarUrl);
  assert.equal(history.messages[0].isXleBot,true);
  assert.equal(history.messages[0].user_id,botId);
  assert.equal(history.messages[0].xleProfile.role.color,'#ff77aa');
  const rosterEvent = event(ownerSocket, 'channel-members');
  ownerSocket.emit('get-channel-members', { code: 'abcde123' });
  const rosterResult = await rosterEvent;
  const roster = Array.isArray(rosterResult) ? rosterResult : rosterResult.members;
  assert.ok(roster.some(m => m.isXleBot && m.characterId === 'gnije'));
  assert.ok(!JSON.stringify(roster).includes('token'));
  const mentioned = event(ownerSocket, 'xle-command-status', data => data.state === 'posted');
  ownerSocket.emit('send-message', { code: 'abcde123', content: '@Gnije Hello by name' });
  await mentioned;
  const conversation = db.prepare('SELECT id,content,user_id,is_webhook,reply_to FROM messages WHERE channel_id=? ORDER BY id').all(channel);
  assert.equal(conversation.length, 3);
  assert.equal(conversation[1].content, '@Gnije Hello by name');
  assert.equal(conversation[1].user_id, admin.user.id);
  assert.equal(conversation[1].is_webhook, 0);
  assert.equal(conversation[2].content, 'Mocked XLE channel reply');
  assert.equal(conversation[2].is_webhook, 1);
  assert.equal(conversation[2].reply_to,conversation[1].id);
  const memberSocket = await connect(member.token);
  const refused = event(memberSocket, 'error-msg');
  memberSocket.emit('send-message', { code: 'abcde123', content: '@Gnije This must not reach AI' });
  assert.match(await refused, /current administrator/);
  const temporaryRefused = event(ownerSocket, 'error-msg');
  ownerSocket.emit('send-message', { code: 'abcde123', content: '/xle gnije Temporary', destructSeconds: 30 });
  assert.match(await temporaryRefused, /standalone/);
  const parent = db.prepare('SELECT id FROM messages WHERE channel_id=?').get(channel);
  const threadRefused = await new Promise(resolve => ownerSocket.emit('send-thread-message', {
    parentId: parent.id, content: '/xle gnije Thread command'
  }, resolve));
  assert.match(threadRefused.error, /not available in threads/);
  const scheduleRefused = await new Promise(resolve => ownerSocket.emit('schedule-message', {
    code: 'abcde123', content: '/xle gnije Scheduled command', sendAt: new Date(Date.now()+600000).toISOString()
  }, resolve));
  assert.match(scheduleRefused.error, /cannot be scheduled/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE channel_id=?').get(channel).n, 4);
  assert.equal(db.prepare('SELECT content FROM messages WHERE channel_id=? ORDER BY id DESC LIMIT 1').get(channel).content.replace(/\u200b/g,''), '@Gnije This must not reach AI');
  const exchange=await fetch(base+'/api/xle/chat/exchange',{method:'POST',headers,body:JSON.stringify({characters:['gnije','zytheris'],prompt:'Discuss the stars',channel_id:channel})});
  assert.equal(exchange.status,200);const exchangeResult=await exchange.json();
  assert.equal(exchangeResult.complete,true);assert.deepEqual(exchangeResult.replies.map(r=>r.character_id),['gnije','zytheris']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE channel_id=?').get(channel).n,6);
  const deniedExchange=await fetch(base+'/api/xle/chat/exchange',{method:'POST',headers:{Authorization:'Bearer '+member.token,'Content-Type':'application/json'},body:JSON.stringify({characters:['gnije','zytheris'],prompt:'No call',channel_id:channel})});
  assert.equal(deniedExchange.status,403);
  const exchangeState=await (await fetch(base+'/api/xle/chat/exchange/status',{headers})).json();
  assert.equal(exchangeState.status,'complete');assert.equal(exchangeState.posted,2);
  assert.equal(Object.hasOwn(exchangeState,'prompt'),false);assert.equal(Object.hasOwn(exchangeState,'replies'),false);
  const stopComplete=await fetch(base+'/api/xle/chat/exchange/stop',{method:'POST',headers,body:JSON.stringify({exchange_id:exchangeState.id})});
  assert.equal(stopComplete.status,409);
  const deniedStop=await fetch(base+'/api/xle/chat/exchange/stop',{method:'POST',headers:{Authorization:'Bearer '+member.token,'Content-Type':'application/json'},body:JSON.stringify({exchange_id:exchangeState.id})});
  assert.equal(deniedStop.status,403);
  const memberHeaders={Authorization:'Bearer '+member.token,'Content-Type':'application/json'};
  const noteTargets=await (await fetch(base+'/api/xle/member-memories/characters',{headers:memberHeaders})).json();
  assert.deepEqual(noteTargets.characters.map(c=>c.id),['gnije','zytheris']);
  const permission=await fetch(base+'/api/xle/member-memories/preferences',{method:'PUT',headers:memberHeaders,body:JSON.stringify({enabled:true,retention_days:7})});
  assert.equal(permission.status,200);
  const note=await fetch(base+'/api/xle/member-memories',{method:'POST',headers:memberHeaders,body:JSON.stringify({character_id:'gnije',content:'My explicitly saved note',user_id:admin.user.id,scope:'conversation'})});
  assert.equal(note.status,201);const noteResult=await note.json();assert.ok(noteResult.expires_at);
  assert.equal(db.prepare('SELECT scope_id FROM xle_memories WHERE id=?').get(noteResult.id).scope_id,String(member.user.id));
  db.prepare('DELETE FROM channel_members WHERE user_id=? AND channel_id=?').run(member.user.id,channel);
  const hidden=await (await fetch(base+'/api/xle/member-memories/characters',{headers:memberHeaders})).json();assert.equal(hidden.characters.length,0);
  const noAccess=await fetch(base+'/api/xle/member-memories',{method:'POST',headers:memberHeaders,body:JSON.stringify({character_id:'gnije',content:'No longer accessible'})});assert.equal(noAccess.status,403);
  const stillOwn=await (await fetch(base+'/api/xle/member-memories',{headers:memberHeaders})).json();assert.equal(stillOwn.memories[0].content,'My explicitly saved note');
  const ownPermission=await fetch(base+'/api/xle/member-memories/preferences',{method:'PUT',headers,body:JSON.stringify({enabled:true,retention_days:7})});assert.equal(ownPermission.status,200);
  const ownNote=await fetch(base+'/api/xle/member-memories',{method:'POST',headers,body:JSON.stringify({character_id:'gnije',content:'The admin own note'})});assert.equal(ownNote.status,201);
  const ownPreview=await (await fetch(base+'/api/xle/chat/gnije/my-notes?user_id='+member.user.id,{headers})).json();assert.equal(ownPreview.excerpt,'The admin own note');assert.equal(ownPreview.count,1);
  const assisted=await fetch(base+'/api/xle/chat/gnije/ask',{method:'POST',headers,body:JSON.stringify({prompt:'Use my note',channel_id:channel,include_my_notes:true,memory_owner:member.user.id})});assert.equal(assisted.status,200);
  db.prepare('INSERT INTO channel_members(channel_id,user_id) VALUES(?,?)').run(channel,member.user.id);
  require('../src/xle/chatPolicy').save(db,'gnije',{allow_members:true,member_limit:1});
  const memberReply=event(memberSocket,'xle-command-status',data=>data.state==='posted');
  memberSocket.emit('send-message',{code:'abcde123',content:'@Gnije Enabled member request'});await memberReply;
  const limitedMember=event(memberSocket,'error-msg');memberSocket.emit('send-message',{code:'abcde123',content:'@Gnije Too soon'});assert.match(await limitedMember,/Your request limit/);
  require('../src/xle/chatPolicy').save(db,'gnije',{allow_members:false,member_limit:1});
  const disabledMember=event(memberSocket,'error-msg');memberSocket.emit('send-message',{code:'abcde123',content:'@Gnije Disabled again'});assert.match(await disabledMember,/enabled member access/);
  require('../src/xle/chatPolicy').save(db,'gnije',{allow_members:true,member_limit:2});
  const beforeReview=db.prepare('SELECT COUNT(*) n FROM messages').get().n;
  const privateReview=event(memberSocket,'xle-notes-preview');memberSocket.emit('send-message',{code:'abcde123',content:'/xle gnije --review-notes'});
  const reviewed=await privateReview;assert.equal(reviewed.owner_id,member.user.id);assert.equal(reviewed.excerpt,'My explicitly saved note');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n,beforeReview);
  const withNotes=event(memberSocket,'xle-command-status',data=>data.state==='posted');memberSocket.emit('send-message',{code:'abcde123',content:'/xle gnije --my-notes A personal greeting'});await withNotes;
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n,beforeReview+1);
  require('../src/xle/chatPolicy').save(db,'gnije',{allow_members:true,member_limit:3});
  const beforeCancel=db.prepare('SELECT COUNT(*) n FROM messages').get().n;
  const working=event(memberSocket,'xle-command-status',data=>data.state==='working');memberSocket.emit('send-message',{code:'abcde123',content:'/xle gnije Cancellable test'});
  const active=await working;const cancelled=event(memberSocket,'xle-command-status',data=>data.state==='stopped' && data.request_id===active.request_id);
  const refusedCancel=await new Promise(resolve=>ownerSocket.emit('xle-stop-request',{request_id:active.request_id},resolve));assert.ok(refusedCancel.error);
  const acceptedCancel=await new Promise(resolve=>memberSocket.emit('xle-stop-request',{request_id:active.request_id},resolve));assert.equal(acceptedCancel.stopping,true);
  await cancelled;assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n,beforeCancel);
  const selected=db.prepare('SELECT id FROM messages WHERE webhook_id=? ORDER BY id DESC LIMIT 1').get(db.prepare("SELECT webhook_id FROM xle_characters WHERE character_id='gnije'").get().webhook_id);
  const liveFollowup=event(ownerSocket,'new-message',data=>data.message.content==='Tell me more about that');
  const followupPosted=event(ownerSocket,'xle-command-status',data=>data.state==='posted');
  ownerSocket.emit('send-message',{code:'abcde123',content:'Tell me more about that',replyTo:selected.id});
  assert.equal((await liveFollowup).message.replyContext.username,'Gnije');
  const followupResult=await followupPosted;
  const generated=db.prepare('SELECT * FROM messages WHERE id=?').get(followupResult.message_id);
  const source=db.prepare('SELECT * FROM messages WHERE id=?').get(generated.reply_to);
  assert.equal(source.content,'Tell me more about that');assert.equal(source.user_id,admin.user.id);assert.equal(source.reply_to,selected.id);
  const reloaded=event(ownerSocket,'message-history');
  ownerSocket.emit('get-messages',{code:'abcde123'});
  const reloadedReplies=await reloaded;
  assert.equal(reloadedReplies.messages.find(message=>message.id===source.id).replyContext.username,'Gnije');








});

