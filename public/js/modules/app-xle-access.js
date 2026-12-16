export default {
_bindXleAccess() {
 const button=document.getElementById('xle-access-load');if(!button || this._xleAccessBound)return;
 this._xleAccessBound=true;button.addEventListener('click',()=>this._loadXleAccess());
},
async _loadXleAccess() {
 if(!this.user?.isAdmin || this._xleAccessBusy)return;
 const button=document.getElementById('xle-access-load'),target=document.getElementById('xle-access-results'),message=document.getElementById('xle-access-message'),token=this.token;
 this._xleAccessBusy=true;button.disabled=true;target.replaceChildren();
 try {
  const response=await fetch('/api/xle/chat/access',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();const data=await response.json();
  if(this.token!==token || !this.user?.isAdmin)return;
  for(const character of data.characters) {
   const form=document.createElement('form');form.className='xle-character';const name=document.createElement('h6');name.textContent=character.name;
   const label=document.createElement('label'),allowed=document.createElement('input');allowed.type='checkbox';allowed.checked=character.allow_members;allowed.disabled=!character.provisioned;
   const text=document.createElement('span');text.textContent=t(character.owner_required?'xle_access.allow_companion':'xle_access.allow');label.append(allowed,text);
   const limitLabel=document.createElement('label');limitLabel.textContent=t('xle_access.limit');const limit=document.createElement('input');limit.type='number';limit.min=1;limit.max=6;limit.value=character.member_limit;limit.disabled=!character.provisioned;limitLabel.append(limit);
   const save=document.createElement('button');save.type='submit';save.textContent=t('xle_access.save');save.disabled=!character.provisioned;
   const result=document.createElement('p');result.setAttribute('role','status');form.append(name,label,limitLabel,save,result);
   form.addEventListener('submit',async e=>{
    e.preventDefault();if(!this.user?.isAdmin || this.token!==token || save.disabled)return;
    save.disabled=allowed.disabled=limit.disabled=true;
    try {
     const response=await fetch('/api/xle/chat/access/'+encodeURIComponent(character.id),{method:'PUT',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({allow_members:allowed.checked,member_limit:Number(limit.value)}),signal:AbortSignal.timeout(10000)});
     if(!response.ok)throw new Error();if(this.token===token && this.user?.isAdmin)result.textContent=t('xle_access.saved');
    } catch {if(this.token===token)result.textContent=t('xle_access.failed');}
    finally {save.disabled=allowed.disabled=limit.disabled=false;}
   });target.append(form);
  }message.textContent='';
 } catch {if(this.token===token)message.textContent=t('xle_access.failed');}
 finally {this._xleAccessBusy=false;button.disabled=false;}
}
};
