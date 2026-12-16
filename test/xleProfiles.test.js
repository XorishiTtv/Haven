'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');
const profiles=require('../src/xle/profiles');
function setup(t) {
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec(`CREATE TABLE xle_characters(character_id TEXT PRIMARY KEY);
 CREATE TABLE roles(id INTEGER PRIMARY KEY,name TEXT,color TEXT,level INTEGER,scope TEXT,auto_assign INTEGER);
 INSERT INTO xle_characters VALUES ('gnije');
 INSERT INTO roles VALUES (1,'Existing role','#123456',50,'server',0);`);
 profiles.install(db);return db;
}
const character={id:'gnije',name:'Gnije'};
test('profile settings persist, own role retains its ID, and other roles are untouched',t=>{
 const db=setup(t),initial=profiles.read(db,character);
 assert.equal(initial.color,'#ed93c4');
 const saved=profiles.save(db,character,{...initial,status:'away',status_text:'Stargazing',bio:'A character'});
 profiles.save(db,character,{...saved,color:'#abcdef'});
 const loaded=profiles.read(db,character);
 assert.equal(loaded.role_id,saved.role_id);assert.equal(loaded.color,'#abcdef');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM roles').get().n,2);
 assert.deepEqual(db.prepare('SELECT name,color,level FROM roles WHERE id=1').get(),{name:'Existing role',color:'#123456',level:50});
 assert.equal(db.prepare('SELECT level FROM roles WHERE id=?').get(saved.role_id).level,0);
 assert.equal(profiles.member(db,character,{id:5}).statusText,'Stargazing');
});
test('invalid color, status and overlong profile fields are refused without partial changes',t=>{
 const db=setup(t),initial=profiles.read(db,character);
 for(const value of [{color:'url(x)'},{status:'invisible'},{status_text:'x'.repeat(129)},{bio:'x'.repeat(1001)}]) assert.throws(()=>profiles.save(db,character,{...initial,...value}),/Invalid profile/);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM xle_profiles').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM roles').get().n,1);
});
test('offline presence uses the regular offline state without disabling its existing bot',t=>{
 const db=setup(t);profiles.save(db,character,{...profiles.read(db,character),status:'offline'});
 const member=profiles.member(db,character,{id:5});assert.equal(member.online,false);assert.equal(member.id,-5);assert.equal(member.role.name,'Gnije');
});

test('avatar shape migration keeps existing saved profile content and is repeatable',t=>{
 const db=setup(t);
 db.exec(`DROP TABLE xle_profiles; CREATE TABLE xle_profiles(character_id TEXT PRIMARY KEY,color TEXT,status TEXT,status_text TEXT,bio TEXT,role_id INTEGER);
 INSERT INTO xle_profiles VALUES ('gnije','#ed93c4','away','Saved status','Saved bio',NULL);`);
 profiles.install(db);profiles.install(db);
 const before=profiles.read(db,character);assert.equal(before.bio,'Saved bio');assert.equal(before.avatar_shape,'circle');
 profiles.save(db,character,{...before,avatar_shape:'hex'});
 assert.equal(profiles.member(db,character,{id:5}).avatarShape,'hex');
 assert.throws(()=>profiles.save(db,character,{...before,avatar_shape:'injected'}),/Invalid profile/);
 profiles.save(db,character,{color:before.color,status:before.status,status_text:before.status_text,bio:before.bio});
 assert.equal(profiles.read(db,character).avatar_shape,'hex');
});
