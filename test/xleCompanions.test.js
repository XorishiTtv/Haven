'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const Database=require('better-sqlite3');const companions=require('../src/xle/companions');
test('companions remain unassigned until an explicit registered-account assignment, and deletion clears ownership',t=>{
 const db=new Database(':memory:');t.after(()=>db.close());db.pragma('foreign_keys=ON');db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY,is_guest INTEGER);CREATE TABLE bans(user_id INTEGER);CREATE TABLE xle_characters(character_id TEXT PRIMARY KEY);INSERT INTO users VALUES(1,0),(2,0),(3,1);INSERT INTO xle_characters VALUES('noxie')");companions.install(db);companions.install(db);
 const character={id:'noxie',owner_required:true};assert.equal(companions.allowed(db,character,1),false);
 companions.assign(db,'noxie',1);assert.equal(companions.allowed(db,character,1),true);assert.equal(companions.allowed(db,character,2),false);
 assert.throws(()=>companions.assign(db,'noxie',3),/Registered/);assert.throws(()=>companions.assign(db,'noxie','Sparklesit'),/Invalid/);
 db.exec('DELETE FROM users WHERE id=1');assert.equal(companions.owner(db,'noxie'),null);assert.equal(companions.allowed(db,character,2),false);
});
