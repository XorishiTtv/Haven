// Review/deletion only. Never collects messages or invokes a model.
export default {
_bindXleMemory() {
 const byId=id=>document.getElementById('xle-memory-'+id);
 if(!byId('load') || this._xleMemoryBound)return;
 this._xleMemoryBound=true;
 const loadCurrentPage=()=>this._loadXleMemory(this._xleMemoryCurrentPage,this._xleMemoryPageHistory,true);
 byId('load').addEventListener('click',loadCurrentPage);
 byId('older').addEventListener('click',()=>this._loadXleMemory(this._xleMemoryBefore,[...this._xleMemoryPageHistory,this._xleMemoryCurrentPage],true));
 byId('newer')?.addEventListener('click',()=>{
  const history=this._xleMemoryPageHistory;
  if(history.length)return this._loadXleMemory(history.at(-1),history.slice(0,-1),true);
 });
 for(const id of ['character','scope'])byId(id).addEventListener('change',()=>this._clearXleMemory());
 for(const id of ['search','scope-id']) {
  const input=byId(id);
  input?.addEventListener('input',()=>this._clearXleMemory());
  input?.addEventListener('keydown',event=>{
   if(event.key!=='Enter' || event.isComposing)return;
   event.preventDefault();
   if(!event.repeat)return loadCurrentPage();
  });
 }
 byId('clear-filters')?.addEventListener('click',()=>{
  for(const id of ['scope','scope-id','search'])byId(id).value='';
  this._clearXleMemory();
 });
 document.getElementById('close-settings-btn')?.addEventListener('click',()=>this._clearXleMemory());
 const modal=document.getElementById('settings-modal');
 if(modal && typeof MutationObserver!=='undefined')new MutationObserver(()=>{
  if(modal.style.display==='none')this._clearXleMemory();
 }).observe(modal,{attributes:true,attributeFilter:['style']});
},
_setXleMemoryNavigationDisabled(disabled) {
 for(const action of ['load','older','newer']) {
  const button=document.getElementById('xle-memory-'+action);
  if(button)button.disabled=disabled;
 }
},
_clearXleMemory() {
 this._xleMemoryVersion=(this._xleMemoryVersion || 0)+1;
 if(this._xleMemoryRead) {
  this._xleMemoryRead.abort();
  this._xleMemoryRead=null;
  this._xleMemoryBusy=false;
  this._setXleMemoryNavigationDisabled(false);
 }
 this._xleMemoryBefore=null;
 this._xleMemoryPageHistory=[];
 this._xleMemoryCurrentPage=null;
 const newer=document.getElementById('xle-memory-newer');if(newer)newer.hidden=true;
 document.getElementById('xle-memory-results')?.replaceChildren();
 const message=document.getElementById('xle-memory-message');if(message)message.textContent='';
 const older=document.getElementById('xle-memory-older');if(older)older.hidden=true;
},
_setXleMemoryCharacters(characters) {
 const select=document.getElementById('xle-memory-character');if(!select)return;
 const previous=select.value;select.replaceChildren();
 for(const character of characters){const option=document.createElement('option');option.value=character.id;option.textContent=character.name;select.append(option);}
 if(characters.some(c=>c.id===previous))select.value=previous;
 if(select.value!==previous)this._clearXleMemory();
},
async _loadXleMemory(before=null,history=[],keepCurrentPage=false) {
 const byId=id=>document.getElementById('xle-memory-'+id);
 if(!this.user?.isAdmin){this._clearXleMemory();return;}
 if(this._xleMemoryBusy || this._xleMemoryDeleting || !byId('character')?.value)return;
 const id=byId('character').value,scope=byId('scope').value,token=this.token;
 if(!keepCurrentPage)this._clearXleMemory();
 const version=this._xleMemoryVersion;
 const read=new AbortController();
 this._xleMemoryRead=read;
 this._xleMemoryBusy=true;this._setXleMemoryNavigationDisabled(true);
 byId('message').textContent=t('xle_memory.loading');
 try {
  const params=new URLSearchParams();if(scope)params.set('scope',scope);if(before)params.set('before',String(before));
  const search=byId('search')?.value.trim();if(search)params.set('q',search);
  const scopeId=byId('scope-id')?.value.trim();if(scopeId)params.set('scope_id',scopeId);
  const response=await fetch('/api/xle/memories/'+encodeURIComponent(id)+'?'+params,{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.any([read.signal,AbortSignal.timeout(10000)])});
  if(!response.ok)throw new Error(response.status===429?'limited':'failed');
  const data=await response.json();
  if(this.token!==token || !this.user?.isAdmin || version!==this._xleMemoryVersion)return;
  this._clearXleMemory();
  this._renderXleMemory(data,id,token,this._xleMemoryVersion);
  const messageKey=data.memories.length?'xle_memory.count':data.total?'xle_memory.empty_page':'xle_memory.empty';
  byId('message').textContent=t(messageKey,{count:data.total});
  this._xleMemoryBefore=data.next_before;byId('older').hidden=!data.next_before;
  this._xleMemoryCurrentPage=before;
  this._xleMemoryPageHistory=history;
  if(byId('newer'))byId('newer').hidden=!history.length;
 } catch(err){if(this.token===token && this.user?.isAdmin && version===this._xleMemoryVersion)byId('message').textContent=t(err.message==='limited'?'xle_memory.limited':'xle_memory.failed');}
 finally {
  if(this._xleMemoryRead===read) {
   this._xleMemoryRead=null;
   this._xleMemoryBusy=false;
   this._setXleMemoryNavigationDisabled(false);
  }
 }
},
_renderXleMemory(data,id,token,version) {
 const target=document.getElementById('xle-memory-results');target.replaceChildren();
 for(const memory of data.memories) {
  const card=document.createElement('article');card.className='xle-character';
  const label=document.createElement('p');label.textContent=t(`xle_memory.${memory.scope}`)+' · '+memory.scope_id+' · '+memory.created_at;
  if(memory.scope==='member') {
   const expiry=memory.expires_at ? new Date(memory.expires_at) : null;
   label.textContent+=' · '+(expiry && Number.isFinite(expiry.getTime())
    ? t('xle_memory.expires',{date:expiry.toLocaleString()})
    : t('xle_memory.no_expiry'));
  }
  const content=document.createElement('p');content.className='xle-memory-content';content.textContent=memory.content;
  const remove=document.createElement('button');remove.type='button';remove.className='btn-sm danger';remove.textContent=t('xle_memory.delete');
  const confirmation=document.createElement('div');confirmation.hidden=true;
  const warning=document.createElement('p');warning.textContent=t('xle_memory.confirm');
  const yes=document.createElement('button');yes.type='button';yes.textContent=t('xle_memory.confirm_delete');
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent=t('xle_memory.cancel');
  const result=document.createElement('p');result.setAttribute('role','status');
  confirmation.append(warning,yes,cancel);
  remove.addEventListener('click',()=>{confirmation.hidden=false;remove.hidden=true;yes.focus();});
  cancel.addEventListener('click',()=>{confirmation.hidden=true;remove.hidden=false;remove.focus();});
  yes.addEventListener('click',async()=>{
   if(this._xleMemoryBusy || this._xleMemoryDeleting || !this.user?.isAdmin || this.token!==token || version!==this._xleMemoryVersion)return;
   this._xleMemoryDeleting=true;
   this._setXleMemoryNavigationDisabled(true);
   yes.disabled=true;cancel.disabled=true;
   result.textContent=t('xle_memory.deleting');
   let deleted=false;
   try {
    const response=await fetch('/api/xle/memories/'+encodeURIComponent(id)+'/'+encodeURIComponent(memory.id),{method:'DELETE',headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
    if(!response.ok && (response.status!==404 || (await response.json()).code!=='memory_missing'))throw new Error();
    deleted=true;
   } catch {if(version===this._xleMemoryVersion)result.textContent=t('xle_memory.delete_failed');}
   finally {
    this._xleMemoryDeleting=false;
    this._setXleMemoryNavigationDisabled(false);
    yes.disabled=false;cancel.disabled=false;
   }
   if(deleted && version===this._xleMemoryVersion && this.token===token && this.user?.isAdmin) {
    card.remove();
    await this._loadXleMemory(this._xleMemoryCurrentPage,this._xleMemoryPageHistory,true);
   }
  });
  const filter=document.createElement('button');
  filter.type='button';filter.className='btn-sm';filter.textContent=t('xle_memory.filter_scope');
  filter.addEventListener('click',()=>{
   if(!this.user?.isAdmin || this.token!==token || version!==this._xleMemoryVersion || this._xleMemoryBusy || this._xleMemoryDeleting)return;
   document.getElementById('xle-memory-scope').value=memory.scope;
   document.getElementById('xle-memory-scope-id').value=memory.scope_id;
   return this._loadXleMemory();
  });
  card.append(label,content,remove,confirmation,result,filter);target.append(card);
 }
}
};
