// Preview is private; preparing a request only changes the local composer.
export default {
_checkXleReplyAvailability(id) {
 if(!this.currentChannel || this._xleAvailabilityBusy || !/^[a-z][a-z0-9_]{1,39}$/.test(id))return;
 const code=this.currentChannel,token=this.token,owner=this.user?.id;
 this._xleAvailabilityBusy=true;
 this.socket.timeout(10000).emit('xle-reply-availability',{id,code},(error,data)=>{
  this._xleAvailabilityBusy=false;
  if(this.currentChannel!==code || this.token!==token || this.user?.id!==owner)return;
  const states=['ready','unavailable','access_disabled','muted','paused','busy','member_limit','shared_limit','check_limited'];
  const state=!error && states.includes(data?.state)?data.state:'unavailable';
  const seconds=Number.isSafeInteger(data?.retry_after_seconds)?Math.max(1,Math.min(60,data.retry_after_seconds)):60;
  this._showToast(t(`xle_availability.${state}`,{seconds}),'info');
 });
},
_reviewXleChannelNotes(id) {
 if(!this.currentChannel || !/^[a-z][a-z0-9_]{1,39}$/.test(id))return;
 this.socket.emit('send-message',{code:this.currentChannel,content:'/xle '+id+' --review-notes'});
},
_prepareXleNotesRequest(id) {
 if(!/^[a-z][a-z0-9_]{1,39}$/.test(id))return;
 const input=document.getElementById('message-input');if(!input || input.disabled)return;
 input.setRangeText('/xle '+id+' --my-notes ',0,0,'end');input.focus();input.dispatchEvent(new Event('input',{bubbles:true}));
 this._showToast(t('xle_chat.channel_notes_warning'),'info');
},
_showXleChannelNotes(data) {
 if(!data || data.owner_id!==this.user?.id || typeof data.excerpt!=='string' || !/^[a-z][a-z0-9_]{1,39}$/.test(data.character_id))return;
 this._xleNotesDialog?.close();this._xleNotesDialog?.remove();
 const dialog=document.createElement('dialog');dialog.className='xle-notes-dialog';dialog.setAttribute('aria-labelledby','xle-notes-dialog-title');
 const heading=document.createElement('h3');heading.id='xle-notes-dialog-title';heading.textContent=t('xle_chat.channel_notes_title',{name:data.name || data.character_id});
 const hint=document.createElement('p');hint.textContent=t('xle_chat.channel_notes_private');
 const notes=document.createElement('pre');notes.className='xle-memory-content';notes.textContent=data.excerpt.slice(0,700) || t('xle_chat.notes_empty');
 const warning=document.createElement('p');warning.textContent=t('xle_chat.channel_notes_warning');
 const prepare=document.createElement('button');prepare.type='button';prepare.textContent=t('xle_chat.channel_notes_prepare');
 prepare.addEventListener('click',()=>{dialog.close();this._prepareXleNotesRequest(data.character_id);});
 const close=document.createElement('button');close.type='button';close.textContent=t('modals.common.close');close.addEventListener('click',()=>dialog.close());
 dialog.append(heading,hint,notes,warning,prepare,close);
 dialog.addEventListener('close',()=>{dialog.remove();if(this._xleNotesDialog===dialog)this._xleNotesDialog=null;});
 document.body.append(dialog);this._xleNotesDialog=dialog;dialog.showModal();
}
};
