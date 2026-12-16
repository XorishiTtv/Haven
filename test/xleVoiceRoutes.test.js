'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const express = require('express');
test('channel voice API requires admin and delegates explicit actions without exposing bot tokens', async t => {
  let admin = true;
  const calls = [];
  const sessions = {
    channels: id => { calls.push(['channels', id]); return { channels: [{ code: '11111111', name: 'Voice' }], connected: false }; },
    join: async (id, code, check) => { check(); calls.push(['join', id, code]); return { connected: true }; },
    speak: async (id, text, check) => { check(); calls.push(['speak', id, text]); return { queued: true }; },
    stop: id => { calls.push(['stop', id]); return { stopped: true }; },
    leave: id => { calls.push(['leave', id]); return { connected: false }; }
  };
  const context = vm.createContext({ module: { exports: {} }, console, require: id => id.startsWith('../') ? {} : require(id) });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/routes/xle.js'), 'utf8'), context);
  const app = express();
  context.module.exports({ app, getVoiceSessions: () => sessions,
    verifyToken: token => token === 'admin' ? { id: 1 } : null, verifyAdminFromDb: () => admin });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/xle/voice/`;
  assert.equal((await fetch(base + 'channels/gnije')).status, 401);
  const headers = { Authorization: 'Bearer admin', 'Content-Type': 'application/json' };
  admin = false;
  assert.equal((await fetch(base + 'session/gnije/join', { headers, method: 'POST', body: '{}' })).status, 403);
  assert.equal(calls.length, 0);
  admin = true;
  assert.equal((await fetch(base + 'channels/gnije', { headers })).status, 200);
  for (const action of ['join', 'speak', 'stop', 'leave']) {
    const response = await fetch(base + 'session/gnije/' + action, { headers, method: 'POST',
      body: JSON.stringify({ channel_code: '11111111', text: 'Hello' }) });
    assert.equal(response.status, action === 'speak' ? 202 : 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.deepEqual(calls, [['channels', 'gnije'], ['join', 'gnije', '11111111'], ['speak', 'gnije', 'Hello'], ['stop', 'gnije'], ['leave', 'gnije']]);
});
