'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const express = require('express');
const Database = require('better-sqlite3');
const { inspectCharacters } = require('../src/xle/diagnostics');
const { readPersonality } = require('../src/xle/registry');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xle-local-checks-'));
  const db = new Database(':memory:');
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.exec(`
    CREATE TABLE channels (id INTEGER PRIMARY KEY, is_dm INTEGER);
    CREATE TABLE webhooks (id INTEGER PRIMARY KEY, channel_id INTEGER, token TEXT,
      is_active INTEGER, can_moderate INTEGER, can_use_voice INTEGER);
    CREATE TABLE xle_characters (character_id TEXT PRIMARY KEY, webhook_id INTEGER, channel_id INTEGER);
    INSERT INTO channels VALUES (1, 0), (2, 0), (3, 1);
  `);
  const characters = ['gnisu', 'da_scribe', 'gnije', 'zytheris', 'tachiagarithevoid'].map((id, i) => {
    fs.writeFileSync(path.join(dir, `${id}.txt`), 'PRIVATE CANON: approved test lore');
    db.prepare('INSERT INTO webhooks VALUES (?, 1, ?, 1, 1, 1)').run(i + 1, `private-token-${id}`);
    db.prepare('INSERT INTO xle_characters VALUES (?, ?, 1)').run(id, i + 1);
    return { id, name: id, enabled: true, personality_file: `${id}.txt` };
  });
  const config = { enabled: true, characters };
  const readLore = character => readPersonality(character, dir);
  const snapshot = () => JSON.stringify({
    identities: db.prepare('SELECT * FROM xle_characters ORDER BY character_id').all(),
    webhooks: db.prepare('SELECT * FROM webhooks ORDER BY id').all(),
    channels: db.prepare('SELECT * FROM channels ORDER BY id').all()
  });
  return { db, config, dir, readLore, snapshot };
}

test('local checks validate five bots in a read-only database without returning lore or credentials', t => {
  const { db, config, readLore, snapshot } = fixture(t);
  const before = snapshot();
  db.pragma('query_only = ON');
  const report = inspectCharacters(db, config, readLore);
  assert.equal(report.passed, true);
  assert.equal(report.characters.length, 5);
  assert.ok(report.characters.every(character => Object.values(character.checks).every(value => value === true)));
  assert.equal(snapshot(), before);
  const output = JSON.stringify(report);
  assert.ok(!output.includes('PRIVATE CANON'));
  assert.ok(!output.includes('private-token'));
  assert.ok(!output.includes('personality_file'));
});

test('missing, placeholder, and invalid lore produce safe failures without affecting other characters', t => {
  const { db, config, dir, readLore } = fixture(t);
  fs.unlinkSync(path.join(dir, 'gnisu.txt'));
  fs.writeFileSync(path.join(dir, 'da_scribe.txt'), 'PLACEHOLDER: install canon');
  fs.writeFileSync(path.join(dir, 'gnije.txt'), 'x'.repeat(65537));
  const report = inspectCharacters(db, config, readLore);
  assert.equal(report.passed, false);
  assert.deepEqual(report.characters.map(c => c.checks.lore), [false, false, false, true, true]);
  assert.ok(!JSON.stringify(report).includes(dir));
});

test('local checks detect broken bindings, inactive bots, DM channels, and missing intended access', t => {
  const { db, config, readLore, snapshot } = fixture(t);
  db.exec(`
    DELETE FROM webhooks WHERE id = 1;
    UPDATE webhooks SET is_active = 0 WHERE id = 2;
    UPDATE xle_characters SET channel_id = 3 WHERE character_id = 'gnije';
    UPDATE webhooks SET channel_id = 3 WHERE id = 3;
    UPDATE webhooks SET can_moderate = 0 WHERE id = 4;
    UPDATE webhooks SET can_use_voice = 0 WHERE id = 5;
  `);
  const before = snapshot();
  const report = inspectCharacters(db, config, readLore);
  assert.equal(report.passed, false);
  assert.equal(report.characters[0].checks.identity, false);
  assert.equal(report.characters[1].checks.active, false);
  assert.equal(report.characters[2].checks.channel, false);
  assert.equal(report.characters[3].checks.moderation, false);
  assert.equal(report.characters[3].checks.voice, true);
  assert.equal(report.characters[4].checks.voice, false);
  assert.equal(report.characters[4].checks.moderation, true);
  assert.equal(snapshot(), before, 'Diagnostics must not repair records');
});

test('local checks reject missing or mismatched channels and unprovisioned characters', t => {
  const { db, config, readLore } = fixture(t);
  db.exec(`
    DELETE FROM xle_characters WHERE character_id = 'gnisu';
    UPDATE webhooks SET channel_id = 2 WHERE id = 2;
    UPDATE xle_characters SET channel_id = 999 WHERE character_id = 'gnije';
  `);
  const report = inspectCharacters(db, config, readLore);
  assert.equal(report.characters[0].checks.identity, false);
  assert.equal(report.characters[1].checks.channel, false);
  assert.equal(report.characters[2].checks.channel, false);
  assert.equal(inspectCharacters(db, { enabled: false, characters: [] }, readLore).passed, false);
});

