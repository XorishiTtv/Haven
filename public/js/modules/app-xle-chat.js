// One explicit admin prompt produces one character reply in its existing channel.
export default {
_bindXleChat() {
  const load = document.getElementById('xle-chat-load');
  if (!load || this._xleChatBound) return;
  this._xleChatBound = true;
  document.getElementById('xle-chat-pause-check')?.addEventListener('click',()=>this._checkXleChatPause());
  document.getElementById('xle-chat-pause-toggle')?.addEventListener('click',()=>this._checkXleChatPause(true));
  document.getElementById('xle-chat-capacity-check')?.addEventListener('click',()=>this._loadXleChatCapacity());
  document.getElementById('xle-chat-prepare-voice')?.addEventListener('click',()=>this._prepareXleReplyForVoice());
  document.getElementById('xle-chat-stop')?.addEventListener('click',()=>this._stopXleCharacterReply());
  document.getElementById('xle-chat-request-status')?.addEventListener('click',()=>this._checkXleCharacterReply());
  document.getElementById('xle-chat-notes-review')?.addEventListener('click',()=>this._reviewXleChatNotes());
  document.getElementById('close-settings-btn')?.addEventListener('click',()=>this._clearXleChatNotes());
  const modal=document.getElementById('settings-modal');
  if(modal && typeof MutationObserver!=='undefined')new MutationObserver(()=>{if(modal.style.display==='none')this._clearXleChatNotes();}).observe(modal,{attributes:true,attributeFilter:['style']});
  load.addEventListener('click', () => this._loadXleChatTargets());
  document.getElementById('xle-chat-character').addEventListener('change', () => {
    this._clearXleChatNotes();this._clearXleReplyVoice();
    document.getElementById('xle-chat-reply').textContent = '';
    document.getElementById('xle-chat-message').textContent = '';
    this._showXleChatTarget();
  });
  document.getElementById('xle-chat-ask').addEventListener('click', () => this._askXleCharacter());
  document.querySelector('.settings-nav-item[data-target="section-xle"]')?.addEventListener('click', () => {
    if (!this._xleCategoriesBound && !this._xleChatTargets) this._loadXleChatTargets();
  });
},
async _checkXleChatPause(change=false) {
 if(!this.user?.isAdmin || this._xleChatPauseBusy)return;
 const token=this.token,owner=this.user.id,state=this._xleChatPauseState;
 if(change && (!state || state.token!==token || state.owner!==owner))return;
 const check=document.getElementById('xle-chat-pause-check'),toggle=document.getElementById('xle-chat-pause-toggle'),output=document.getElementById('xle-chat-pause-status');
 if(!check || !toggle || !output)return;
 const current=()=>this.user?.isAdmin && this.token===token && this.user.id===owner;
 this._xleChatPauseBusy=true;check.disabled=toggle.disabled=true;
 try {
  const response=await fetch('/api/xle/chat/control',{method:change?'PUT':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
   ...(change?{body:JSON.stringify({paused:!state.paused})}:{}),cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();const data=await response.json();if(typeof data.paused!=='boolean')throw new Error();
  if(!current())return;
  this._xleChatPauseState={paused:data.paused,token,owner};
  output.textContent=t(data.paused?'xle_chat.pause_active':'xle_chat.pause_inactive');
  toggle.textContent=t(data.paused?'xle_chat.pause_resume':'xle_chat.pause_enable');
 } catch {if(current()){this._xleChatPauseState=null;output.textContent=t('xle_chat.pause_failed');}}
 finally {
  this._xleChatPauseBusy=false;check.disabled=false;
  toggle.disabled=!current() || !this._xleChatPauseState || this._xleChatPauseState.token!==token;
 }
},
async _loadXleChatCapacity() {
 if(!this.user?.isAdmin || this._xleCapacityBusy)return;
 const button=document.getElementById('xle-chat-capacity-check'),output=document.getElementById('xle-chat-capacity');
 const token=this.token,owner=this.user.id;
 if(!button || !output)return;
 this._xleCapacityBusy=true;button.disabled=true;output.textContent=t('xle_chat.capacity_loading');
 const current=()=>this.user?.isAdmin && this.token===token && this.user.id===owner;
 try {
  const response=await fetch('/api/xle/chat/capacity',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();const data=await response.json();
  if(!current())return;
  output.textContent=t(data.busy?'xle_chat.capacity_busy':'xle_chat.capacity_available',{remaining:data.remaining,limit:data.limit})+
    (data.retry_after_seconds?t('xle_chat.capacity_wait',{seconds:data.retry_after_seconds}):'');
 } catch {if(current())output.textContent=t('xle_chat.capacity_failed');}
 finally {this._xleCapacityBusy=false;button.disabled=false;}
},
_clearXleReplyVoice() {
 this._xleChatVoiceReply=null;
 const button=document.getElementById('xle-chat-prepare-voice');if(button)button.disabled=true;
},
async _prepareXleReplyForVoice() {
 const reply=this._xleChatVoiceReply;
 if(!this.user?.isAdmin || !reply || reply.token!==this.token || reply.owner!==this.user.id || this._xleReplyVoiceBusy)return;
 if(this._xleVoiceBusy || this._xleChannelBusy || this._xleChannelLoading){this._showToast(t('xle_chat.voice_busy'),'info');return;}
 const token=this.token,category=this._xleCategory;
 this._xleReplyVoiceBusy=true;
 const button=document.getElementById('xle-chat-prepare-voice');button.disabled=true;
 const current=()=>this.user?.isAdmin && this.token===token && this.user.id===reply.owner && this._xleChatVoiceReply===reply;
 try {
  if(!this._xleVoiceLoaded)await this._loadXleVoice();
  if(!current() || this._xleCategory!==category)return;
  if(!this._xleVoiceLoaded)throw new Error();
  const select=document.getElementById('xle-channel-character'),input=document.getElementById('xle-channel-text');
  if(!select || !input || ![...select.options].some(option=>option.value===reply.character_id))throw new Error();
  this._selectXleCategory?.('voice');select.value=reply.character_id;select.dispatchEvent(new Event('change',{bubbles:true}));
  await this._loadXleVoiceChannels?.();
  if(!current() || (this._xleCategoriesBound && this._xleCategory!=='voice'))return;
  let text=reply.text.slice(0,230);
  const last=text.charCodeAt(text.length-1);if(last>=0xD800 && last<=0xDBFF)text=text.slice(0,-1);
  input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
  this._showToast(t(text.length<reply.text.length?'xle_chat.voice_prepared_excerpt':'xle_chat.voice_prepared'),'info');
 } catch {if(current())this._showToast(t('xle_chat.voice_prepare_failed'),'error');}
 finally {this._xleReplyVoiceBusy=false;if(this._xleChatVoiceReply===reply)button.disabled=!current();}
},
async _checkXleCharacterReply() {
 if(!this.user?.isAdmin)return;const token=this.token;
 try {
  const response=await fetch('/api/xle/chat/request/status',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();const data=await response.json();if(this.token!==token || !this.user?.isAdmin)return;
  this._xleReplyRequestId=data.active?data.request_id:null;
  document.getElementById('xle-chat-stop').disabled=!data.active || data.stopping;
  document.getElementById('xle-chat-message').textContent=t(data.active?(data.stopping?'xle_chat.stopping_reply':'xle_chat.generating'):'xle_chat.no_active_reply');
 } catch {if(this.token===token)this._showToast?.(t('xle_chat.stop_unconfirmed'),'error');}
},
async _stopXleCharacterReply() {
 if(!this.user?.isAdmin || !this._xleReplyRequestId || this._xleReplyStopping)return;
 const token=this.token,id=this._xleReplyRequestId,button=document.getElementById('xle-chat-stop');this._xleReplyStopping=true;button.disabled=true;
 try {
  const response=await fetch('/api/xle/chat/request/stop',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({request_id:id}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();if(this.token===token && this._xleReplyRequestId===id)document.getElementById('xle-chat-message').textContent=t('xle_chat.stopping_reply');
 } catch {if(this.token===token && this._xleReplyRequestId===id){button.disabled=false;document.getElementById('xle-chat-message').textContent=t('xle_chat.stop_unconfirmed');}}
 finally {this._xleReplyStopping=false;}
},
_clearXleChatNotes() {
 this._xleChatNotesVersion=(this._xleChatNotesVersion || 0)+1;
 const byId=id=>document.getElementById('xle-chat-notes'+id);
 if(byId(''))byId('').checked=false;
 for(const id of ['-message','-preview'])if(byId(id))byId(id).textContent='';
},
async _reviewXleChatNotes() {
 if(!this.user?.isAdmin || this._xleChatNotesBusy)return;
 const byId=id=>document.getElementById('xle-chat-'+id),id=byId('character').value,token=this.token;
 if(!id)return;
 const version=this._xleChatNotesVersion || 0;
 this._xleChatNotesBusy=true;byId('notes-review').disabled=true;byId('notes-preview').textContent='';
 try {
  const response=await fetch('/api/xle/chat/'+encodeURIComponent(id)+'/my-notes',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();const data=await response.json();
  if(this.token!==token || !this.user?.isAdmin || (this._xleChatNotesVersion || 0)!==version || byId('character').value!==id)return;
  byId('notes-preview').textContent=data.excerpt;
  byId('notes-message').textContent=t(data.count?'xle_chat.notes_count':'xle_chat.notes_empty',{count:data.count});
 } catch {if(this.token===token && (this._xleChatNotesVersion || 0)===version)byId('notes-message').textContent=t('xle_chat.notes_failed');}
 finally {this._xleChatNotesBusy=false;byId('notes-review').disabled=false;}
},
_showXleChatTarget() {
  const target = this._xleChatTargets?.find(c => c.id === document.getElementById('xle-chat-character').value);
  document.getElementById('xle-chat-target').textContent = t(target?.available ? 'xle_chat.destination' : 'xle_chat.unavailable',
    target ? { name: target.channel_name } : {});
  document.getElementById('xle-chat-ask').disabled = !this.user?.isAdmin || this._xleChatBusy || !target?.available;
},
async _loadXleChatTargets() {
  if (!this.user?.isAdmin || this._xleChatBusy) return;
  const byId = id => document.getElementById('xle-chat-' + id);
  const token = this.token;
  this._clearXleChatNotes();this._clearXleReplyVoice();
  this._xleChatBusy = true;
  byId('load').disabled = true; byId('ask').disabled = true; byId('character').disabled = true;
  byId('message').textContent = t('xle_chat.loading');
  try {
    const response = await fetch('/api/xle/chat/targets', {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('Unavailable');
    const data = await response.json();
    if (!this.user?.isAdmin || this.token !== token) return;
    const previous = byId('character').value;
    this._xleChatTargets = data.characters;
    byId('character').replaceChildren();
    for (const character of data.characters) {
      const option = document.createElement('option');
      option.value = character.id; option.textContent = character.name;
      option.disabled = !character.available; byId('character').append(option);
    }
    byId('character').value = data.characters.find(c => c.id === previous && c.available)?.id
      || data.characters.find(c => c.available)?.id || '';
    byId('message').textContent = t('xle_chat.ready');
  } catch {
    if (this.user?.isAdmin && this.token === token) {
      this._xleChatTargets = null;
      byId('character').replaceChildren();
      byId('message').textContent = t('xle_chat.load_failed');
    }
  } finally {
    this._xleChatBusy = false;
    byId('load').disabled = false; byId('character').disabled = false;
    this._showXleChatTarget();
  }
},
async _askXleCharacter() {
  if (!this.user?.isAdmin || this._xleChatBusy) return;
  const byId = id => document.getElementById('xle-chat-' + id);
  const target = this._xleChatTargets?.find(c => c.id === byId('character').value && c.available);
  const prompt = byId('prompt').value.trim();
  if (!target || !prompt || prompt.length > 1000) {
    byId('message').textContent = t('xle_chat.prompt_required'); return;
  }
  const token = this.token;
  const includeNotes=!!byId('notes')?.checked;
  const requestId=crypto.randomUUID();this._xleReplyRequestId=requestId;if(byId('stop'))byId('stop').disabled=false;
  if(byId('notes'))byId('notes').disabled=true;
  this._clearXleReplyVoice();
  this._xleChatBusy = true;
  byId('load').disabled = byId('ask').disabled = byId('character').disabled = true;
  byId('reply').textContent = '';
  byId('message').textContent = t('xle_chat.generating');
  try {
    const response = await fetch(`/api/xle/chat/${encodeURIComponent(target.id)}/ask`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, channel_id: target.channel_id, request_id:requestId, ...(includeNotes?{include_my_notes:true}:{}) }),
      cache: 'no-store', signal: AbortSignal.timeout(60000)
    });
    if (response.status === 429 || response.status === 401 || response.status === 403) {
      if(this._xleReplyRequestId===requestId){this._xleReplyRequestId=null;if(byId('stop'))byId('stop').disabled=true;}
      if (this.user?.isAdmin && this.token === token) byId('message').textContent = t(response.status === 429
        ? 'xle.rate_limited' : 'xle.access_denied');
      return;
    }
    const data = await response.json();
    if (!this.user?.isAdmin || this.token !== token) return;
    this._xleReplyRequestId=null;if(byId('stop'))byId('stop').disabled=true;
    if(data.stopped){byId('message').textContent=t('xle_chat.reply_stopped');return;}
    if (!response.ok) {
      if(data.chat_paused){byId('message').textContent=t('xle_chat.pause_request_stopped');return;}
      if(data.memory_error){byId('message').textContent=t('xle_chat.notes_changed');return;}
      const safe = ['authentication', 'model_access', 'quota', 'rate_limit', 'request_parameters', 'provider_unavailable', 'request_rejected'];
      byId('message').textContent = safe.includes(data.provider_error?.code)
        ? t(`xle_chat.error_${data.provider_error.code}`) : t('xle_chat.failed');
      return;
    }
    byId('reply').textContent = data.response;
    if(typeof data.response==='string' && data.response.trim()) {
      this._xleChatVoiceReply={character_id:target.id,text:data.response,token,owner:this.user.id};
      if(byId('prepare-voice'))byId('prepare-voice').disabled=false;
    }
    byId('message').textContent = t('xle_chat.posted', { name: data.channel_name, id: data.message_id });
  } catch {
    if (this.user?.isAdmin && this.token === token) byId('message').textContent = t('xle_chat.uncertain');
  } finally {
    this._xleChatBusy = false;
    this._clearXleChatNotes();if(byId('notes'))byId('notes').disabled=false;
    byId('load').disabled = byId('character').disabled = false;
    this._showXleChatTarget();
  }
}
};
