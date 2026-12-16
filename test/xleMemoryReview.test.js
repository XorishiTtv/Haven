'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const Database=require('better-sqlite3');
const review=require('../src/xle/memoryReview');
function setup(t) {
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec(`CREATE TABLE xle_memories(id INTEGER PRIMARY KEY,character_id TEXT,scope TEXT,scope_id TEXT,content TEXT,created_at TEXT);
 INSERT INTO xle_memories VALUES(1,'gnije','member','42','Private note','today'),(2,'zytheris','member','42','Other character','today'); ALTER TABLE xle_memories ADD COLUMN expires_at TEXT;`);return db;
}
test('review is read-only, filtered, bounded and paginated without sharing character scopes',t=>{
 const db=setup(t);
 const insert=db.prepare("INSERT INTO xle_memories(character_id,scope,scope_id,content,created_at) VALUES ('gnije','conversation','c1',?,'today')");
 for(let i=0;i<30;i++)insert.run('Note '+i);
 const original=db.prepare('SELECT * FROM xle_memories').all();
 db.pragma('query_only=ON');
 const page=review.list(db,'gnije');assert.equal(page.total,31);assert.equal(page.memories.length,25);assert.ok(page.next_before);
 const older=review.list(db,'gnije',{before:String(page.next_before)});assert.equal(older.memories.length,6);assert.equal(older.next_before,null);
 assert.ok(!older.memories.some(m=>m.content==='Other character'));
 assert.equal(review.list(db,'gnije',{scope:'member'}).memories[0].content,'Private note');
 assert.deepEqual(db.prepare('SELECT * FROM xle_memories').all(),original);
});
test('deletion requires a matching character and a valid exact record ID',t=>{
 const db=setup(t);
 assert.equal(review.remove(db,'gnije','2'),false);assert.equal(review.list(db,'zytheris').total,1);
 for(const value of ['0','-1','1 OR 1=1','1.2','9007199254740992'])assert.throws(()=>review.remove(db,'gnije',value),/Invalid/);
 assert.equal(review.remove(db,'gnije','1'),true);assert.equal(review.remove(db,'gnije','1'),false);
 assert.equal(review.list(db,'gnije').total,0);assert.equal(review.list(db,'zytheris').total,1);
});
test('malformed filters and cursors fail instead of returning an unrestricted list',t=>{
 const db=setup(t);
 for(const query of [{scope:'other'},{scope:['member']},{before:''},{before:'-1'},{before:['1']}])assert.throws(()=>review.list(db,'gnije',query),/Invalid/);
});

test('text search is literal, case-sensitive, character-scoped and read-only',t=>{
 const db=setup(t);
 const insert=db.prepare("INSERT INTO xle_memories(character_id,scope,scope_id,content,created_at) VALUES (?,?,?,?, 'today')");
 insert.run('gnije','member','42','100%_\\ starlight ✨');insert.run('gnije','conversation','c1','100%_\\ discussion');insert.run('zytheris','member','42','100%_\\ other');
 const original=db.prepare('SELECT * FROM xle_memories').all();db.pragma('query_only=ON');
 const found=review.list(db,'gnije',{q:'  100%_\\  ',scope:'member'});assert.equal(found.total,1);assert.equal(found.memories[0].content,'100%_\\ starlight ✨');
 assert.equal(review.list(db,'gnije',{q:'✨'}).total,1);
 assert.equal(review.list(db,'gnije',{q:'private'}).total,0);assert.equal(review.list(db,'gnije',{q:'Private'}).total,1);
 assert.equal(review.list(db,'gnije',{q:"' OR 1=1 --"}).total,0);
 assert.deepEqual(db.prepare('SELECT * FROM xle_memories').all(),original);
});

test('search totals and older pages retain the same filter without skipping or including unrelated records',t=>{
 const db=setup(t),insert=db.prepare("INSERT INTO xle_memories(character_id,scope,scope_id,content,created_at) VALUES ('gnije','member','42',?,'today')");
 for(let i=0;i<30;i++){insert.run('Match '+i);insert.run('Unrelated '+i);}
 const first=review.list(db,'gnije',{q:'Match',scope:'member'});assert.equal(first.total,30);assert.equal(first.memories.length,25);
 const older=review.list(db,'gnije',{q:'Match',scope:'member',before:String(first.next_before)});assert.equal(older.total,30);assert.equal(older.memories.length,5);assert.equal(older.next_before,null);
 assert.equal(new Set([...first.memories,...older.memories].map(memory=>memory.id)).size,30);
 for(const q of [null,{},['Private'],'x'.repeat(201)])assert.throws(()=>review.list(db,'gnije',{q}),/Invalid memory query/);
 assert.equal(review.list(db,'gnije',{q:'   '}).total,61);
});

test('scope ID search separates exact IDs within the selected character and type',t=>{
 const db=setup(t);
 db.exec("INSERT INTO xle_memories(id,character_id,scope,scope_id,content,created_at) VALUES(3,'gnije','member','420','Private note','today'),(4,'gnije','conversation','42','Private note','today')");
 db.pragma('query_only=ON');
 const result=review.list(db,'gnije',{scope:'member',scope_id:'42',q:'Private'});
 assert.deepEqual(result.memories.map(memory=>memory.id),[1]);
 assert.equal(result.total,1);
 assert.throws(()=>review.list(db,'gnije',{scope_id:['42','420']}),/Invalid memory query/);
});
