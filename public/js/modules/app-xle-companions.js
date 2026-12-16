export default {
_bindXleCompanions() {
 const load=document.getElementById('xle-companions-load');if(!load || this._xleCompanionsBound)return;
 this._xleCompanionsBound=true;load.addEventListener('click',()=>this._loadXleCompanions());
},
async _loadXleCompanions() {
 if(!this.user?.isAdmin || this._xleCompanionsBusy || this._xleCompanionOperations || this._xleCompanionCreating)return;
 const token=this.token,target=document.getElementById('xle-companions-results'),message=document.getElementById('xle-companions-message'),load=document.getElementById('xle-companions-load');
 const previousCards=this._xleCompanionDrafts?.token===token?this._xleCompanionDrafts.cards:new Map();
 this._xleCompanionsBusy=true;load.disabled=true;
 const request=async(path,options={})=>{
  if(this.token!==token || !this.user?.isAdmin)throw new Error();
  const response=await fetch('/api/xle/'+path,{...options,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok) {
   const body=await response.json().catch(()=>null);
   throw Object.assign(new Error(),{status:response.status,code:body?.code});
  }
  return await response.json();
 };
 const button=(text,fn)=>{const element=document.createElement('button');element.type='button';element.textContent=t(text);element.addEventListener('click',fn);return element;};
 try {
  const data=await request('companions');if(this.token!==token || !this.user?.isAdmin)return;
  const cards=new Map();
  this._xleCompanionDrafts={token,cards};
  target.replaceChildren();
  for(const character of data.characters) {
   const card=document.createElement('article');card.className='xle-character';const name=document.createElement('h6');name.textContent=character.name+(character.companion_for?' · '+character.companion_for:'');card.append(name);
   const result=document.createElement('p');result.setAttribute('role','status');
   if(!character.provisioned) {
    const label=document.createElement('label');label.textContent=t('xle_companions.channel');const select=document.createElement('select');for(const channel of data.channels){const option=document.createElement('option');option.value=channel.id;option.textContent=channel.name;select.append(option);}label.append(select);card.append(label);
    const create=button('xle_companions.create',async()=>{
     if(create.disabled || this._xleCompanionOperations || this._xleCompanionCreating || this._xleCompanionsBusy)return;
     this._xleCompanionCreating=true;
     create.disabled=select.disabled=load.disabled=true;
     try {
      await request('characters/'+encodeURIComponent(character.id)+'/provision',{method:'POST',body:JSON.stringify({channel_id:Number(select.value)})});
     } catch {
      result.textContent=t('xle_companions.create_unconfirmed');
      return;
     } finally {
      this._xleCompanionCreating=false;
      load.disabled=false;
     }
     if(this.token===token && this.user?.isAdmin) {
      result.textContent=t('xle_companions.created');
      await this._loadXleCompanions();
     }
    });create.disabled=!data.channels.length;card.append(create);
   } else {
    const current=document.createElement('p');
    const savedReplies=document.createElement('p');
    savedReplies.className='settings-hint';
    const renderSavedAssignment=()=>{
     current.textContent=character.username?t('xle_companions.assigned',{name:character.username}):t('xle_companions.unassigned');
     savedReplies.hidden=!character.user_id;
     savedReplies.textContent=t(character.allow_members?'xle_companions.replies_enabled':'xle_companions.replies_disabled');
    };
    renderSavedAssignment();
    card.append(current);
    const assignmentNotice=document.createElement('p');
    assignmentNotice.className='settings-hint';
    const renderAssignmentNotice=()=>{
     const muted=character.assignment_state==='muted';
     assignmentNotice.textContent=t(muted?'xle.companion_muted':'xle.companion_unavailable');
     if(muted && character.mute_expires_at) {
      const expiry=new Date(character.mute_expires_at);
      if(Number.isFinite(expiry.getTime()))assignmentNotice.textContent+=' '+t('xle_companions.mute_ends',{date:expiry.toLocaleString()});
     }
     assignmentNotice.hidden=!muted && !character.assignment_needs_attention;
    };
    renderAssignmentNotice();
    const label=document.createElement('label');label.textContent=t('xle_companions.search');const search=document.createElement('input');search.type='search';search.maxLength=64;label.append(search);card.append(label);
    const select=document.createElement('select');const none=document.createElement('option');none.value='';none.textContent=t('xle_companions.none');select.append(none);
    if(character.user_id){const existing=document.createElement('option');existing.value=character.user_id;existing.textContent=character.username;select.append(existing);select.value=String(character.user_id);}
    const findMembers=async()=>{
     if(find.disabled || this._xleCompanionCreating || this._xleCompanionsBusy)return;
     const query=search.value.trim();
     if(query.length<2 || query.length>64) {
      result.textContent=t('xle_companions.search_length');
      return;
     }
     setAssignmentBusy(true);
     try {const found=await request('companions/members?q='+encodeURIComponent(query)+'&character_id='+encodeURIComponent(character.id));if(this.token!==token)return;
      if(search.value.trim()!==query) {
       result.textContent=t('xle_companions.search_changed');
       return;
      }
      const previous=select.value;select.replaceChildren();select.append(none);if(character.user_id && !found.members.some(member=>member.id===character.user_id)){const existing=document.createElement('option');existing.value=character.user_id;existing.textContent=character.username;select.append(existing);}for(const member of found.members){const option=document.createElement('option');option.value=member.id;option.textContent=member.name+' (@'+member.username+', #'+member.id+')';select.append(option);}
      if(previous && [...select.options].some(option=>String(option.value)===previous))select.value=previous;
      updateReplyControl();
      result.textContent=t(found.members.length?'xle_companions.choose':'xle_companions.no_members');
     } catch {result.textContent=t('xle_companions.failed');}finally {setAssignmentBusy(false);}
    };
    const find=button('xle_companions.find',findMembers);
    search.addEventListener('keydown',event=>{
     if(event.key!=='Enter' || event.isComposing)return;
     event.preventDefault();
     if(!event.repeat)return findMembers();
    });
    card.append(find,select);
    const allowLabel=document.createElement('label'),allow=document.createElement('input');allow.type='checkbox';allow.checked=character.allow_members;const allowText=document.createElement('span');allowText.textContent=t('xle_companions.allow');allowLabel.append(allow,allowText);card.append(allowLabel);
    const draftNotice=document.createElement('p');
    draftNotice.className='settings-hint';
    draftNotice.textContent=t('xle_companions.unsaved');
    const discard=button('xle_companions.discard',()=>{
     if(select.disabled || this._xleCompanionsBusy || this._xleCompanionCreating)return;
     select.value=String(character.user_id ?? '');
     allow.checked=character.allow_members;
     updateReplyControl();
     result.textContent='';
     select.focus();
    });
    draftNotice.append(' ',discard);
    const updateReplyControl=()=>{
     allow.disabled=select.disabled || !select.value;
     discard.disabled=select.disabled;
     if(!select.value)allow.checked=false;
     draftNotice.hidden=select.value===String(character.user_id ?? '') && !!allow.checked===!!character.allow_members;
     save.disabled=select.disabled || draftNotice.hidden;
    };
    select.addEventListener('change',updateReplyControl);
    allow.addEventListener('change',updateReplyControl);
    let saveUnconfirmed=false;
    const save=button('xle_companions.save',async()=>{
     if(save.disabled || this._xleCompanionCreating || this._xleCompanionsBusy)return;
     setAssignmentBusy(true);
     try {
      const saved=await request('companions/'+encodeURIComponent(character.id),{method:'PUT',body:JSON.stringify({user_id:select.value?Number(select.value):null,allow_chat:!!select.value && allow.checked})});
      if(this.token!==token || !this.user?.isAdmin)return;
      character.user_id=saved.user_id;
      character.username=saved.username;
      character.allow_members=saved.allow_chat;
      renderSavedAssignment();
      character.assignment_needs_attention=false;
      character.assignment_state=saved.assignment_state;
      character.mute_expires_at=saved.mute_expires_at;
      renderAssignmentNotice();
      result.textContent=t('xle_companions.saved');
     }
     catch(error) {
      saveUnconfirmed=!error.status || error.status>=500;
      const messageKey=saveUnconfirmed?'xle_companions.save_unconfirmed'
       :error.code==='companion_channel_access'?'xle_companions.account_channel_access':'xle_companions.failed';
      result.textContent=t(messageKey);
     } finally {setAssignmentBusy(false);}
    });card.append(save);
    const setAssignmentBusy=busy=>{
     this._xleCompanionOperations=(this._xleCompanionOperations || 0)+(busy?1:-1);
     load.disabled=this._xleCompanionOperations>0;
     find.disabled=select.disabled=busy || saveUnconfirmed;
     updateReplyControl();
    };
    const draft=previousCards.get(character.id)?.();
    if(draft && draft.savedAccount===character.user_id && draft.savedReplies===character.allow_members) {
     search.value=draft.search;
     if(draft.account && ![...select.options].some(option=>String(option.value)===draft.account)) {
      const option=document.createElement('option');
      option.value=draft.account;
      option.textContent=draft.accountLabel;
      select.append(option);
     }
     select.value=draft.account;
     allow.checked=draft.replies;
    }
    updateReplyControl();
    cards.set(character.id,()=>{
     if(saveUnconfirmed)return null;
     const selected=[...select.options].find(option=>String(option.value)===select.value);
     return {savedAccount:character.user_id,savedReplies:character.allow_members,search:search.value,
      account:select.value,accountLabel:selected?.textContent || select.value,replies:allow.checked};
    });
    card.append(assignmentNotice);
    const channel=document.createElement('p');
    channel.className='settings-hint';
    channel.textContent=character.channel_name
     ? t('xle_companions.assigned_channel',{name:character.channel_name})
     : t('xle_companions.channel_unavailable');
    card.append(channel);
    card.append(savedReplies);
    card.append(draftNotice);
   }
   card.append(result);target.append(card);
  }message.textContent='';
 } catch {if(this.token===token)message.textContent=t('xle_companions.failed');}
 finally {this._xleCompanionsBusy=false;load.disabled=false;}
}
};
