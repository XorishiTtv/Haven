'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'public/js/modules/app-xle.js'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'public/locales/en.json'), 'utf8'));
const translate = (key, args = {}) => {
  const value = key.split('.').reduce((value, part) => value?.[part], catalog);
  assert.equal(typeof value, 'string', `Missing translation: ${key}`);
  return value.replace(/\{\{(\w+)\}\}/g, (_, name) => args[name]);
};

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.listeners = {}; this._text = ''; this.style = {}; }
  set textContent(value) { this.children = []; this._text = String(value); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(' '); }
  set innerHTML(value) { assert.fail('Untrusted values must be rendered as text'); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this._text = ''; this.children = children; }
  setAttribute(key, value) { this.attributes[key] = value; }
  removeAttribute(key) { delete this.attributes[key]; }
  addEventListener(key, fn) { this.listeners[key] = fn; }
}

const characters = ['gnisu', 'da_scribe', 'gnije', 'zytheris', 'tachiagarithevoid'].map((id, index) => ({
  id, name: id, role: 'companion', provider: index === 3 ? 'xai' : 'openai',
  enabled: true, provisioned: true, channel_id: 1, webhook_id: index + 1
}));
const status = { enabled: true, providers: Object.fromEntries(['openai', 'xai'].map(id =>
  [id, { configured: false, transport: 'direct', direct_egress_enabled: false }])) };

function setup(fetchImpl, isAdmin = true) {
  const nodes = Object.fromEntries(['section-xle', 'xle-message', 'xle-results', 'xle-refresh', 'nav',
    'xle-run-checks', 'xle-checks-message', 'xle-checks-results']
    .map(id => [id, new Element('div')]));
  const document = {
    getElementById: id => nodes[id], querySelector: () => nodes.nav,
    createElement: tag => new Element(tag), createDocumentFragment: () => new Element('fragment')
  };
  const context = vm.createContext({ module: { exports: {} }, document, t: translate, AbortSignal, fetch: fetchImpl });
  vm.runInContext(source.replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign({ user: { isAdmin }, token: 'private-session-token' }, context.module.exports);
  return { app, nodes };
}

test('XLE screen reads status and five bindings without changing data or calling AI', async () => {
  const requests = [];
  const { app, nodes } = setup(async (url, options) => {
    requests.push(url);
    assert.equal(options.method, undefined);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, 'Bearer private-session-token');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(url.endsWith('/status') ? status : { characters });
  });
  await app._loadXleStatus();
  assert.deepEqual(requests.sort(), ['/api/xle/characters', '/api/xle/status']);
  const text = nodes['xle-results'].textContent;
  assert.match(text, /Gateway not configured/);
  assert.match(text, /5 of 5 provisioned/);
  for (const character of characters) assert.ok(text.includes(character.name));
  assert.ok(!text.includes(app.token));
  assert.equal(nodes['xle-refresh'].disabled, false);
  assert.equal(nodes['section-xle'].attributes['aria-busy'], undefined);
});

test('XLE screen renders gateway readiness without claiming a tested connection', () => {
  const { app, nodes } = setup();
  const gateway = { ...status, providers: { openai: { configured: true, transport: 'gateway' } } };
  app._renderXleStatus(gateway, [], nodes['xle-results']);
  assert.match(nodes['xle-results'].textContent, /Connection and provider availability have not been tested/);
  assert.match(nodes['xle-results'].textContent, /No characters are configured/);
});

test('XLE screen treats character names, roles, and IDs as plain text', () => {
  const { app, nodes } = setup();
  const unsafe = '<img src=x onerror=alert(1)>';
  app._renderXleStatus(status, [{ ...characters[0], name: unsafe, role: unsafe }], nodes['xle-results']);
  assert.ok(nodes['xle-results'].textContent.includes(unsafe));
});

test('non-administrators cannot load XLE data and old results are cleared', async () => {
  const { app, nodes } = setup(() => assert.fail('Must not fetch'), false);
  nodes['xle-results'].textContent = 'previous admin data';
  await app._loadXleStatus();
  assert.equal(nodes['xle-results'].textContent, '');
  assert.equal(nodes['section-xle'].hidden, true);
});

test('failed refresh clears stale results and shows safe access, rate, or connection errors', async () => {
  for (const [code, expected] of [[401, /Administrator access/], [403, /Administrator access/],
    [429, /Wait a minute/], [503, /could not be loaded/], [200, /could not be loaded/]]) {
    const { app, nodes } = setup(async () => new Response('private upstream detail', { status: code }));
    nodes['xle-results'].textContent = 'stale results';
    await app._loadXleStatus();
    assert.equal(nodes['xle-results'].textContent, '');
    assert.match(nodes['xle-message'].textContent, expected);
    assert.ok(!nodes['xle-message'].textContent.includes('private upstream detail'));
    assert.equal(nodes['xle-refresh'].disabled, false);
  }
});

test('repeated refresh does not duplicate requests; a session change discards pending data', async () => {
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const { app, nodes } = setup(async url => {
    calls++;
    await ready;
    return Response.json(url.endsWith('/status') ? status : { characters });
  });
  const loading = app._loadXleStatus();
  assert.equal(nodes['xle-refresh'].disabled, true);
  await app._loadXleStatus();
  assert.equal(calls, 2);
  app.token = 'new-session';
  release();
  await loading;
  assert.equal(nodes['xle-results'].textContent, '');
  assert.equal(nodes['xle-message'].textContent, '');
});

