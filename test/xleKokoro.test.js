'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const express = require('express');
const kokoro = require('../src/xle/kokoro');
const characters = ['gnisu', 'da_scribe', 'gnije', 'zytheris', 'tachiagarithevoid']
  .map(id => ({ id, name: id, enabled: true }));
const settings = () => ({ ...kokoro.defaults(characters), enabled: true, endpoint: 'http://192.168.40.50:8880' });
const wav = () => Buffer.concat([Buffer.from('RIFF0000WAVE'), Buffer.alloc(20)]);

test('Kokoro defaults preserve the owner voice mixes and Gnije phoneme behavior without activation', () => {
  const value = kokoro.defaults(characters);
  assert.equal(value.enabled, false);
  assert.equal(value.endpoint, '');
  assert.equal(value.characters.gnije.mode, 'phonemes');
  assert.equal(value.characters.gnije.voice, 'af_heart(1.0)');
  assert.equal(value.characters.da_scribe.voice, 'af_kore(1.0)+jf_nezumi(1.0)+jf_alpha(0.6)');
  assert.equal(Object.keys(value.characters).length, 5);
});

test('Kokoro permits only explicit private IPv4 origins and refuses redirects and arbitrary destinations', () => {
  for (const address of ['http://192.168.40.50:8880', 'https://10.20.30.40/v1/', 'http://172.16.0.2:8880/v1']) {
    assert.ok(kokoro.endpointOrigin(address));
  }
  for (const address of ['http://127.0.0.1', 'http://169.254.169.254', 'https://api.openai.com',
    'http://8.8.8.8', 'http://localhost', 'http://172.32.0.1', 'file:///secret',
    'http://user:secret@192.168.40.50', 'http://192.168.40.50/private',
    'http://192.168.40.50/?secret=x', 'http://192.168.40.50/#fragment']) {
    assert.throws(() => kokoro.endpointOrigin(address), /Invalid Kokoro LAN address/);
  }
});

test('voice settings persist separately and reject malformed input without overwriting good data', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xle-kokoro-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'xle.voice.json');
  assert.equal(kokoro.readSettings(file, characters).enabled, false);
  assert.equal(fs.existsSync(file), false);
  kokoro.saveSettings(file, settings(), characters);
  const before = fs.readFileSync(file, 'utf8');
  assert.equal(kokoro.readSettings(file, characters).characters.gnisu.speed, 1);
  for (const update of [value => { value.endpoint = 'http://127.0.0.1'; },
    value => { value.characters.gnisu.voice = 'af_heart(0)'; },
    value => { value.characters.gnisu.voice = '../secret'; },
    value => { value.characters.gnisu.speed = 4; },
    value => { value.characters.gnisu.mode = 'cloud'; },
    value => { value.characters.unknown = value.characters.gnisu; }]) {
    const invalid = settings(); update(invalid);
    assert.throws(() => kokoro.saveSettings(file, invalid, characters));
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  }
  assert.deepEqual(fs.readdirSync(dir), ['xle.voice.json']);
});

test('connection test supports both Kokoro voice-list formats and sends no credentials', async () => {
  for (const voices of [['af_heart'], [{ id: 'af_heart' }]]) {
    const client = kokoro.createClient(settings(), async (url, options) => {
      assert.equal(url, 'http://192.168.40.50:8880/v1/audio/voices');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, undefined);
      return Response.json({ voices });
    });
    assert.deepEqual(await client.voices(), ['af_heart']);
  }
});

test('direct previews use the saved character mix and return actual audio type', async () => {
  const client = kokoro.createClient(settings(), async (url, options) => {
    assert.equal(url, 'http://192.168.40.50:8880/v1/audio/speech');
    assert.deepEqual(JSON.parse(options.body), { model: 'kokoro', input: 'Hello',
      voice: settings().characters.gnisu.voice, speed: 1, response_format: 'mp3' });
    return new Response(wav());
  });
  const result = await client.preview('gnisu', ' Hello ');
  assert.equal(result.mime, 'audio/wav');
  assert.equal(result.route, 'speech');
  await assert.rejects(client.preview('unknown', 'Hello'), /Invalid voice preview/);
  await assert.rejects(client.preview('gnisu', 'x'.repeat(231)), /Invalid voice preview/);
});

test('Gnije phonemizes first; fallback stays exclusively on the saved Kokoro host', async () => {
  for (const primaryFails of [false, true]) {
    const routes = [];
    const client = kokoro.createClient(settings(), async (url, options) => {
      const route = new URL(url).pathname; routes.push(route);
      assert.equal(new URL(url).origin, settings().endpoint);
      const body = JSON.parse(options.body);
      if (route === '/dev/phonemize') {
        assert.deepEqual(body, { text: 'Hello', language: 'a' });
        return primaryFails ? new Response('private error', { status: 404 }) : Response.json({ phonemes: 'həloʊ' });
      }
      if (route === '/dev/generate_from_phonemes') assert.deepEqual(body, { phonemes: 'həloʊ', voice: 'af_heart' });
      if (route === '/v1/audio/speech') assert.equal(body.voice, 'af_heart(1.0)');
      return new Response(wav());
    });
    const result = await client.preview('gnije', 'Hello');
    assert.equal(result.route, primaryFails ? 'speech-fallback' : 'phonemes');
    assert.deepEqual(routes, primaryFails ? ['/dev/phonemize', '/v1/audio/speech']
      : ['/dev/phonemize', '/dev/generate_from_phonemes']);
  }
});

