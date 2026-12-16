 'use strict';
const crypto=require('node:crypto');
const {toReplyContext}=require('../socketHandlers/helpers');
function usable(row,channelId) {
 return row && row.channel_id===channelId && typeof row.content==='string' && !row.destruct_at && !row.burn_seconds && !row.thread_id && !row.imported_from;
}
function target(db,parentId,channelId) {
 if(!Number.isSafeInteger(parentId) || parentId<1)return null;
 const parent=db.prepare('SELECT * FROM messages WHERE id=?').get(parentId);
 if(!usable(parent,channelId) || parent.is_webhook!==1 || !parent.webhook_id)return null;
 const binding=db.prepare('SELECT character_id FROM xle_characters WHERE webhook_id=? AND channel_id=?').get(parent.webhook_id,channelId);
 return binding?{id:binding.character_id,parent_id:parentId}:null;
}
function read(db,context,channelId,userId,webhookId) {
 if(!context || !Number.isSafeInteger(context.source_id) || context.source_id<1)throw new Error('Reply context unavailable');
 const source=db.prepare('SELECT * FROM messages WHERE id=?').get(context.source_id);
 if(!usable(source,channelId) || source.user_id!==userId || source.is_webhook)throw new Error('Reply context unavailable');
 let parent=null;
 if(context.parent_id!==undefined && context.parent_id!==null) {
  if(!Number.isSafeInteger(context.parent_id) || context.parent_id<1)throw new Error('Reply context unavailable');
  parent=db.prepare('SELECT * FROM messages WHERE id=?').get(context.parent_id);
  if(!usable(parent,channelId) || parent.is_webhook!==1 || parent.webhook_id!==webhookId || source.reply_to!==parent.id)throw new Error('Reply context unavailable');
 }
 const summarize=row=>row?{id:row.id,content:row.content,user_id:row.user_id,channel_id:row.channel_id,reply_to:row.reply_to,destruct_at:row.destruct_at,burn_seconds:row.burn_seconds,thread_id:row.thread_id,webhook_id:row.webhook_id,is_webhook:row.is_webhook,imported_from:row.imported_from}:null;
 const user=db.prepare('SELECT * FROM users WHERE id=?').get(userId);
 return {source_id:source.id,excerpt:parent?parent.content.slice(0,700):'',
 signature:crypto.createHash('sha256').update(JSON.stringify([summarize(source),summarize(parent)])).digest('hex'),
 display:toReplyContext({...source,username:user?.display_name || user?.username || 'Member'})};
}
module.exports={target,read};
