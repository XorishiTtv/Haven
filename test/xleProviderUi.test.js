'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/locales/en.json'), 'utf8'));
function setup(fetchImpl, protocol = 'https:') {
  const nodes = {};
  const element = () => ({ value: '', checked: false, listeners: {},
    addEventListener(event, callback) { this.listeners[event] = callback; } });
  for (const suffix of ['load', 'save', 'message', 'direct',
    ...['openai', 'xai'].flatMap(id => ['key', 'model', 'status', 'remove'].map(field => `${id}-${field}`))]) {
    nodes['xle-provider-' + suffix] = element();
  }
  const nav = element();
  const context = vm.createContext({ module: { exports: {} }, fetch: fetchImpl, AbortSignal,
    document: { getElementById: id => nodes[id], querySelector: () => nav }, window: { location: { protocol } },
    localStorage: { setItem: () => assert.fail('Keys must not use browser storage') },
    t: key => {
      const value = key.split('.').reduce((obj, part) => obj?.[part], catalog);
      assert.equal(typeof value, 'string', key); return value;
    } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/modules/app-xle-providers.js'), 'utf8')
    .replace(/^export default/m, 'module.exports ='), context);
  return { nodes, app: Object.assign({ user: { isAdmin: true }, token: 'admin', _loadXleStatus: () => {} }, context.module.exports) };
}
const status = () => ({ direct_enabled: true, gateway_configured: false,
  providers: { openai: { model: 'test-model', key_configured: true }, xai: { model: '', key_configured: false } } });
test('provider UI loads presence-only status and always leaves key inputs blank', async () => {
  const { app, nodes } = setup(async () => Response.json(status()));
  nodes['xle-provider-openai-key'].value = 'old-unsaved-secret';
  await app._loadXleProviders();
  assert.equal(nodes['xle-provider-openai-key'].value, '');
  assert.match(nodes['xle-provider-openai-status'].textContent, /configured/);
});
test('provider UI writes new keys only to authenticated settings and clears them after save', async () => {
  let body;
  const { app, nodes } = setup(async (url, options) => {
    assert.equal(url, '/api/xle/providers/settings');
    assert.equal(options.method, 'PUT');
    assert.equal(options.headers.Authorization, 'Bearer admin');
    body = JSON.parse(options.body);
    return Response.json(status());
  });
  app._xleProvidersLoaded = true;
  nodes['xle-provider-direct'].checked = true;
  nodes['xle-provider-openai-key'].value = 'fake-test-key-only';
  nodes['xle-provider-openai-model'].value = 'test-model';
  await app._saveXleProviders();
  assert.equal(body.providers.openai.key, 'fake-test-key-only');
  assert.equal(body.providers.xai.key, undefined, 'Blank means keep existing key');
  assert.equal(nodes['xle-provider-openai-key'].value, '');
});
test('failed saves clear key inputs and never render server error text', async () => {
  const { app, nodes } = setup(async () => new Response('SECRET ERROR DETAIL', { status: 503 }));
  app._xleProvidersLoaded = true;
  nodes['xle-provider-openai-key'].value = 'fake-test-key-only';
  await app._saveXleProviders();
  assert.equal(nodes['xle-provider-openai-key'].value, '');
  assert.ok(!nodes['xle-provider-message'].textContent.includes('SECRET ERROR DETAIL'));
});
test('key submission requires HTTPS and non-admins cannot load or save credentials', async () => {
  const { app, nodes } = setup(() => assert.fail('No request'), 'http:');
  app._xleProvidersLoaded = true;
  nodes['xle-provider-openai-key'].value = 'fake-test-key-only';
  await app._saveXleProviders();
  assert.equal(nodes['xle-provider-openai-key'].value, '');
  app.user.isAdmin = false;
  await app._loadXleProviders(); await app._saveXleProviders();
});

test('XLE hides the unrelated global Save Settings bar and restores it for other admin pages', () => {
  const bar = { style: {} };
  let adminActive = true;
  const context = vm.createContext({ module: { exports: {} }, document: {
    querySelector: selector => selector === '.admin-save-bar' ? bar
      : selector === '.settings-tab-admin' ? { classList: { contains: () => adminActive } } : null,
    getElementById: () => ({})
  } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/modules/app-settings-pages.js'), 'utf8')
    .replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign({}, context.module.exports, { _spPage: {}, _spAvailable: () => true,
    _spSides: { admin: { pages: [['xle', '', '', '', ['section-xle']], ['tools', '', '', '', ['section-bots']]],
      nav: { querySelector: () => null }, list: { querySelectorAll: () => [] }, body: { querySelectorAll: () => [] } } } });
  app._showSettingsPage('admin', 'xle');
  assert.equal(bar.style.display, 'none');
  app._showSettingsPage('admin', 'tools');
  assert.equal(bar.style.display, '');
  adminActive = false;
  app._showSettingsPage('admin', 'tools');
  assert.equal(bar.style.display, 'none');
});
