// Self-service member scope only; identity is enforced by the server.
export default {
_bindXleMemberMemory() {
 const byId=id=>document.getElementById('xle-member-memory-'+id);
 if(!byId('load') || this._xleMemberMemoryBound)return;
 this._xleMemberMemoryBound=true;
 byId('note-load')?.addEventListener('click',()=>this._loadXleNoteCharacters());
 byId('note-save')?.addEventListener('click',()=>this._saveXleMemberNote());
 byId('policy-load')?.addEventListener('click',()=>this._loadXleMemoryPolicy());
 byId('policy-save')?.addEventListener('click',()=>this._saveXleMemoryPolicy());
 byId('load').addEventListener('click',()=>this._loadXleMemberMemory());
 byId('older').addEventListener('click',()=>this._loadXleMemberMemory(this._xleMemberMemoryBefore));
 byId('character').addEventListener('change',()=>this._clearXleMemberMemory());
 document.getElementById('close-settings-btn')?.addEventListener('click',()=>{this._clearXleMemberMemory();this._clearXleMemoryPolicy();this._clearXleMemberNote();});
 const modal=document.getElementById('settings-modal');
 if(modal && typeof MutationObserver!=='undefined')new MutationObserver(()=>{
  if(modal.style.display==='none'){this._clearXleMemberMemory();this._clearXleMemoryPolicy();this._clearXleMemberNote();}
 }).observe(modal,{attributes:true,attributeFilter:['style']});
},
_clearXleMemberNote() {
 this._xleNoteVersion=(this._xleNoteVersion || 0)+1;this._xleNoteAccount=null;
 const byId=id=>document.getElementById('xle-member-memory-note-'+id);
 if(byId('text'))byId('text').value='';if(byId('character')){byId('character').replaceChildren();byId('character').disabled=true;}
 if(byId('save'))byId('save').disabled=true;if(byId('message'))byId('message').textContent='';
},
async _loadXleNoteCharacters() {
 if(!this.user || this.user.isGuest || this._xleNoteBusy)return;
 const byId=id=>document.getElementById('xle-member-memory-note-'+id),token=this.token,account=this.user.id;
 this._xleNoteVersion=(this._xleNoteVersion || 0)+1;const version=this._xleNoteVersion;
 this._xleNoteAccount=null;this._xleNoteBusy=true;byId('load').disabled=byId('save').disabled=byId('character').disabled=true;
 try {
  const response=await fetch('/api/xle/member-memories/characters',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();const data=await response.json();
  if(this.token!==token || this.user?.id!==account || version!==this._xleNoteVersion)return;
  byId('character').replaceChildren();for(const character of data.characters){const option=document.createElement('option');option.value=character.id;option.textContent=character.name;byId('character').append(option);}
  this._xleNoteAccount=data.characters.length?{token,account}:null;
  byId('message').textContent=t(data.characters.length?'xle_member_memory.note_ready':'xle_member_memory.note_empty');
 } catch {if(this.token===token && version===this._xleNoteVersion)byId('message').textContent=t('xle_member_memory.note_failed');}
 finally {this._xleNoteBusy=false;byId('load').disabled=false;byId('save').disabled=byId('character').disabled=!this._xleNoteAccount;}
},
async _saveXleMemberNote() {
 if(this._xleNoteBusy || !this.user || this.user.isGuest || this._xleNoteAccount?.token!==this.token || this._xleNoteAccount?.account!==this.user.id)return;
 const byId=id=>document.getElementById('xle-member-memory-note-'+id),token=this.token,account=this.user.id,version=this._xleNoteVersion;
 const content=byId('text').value.trim(),character=byId('character').value;
 if(!character || !content || content.length>2000){byId('message').textContent=t('xle_member_memory.note_invalid');return;}
 this._xleNoteBusy=true;for(const id of ['load','save','character','text'])byId(id).disabled=true;
 try {
  const response=await fetch('/api/xle/member-memories',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({character_id:character,content}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error(String(response.status));
  if(this.token!==token || this.user?.id!==account || version!==this._xleNoteVersion)return;
  byId('text').value='';byId('message').textContent=t('xle_member_memory.note_saved');
  document.getElementById('xle-member-memory-character').value='';
  await this._loadXleMemberMemory();
 } catch(err) {if(this.token===token && version===this._xleNoteVersion)byId('message').textContent=t(err.message==='403'?'xle_member_memory.note_permission':err.message==='409'?'xle_member_memory.note_full':'xle_member_memory.note_uncertain');}
 finally {this._xleNoteBusy=false;byId('load').disabled=byId('text').disabled=false;byId('save').disabled=byId('character').disabled=!this._xleNoteAccount;}
},
_clearXleMemoryPolicy() {
 this._xleMemoryPolicyVersion=(this._xleMemoryPolicyVersion || 0)+1;
 this._xleMemoryPolicyLoaded=false;this._xleMemoryPolicyAccount=null;
 for(const id of ['policy-save','allowed','retention']){const input=document.getElementById('xle-member-memory-'+id);if(input)input.disabled=true;}
 const allowed=document.getElementById('xle-member-memory-allowed');if(allowed)allowed.checked=false;
 const message=document.getElementById('xle-member-memory-policy-message');if(message)message.textContent='';
},
async _loadXleMemoryPolicy() {
 if(!this.user || this.user.isGuest || this._xleMemoryPolicyBusy)return;
 const byId=id=>document.getElementById('xle-member-memory-'+id),token=this.token,account=this.user.id;
 this._clearXleMemoryPolicy();const version=this._xleMemoryPolicyVersion;
 this._xleMemoryPolicyBusy=true;this._xleMemoryPolicyLoaded=false;
 for(const id of ['policy-load','policy-save','allowed','retention'])byId(id).disabled=true;
 try {
  const response=await fetch('/api/xle/member-memories/preferences',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();const data=await response.json();
  if(this.token!==token || this.user?.id!==account || version!==this._xleMemoryPolicyVersion)return;
  this._xleMemoryPolicyAccount={account,token};
  byId('allowed').checked=data.enabled;byId('retention').value=String(data.retention_days);
  this._xleMemoryPolicyLoaded=true;byId('policy-message').textContent=t('xle_member_memory.policy_loaded');
 } catch {if(this.token===token && version===this._xleMemoryPolicyVersion)byId('policy-message').textContent=t('xle_member_memory.policy_failed');}
 finally {this._xleMemoryPolicyBusy=false;byId('policy-load').disabled=false;for(const id of ['policy-save','allowed','retention'])byId(id).disabled=!this._xleMemoryPolicyLoaded;}
},
async _saveXleMemoryPolicy() {
 if(!this.user || this.user.isGuest || !this._xleMemoryPolicyLoaded || this._xleMemoryPolicyBusy || this._xleMemoryPolicyAccount?.account!==this.user.id || this._xleMemoryPolicyAccount?.token!==this.token)return;
 const byId=id=>document.getElementById('xle-member-memory-'+id),token=this.token,account=this.user.id;
 const version=this._xleMemoryPolicyVersion;
 this._xleMemoryPolicyBusy=true;for(const id of ['policy-load','policy-save','allowed','retention'])byId(id).disabled=true;
 try {
  const response=await fetch('/api/xle/member-memories/preferences',{method:'PUT',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({enabled:byId('allowed').checked,retention_days:Number(byId('retention').value)}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();
  if(this.token===token && this.user?.id===account && version===this._xleMemoryPolicyVersion)byId('policy-message').textContent=t('xle_member_memory.policy_saved');
 } catch {if(this.token===token && version===this._xleMemoryPolicyVersion)byId('policy-message').textContent=t('xle_member_memory.policy_failed');}
 finally {this._xleMemoryPolicyBusy=false;byId('policy-load').disabled=false;for(const id of ['policy-save','allowed','retention'])byId(id).disabled=!this._xleMemoryPolicyLoaded;}
},
_clearXleMemberMemory() {
 this._xleMemberMemoryVersion=(this._xleMemberMemoryVersion || 0)+1;
 this._xleMemberMemoryBefore=null;
 document.getElementById('xle-member-memory-results')?.replaceChildren();
 const message=document.getElementById('xle-member-memory-message');if(message)message.textContent='';
 const older=document.getElementById('xle-member-memory-older');if(older)older.hidden=true;
},
async _loadXleMemberMemory(before=null) {
 const byId=id=>document.getElementById('xle-member-memory-'+id);
 if(!this.user || this.user.isGuest){this._clearXleMemberMemory();byId('message').textContent=t('xle_member_memory.account_required');return;}
 if(this._xleMemberMemoryBusy)return;
 const token=this.token,account=this.user.id,character=byId('character').value;
 this._clearXleMemberMemory();const version=this._xleMemberMemoryVersion;
 this._xleMemberMemoryBusy=true;byId('load').disabled=true;byId('message').textContent=t('xle_member_memory.loading');
 try {
  const params=new URLSearchParams();if(character)params.set('character',character);if(before)params.set('before',String(before));
  const response=await fetch('/api/xle/member-memories?'+params,{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();
  const data=await response.json();if(this.token!==token || this.user?.id!==account || version!==this._xleMemberMemoryVersion)return;
  const select=byId('character');select.replaceChildren();
  for(const id of ['',...data.characters]){const option=document.createElement('option');option.value=id;option.textContent=id || t('xle_member_memory.all');select.append(option);}
  if(data.characters.includes(character))select.value=character;else select.value='';
  this._renderXleMemberMemory(data,token,account,version);
  byId('message').textContent=t(data.total?'xle_member_memory.count':'xle_member_memory.empty',{count:data.total});
  this._xleMemberMemoryBefore=data.next_before;byId('older').hidden=!data.next_before;
 } catch {if(version===this._xleMemberMemoryVersion && this.token===token)byId('message').textContent=t('xle_member_memory.failed');}
 finally {this._xleMemberMemoryBusy=false;byId('load').disabled=false;}
},
_renderXleMemberMemory(data,token,account,version) {
 const target=document.getElementById('xle-member-memory-results');target.replaceChildren();
 for(const memory of data.memories) {
  const card=document.createElement('article');card.className='xle-character';
  const heading=document.createElement('p');heading.textContent=memory.character_id+' · '+memory.created_at;
  const text=document.createElement('p');text.className='xle-memory-content';text.textContent=memory.content;
  const remove=document.createElement('button');remove.type='button';remove.textContent=t('xle_member_memory.delete');
  const confirmation=document.createElement('div');confirmation.hidden=true;
  const warning=document.createElement('p');warning.textContent=t('xle_member_memory.confirm');
  const yes=document.createElement('button');yes.type='button';yes.textContent=t('xle_member_memory.confirm_delete');
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent=t('xle_member_memory.cancel');
  const result=document.createElement('p');result.setAttribute('role','status');confirmation.append(warning,yes,cancel);
  remove.addEventListener('click',()=>{confirmation.hidden=false;remove.hidden=true;yes.focus();});
  cancel.addEventListener('click',()=>{confirmation.hidden=true;remove.hidden=false;remove.focus();});
  yes.addEventListener('click',async()=>{
   if(this.token!==token || this.user?.id!==account || version!==this._xleMemberMemoryVersion)return;
   yes.disabled=true;cancel.disabled=true;
   try {
    const response=await fetch('/api/xle/member-memories/'+encodeURIComponent(memory.id),{method:'DELETE',headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new Error();
    if(this.token===token && this.user?.id===account && version===this._xleMemberMemoryVersion)await this._loadXleMemberMemory();
   } catch {if(version===this._xleMemberMemoryVersion && this.token===token)result.textContent=t('xle_member_memory.delete_failed');}
   finally {yes.disabled=false;cancel.disabled=false;}
  });
  card.append(heading,text,remove,confirmation,result);target.append(card);
 }
}
};