test('XLE controls bind once and load only on a nav or refresh action', async () => {
  const { app, nodes } = setup();
  let calls = 0;
  app._loadXleStatus = () => { calls++; };
  app._bindXleSettings();
  app._bindXleSettings();
  assert.equal(calls, 0);
  nodes.nav.listeners.click();
  nodes['xle-refresh'].listeners.click();
  assert.equal(calls, 2);
});

test('XLE settings section is hidden from delegated administrators', () => {
  const section = new Element('section');
  section.id = 'section-xle';
  const nav = new Element('div');
  nav.dataset = { target: 'section-xle' };
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: selector => selector === '.settings-nav-item.settings-nav-admin' ? [nav]
      : selector === '#admin-mod-panel .admin-settings' ? [section] : []
  };
  const context = vm.createContext({ module: { exports: {} }, document });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/js/modules/app-admin.js'), 'utf8')
    .replace(/^export default/m, 'module.exports ='), context);
  const sync = context.module.exports._syncSettingsNav;
  sync.call({ user: { isAdmin: false }, _hasPerm: () => true });
  assert.equal(section.style.display, 'none');
  assert.equal(nav.style.display, 'none');
  sync.call({ user: { isAdmin: true }, _hasPerm: () => true });
  assert.equal(section.style.display, '');
  assert.equal(nav.style.display, '');
});

const checksReport = (passed = true) => ({ passed, characters: characters.map(character => ({
  ...character, passed, checks: { lore: passed, identity: true, channel: true, active: true, moderation: true, voice: true }
})) });

test('local check button performs one authenticated read and renders useful results without AI calls', async () => {
  let calls = 0;
  const { app, nodes } = setup(async (url, options) => {
    calls++;
    assert.equal(url, '/api/xle/diagnostics');
    assert.equal(options.method, undefined);
    assert.equal(options.headers.Authorization, 'Bearer private-session-token');
    assert.equal(options.cache, 'no-store');
    return Response.json(checksReport());
  });
  await app._runXleChecks();
  assert.equal(calls, 1);
  assert.match(nodes['xle-checks-message'].textContent, /All local checks passed/);
  const text = nodes['xle-checks-results'].textContent;
  assert.match(text, /installed lore can be loaded/);
  assert.match(text, /moderation access is enabled/);
  assert.match(text, /voice access is enabled/);
  for (const character of characters) assert.ok(text.includes(character.name));
  assert.equal(nodes['xle-run-checks'].disabled, false);
});

test('local checks show individual failures and render character text safely', async () => {
  const report = checksReport(false);
  report.characters[0].name = '<script>untrusted</script>';
  const { app, nodes } = setup(async () => Response.json(report));
  await app._runXleChecks();
  assert.match(nodes['xle-checks-message'].textContent, /need attention/);
  assert.ok(nodes['xle-checks-results'].textContent.includes('<script>untrusted</script>'));
  assert.match(nodes['xle-checks-results'].textContent, /lore is missing/);
});

test('local checks do not fetch for non-admins and clear previous reports', async () => {
  const { app, nodes } = setup(() => assert.fail('No requests permitted'), false);
  nodes['xle-checks-results'].textContent = 'old report';
  await app._runXleChecks();
  assert.equal(nodes['xle-checks-results'].textContent, '');
});

test('local check errors clear stale data and never display upstream error details', async () => {
  for (const code of [401, 403, 429, 503, 200]) {
    const { app, nodes } = setup(async () => new Response('private server path', { status: code }));
    nodes['xle-checks-results'].textContent = 'old report';
    await app._runXleChecks();
    assert.equal(nodes['xle-checks-results'].textContent, '');
    assert.ok(nodes['xle-checks-message'].textContent.length > 0);
    assert.ok(!nodes['xle-checks-message'].textContent.includes('private server path'));
    assert.equal(nodes['xle-run-checks'].disabled, false);
  }
});

test('pending local checks prevent duplicate requests and discard results after a session change', async () => {
  let release;
  let calls = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const { app, nodes } = setup(async () => { calls++; await pending; return Response.json(checksReport()); });
  const checking = app._runXleChecks();
  await app._runXleChecks();
  assert.equal(calls, 1);
  app.user.isAdmin = false;
  release();
  await checking;
  assert.equal(nodes['xle-checks-results'].textContent, '');
  assert.equal(nodes['xle-checks-message'].textContent, '');
  assert.equal(nodes['xle-run-checks'].disabled, false);
});

test('local checks explain optional companion permissions and pending ownership without claiming access is enabled',async()=>{
 const report=checksReport();report.characters.push({id:'noxie',name:'Noxie',passed:true,checks:{lore:true,identity:true,channel:true,active:true,moderation:false,voice:false},optional_checks:['moderation','voice'],companion:{state:'awaiting_member',needs_attention:false}});
 const {app,nodes}=setup(async()=>Response.json(report));await app._runXleChecks();const text=nodes['xle-checks-results'].textContent;
 assert.match(text,/Optional: moderation access is off/);assert.match(text,/Optional: voice access is off/);assert.match(text,/Awaiting member assignment/);assert.match(nodes['xle-checks-message'].textContent,/All local checks passed/);
});
