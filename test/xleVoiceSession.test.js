'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { Server } = require('socket.io');
const Database = require('better-sqlite3');
const { registerBotVoiceSocket } = require('../src/botVoice');
const { BotAudioManager } = require('../src/botAudio');
const { XleVoiceSessions } = require('../src/xle/voiceSession');
const kokoro = require('../src/xle/kokoro');

function wav() {
  const b = Buffer.alloc(44 + 1600);
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(1600, 40);
  return b;
}

async function fixture(t, secure = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xle-managed-voice-'));
  const audioDir = path.join(dir, 'audio'); fs.mkdirSync(audioDir);
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, is_admin INTEGER);
    CREATE TABLE bans (user_id INTEGER);
    CREATE TABLE channels (id INTEGER PRIMARY KEY, code TEXT, name TEXT, is_dm INTEGER,
      position INTEGER DEFAULT 0, voice_enabled INTEGER DEFAULT 1, voice_user_limit INTEGER DEFAULT 0,
      voice_bitrate INTEGER DEFAULT 0, role_gate TEXT);
    CREATE TABLE channel_members (user_id INTEGER, channel_id INTEGER);
    CREATE TABLE webhooks (id INTEGER PRIMARY KEY, name TEXT, token TEXT, channel_id INTEGER,
      created_by INTEGER, is_active INTEGER, can_use_voice INTEGER);
    CREATE TABLE xle_characters (character_id TEXT PRIMARY KEY, webhook_id INTEGER, channel_id INTEGER);
    INSERT INTO users VALUES (1, 1);
    INSERT INTO channels (id, code, name, is_dm) VALUES (1, '11111111', 'Voice', 0), (2, '22222222', 'DM', 1);
    INSERT INTO webhooks VALUES (1, 'Gnije', '${'a'.repeat(64)}', 1, 1, 1, 1);
    INSERT INTO xle_characters VALUES ('gnije', 1, 1);
  `);
  const config = { enabled: true, characters: [{ id: 'gnije', name: 'Gnije', enabled: true }] };
  const voiceConfigFile = path.join(dir, 'voice.json');
  kokoro.saveSettings(voiceConfigFile, { ...kokoro.defaults(config.characters), enabled: true,
    endpoint: 'http://192.168.40.50:8880' }, config.characters);
  const tls = secure ? require('../src/selfsignedCert').generate({ names: ['custom-haven.test'] }) : null;
  const server = secure ? require('node:https').createServer({ cert: tls.cert, key: tls.key }) : http.createServer();
  const io = new Server(server);
  const state = { voiceUsers: new Map(), voiceLastActivity: new Map() };
  const handleVoiceLeave = (socket, code) => {
    state.voiceUsers.get(code)?.delete(socket.user.id);
    socket.leave('voice:' + code);
  };
  io.use((socket, next) => {
    const bot = db.prepare('SELECT * FROM webhooks WHERE token = ? AND is_active=1 AND can_use_voice=1')
      .get(socket.handshake.auth.botToken);
    if (!bot) return next(new Error('Unauthorized'));
    socket.user = { id: -bot.id, webhookId: bot.id, botToken: bot.token,
      displayName: bot.name, channelCode: '11111111', isBot: true };
    next();
  });
  io.on('connection', socket => registerBotVoiceSocket(socket, { io, db, state,
    broadcastVoiceUsers: () => {}, handleVoiceLeave }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const audio = new BotAudioManager(io, audioDir);
  let generate = async () => ({ bytes: wav(), mime: 'audio/wav' });
  const sessions = new XleVoiceSessions({ db, audioDir, voiceConfigFile, readConfig: () => config,
    getState: () => state, getAudioManager: () => audio,
    createClient: () => ({ preview: (...args) => generate(...args) }),
    connect: botToken => require('../src/xle/localVoiceSocket').localVoiceSocket({
      address: server.address(), secure, certificate: tls?.cert, botToken
    }) });
  t.after(async () => {
    sessions.shutdown(); audio.shutdown();
    await new Promise(resolve => io.close(resolve));
    db.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
  return { sessions, state, db, audio, audioDir, config,
    generateWith: fn => { generate = fn; } };
}
const admin = () => {};

test('managed XLE bot joins through the real bot voice gateway and queues inspected Kokoro audio', async t => {
  const { sessions, state, audio, audioDir } = await fixture(t);
  assert.equal(state.voiceUsers.size, 0, 'No startup joins');
  assert.equal(sessions.channels('gnije').channels.length, 1, 'DM excluded');
  await sessions.join('gnije', '11111111', admin);
  assert.equal(state.voiceUsers.get('11111111').get(-1).isBot, true);
  assert.ok(!JSON.stringify(sessions.channels('gnije')).includes('a'.repeat(64)));
  const result = await sessions.speak('gnije', 'Hello from Gnije', admin);
  assert.equal(result.queued, true);
  assert.equal(audio.getCurrent('11111111').botName, 'Gnije');
  assert.equal(fs.readdirSync(audioDir).length, 1);
  sessions.stop('gnije');
  assert.equal(audio.getCurrent('11111111'), null);
  sessions.leave('gnije');
  assert.equal(sessions.channels('gnije').connected, false);
});

test('managed voice enforces admin, channel access, capacity, and revoked bot permissions', async t => {
  const { sessions, db, state } = await fixture(t);
  await assert.rejects(sessions.join('gnije', '11111111', () => { throw new Error('Not admin'); }), /Not admin/);
  await assert.rejects(sessions.join('gnije', '22222222', admin), /Channel unavailable/);
  db.exec('UPDATE channels SET voice_user_limit=1 WHERE id=1');
  state.voiceUsers.set('11111111', new Map([[99, { id: 99, socketId: 'other' }]]));
  await assert.rejects(sessions.join('gnije', '11111111', admin), /Unable to join/);
  state.voiceUsers.clear();
  db.exec('UPDATE webhooks SET can_use_voice=0');
  await assert.rejects(sessions.join('gnije', '11111111', admin), /Bot voice access unavailable/);
});

test('stop or leave during generation prevents late playback and keeps temporary audio clean', async t => {
  const { sessions, audio, audioDir, generateWith } = await fixture(t);
  await sessions.join('gnije', '11111111', admin);
  let release;
  generateWith(() => new Promise(resolve => { release = resolve; }));
  const speaking = sessions.speak('gnije', 'Hello', admin);
  sessions.stop('gnije');
  release({ bytes: wav(), mime: 'audio/wav' });
  await assert.rejects(speaking, /Speech cancelled/);
  assert.equal(audio.getCurrent('11111111'), null);
  assert.deepEqual(fs.readdirSync(audioDir), []);
});

test('permission and admin revocation during generation cannot enqueue speech', async t => {
  const { sessions, db, audio, generateWith } = await fixture(t);
  await sessions.join('gnije', '11111111', admin);
  let release;
  generateWith(() => new Promise(resolve => { release = resolve; }));
  const speaking = sessions.speak('gnije', 'Hello', admin);
  db.exec('UPDATE webhooks SET can_use_voice=0');
  release({ bytes: wav(), mime: 'audio/wav' });
  await assert.rejects(speaking, /voice access unavailable/);
  assert.equal(audio.getCurrent('11111111'), null);
});

test('managed voice never displaces an external bot client', async t => {
  const { sessions, state } = await fixture(t);
  state.voiceUsers.set('11111111', new Map([[-1, { id: -1, socketId: 'external-bot' }]]));
  await assert.rejects(sessions.join('gnije', '11111111', admin), /already connected elsewhere/);
  assert.equal(state.voiceUsers.get('11111111').get(-1).socketId, 'external-bot');
});

test('managed voice connects over HTTPS with the local certificate pinned even for a custom hostname', async t => {
  const { sessions } = await fixture(t, true);
  await sessions.join('gnije', '11111111', admin);
  assert.equal(sessions.channels('gnije').connected, true);
});

test('a rejected channel move preserves the managed bot in its original voice channel', async t => {
  const { sessions, db, state } = await fixture(t);
  await sessions.join('gnije', '11111111', admin);
  db.exec("INSERT INTO channels (id, code, name, is_dm, voice_user_limit) VALUES (3, '33333333', 'Full', 0, 1)");
  state.voiceUsers.set('33333333', new Map([[99, { id: 99, socketId: 'other' }]]));
  await assert.rejects(sessions.join('gnije', '33333333', admin), /Unable to join/);
  assert.equal(sessions.channels('gnije').channel_code, '11111111');
  assert.equal(state.voiceUsers.get('11111111').has(-1), true);
});
