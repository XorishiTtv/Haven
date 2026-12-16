 'use strict';
function install(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS xle_character_owners (
 character_id TEXT PRIMARY KEY REFERENCES xle_characters(character_id) ON DELETE CASCADE,
 user_id INTEGER REFERENCES users(id) ON DELETE SET NULL)`);
}
function owner(db,id) {
 try {return db.prepare('SELECT user_id FROM xle_character_owners WHERE character_id=?').get(id)?.user_id || null;}
 catch(err){if(err.message.includes('no such table: xle_character_owners'))return null;throw err;}
}
function allowed(db,character,userId) {return !character.owner_required || owner(db,character.id)===userId;}
function assign(db,id,userId) {
 if(userId!==null && (!Number.isSafeInteger(userId) || userId<1))throw new Error('Invalid companion member');
 if(userId!==null){
  const user=db.prepare('SELECT id,is_guest FROM users WHERE id=?').get(userId);
  if(!user || user.is_guest || db.prepare('SELECT 1 FROM bans WHERE user_id=?').get(userId))throw new Error('Registered member required');
 }
 db.prepare(`INSERT INTO xle_character_owners(character_id,user_id) VALUES(?,?)
 ON CONFLICT(character_id) DO UPDATE SET user_id=excluded.user_id`).run(id,userId);
 return {user_id:userId};
}
function readiness(db,character,channelId) {
 if(!character.owner_required)return null;
 const userId=owner(db,character.id);
 if(!userId)return {state:'awaiting_member',needs_attention:false};
 const user=db.prepare('SELECT id,is_guest FROM users WHERE id=?').get(userId);
 const channel=db.prepare('SELECT * FROM channels WHERE id=?').get(channelId);
 if(!user || user.is_guest || !require('../botAccess').creatorCanReachChannel(db,userId,channel))return {state:'unavailable',needs_attention:true};
 if(!require('./chatPolicy').read(db,character.id).allow_members)return {state:'access_disabled',needs_attention:false};
 const mute=db.prepare(`SELECT strftime('%Y-%m-%dT%H:%M:%SZ',expires_at) AS expires_at
  FROM mutes WHERE user_id=? AND expires_at>datetime('now') ORDER BY expires_at DESC LIMIT 1`).get(userId);
 if(mute)return {state:'muted',needs_attention:false,mute_expires_at:mute.expires_at};
 return {state:'ready',needs_attention:false};
}
module.exports={install,owner,allowed,assign,readiness};