test('diagnostics API requires current admin access, returns no secrets, and handles unavailable storage', async t => {
  const { db, config, readLore, snapshot } = fixture(t);
  const before = snapshot();
  let admin = true;
  let available = true;
  const context = vm.createContext({ module: { exports: {} }, console, require: id => {
    if (id === '../database') return { getDb: () => {
      if (!available) throw new Error('PRIVATE DATABASE PATH');
      return db;
    } };
    if (id === '../xle/registry') return { readConfig: () => config };
    if (id === '../xle/diagnostics') return {
      inspectCharacters: (database, registry) => inspectCharacters(database, registry, readLore)
    };
    if (id === '../xle/storage') return {};
    if (id === '../xle/kokoro') return require('../src/xle/kokoro');
    if (id === '../xle/providers') return { generate: () => assert.fail('No model calls permitted') };
    return require(id);
  } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/routes/xle.js'), 'utf8'), context);
  const app = express();
  context.module.exports({ app,
    verifyToken: token => token === 'test-admin-session' ? { id: 1 } : null,
    verifyAdminFromDb: () => admin });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/xle/diagnostics`;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: 'Bearer test-admin-session' };
  admin = false;
  assert.equal((await fetch(url, { headers })).status, 403);
  admin = true;
  const response = await fetch(url, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const report = await response.json();
  assert.equal(report.passed, true);
  assert.equal(report.characters.length, 5);
  assert.equal(snapshot(), before);
  assert.ok(!JSON.stringify(report).includes('private-token'));
  available = false;
  const unavailable = await fetch(url, { headers });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: 'XLE local checks unavailable' });
});

function addCompanion(fixture) {
 const {db,config,dir}=fixture;
 fs.writeFileSync(path.join(dir,'noxie.txt'),'Approved companion test canon');
 config.characters.push({id:'noxie',name:'Noxie',enabled:true,owner_required:true,personality_file:'noxie.txt'});
 db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,is_guest INTEGER,is_admin INTEGER);
 CREATE TABLE bans(user_id INTEGER);CREATE TABLE channel_members(channel_id INTEGER,user_id INTEGER);CREATE TABLE mutes(user_id INTEGER,expires_at TEXT);
 INSERT INTO users VALUES(2,0,0);INSERT INTO webhooks VALUES(6,1,'private-noxie-token',1,0,0);INSERT INTO xle_characters VALUES('noxie',6,1);`);
 require('../src/xle/companions').install(db);require('../src/xle/chatPolicy').install(db);
}
test('unassigned companions with intentionally disabled optional capabilities pass required read-only checks',t=>{
 const fixtureData=fixture(t);addCompanion(fixtureData);const {db,config,readLore,snapshot}=fixtureData;
 const before=snapshot();db.pragma('query_only=ON');const report=inspectCharacters(db,config,readLore),noxie=report.characters.at(-1);
 assert.equal(report.passed,true);assert.equal(noxie.checks.moderation,false);assert.equal(noxie.checks.voice,false);
 assert.deepEqual(noxie.optional_checks,['moderation','voice']);assert.deepEqual(noxie.companion,{state:'awaiting_member',needs_attention:false});assert.equal(snapshot(),before);
 assert.ok(!JSON.stringify(report).includes('private-noxie-token'));
});
test('companion diagnostics distinguish inaccessible, disabled, enabled and temporarily muted member access',t=>{
 const fixtureData=fixture(t);addCompanion(fixtureData);const {db,config,readLore}=fixtureData;
 const inspect=()=>inspectCharacters(db,config,readLore).characters.at(-1);
 require('../src/xle/companions').assign(db,'noxie',2);assert.equal(inspect().companion.state,'unavailable');assert.equal(inspect().passed,false);
 db.exec('INSERT INTO channel_members VALUES(1,2)');assert.equal(inspect().companion.state,'access_disabled');assert.equal(inspect().passed,true);
 require('../src/xle/chatPolicy').save(db,'noxie',{allow_members:true,member_limit:2});assert.equal(inspect().companion.state,'ready');
 db.exec("INSERT INTO mutes VALUES(2,'2099-01-01')");assert.equal(inspect().companion.state,'muted');assert.equal(inspect().passed,true);
 db.exec('DELETE FROM mutes;INSERT INTO bans VALUES(2)');assert.equal(inspect().companion.state,'unavailable');assert.equal(inspect().passed,false);
});
test('optional companion capabilities never hide missing identities or invalid lore',t=>{
 const fixtureData=fixture(t);addCompanion(fixtureData);const {db,config,readLore}=fixtureData;
 db.exec('DELETE FROM webhooks WHERE id=6');const report=inspectCharacters(db,config,readLore);assert.equal(report.passed,false);assert.equal(report.characters.at(-1).checks.identity,false);
});
