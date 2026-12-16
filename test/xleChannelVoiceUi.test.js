'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
class Element {
  constructor() { this.value = ''; this.listeners = {}; this.children = []; }
  addEventListener(event, fn) { this.listeners[event] = fn; }
  append(child) { this.children.push(child); }
  replaceChildren() { this.children = []; this.value = ''; }
  set innerHTML(value) { assert.fail('Render as text'); }
}
function setup(request, admin = true) {
  const nodes = Object.fromEntries(['load', 'character', 'rooms', 'message', 'text', 'join', 'speak', 'stop', 'leave']
    .map(id => [id, new Element()]));
  nodes.character.value = 'gnije'; nodes.rooms.value = '11111111'; nodes.text.value = 'Hello';
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/locales/en.json'), 'utf8'));
  const context = vm.createContext({ module: { exports: {} }, document: {
    getElementById: id => nodes[id.replace('xle-channel-', '')], createElement: () => new Element()
  }, t: key => {
    const value = key.split('.').reduce((obj, part) => obj?.[part], catalog);
    assert.equal(typeof value, 'string', key); return value;
  } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/modules/app-xle-channel-voice.js'), 'utf8')
    .replace(/^export default/m, 'module.exports ='), context);
  return { nodes, app: Object.assign({ user: { isAdmin: admin }, token: 'admin', _xleVoiceRequest: request }, context.module.exports) };
}
test('channel controls bind without automatically joining or speaking', () => {
  const { app } = setup(() => assert.fail('No request on bind'));
  app._bindXleChannelVoice(); app._bindXleChannelVoice();
});
test('channel list requests only the selected character and renders names as text', async () => {
  const { app, nodes } = setup(async route => {
    assert.equal(route, 'channels/gnije');
    return Response.json({ connected: false, channels: [{ code: '11111111', name: '<script>test</script>' }] });
  });
  await app._loadXleVoiceChannels();
  assert.equal(nodes.rooms.children[0].textContent, '<script>test</script>');
  assert.match(nodes.message.textContent, /then join/);
});
test('join, speak, stop, and leave are separate explicit requests with no token in their body', async () => {
  const calls = [];
  const { app, nodes } = setup(async (route, options) => {
    calls.push({ route, options }); return Response.json({});
  });
  for (const action of ['join', 'speak', 'stop', 'leave']) await app._actXleChannelVoice(action);
  assert.deepEqual(calls.map(c => c.route), ['session/gnije/join', 'session/gnije/speak', 'session/gnije/stop', 'session/gnije/leave']);
  assert.deepEqual(JSON.parse(calls[0].options.body), { channel_code: '11111111' });
  assert.deepEqual(JSON.parse(calls[1].options.body), { text: 'Hello' });
  assert.match(nodes.message.textContent, /left/);
});
test('non-admins and invalid/unsaved speech cannot send channel actions', async () => {
  const nonAdmin = setup(() => assert.fail('No request'), false);
  await nonAdmin.app._loadXleVoiceChannels(); await nonAdmin.app._actXleChannelVoice('join');
  const { app, nodes } = setup(() => assert.fail('No request'));
  app._xleVoiceDirty = true; await app._actXleChannelVoice('speak');
  app._xleVoiceDirty = false; nodes.text.value = 'x'.repeat(231); await app._actXleChannelVoice('speak');
});
test('stop remains usable during generation and stale completion does not overwrite stop status', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { app, nodes } = setup(async route => { if (route.endsWith('/speak')) await pending; return Response.json({}); });
  const speaking = app._actXleChannelVoice('speak');
  await app._actXleChannelVoice('stop');
  release(); await speaking;
  assert.match(nodes.message.textContent, /Speech stopped/);
});
