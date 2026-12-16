 'use strict';
function install(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS xle_chat_access (
 character_id TEXT PRIMARY KEY REFERENCES xle_characters(character_id) ON DELETE CASCADE,
 allow_members INTEGER NOT NULL DEFAULT 0 CHECK(allow_members IN(0,1)),
 member_limit INTEGER NOT NULL DEFAULT 2 CHECK(member_limit BETWEEN 1 AND 6))`);
}
function read(db,id) {
 let row;
 try {row=db.prepare('SELECT allow_members,member_limit FROM xle_chat_access WHERE character_id=?').get(id);}
 catch(err){if(!err.message.includes('no such table: xle_chat_access'))throw err;}
 return {allow_members:row?.allow_members===1,member_limit:row?.member_limit || 2};
}
function save(db,id,input) {
 if(!input || typeof input.allow_members!=='boolean' || !Number.isInteger(input.member_limit) || input.member_limit<1 || input.member_limit>6)throw new Error('Invalid chat access');
 db.prepare(`INSERT INTO xle_chat_access(character_id,allow_members,member_limit) VALUES(?,?,?)
 ON CONFLICT(character_id) DO UPDATE SET allow_members=excluded.allow_members,member_limit=excluded.member_limit`).run(id,input.allow_members?1:0,input.member_limit);
 return read(db,id);
}
module.exports={install,read,save};
