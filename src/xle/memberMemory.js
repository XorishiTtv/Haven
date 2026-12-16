 'use strict';
const {positiveId}=require('./memoryReview');
function list(db,userId,query={}) {
 const conditions=["scope='member'",'scope_id=?'],args=[String(userId)];
 if(query.character!==undefined && query.character!=='') {
  if(typeof query.character!=='string' || !/^[a-z][a-z0-9_]{1,39}$/.test(query.character))throw new Error('Invalid memory query');
  conditions.push('character_id=?');args.push(query.character);
 }
 const total=db.prepare('SELECT COUNT(*) total FROM xle_memories WHERE '+conditions.join(' AND ')).get(...args).total;
 if(query.before!==undefined){conditions.push('id<?');args.push(positiveId(query.before));}
 const rows=db.prepare('SELECT id,character_id,content,created_at FROM xle_memories WHERE '+conditions.join(' AND ')+' ORDER BY id DESC LIMIT 26').all(...args);
 const memories=rows.slice(0,25);
 const characters=db.prepare("SELECT DISTINCT character_id FROM xle_memories WHERE scope='member' AND scope_id=? ORDER BY character_id LIMIT 100").all(String(userId)).map(row=>row.character_id);
 return {memories,total,characters,next_before:rows.length>25?memories.at(-1).id:null};
}
function remove(db,userId,id) {
 return db.prepare("DELETE FROM xle_memories WHERE scope='member' AND scope_id=? AND id=?").run(String(userId),positiveId(id)).changes===1;
}
function create(db,userId,input,canUseCharacter) {
 if(!input || typeof input.character_id!=='string' || !/^[a-z][a-z0-9_]{1,39}$/.test(input.character_id) || typeof input.content!=='string' || !input.content.trim() || input.content.length>2000)throw new Error('Invalid member note');
 const content=require('../socketHandlers/helpers').sanitizeText(input.content.trim());
 if(!content)throw new Error('Invalid member note');
 return db.transaction(()=>{
  if(!canUseCharacter(input.character_id))throw new Error('Character unavailable');
  if(!require('./memoryPolicy').permitted(db,String(userId)))throw new Error('Member memory permission required');
  const count=db.prepare("SELECT COUNT(*) n FROM xle_memories WHERE character_id=? AND scope='member' AND scope_id=?").get(input.character_id,String(userId)).n;
  if(count>=100)throw new Error('Member memory limit reached');
  const id=require('./storage').remember(db,input.character_id,'member',String(userId),content,100);
  const record=db.prepare('SELECT expires_at FROM xle_memories WHERE id=?').get(id);
  return {created:true,id,character_id:input.character_id,expires_at:record.expires_at};
 })();
}
module.exports={list,remove,create};
