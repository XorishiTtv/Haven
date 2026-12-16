'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const control=require('../src/xle/chatControl');
test('pause persists across reopening the database and status reads are read-only',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'haven-xle-pause-'));
 let db;
 try {
  const file=path.join(dir,'test.db');db=new Database(file);control.install(db);
  assert.deepEqual(control.read(db),{paused:false,revision:0});control.save(db,true);db.close();
  db=new Database(file);control.install(db);assert.deepEqual(control.read(db),{paused:true,revision:1});
  control.save(db,true);assert.equal(control.read(db).revision,1);
  db.pragma('query_only=ON');assert.deepEqual(control.read(db),{paused:true,revision:1});
  db.pragma('query_only=OFF');control.save(db,false);assert.deepEqual(control.read(db),{paused:false,revision:2});
 } finally {db?.close();fs.rmSync(dir,{recursive:true,force:true});}
});
