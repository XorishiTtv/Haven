 'use strict';
// Deliver public presentation only to current members who still pass the gate.
function refreshCharacter({db,io,getActions,roleGateAllows},id,webhookId) {
 const binding=id ? db.prepare('SELECT character_id,channel_id FROM xle_characters WHERE character_id=?').get(id)
   : db.prepare('SELECT character_id,channel_id FROM xle_characters WHERE webhook_id=?').get(webhookId);
 if(!binding) return;
 const channel=db.prepare('SELECT id,code,role_gate FROM channels WHERE id=?').get(binding.channel_id);
 if(!channel)return;
 const profile=getActions?.()?.roster(channel.id).find(m=>m.characterId===binding.character_id);
 if(!profile)return;
 for(const socket of io.of('/').sockets.values()) {
  if(!socket.connected || !socket.user || socket.user.isBot || socket.user.isGuest)continue;
  const user=db.prepare('SELECT is_admin FROM users WHERE id=?').get(socket.user.id);
  if(!user || db.prepare('SELECT 1 FROM bans WHERE user_id=?').get(socket.user.id) ||
    !db.prepare('SELECT 1 FROM channel_members WHERE channel_id=? AND user_id=?').get(channel.id,socket.user.id) ||
    (!user.is_admin && !roleGateAllows(socket.user.id,channel)))continue;
  socket.emit('xle-profile-updated',{channelCode:channel.code,profile});
 }
}
module.exports={refreshCharacter};
