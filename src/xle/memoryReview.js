 'use strict';
const SCOPES=['conversation','member','lore_event'];
function positiveId(value) {
 if(typeof value!=='string' || !/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('Invalid memory query');
 return Number(value);
}
function list(db,characterId,query={}) {
 const scope=query.scope || '';
 if(typeof scope!=='string' || (scope && !SCOPES.includes(scope))) throw new Error('Invalid memory query');
 const before=query.before===undefined ? null : positiveId(query.before);
 const search=query.q===undefined?'':query.q;
 if(typeof search!=='string' || search.length>200)throw new Error('Invalid memory query');
 const scopeId=query.scope_id===undefined?'':query.scope_id;
 if(typeof scopeId!=='string' || scopeId.length>128)throw new Error('Invalid memory query');
 const conditions=['character_id=?'],args=[characterId];
 if(scope){conditions.push('scope=?');args.push(scope);}
 if(scopeId.trim()){conditions.push('scope_id=?');args.push(scopeId.trim());}
 if(search.trim()){conditions.push('instr(content,?)>0');args.push(search.trim());}
 const total=db.prepare('SELECT COUNT(*) AS total FROM xle_memories WHERE '+conditions.join(' AND ')).get(...args).total;
 if(before){conditions.push('id<?');args.push(before);}
 const rows=db.prepare('SELECT id,scope,scope_id,content,created_at,expires_at FROM xle_memories WHERE '+conditions.join(' AND ')+' ORDER BY id DESC LIMIT 26').all(...args);
 const memories=rows.slice(0,25);
 return {memories,total,next_before:rows.length>25?memories.at(-1).id:null};
}
function remove(db,characterId,id) {
 return db.prepare('DELETE FROM xle_memories WHERE character_id=? AND id=?').run(characterId,positiveId(id)).changes===1;
}
module.exports={list,remove,positiveId};
