'use strict';
const {randomUUID}=require('node:crypto');

function createXleCommand({ socket, db, getActions }) {
  const requester=()=>{
    if(!socket.connected || socket.user?.isBot || socket.user?.isGuest || !Number.isSafeInteger(socket.user?.id) || socket.user.id<1)throw new Error('Account unavailable');
    const user=db.prepare('SELECT * FROM users WHERE id=?').get(socket.user.id);
    if(!user || user.is_guest || user.username!==socket.user.username || db.prepare('SELECT 1 FROM bans WHERE user_id=?').get(user.id))throw new Error('Account unavailable');
    return user.id;
  };
  socket.on?.('xle-stop-request',(data,callback)=>{
    if(typeof callback!=='function')return;
    try {const userId=requester();const stopped=getActions?.()?.stopRequest(data?.request_id,userId);callback(stopped?{stopping:true}:{error:'No matching active request for your account.'});}
    catch {callback({error:'Current registered account required.'});}
  });
  let lastAvailability=0;
  socket.on?.('xle-reply-availability',(data,callback)=>{
    if(typeof callback!=='function')return;
    try {
      const userId=requester(),now=Date.now();
      if(now-lastAvailability<1000)return callback({state:'check_limited'});
      lastAvailability=now;
      if(typeof data?.id!=='string' || !/^[a-z][a-z0-9_]{1,39}$/.test(data.id) || typeof data?.code!=='string')return callback({state:'unavailable'});
      const channel=db.prepare('SELECT id FROM channels WHERE code=?').get(data.code);
      const actions=getActions?.();
      callback(channel && actions?actions.replyAvailability(data.id,userId,channel.id):{state:'unavailable'});
    } catch {callback({state:'unavailable'});}
  });

  return (arg, channelId, channelCode, conversation=null) => {
    const match = typeof arg === 'string' ? arg.match(/^([a-z][a-z0-9_]{1,39})\s+([\s\S]+)$/i) : null;
    const id=match?.[1]?.toLowerCase();
    const actions=getActions?.();
    const raw=match?.[2]?.trim() || '';
    const withNotes=/^--my-notes(?:\s|$)/.test(raw);
    const reviewing=/^--review-notes(?:\s|$)/.test(raw);
    const prompt=withNotes?raw.replace(/^--my-notes(?:\s|$)/,'').trim():raw;
    const assertAccess = () => {
      if (!socket.connected || socket.user?.isBot || socket.user?.isGuest ||
          !Number.isSafeInteger(socket.user?.id) || socket.user.id < 1) throw new Error('XLE admin access required');
      const user = db.prepare('SELECT * FROM users WHERE id=?').get(socket.user.id);
      if (!user || user.is_guest || (!user.is_admin && !actions?.memberChatAllowed?.(id,socket.user.id,channelId)) || user.username !== socket.user.username ||
          db.prepare('SELECT 1 FROM bans WHERE user_id=?').get(socket.user.id) ||
          !db.prepare('SELECT 1 FROM channel_members WHERE user_id=? AND channel_id=?').get(socket.user.id, channelId)) {
        throw new Error('XLE admin access required');
      }
      const channel = db.prepare('SELECT code, is_dm, is_forum FROM channels WHERE id=?').get(channelId);
      if (!channel || channel.code !== channelCode || channel.is_dm || channel.is_forum) throw new Error('XLE channel unavailable');
    };
    try {
      assertAccess();
      if (!match || (!reviewing && (!prompt || prompt.length>1000)) || (reviewing && raw!=='--review-notes')) {
        socket.emit('error-msg', 'XLE usage: /xle character_id [--my-notes] prompt (up to 1000 prompt characters), or /xle character_id --review-notes. IDs: gnisu, da_scribe, gnije, zytheris, tachiagarithevoid, noxie.');
        return;
      }
      if (!actions) throw new Error('XLE unavailable');
      // Validate the destination before spending a provider request.
      const target = actions.resolve(id);
      if (target.bot.channel_id !== channelId || target.bot.channel_code !== channelCode) throw new Error('XLE binding mismatch');
      if(reviewing) {
        const context=actions.memberContext(id,socket.user.id);
        socket.emit('xle-notes-preview',{character_id:id,owner_id:socket.user.id,name:target.character?.name || id,count:context.count,excerpt:context.excerpt});
        return;
      }
      const requestId=randomUUID();
      Promise.resolve().then(() => {
        const pending=actions.ask(id, prompt, channelId, assertAccess,undefined,withNotes?socket.user.id:null,socket.user.id,requestId,conversation);
        if(!actions.requestStatus || actions.requestStatus(socket.user.id).request_id===requestId)socket.emit('xle-command-status',{state:'working',character_id:id,request_id:requestId});
        return pending;
      }).then(result => {
        if (socket.connected) socket.emit('xle-command-status', { state: 'posted', character_id: id, message_id: result.message_id,request_id:requestId });
      }).catch(err => {
        if (!socket.connected) return;
        socket.emit('xle-command-status',{state:err.requestStopped?'stopped':'failed',character_id:id,request_id:requestId});
        if(err.requestStopped)return;
        const message = err.chatPaused
          ? 'Character chat is paused or pause settings changed. Start a new request after chat resumes.'
          : err.memoryError
          ? 'Your memory permission or notes changed. Review your notes and check memory permission in User Settings before trying again.'
          : err.message === 'Member character request rate limit'
          ? 'Your request limit for this character was reached. Wait a minute before trying again.'
          : err.message === 'Character request rate limit'
          ? 'XLE character request limit reached. Wait a minute before trying again.'
          : err.providerError?.message || 'XLE reply was not posted. Check current character access, channel binding, provider settings, or another request in progress.';
        socket.emit('error-msg', message);
      });
    } catch(err) {
      if(err.memoryError){socket.emit('error-msg','Unable to review your notes. Check memory permission in User Settings.');return;}
      socket.emit('error-msg', 'XLE commands require a current administrator or enabled member access for this character, channel membership, and a valid character binding in this non-DM text channel.');
    }
  };
}
module.exports = { createXleCommand };
