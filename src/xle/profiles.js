 'use strict';
const { sanitizeText } = require('../socketHandlers/helpers');
const defaults = {
 noxie: ['#6b9eff', 'Keeping the Starlights company'],
 gnisu: ['#44b8a5', 'Coordinating the lore'], da_scribe: ['#d8b45b', 'Reviewing the records'],
 gnije: ['#ed93c4', 'Beneath the stars'], zytheris: ['#ef9e35', 'Watching the edge of the Void'],
 tachiagarithevoid: ['#a88be8', 'Listening to the Void']
};
function install(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS xle_profiles (
 character_id TEXT PRIMARY KEY REFERENCES xle_characters(character_id) ON DELETE CASCADE,
 color TEXT NOT NULL, status TEXT NOT NULL, status_text TEXT NOT NULL, bio TEXT NOT NULL, role_id INTEGER)`);
 if(!db.prepare('PRAGMA table_info(xle_profiles)').all().some(c=>c.name==='avatar_shape')) db.exec("ALTER TABLE xle_profiles ADD COLUMN avatar_shape TEXT NOT NULL DEFAULT 'circle'");
}
function ensureRole(db, character, value) {
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roles'").get()) return null;
 const saved=db.prepare('SELECT role_id FROM xle_profiles WHERE character_id=?').get(character.id);
 if(saved?.role_id && db.prepare('SELECT 1 FROM roles WHERE id=?').get(saved.role_id)) {
  db.prepare('UPDATE roles SET name=?,color=? WHERE id=?').run(character.name,value.color,saved.role_id);
  return saved.role_id;
 }
 return Number(db.prepare("INSERT INTO roles (name,color,level,scope,auto_assign) VALUES (?,?,0,'server',0)").run(character.name,value.color).lastInsertRowid);
}
function read(db, character) {
 let saved;
 try { saved = db.prepare('SELECT * FROM xle_profiles WHERE character_id=?').get(character.id); }
 catch (err) { if (!err.message.includes('no such table: xle_profiles')) throw err; }
 const fallback = defaults[character.id] || ['#91a7ff','Available'];
 return { avatar_shape:saved?.avatar_shape || 'circle', role_id:saved?.role_id || null, color: saved?.color || fallback[0], status: saved?.status || 'online',
 status_text: saved?.status_text ?? fallback[1], bio: saved?.bio ?? (character.id==='noxie'?"Sparklesit's male celestial fox-spirit and playful guardian of the Starlights.":character.name + ' — lore character.') };
}
function save(db, character, input) {
 if (!input || !/^#[a-f0-9]{6}$/i.test(input.color) ||
 !['online','away','dnd','offline'].includes(input.status) ||
 typeof input.status_text !== 'string' || input.status_text.length > 128 ||
 (input.avatar_shape !== undefined && !['circle','rounded','squircle','hex','diamond','square'].includes(input.avatar_shape)) ||
 typeof input.bio !== 'string' || input.bio.length > 1000) throw new Error('Invalid profile');
 const value = { avatar_shape:input.avatar_shape || read(db,character).avatar_shape, color: input.color, status: input.status, status_text: sanitizeText(input.status_text.trim()), bio: sanitizeText(input.bio.trim()) };
 return db.transaction(() => {
 const roleId=ensureRole(db,character,value);
 db.prepare(`INSERT INTO xle_profiles (character_id,color,status,status_text,bio,role_id,avatar_shape) VALUES (?,?,?,?,?,?,?)
 ON CONFLICT(character_id) DO UPDATE SET color=excluded.color,status=excluded.status,status_text=excluded.status_text,bio=excluded.bio,role_id=excluded.role_id,avatar_shape=excluded.avatar_shape`)
 .run(character.id,value.color,value.status,value.status_text,value.bio,roleId,value.avatar_shape);
 return {...value,role_id:roleId};
 })();
}
function member(db, character, bot) {
 const value=read(db,character);
 const role={id:value.role_id || 'xle:'+character.id,name:character.name,color:value.color,level:0};
 return { id:-bot.id,username:character.name,displayName:character.name,loginName:character.id,
 characterId:character.id,isXleBot:true,online:value.status!=='offline',status:value.status,
 statusText:value.status_text,bio:value.bio,avatar:require('../webhookFields').cleanWebhookAvatarUrl(bot.avatar_url),avatarShape:value.avatar_shape,role,roles:[role] };
}
module.exports={install,read,save,member};
