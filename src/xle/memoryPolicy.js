 'use strict';
const {positiveId}=require('./memoryReview');
function install(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS xle_member_memory_preferences (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 retention_days INTEGER NOT NULL DEFAULT 30 CHECK(retention_days IN (7,30,90)))`);
 if(!db.prepare('PRAGMA table_info(xle_memories)').all().some(c=>c.name==='expires_at'))db.exec('ALTER TABLE xle_memories ADD COLUMN expires_at TEXT DEFAULT NULL');
 db.exec('CREATE INDEX IF NOT EXISTS idx_xle_memory_expiry ON xle_memories(expires_at) WHERE expires_at IS NOT NULL');
}
function read(db,userId) {
 const row=db.prepare('SELECT enabled,retention_days FROM xle_member_memory_preferences WHERE user_id=?').get(userId);
 return {enabled:row?.enabled===1,retention_days:row?.retention_days || 30};
}
function save(db,userId,input) {
 if(!input || typeof input.enabled!=='boolean' || ![7,30,90].includes(input.retention_days))throw new Error('Invalid memory preferences');
 db.prepare(`INSERT INTO xle_member_memory_preferences(user_id,enabled,retention_days) VALUES(?,?,?)
 ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,retention_days=excluded.retention_days`).run(userId,input.enabled?1:0,input.retention_days);
 return read(db,userId);
}
function permitted(db,scopeId) {
 const id=positiveId(scopeId);
 const user=db.prepare('SELECT id,is_guest FROM users WHERE id=?').get(id);
 if(!user || user.is_guest || db.prepare('SELECT 1 FROM bans WHERE user_id=?').get(id))return false;
 return read(db,id).enabled;
}
function expiry(db,scopeId,now=Date.now()) {
 if(!permitted(db,scopeId))throw new Error('Member memory permission required');
 return new Date(now+read(db,Number(scopeId)).retention_days*86400000).toISOString();
}
// Legacy records have NULL expiry and are deliberately left untouched.
function purgeExpired(db,now=new Date().toISOString()) {
 return db.prepare("DELETE FROM xle_memories WHERE scope='member' AND expires_at IS NOT NULL AND julianday(expires_at)<=julianday(?)").run(now).changes;
}
module.exports={install,read,save,permitted,expiry,purgeExpired};
