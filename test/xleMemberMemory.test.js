'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const Database=require('better-sqlite3');const memory=require('../src/xle/memberMemory');
function setup(t){const db=new Database(':memory:');t.after(()=>db.close());db.exec(`CREATE TABLE xle_memories(id INTEGER PRIMARY KEY,character_id TEXT,scope TEXT,scope_id TEXT,content TEXT,created_at TEXT);
 INSERT INTO xle_memories VALUES(1,'gnije','member','2','Own note','today'),(2,'gnije','member','3','Other member','today'),(3,'gnije','conversation','2','Conversation scope','today'),(4,'zytheris','member','2','Own other character','today');`);return db;}
test('self-review is read-only and excludes other members and non-member scopes even with spoofed query identity',t=>{
 const db=setup(t);db.pragma('query_only=ON');const result=memory.list(db,2,{user_id:'3',scope:'conversation'});
 assert.deepEqual(result.memories.map(m=>m.content),['Own other character','Own note']);assert.equal(result.total,2);
 assert.deepEqual(result.characters,['gnije','zytheris']);assert.equal(memory.list(db,2,{character:'gnije'}).total,1);
});
test('self-deletion matches both member scope and the signed-in account',t=>{
 const db=setup(t);assert.equal(memory.remove(db,2,'2'),false);assert.equal(memory.remove(db,2,'3'),false);
 assert.equal(memory.remove(db,2,'1'),true);assert.equal(memory.list(db,2).total,1);assert.equal(memory.list(db,3).total,1);
 for(const id of ['0','-1','1 OR 1=1'])assert.throws(()=>memory.remove(db,2,id),/Invalid/);
});
test('member review pages remain bounded and reject malformed filters and cursors',t=>{
 const db=setup(t);for(let i=0;i<30;i++)db.prepare("INSERT INTO xle_memories(character_id,scope,scope_id,content) VALUES('gnije','member','2',?)").run('Note '+i);
 const first=memory.list(db,2);assert.equal(first.memories.length,25);const next=memory.list(db,2,{before:String(first.next_before)});assert.equal(next.memories.length,7);assert.equal(next.next_before,null);
 for(const query of [{character:['gnije']},{character:'../other'},{before:'0'},{before:'9007199254740992'}])assert.throws(()=>memory.list(db,2,query),/Invalid/);
});
