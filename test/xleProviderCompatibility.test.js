'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generate } = require('../src/xle/providers');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const express = require('express');
const env = { XLE_ALLOW_DIRECT_AI_EGRESS: 'true', OPENAI_API_KEY: 'fake-openai-key',
  XAI_API_KEY: 'fake-xai-key', XLE_OPENAI_MODEL: 'gpt-6-luna', XLE_XAI_MODEL: 'grok-4.3' };

test('OpenAI Luna uses supported completion tokens and no reasoning for bounded short previews', async () => {
  const result = await generate({ provider: 'openai', system: 'Canon', prompt: 'Hello', env,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(url, 'https://api.openai.com/v1/chat/completions');
      assert.equal(body.model, 'gpt-6-luna');
      assert.equal(body.max_completion_tokens, 400);
      assert.equal(body.max_tokens, undefined);
      assert.equal(body.reasoning_effort, 'none');
      return Response.json({ choices: [{ message: { content: 'Hello' } }] });
    } });
  assert.equal(result, 'Hello');
});

test('other OpenAI models do not receive a model-specific reasoning override; xAI retains its working format', async () => {
  for (const provider of ['openai', 'xai']) await generate({ provider, system: 'Canon', prompt: 'Hello',
    env: { ...env, XLE_OPENAI_MODEL: 'other-model' }, fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.reasoning_effort, undefined);
      assert.equal(body.max_tokens, provider === 'xai' ? 400 : undefined);
      assert.equal(body.max_completion_tokens, provider === 'openai' ? 400 : undefined);
      return Response.json({ choices: [{ message: { content: 'Hello' } }] });
    } });
});

test('provider failures expose only safe static categories, never error messages or key material', async () => {
  for (const [status, code, param, expected] of [
    [400, 'unsupported_parameter', 'max_tokens', 'request_parameters'],
    [404, 'model_not_found', 'model', 'model_access'],
    [401, 'invalid_api_key', null, 'authentication'],
    [429, 'insufficient_quota', null, 'quota'],
    [429, 'rate_limit_exceeded', null, 'rate_limit'],
    [500, 'server_error', null, 'provider_unavailable'],
    [400, 'SECRET-CODE', 'SECRET-PARAM', 'request_rejected']
  ]) {
    await assert.rejects(generate({ provider: 'openai', system: 'Canon', prompt: 'Hello', env,
      fetchImpl: async () => Response.json({ error: { code, param,
        message: 'SECRET key and private request details' } }, { status }) }), error => {
      assert.equal(error.providerError.code, expected);
      assert.equal(error.providerError.status, status);
      assert.ok(!JSON.stringify(error.providerError).includes('SECRET'));
      return true;
    });
  }
});

test('HTML and invalid error responses still produce a safe HTTP category', async () => {
  await assert.rejects(generate({ provider: 'openai', system: 'Canon', prompt: 'Hello', env,
    fetchImpl: async () => new Response('<html>PRIVATE ERROR</html>', { status: 403 }) }), error => {
    assert.equal(error.providerError.code, 'authentication');
    assert.ok(!JSON.stringify(error.providerError).includes('PRIVATE'));
    return true;
  });
});

test('preview API returns safe provider diagnostics and the corrected request produces a normal reply', async t => {
  let reject = true;
  const context = vm.createContext({ module: { exports: {} }, console, process, require: id => {
    if (id === '../xle/registry') return {
      readConfig: () => ({ enabled: true, characters: [{ id: 'gnije', name: 'Gnije', provider: 'openai', enabled: true }] }),
      readPersonality: () => 'Test canon'
    };
    if (id === '../xle/providers') return { generate: args => generate({ ...args, fetchImpl: async (url, options) => {
      assert.equal(JSON.parse(options.body).max_completion_tokens, 400);
      return reject ? Response.json({ error: { code: 'unsupported_parameter', param: 'max_tokens',
        message: 'PRIVATE UPSTREAM TEXT fake-openai-key' } }, { status: 400 })
        : Response.json({ choices: [{ message: { content: 'Hello from Gnije' } }] });
    } }) };
    if (id.startsWith('../')) return {};
    return require(id);
  } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/routes/xle.js'), 'utf8'), context);
  const app = express();
  context.module.exports({ app, verifyToken: () => ({ id: 1 }), verifyAdminFromDb: () => true,
    credentialStore: { environment: async () => env } });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const send = () => fetch(`http://127.0.0.1:${server.address().port}/api/xle/characters/gnije/preview`, {
    method: 'POST', headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Hello' })
  });
  const failed = await send();
  assert.equal(failed.status, 502);
  const body = await failed.json();
  assert.deepEqual(body.provider_error, { code: 'request_parameters', status: 400 });
  assert.ok(!JSON.stringify(body).includes('PRIVATE'));
  assert.ok(!JSON.stringify(body).includes('fake-openai-key'));
  reject = false;
  const success = await send();
  assert.equal(success.status, 200);
  assert.equal((await success.json()).response, 'Hello from Gnije');
});