test('invalid, oversized, failed, and disabled Kokoro responses are rejected', async () => {
  assert.throws(() => kokoro.createClient(kokoro.defaults(characters)), /disabled/);
  for (const response of [new Response('<html>not audio</html>'),
    new Response('redirect', { status: 302 }), new Response(Buffer.alloc(10 * 1024 * 1024 + 1))]) {
    const client = kokoro.createClient(settings(), async () => response);
    await assert.rejects(client.preview('gnisu', 'Hello'));
  }
});

test('Kokoro admin routes protect settings and previews, serialize work, and hide upstream errors', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xle-kokoro-api-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'voice.json');
  let admin = true, fail = false, release;
  const calls = [];
  const context = vm.createContext({ module: { exports: {} }, console, require: id => {
    if (id === '../database') return {};
    if (id === '../xle/registry') return { readConfig: () => ({ enabled: true, characters }) };
    if (id === '../xle/storage' || id === '../xle/providers' || id === '../xle/diagnostics') return {};
    if (id === '../xle/kokoro') return { ...kokoro, createClient: () => ({
      voices: async () => { calls.push('check'); if (fail) throw new Error('private host details'); return ['af_heart']; },
      preview: async () => { calls.push('preview'); if (release) await release.promise;
        return { bytes: wav(), mime: 'audio/wav', route: 'phonemes' }; }
    }) };
    return require(id);
  } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/routes/xle.js'), 'utf8'), context);
  const app = express();
  context.module.exports({ app, voiceConfigFile: file,
    verifyToken: token => token === 'admin-test' ? { id: 1 } : null, verifyAdminFromDb: () => admin });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/xle/voice/`;
  const headers = { Authorization: 'Bearer admin-test', 'Content-Type': 'application/json' };
  assert.equal((await fetch(base + 'settings')).status, 401);
  admin = false;
  assert.equal((await fetch(base + 'settings', { headers })).status, 403);
  admin = true;
  const loaded = await fetch(base + 'settings', { headers });
  assert.equal(loaded.headers.get('cache-control'), 'no-store');
  assert.equal((await loaded.json()).settings.enabled, false);
  assert.equal(calls.length, 0);
  const saved = await fetch(base + 'settings', { headers, method: 'PUT', body: JSON.stringify(settings()) });
  assert.equal(saved.status, 200);
  assert.equal(calls.length, 0, 'Saving must not connect or generate speech');
  assert.equal((await fetch(base + 'check', { headers, method: 'POST' })).status, 200);
  fail = true;
  const failure = await fetch(base + 'check', { headers, method: 'POST' });
  assert.deepEqual(await failure.json(), { error: 'Unable to connect to Kokoro' });
  fail = false;
  const invalid = await fetch(base + 'preview/gnisu', { headers, method: 'POST', body: JSON.stringify({ text: 'x'.repeat(231) }) });
  assert.equal(invalid.status, 400);
  let resolve;
  release = { promise: new Promise(r => { resolve = r; }) };
  const preview = fetch(base + 'preview/gnije', { headers, method: 'POST', body: JSON.stringify({ text: 'Hello' }) });
  while (!calls.includes('preview')) await new Promise(r => setImmediate(r));
  assert.equal((await fetch(base + 'check', { headers, method: 'POST' })).status, 429);
  resolve();
  const audio = await preview;
  assert.equal(audio.status, 200);
  assert.match(audio.headers.get('content-type'), /audio\/wav/);
  assert.equal(audio.headers.get('x-xle-voice-route'), 'phonemes');
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), wav());
});

test('adding an owner-bound companion preserves all saved mixes and file bytes with the confirmed Noxie mix',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xle-kokoro-companion-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'voice.json'),saved=settings();fs.writeFileSync(file,JSON.stringify(saved));const before=fs.readFileSync(file);
 const expanded=[...characters,{id:'noxie',name:'Noxie',enabled:true,owner_required:true,voice_optional:true}];
 const loaded=kokoro.readSettings(file,expanded);for(const character of characters)assert.deepEqual(loaded.characters[character.id],saved.characters[character.id]);
 assert.equal(loaded.endpoint,saved.endpoint);assert.equal(loaded.characters.noxie.voice,'am_fenrir(0.9)+bf_lily(0.5)+bm_fable(0.9)');assert.deepEqual(fs.readFileSync(file),before);
 const malformed=JSON.parse(JSON.stringify(saved));delete malformed.characters.gnije;fs.writeFileSync(file,JSON.stringify(malformed));assert.throws(()=>kokoro.readSettings(file,expanded));
});
