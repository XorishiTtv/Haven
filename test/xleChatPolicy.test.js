'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const Database=require('better-sqlite3');const policy=require('../src/xle/chatPolicy');
test('member chat defaults off and explicit bounded policies survive repeated installation',t=>{
 const db=new Database(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE xle_characters(character_id TEXT PRIMARY KEY);INSERT INTO xle_characters VALUES('gnije'),('zytheris')");policy.install(db);policy.install(db);
 assert.deepEqual(policy.read(db,'gnije'),{allow_members:false,member_limit:2});
 policy.save(db,'gnije',{allow_members:true,member_limit:1});policy.install(db);
 assert.deepEqual(policy.read(db,'gnije'),{allow_members:true,member_limit:1});assert.equal(policy.read(db,'zytheris').allow_members,false);
 for(const value of [{allow_members:'true',member_limit:2},{allow_members:true,member_limit:0},{allow_members:true,member_limit:7}])assert.throws(()=>policy.save(db,'gnije',value),/Invalid/);
});
