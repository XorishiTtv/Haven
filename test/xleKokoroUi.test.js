'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const kokoro = require('../src/xle/kokoro');
const characters = [{ id: 'gnisu', name: '<img src=x onerror=alert(1)>' }, { id: 'gnije', name: 'Gnije' }];
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/locales/en.json'), 'utf8'));
class Element {
  constructor() { this.children = []; this.listeners = {}; this.value = ''; this.textContent = ''; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(event, fn) { this.listeners[event] = fn; }
  removeAttribute(key) { delete this[key]; }
  pause() { this.paused = true; }
  load() {}
  set innerHTML(value) { assert.fail('Use text rendering'); }
}
function setup(fetchImpl, admin = true) {
  const ids = ['load', 'save', 'check', 'preview', 'form', 'message', 'enabled', 'endpoint', 'mappings',
    'character', 'text', 'audio'];
  const nodes = Object.fromEntries(ids.map(id => [`xle-voice-${id}`, new Element()]));
  nodes.nav = new Element();
  nodes['xle-voice-text'].value = 'Hello';
  nodes['xle-voice-character'].value = 'gnisu';
  const revoked = [];
  const document = { getElementById: id => nodes[id], querySelector: () => nodes.nav,
    createElement: () => new Element(), createDocumentFragment: () => new Element() };
  const context = vm.createContext({ module: { exports: {} }, document, AbortSignal,
    URL: { createObjectURL: () => 'blob:preview', revokeObjectURL: url => revoked.push(url) },
    fetch: fetchImpl, t: (key, args = {}) => {
      const value = key.split('.').reduce((obj, part) => obj?.[part], catalog);
      assert.equal(typeof value, 'string', key);
      return value.replace(/\{\{(\w+)\}\}/g, (_, arg) => args[arg]);
    } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/modules/app-xle-voice.js'), 'utf8')
    .replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign({ user: { isAdmin: admin }, token: 'private-session' }, context.module.exports);
  return { app, nodes, revoked };
}
const settings = () => ({ ...kokoro.defaults(characters), endpoint: 'http://192.168.40.50:8880', enabled: true });

test('Kokoro UI binds without contacting the LAN host and renders editable voice mixes as text', async () => {
  const calls = [];
  const { app, nodes } = setup(async (url, options) => {
    calls.push(url);
    assert.equal(options.headers.Authorization, 'Bearer private-session');
    return Response.json({ settings: settings(), characters });
  });
  app._bindXleVoice();
  assert.equal(calls.length, 0);
  await app._loadXleVoice();
  assert.deepEqual(calls, ['/api/xle/voice/settings']);
  assert.equal(app._xleVoiceInputs.get('gnisu').voice.value, settings().characters.gnisu.voice);
  assert.equal(nodes['xle-voice-mappings'].children[0].children[0].children[0].textContent, characters[0].name);
  assert.equal(nodes['xle-voice-preview'].disabled, false);
});

test('Kokoro save sends only voice settings and does not generate speech', async () => {
  const calls = [];
  const { app, nodes } = setup(async (url, options) => {
    calls.push({ url, options });
    return Response.json({ settings: JSON.parse(options.body) });
  });
  app._renderXleVoiceSettings({ settings: settings(), characters });
  app._xleVoiceLoaded = true;
  app._xleVoiceDirty = true;
  await app._saveXleVoice();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/xle/voice/settings');
  assert.equal(calls[0].options.method, 'PUT');
  assert.equal(JSON.parse(calls[0].options.body).characters.gnije.mode, 'phonemes');
  assert.equal(app._xleVoiceDirty, false);
  assert.match(nodes['xle-voice-message'].textContent, /No speech was generated/);
});

test('unsaved edits block tests and release previous preview audio', async () => {
  const { app, nodes, revoked } = setup(() => assert.fail('No network request'));
  app._bindXleVoice();
  app._xleVoiceLoaded = true;
  app._xleVoiceSaved = settings();
  app._xleVoiceAudioUrl = 'blob:old-audio';
  nodes['xle-voice-enabled'].checked = true;
  nodes['xle-voice-form'].listeners.input();
  assert.equal(nodes['xle-voice-preview'].disabled, true);
  assert.deepEqual(revoked, ['blob:old-audio']);
  await app._testXleVoice(true);
});

test('preview returns a browser audio player and identifies phoneme fallback without autoplay', async () => {
  const { app, nodes } = setup(async (url, options) => {
    assert.equal(url, '/api/xle/voice/preview/gnisu');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { text: 'Hello' });
    return new Response(Buffer.from('ID3test-audio'), { headers: {
      'Content-Type': 'audio/mpeg', 'X-XLE-Voice-Route': 'speech-fallback'
    } });
  });
  app._xleVoiceLoaded = true;
  app._xleVoiceSaved = settings();
  await app._testXleVoice(true);
  assert.equal(nodes['xle-voice-audio'].src, 'blob:preview');
  assert.equal(nodes['xle-voice-audio'].hidden, false);
  assert.match(nodes['xle-voice-message'].textContent, /speech fallback/);
});

test('non-administrators cannot load, save, test, or preview voices', async () => {
  const { app } = setup(() => assert.fail('No network request'), false);
  await app._loadXleVoice();
  await app._saveXleVoice();
  await app._testXleVoice(false);
  await app._testXleVoice(true);
});

test('pending previews are discarded after session change and errors never expose upstream text', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { app, nodes } = setup(async () => { await pending; return new Response('ID3test'); });
  app._xleVoiceSaved = settings();
  const preview = app._testXleVoice(true);
  app.token = 'changed-session';
  release();
  await preview;
  assert.equal(nodes['xle-voice-audio'].src, undefined);
  const failed = setup(async () => new Response('PRIVATE LAN DETAILS', { status: 502 }));
  failed.app._xleVoiceSaved = settings();
  await failed.app._testXleVoice(true);
  assert.ok(!failed.nodes['xle-voice-message'].textContent.includes('PRIVATE LAN DETAILS'));
});
