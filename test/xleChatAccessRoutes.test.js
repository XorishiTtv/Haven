'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const express=require('express');const {once}=require('node:events');const Database=require('better-sqlite3');
test('only current administrators can opt characters into member chat; reads preserve admin-only defaults',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE xle_characters(character_id TEXT PRIMARY KEY,webhook_id INTEGER);INSERT INTO xle_characters VALUES('gnije',1),('zytheris',2)");require('../src/xle/chatPolicy').install(db);
 let admin=true;const context=vm.createContext({module:{exports:{}},console,require:id=>{
  if(id==='../database')return {getDb:()=>db};if(id==='../xle/registry')return {readConfig:()=>({characters:[{id:'gnije',name:'Gnije'},{id:'zytheris',name:'Zytheris'}]})};
  if(id==='../xle/storage')return {binding:(db,id)=>db.prepare('SELECT * FROM xle_characters WHERE character_id=?').get(id)};
  if(id==='../xle/chatPolicy')return require('../src/xle/chatPolicy');return id.startsWith('../')?{}:require(id);
 }});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/routes/xle.js'),'utf8'),context);const app=express();context.module.exports({app,verifyToken:token=>token==='test'?{id:1}:null,verifyAdminFromDb:()=>admin});
 const server=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/api/xle/chat/access',headers={Authorization:'Bearer test','Content-Type':'application/json'};
 const data=await (await fetch(base,{headers})).json();assert.equal(data.characters.every(c=>c.allow_members===false),true);assert.equal(db.prepare('SELECT COUNT(*) n FROM xle_chat_access').get().n,0);
 admin=false;assert.equal((await fetch(base+'/gnije',{method:'PUT',headers,body:JSON.stringify({allow_members:true,member_limit:1})})).status,403);
 admin=true;assert.equal((await fetch(base+'/gnije',{method:'PUT',headers,body:JSON.stringify({allow_members:true,member_limit:1})})).status,200);
 assert.equal(require('../src/xle/chatPolicy').read(db,'gnije').allow_members,true);assert.equal(require('../src/xle/chatPolicy').read(db,'zytheris').allow_members,false);
 assert.equal((await fetch(base+'/gnije',{method:'PUT',headers,body:JSON.stringify({allow_members:true,member_limit:9})})).status,400);
});
