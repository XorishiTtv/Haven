'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const Database=require('better-sqlite3');const policy=require('../src/xle/memoryPolicy');const {remember,recall}=require('../src/xle/storage');
function setup(t){const db=new Database(':memory:');t.after(()=>db.close());db.pragma('foreign_keys=ON');db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,is_guest INTEGER);CREATE TABLE bans(user_id INTEGER);
 INSERT INTO users VALUES(1,0),(2,0),(3,1),(4,0);INSERT INTO bans VALUES(4);
 CREATE TABLE xle_memories(id INTEGER PRIMARY KEY,character_id TEXT,scope TEXT,scope_id TEXT,content TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 INSERT INTO xle_memories(character_id,scope,scope_id,content) VALUES('gnije','member','1','Legacy note');`);policy.install(db);return db;}
test('permission is off by default; opt-in allows bounded-expiry writes and opt-out blocks storage/recall without erasing review records',t=>{
 const db=setup(t);assert.deepEqual(policy.read(db,1),{enabled:false,retention_days:30});
 assert.throws(()=>remember(db,'gnije','member','1','Denied'),/permission/);
 policy.save(db,1,{enabled:true,retention_days:7});remember(db,'gnije','member','1','Allowed');
 const row=db.prepare("SELECT * FROM xle_memories WHERE content='Allowed'").get();assert.ok(Math.abs(Date.parse(row.expires_at)-Date.now()-7*86400000)<2000);
 assert.equal(recall(db,'gnije','member','1').length,2);
 policy.save(db,1,{enabled:false,retention_days:7});assert.deepEqual(recall(db,'gnije','member','1'),[]);assert.throws(()=>remember(db,'gnije','member','1','Denied again'),/permission/);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM xle_memories').get().n,2);
});
test('migration preserves legacy rows and expiry cleanup deletes only expired new member records',t=>{
 const db=setup(t);policy.install(db);assert.equal(db.prepare('SELECT expires_at FROM xle_memories WHERE id=1').get().expires_at,null);
 db.exec(`INSERT INTO xle_memories(character_id,scope,scope_id,content,expires_at) VALUES('gnije','member','1','Expired','2020-01-01T00:00:00.000Z'),('gnije','member','1','Future','2099-01-01T00:00:00.000Z'),('gnije','conversation','1','Other scope','2020-01-01T00:00:00.000Z');`);
 policy.save(db,1,{enabled:true,retention_days:30});assert.ok(!recall(db,'gnije','member','1').some(m=>m.content==='Expired'));
 assert.equal(policy.purgeExpired(db,'2026-11-01T00:00:00.000Z'),1);assert.equal(db.prepare('SELECT COUNT(*) n FROM xle_memories').get().n,3);
});
test('invalid settings, guest/banned accounts and noncanonical account IDs cannot grant usable storage permission',t=>{
 const db=setup(t);for(const input of [{enabled:'yes',retention_days:7},{enabled:true,retention_days:365},{enabled:true,retention_days:'7'}])assert.throws(()=>policy.save(db,1,input),/Invalid/);
 for(const id of [3,4]){policy.save(db,id,{enabled:true,retention_days:7});assert.throws(()=>policy.expiry(db,String(id)),/permission/);}
 assert.throws(()=>policy.expiry(db,'01'),/Invalid/);assert.equal(policy.read(db,2).enabled,false);
});
test('changing retention applies only to future writes, leaving existing expiry dates unchanged',t=>{
 const db=setup(t);policy.save(db,1,{enabled:true,retention_days:7});remember(db,'gnije','member','1','First');const before=db.prepare("SELECT expires_at FROM xle_memories WHERE content='First'").get().expires_at;
 policy.save(db,1,{enabled:true,retention_days:90});remember(db,'gnije','member','1','Second');assert.equal(db.prepare("SELECT expires_at FROM xle_memories WHERE content='First'").get().expires_at,before);
 assert.ok(Date.parse(db.prepare("SELECT expires_at FROM xle_memories WHERE content='Second'").get().expires_at)-Date.parse(before)>82*86400000);
});

test('explicit member notes require consent and current destination access, receive expiry and never prune a full scope',t=>{
 const db=setup(t),notes=require('../src/xle/memberMemory');
 assert.throws(()=>notes.create(db,1,{character_id:'gnije',content:'A note'},()=>true),/permission/);
 policy.save(db,1,{enabled:true,retention_days:7});
 assert.throws(()=>notes.create(db,1,{character_id:'gnije',content:'A note'},()=>false),/unavailable/);
 const result=notes.create(db,1,{character_id:'gnije',content:'My note',user_id:2,scope:'conversation'},()=>true);
 assert.equal(result.created,true);assert.ok(result.expires_at);
 const row=db.prepare('SELECT scope,scope_id,content FROM xle_memories WHERE id=?').get(result.id);
 assert.deepEqual(row,{scope:'member',scope_id:'1',content:'My note'});
 for(let i=0;i<98;i++)db.prepare("INSERT INTO xle_memories(character_id,scope,scope_id,content) VALUES('gnije','member','1',?)").run('Existing '+i);
 const count=db.prepare('SELECT COUNT(*) n FROM xle_memories').get().n;
 assert.throws(()=>notes.create(db,1,{character_id:'gnije',content:'Do not evict legacy records'},()=>true),/limit/);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM xle_memories').get().n,count);
 assert.ok(db.prepare('SELECT 1 FROM xle_memories WHERE id=1').get());
});
