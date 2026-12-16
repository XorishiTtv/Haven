'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { generate, providerStatus, gatewaySettings } = require('../src/xle/providers');
const { createGateway } = require('../src/xle/gateway');
const token = 'test_gateway_token_01234567890123456789';
const env = { XLE_GATEWAY_URL: 'https://gateway.example', XLE_GATEWAY_TOKEN: token };

test('gateway client sends only bounded generation input and gateway credentials', async () => {
  let calls = 0;
  const result = await generate({ provider: 'xai', system: 'Canon', prompt: 'Hello',
    env: { ...env, XLE_ALLOW_DIRECT_AI_EGRESS: 'true', XAI_API_KEY: 'private-provider-key' },
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'https://gateway.example/v1/generate');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, `Bearer ${token}`);
      assert.deepEqual(JSON.parse(options.body), { provider: 'xai', system: 'Canon', prompt: 'Hello' });
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({ response: 'Hi' });
    } });
  assert.equal(result, 'Hi');
  assert.equal(calls, 1);
  assert.equal(providerStatus(env).openai.transport, 'gateway');
  assert.equal(providerStatus(env).openai.direct_egress_enabled, false);
});

test('invalid gateway settings fail closed, including partial settings', async () => {
  for (const settings of [
    { XLE_GATEWAY_TOKEN: token }, { XLE_GATEWAY_URL: env.XLE_GATEWAY_URL },
    { ...env, XLE_GATEWAY_TOKEN: 'short' },
    ...['http://gateway.example', 'https://user:pass@gateway.example',
      'https://gateway.example/path', 'https://gateway.example/?key=secret',
      'https://gateway.example/#fragment'].map(XLE_GATEWAY_URL => ({ ...env, XLE_GATEWAY_URL }))
  ]) {
    assert.throws(() => gatewaySettings(settings), /Invalid XLE gateway configuration/);
    await assert.rejects(generate({ provider: 'openai', system: 'Canon', prompt: 'Hi',
      env: { ...settings, XLE_ALLOW_DIRECT_AI_EGRESS: 'true' },
      fetchImpl: () => assert.fail('Network must not be used') }), /Invalid XLE gateway configuration/);
  }
});

test('gateway errors never fall back to direct providers; malformed and oversized output is rejected', async () => {
  for (const response of [new Response('secret error', { status: 502 }),
    Response.json({ response: '' }), Response.json({ response: 'x'.repeat(4001) }),
    new Response('x'.repeat(32769)), new Response('not json')]) {
    let calls = 0;
    await assert.rejects(generate({ provider: 'openai', system: 'Canon', prompt: 'Hi',
      env: { ...env, XLE_ALLOW_DIRECT_AI_EGRESS: 'true' },
      fetchImpl: async () => { calls++; return response; } }));
    assert.equal(calls, 1);
  }
  await assert.rejects(generate({ provider: '__proto__', system: 'Canon', prompt: 'Hi', env }), /Unsupported/);
  await assert.rejects(generate({ provider: 'openai', system: 'Canon', prompt: 'x'.repeat(2001), env }), /Invalid/);
});

test('standalone gateway validates configuration before listening', () => {
  for (const config of [{}, { XLE_GATEWAY_TOKEN: token },
    { XLE_GATEWAY_TOKEN: token, XLE_GATEWAY_PROVIDERS: '__proto__' },
    { XLE_GATEWAY_TOKEN: token, XLE_GATEWAY_PROVIDERS: 'openai' }]) {
    assert.throws(() => createGateway({ env: config }), /Invalid XLE gateway configuration/);
  }
});

test('provider response size is bounded before parsing', async () => {
  await assert.rejects(generate({ provider: 'openai', system: 'Canon', prompt: 'Hi',
    env: { OPENAI_API_KEY: 'test', XLE_OPENAI_MODEL: 'test', XLE_ALLOW_DIRECT_AI_EGRESS: 'true' },
    fetchImpl: async () => new Response('x'.repeat(65537)) }), /Invalid XLE response/);
});

test('gateway rejects excess simultaneous requests and releases capacity', async t => {
  const releases = [];
  let allStarted;
  const started = new Promise(resolve => { allStarted = resolve; });
  const app = createGateway({ env: { XLE_GATEWAY_TOKEN: token, XLE_GATEWAY_PROVIDERS: 'openai',
    OPENAI_API_KEY: 'test', XLE_OPENAI_MODEL: 'test' },
    fetchImpl: async () => {
      await new Promise(resolve => {
        releases.push(resolve);
        if (releases.length === 4) allStarted();
      });
      return Response.json({ choices: [{ message: { content: 'Done' } }] });
    } });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    releases.forEach(resolve => resolve());
    return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  });
  await once(server, 'listening');
  const send = () => fetch(`http://127.0.0.1:${server.address().port}/v1/generate`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'openai', system: 'Canon', prompt: 'Hello' })
  });
  const pending = Array.from({ length: 4 }, send);
  await started;
  assert.equal((await send()).status, 429);
  releases.forEach(resolve => resolve());
  assert.deepEqual((await Promise.all(pending)).map(response => response.status), [200, 200, 200, 200]);
  const next = send();
  // The fifth upstream call demonstrates that capacity was released.
  while (releases.length < 5) await new Promise(resolve => setImmediate(resolve));
  releases[4]();
  assert.equal((await next).status, 200);
});

test('standalone gateway authenticates, allowlists, forwards safely, and hides provider failures', async t => {
  let calls = 0;
  let fail = false;
  const app = createGateway({ env: { ...env, XLE_GATEWAY_PROVIDERS: 'openai',
    OPENAI_API_KEY: 'provider-secret', XLE_OPENAI_MODEL: 'gateway-model' },
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'https://api.openai.com/v1/chat/completions');
      assert.equal(options.headers.Authorization, 'Bearer provider-secret');
      assert.equal(JSON.parse(options.body).model, 'gateway-model');
      assert.equal(options.redirect, 'error');
      if (fail) throw new Error('provider-secret sensitive failure');
      return Response.json({ choices: [{ message: { content: 'Hello!' } }] });
    } });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/v1/generate`;
  const send = (body, auth = `Bearer ${token}`) => fetch(url, { method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const body = { provider: 'openai', system: 'Canon', prompt: 'Hello' };
  assert.equal((await send(body, 'Bearer wrong')).status, 401);
  for (const invalid of [{ ...body, provider: 'xai' }, { ...body, provider: 'constructor' },
    { ...body, url: 'https://evil.example' }, { ...body, model: 'override' },
    { ...body, prompt: '' }, { ...body, system: 'x'.repeat(64001) }]) {
    assert.equal((await send(invalid)).status, 400);
  }
  assert.equal(calls, 0);
  const response = await send(body);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { response: 'Hello!' });
  fail = true;
  const failed = await send(body);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: 'AI generation unavailable' });
  const oversized = await send({ ...body, prompt: 'x'.repeat(270000) });
  assert.equal(oversized.status, 413);
  assert.equal(calls, 2);
});
