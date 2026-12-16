export default {
_bindXleProfiles() {
 if(this._xleProfilesBound) return;
 this._xleProfilesBound=true;
 document.querySelector('.settings-nav-item[data-target="section-xle"]')?.addEventListener('click',()=>{if(!this._xleCategoriesBound)this._loadXleProfiles();});
 document.getElementById('xle-profiles-refresh')?.addEventListener('click',()=>this._loadXleProfiles());
},
_applyXleProfileUpdate(data) {
 const profile=data?.profile;
 if(!profile?.isXleBot || !Number.isSafeInteger(profile.id) || profile.id>=0)return;
 const replace=members=>Array.isArray(members)?members.map(member=>member.id===profile.id?{...member,...profile}:member):members;
 if(this._onlineByChannel?.has(data.channelCode)) this._onlineByChannel.set(data.channelCode,replace(this._onlineByChannel.get(data.channelCode)));
 if(this.currentChannel!==data.channelCode)return;
 this.channelMembers=replace(this.channelMembers);
 if(this._lastOnlineUsers) this._renderOnlineUsers(replace(this._lastOnlineUsers));
 if(this._lastRenderedMessages) this._lastRenderedMessages=this._lastRenderedMessages.map(message=>message.isXleBot && message.user_id===profile.id
   ? {...message,username:profile.username,avatar:profile.avatar,avatar_shape:profile.avatarShape,xleProfile:profile}:message);
 this._refreshXleMessagePresentation(profile);
 if(this._openProfileUserId===profile.id) this._showProfilePopup({...profile,username:profile.loginName,badges:[]});
},
_refreshXleMessagePresentation(profile) {
 const container=document.getElementById('messages');
 if(!container)return;
 // Update presentation in place: keep newly arrived messages, selection and read state.
 container.querySelectorAll(`[data-user-id="${profile.id}"]`).forEach(row=>{
  const author=row.querySelector('.message-author');
  if(author && (localStorage.getItem('haven-role-display') || 'colored-name')==='colored-name') this._applyRoleName(author,profile.role,author.textContent,profile.role.color);
  row.querySelectorAll('.msg-role-badge').forEach(badge=>{
   badge.style.color=this._safeColor(profile.role.color);badge.title=profile.role.name;
   badge.innerHTML=this._roleNameHtml(profile.role,profile.role.name);
  });
  const avatars=[...row.querySelectorAll('.message-avatar')];
  const current=avatars.find(el=>el.tagName==='IMG') || avatars[0];
  if(!current || !profile.avatar)return;
  const replacement=document.createElement('img');replacement.className='message-avatar message-avatar-img avatar-'+profile.avatarShape;
  replacement.src=profile.avatar;replacement.alt=profile.username;replacement.loading='lazy';
  current.replaceWith(replacement);avatars.filter(el=>el!==current).forEach(el=>el.remove());
 });
},
_renderXlePictureEditor(form,character,token) {
 const box=document.createElement('fieldset');
 const legend=document.createElement('legend');legend.textContent=t('xle_profiles.picture');box.append(legend);
 const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
 canvas.style.cssText='width:160px;height:160px;display:block;background:var(--bg-tertiary);border:1px solid var(--border)';
 box.append(canvas);
 const controls={};
 for(const [key,min,max,value] of [['zoom',100,400,100],['horizontal',-100,100,0],['vertical',-100,100,0]]) {
  const label=document.createElement('label');label.textContent=t(`xle_profiles.${key}`);
  const input=document.createElement('input');input.type='range';input.min=min;input.max=max;input.value=value;
  label.append(input);box.append(label);controls[key]=input;
 }
 const file=document.createElement('input');file.type='file';file.accept='image/jpeg,image/png,image/webp,image/gif';
 const fileLabel=document.createElement('label');fileLabel.textContent=t('xle_profiles.choose_picture');fileLabel.append(file);box.append(fileLabel);
 const save=document.createElement('button');save.type='button';save.textContent=t('xle_profiles.save_picture');save.disabled=true;box.append(save);
 const message=document.createElement('p');message.setAttribute('role','status');box.append(message);
 let image=null,original=null,animated=false,dirty=false,version=0;
 const draw=()=>{
  const ctx=canvas.getContext('2d');ctx.clearRect(0,0,256,256);
  if(!image) return;
  const scale=Math.max(256/image.naturalWidth,256/image.naturalHeight)*Number(controls.zoom.value)/100;
  const w=image.naturalWidth*scale,h=image.naturalHeight*scale;
  const x=(256-w)/2+Number(controls.horizontal.value)/100*(w-256)/2;
  const y=(256-h)/2+Number(controls.vertical.value)/100*(h-256)/2;
  ctx.drawImage(image,x,y,w,h);
 };
 const load=async(source,picked)=>{
  const current=++version;save.disabled=true;
  try {
   const bytes=picked || await (await fetch(source,{signal:AbortSignal.timeout(10000)})).blob();
   const isAnimated=this._isAnimatedImageBytes(await bytes.arrayBuffer());
   const url=URL.createObjectURL(bytes),img=new Image();
   try { await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url;}); } finally {URL.revokeObjectURL(url);}
   if(current!==version) return;
   image=img;original=bytes;animated=isAnimated;dirty=!!picked;
   controls.zoom.value=100;controls.horizontal.value=controls.vertical.value=0;
   Object.values(controls).forEach(input=>input.disabled=animated);
   message.textContent=animated?t('modals.edit_profile.avatar_edit_animated'):'';
   draw();save.disabled=!dirty;
  } catch {message.textContent=t('xle_profiles.picture_error');}
 };
 Object.values(controls).forEach(input=>input.addEventListener('input',()=>{dirty=true;draw();save.disabled=!image;}));
 file.addEventListener('change',()=>{
  const selected=file.files?.[0];if(!selected)return;
  if(selected.size>this._avatarMaxMb()*1024*1024){message.textContent=t('toasts.image_too_large',{max:this._avatarMaxMb()});return;}
  load(null,selected);
 });
 if(character.avatar?.startsWith('/uploads/')) load(character.avatar,null);
 save.addEventListener('click',async()=>{
  if(!image || !character.webhook_id || this.token!==token || !this.user?.isAdmin)return;
  save.disabled=true;
  try {
   const blob=animated?original:await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
   if(!blob)throw new Error();
   if(blob.size>this._avatarMaxMb()*1024*1024)throw new Error();
   const data=new FormData();data.append('webhookId',String(character.webhook_id));data.append('avatar',blob,animated?(file.files?.[0]?.name || 'avatar.gif'):'avatar.png');
   const response=await fetch('/api/upload-webhook-avatar',{method:'POST',headers:{Authorization:`Bearer ${token}`},body:data,signal:AbortSignal.timeout(30000)});
   if(!response.ok)throw new Error();
   dirty=false;message.textContent=t('xle_profiles.picture_saved');
  } catch {message.textContent=t('xle_profiles.picture_error');} finally {save.disabled=!dirty;}
 });
 form.append(box);
},
async _loadXleProfiles() {
 const target=document.getElementById('xle-profiles');
 if(!target || !this.user?.isAdmin) return;
 const token=this.token;
 target.replaceChildren();
 try {
  const response=await fetch('/api/xle/profiles',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok) throw new Error();
  const data=await response.json();
  if(this.token!==token || !this.user?.isAdmin) return;
  const heading=document.createElement('h5');heading.textContent=t('xle_profiles.title');target.append(heading);
  for(const character of data.characters) {
   const form=document.createElement('form');form.className='xle-character';
   const name=document.createElement('h6');name.textContent=character.name;form.append(name);
   if(!character.webhook_id){const pending=document.createElement('p');pending.textContent=t('xle_profiles.not_provisioned');form.append(pending);target.append(form);continue;}
   const fields={};
   this._renderXlePictureEditor(form,character,token);
   for(const key of ['color','status','status_text','bio','avatar_shape']) {
    const label=document.createElement('label');label.textContent=t(`xle_profiles.${key}`);
    const input=document.createElement(key==='bio'?'textarea':(key==='status' || key==='avatar_shape')?'select':'input');
    if(key==='color') input.type='color';
    if(key==='status' || key==='avatar_shape') for(const value of (key==='status'?['online','away','dnd','offline']:['circle','rounded','squircle','hex','diamond','square'])) {
     const option=document.createElement('option');option.value=value;option.textContent=t(`xle_profiles.${value}`);input.append(option);
    }
    if(key==='bio' || key==='status_text') input.maxLength=key==='bio'?1000:128;
    input.value=character[key];label.append(input);form.append(label);fields[key]=input;
    if(key==='avatar_shape') { const preview=form.querySelector('canvas'); preview.className='avatar-'+input.value; input.addEventListener('change',()=>preview.className='avatar-'+input.value); }
   }
   const button=document.createElement('button');button.type='submit';button.textContent=t('xle_profiles.save');
   const result=document.createElement('p');result.setAttribute('role','status');form.append(button,result);
   form.addEventListener('submit',async e=>{
    e.preventDefault();button.disabled=true;result.textContent='';
    try {
     const saved=await fetch('/api/xle/profiles/'+encodeURIComponent(character.id),{method:'PUT',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.value]))),signal:AbortSignal.timeout(10000)});
     if(!saved.ok) throw new Error();
     result.textContent=t('xle_profiles.saved');
     if(this.currentChannel) this.socket?.emit('get-channel-members',{code:this.currentChannel.code || this.currentChannel});
    } catch {result.textContent=t('xle_profiles.error');} finally {button.disabled=false;}
   });target.append(form);
  }
 } catch { if(this.token===token) target.textContent=t('xle_profiles.error'); }
}
};
