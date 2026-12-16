'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const express = require('express');
const { once } = require('node:events');
const { CredentialStore, dpapi } = require('../src/xle/credentials');
const secret = 'test-key-not-a-real-provider-secret';
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xle-private-keys-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'credentials.json');
  const aesKey = crypto.randomBytes(32);
  const protect = async value => {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    const body = Buffer.concat([cipher.update(value), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  };
  const unprotect = async value => {
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, value.subarray(0, 12));
    decipher.setAuthTag(value.subarray(12, 28));
    return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]);
  };
  const options = { env: { OPENAI_API_KEY: 'environment-key-example', XLE_OPENAI_MODEL: 'environment-model' }, protect, unprotect };
  return { file, options, store: new CredentialStore(file, options) };
}

test('credential reads are side-effect free and expose key presence only', async t => {
  const { store, file } = fixture(t);
  const status = await store.status();
  assert.equal(status.providers.openai.key_configured, true);
  assert.equal(status.direct_enabled, false);
  assert.ok(!JSON.stringify(status).includes('environment-key-example'));
  assert.equal(fs.existsSync(file), false);
});

test('private keys are encrypted on disk and omitted from save/load responses', async t => {
  const { store, file, options } = fixture(t);
  const saved = await store.save({ direct_enabled: true, providers: { openai: { key: secret, model: 'test-model' } } });
  assert.ok(!JSON.stringify(saved).includes(secret));
  assert.ok(!fs.readFileSync(file, 'utf8').includes(secret));
  assert.equal((await new CredentialStore(file, options).environment()).OPENAI_API_KEY, secret);
  assert.equal((await store.environment()).XLE_ALLOW_DIRECT_AI_EGRESS, 'true');
});

test('blank key updates preserve secrets; explicit removal suppresses environment fallback', async t => {
  const { store } = fixture(t);
  await store.save({ direct_enabled: true, providers: { openai: { key: secret } } });
  await store.save({ direct_enabled: true, providers: { openai: { model: 'new-model' } } });
  assert.equal((await store.environment()).OPENAI_API_KEY, secret);
  const removed = await store.save({ direct_enabled: false, providers: { openai: { remove_key: true } } });
  assert.equal(removed.providers.openai.key_configured, false);
  assert.equal((await store.environment()).OPENAI_API_KEY, '');
});

test('invalid updates and unreadable/corrupt credential stores fail closed', async t => {
  const { store, file, options } = fixture(t);
  await store.save({ direct_enabled: true, providers: {} });
  const before = fs.readFileSync(file, 'utf8');
  for (const providers of [{ openai: { key: 'short' } }, { openai: { key: secret, remove_key: true } },
    { xai: { key: 'invalid\nsecret-string' } }, { other: {} }]) {
    await assert.rejects(store.save({ direct_enabled: true, providers }), /Invalid credential settings/);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  }
  fs.writeFileSync(file, '{broken');
  await assert.rejects(new CredentialStore(file, options).environment(), /Private AI credentials unavailable/);
});

test('Windows DPAPI round-trips encrypted bytes for the current account', { skip: process.platform !== 'win32' }, async () => {
  const encrypted = await dpapi(Buffer.from(secret));
  assert.ok(!encrypted.includes(Buffer.from(secret)));
  assert.equal((await dpapi(encrypted, true)).toString(), secret);
});

test('admin revocation during encryption prevents the credential update from being committed', async t => {
  const { store, file } = fixture(t);
  let checks = 0;
  await assert.rejects(store.save({ direct_enabled: true, providers: { openai: { key: secret } } }, () => {
    if (++checks > 1) throw new Error('Access revoked');
  }), /Access revoked/);
  assert.equal(fs.existsSync(file), false);
});

test('credential API requires current admin access and never returns saved key material', async t => {
  const { store } = fixture(t);
  let admin = true;
  const context = vm.createContext({ module: { exports: {} }, console,
    require: id => id.startsWith('../') ? {} : require(id) });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/routes/xle.js'), 'utf8'), context);
  const app = express();
  context.module.exports({ app, credentialStore: store,
    verifyToken: token => token === 'admin' ? { id: 1 } : null, verifyAdminFromDb: () => admin });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/xle/providers/settings`;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: 'Bearer admin', 'Content-Type': 'application/json' };
  admin = false;
  assert.equal((await fetch(url, { headers, method: 'PUT', body: '{}' })).status, 403);
  admin = true;
  const saved = await fetch(url, { headers, method: 'PUT', body: JSON.stringify({ direct_enabled: true,
    providers: { openai: { key: secret, model: 'test-model' } } }) });
  assert.equal(saved.status, 200);
  assert.ok(!(await saved.text()).includes(secret));
  const loaded = await fetch(url, { headers });
  assert.equal(loaded.headers.get('cache-control'), 'no-store');
  assert.ok(!(await loaded.text()).includes(secret));
});
