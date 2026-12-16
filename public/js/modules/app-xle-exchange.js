// Explicit fixed two-turn exchange. No timer, history collection or automatic retry.
export default {
_bindXleExchange() {
 const byId=id=>document.getElementById('xle-exchange-'+id);
 if(!byId('load') || this._xleExchangeBound)return;
 this._xleExchangeBound=true;
 byId('load').addEventListener('click',()=>this._loadXleExchange());
 for(const id of ['first','second'])byId(id).addEventListener('change',()=>this._showXleExchange());
 byId('start').addEventListener('click',()=>this._startXleExchange());
 byId('status')?.addEventListener('click',()=>this._checkXleExchange());
 byId('stop')?.addEventListener('click',()=>this._stopXleExchange());
},
_setXleExchangeState(state) {
 const byId=id=>document.getElementById('xle-exchange-'+id);
 this._xleExchangeId=state.id || null;this._xleExchangeRemoteActive=state.active;
 if(byId('stop'))byId('stop').disabled=!this.user?.isAdmin || !state.active || state.status==='stopping';
 if(byId('state'))byId('state').textContent=t(`xle_exchange.state_${state.status}`,{count:state.posted,total:state.total});
 this._showXleExchange();
},
async _checkXleExchange() {
 if(!this.user?.isAdmin || this._xleExchangeChecking)return;
 const token=this.token;this._xleExchangeChecking=true;
 try {
  const response=await fetch('/api/xle/chat/exchange/status',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();
  const state=await response.json();if(this.token===token && this.user?.isAdmin)this._setXleExchangeState(state);
 } catch {if(this.token===token)document.getElementById('xle-exchange-state').textContent=t('xle_exchange.status_failed');}
 finally {this._xleExchangeChecking=false;}
},
async _stopXleExchange() {
 if(!this.user?.isAdmin || !this._xleExchangeId || this._xleExchangeStopping)return;
 const token=this.token,id=this._xleExchangeId,button=document.getElementById('xle-exchange-stop');
 this._xleExchangeStopping=true;button.disabled=true;
 try {
  const response=await fetch('/api/xle/chat/exchange/stop',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({exchange_id:id}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();
  const state=await response.json();if(this.token===token && this.user?.isAdmin && this._xleExchangeId===id)this._setXleExchangeState(state);
 } catch {if(this.token===token && this._xleExchangeId===id){document.getElementById('xle-exchange-state').textContent=t('xle_exchange.stop_failed');button.disabled=false;}}
 finally {this._xleExchangeStopping=false;}
},
_showXleExchange() {
 const byId=id=>document.getElementById('xle-exchange-'+id);
 const first=this._xleExchangeTargets?.find(c=>c.id===byId('first').value);
 const second=this._xleExchangeTargets?.find(c=>c.id===byId('second').value);
 const ready=first?.available && second?.available && first.id!==second.id && first.channel_id===second.channel_id;
 byId('destination').textContent=t(ready?'xle_exchange.destination':'xle_exchange.selection',ready?{name:first.channel_name}:{});
 byId('start').disabled=!ready || !this.user?.isAdmin || !!this._xleExchangeBusy || !!this._xleExchangeRemoteActive;
 return ready?first.channel_id:null;
},
async _loadXleExchange() {
 if(!this.user?.isAdmin || this._xleExchangeBusy)return;
 const byId=id=>document.getElementById('xle-exchange-'+id),token=this.token;
 this._xleExchangeBusy=true;byId('load').disabled=true;this._showXleExchange();
 try {
  const response=await fetch('/api/xle/chat/targets',{headers:{Authorization:`Bearer ${token}`},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error();
  const data=await response.json();if(this.token!==token || !this.user?.isAdmin)return;
  this._xleExchangeTargets=data.characters;
  for(const id of ['first','second']) {
   byId(id).replaceChildren();
   for(const character of data.characters) {
    const option=document.createElement('option');option.value=character.id;option.textContent=character.name;option.disabled=!character.available;byId(id).append(option);
   }
  }
  const available=data.characters.filter(c=>c.available);
  byId('first').value=available[0]?.id || '';
  byId('second').value=available.find(c=>c.id!==available[0]?.id && c.channel_id===available[0]?.channel_id)?.id || '';
  byId('message').textContent='';
 } catch {if(this.token===token && this.user?.isAdmin){this._xleExchangeTargets=[];byId('message').textContent=t('xle_exchange.load_failed');}}
 finally {this._xleExchangeBusy=false;byId('load').disabled=false;this._showXleExchange();}
},
async _startXleExchange() {
 if(!this.user?.isAdmin || this._xleExchangeBusy || this._xleExchangeRemoteActive)return;
 const byId=id=>document.getElementById('xle-exchange-'+id),channel=this._showXleExchange();
 const prompt=byId('prompt').value.trim();if(!channel || !prompt || prompt.length>400){byId('message').textContent=t('xle_exchange.prompt_hint');return;}
 const token=this.token,requestId=crypto.randomUUID();
 this._xleExchangeId=requestId;this._xleExchangeRemoteActive=true;
 if(byId('stop'))byId('stop').disabled=false;
 this._xleExchangeBusy=true;byId('results').replaceChildren();
 for(const id of ['load','first','second','prompt','start'])byId(id).disabled=true;
 byId('message').textContent=t('xle_exchange.working');
 try {
  const response=await fetch('/api/xle/chat/exchange',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({characters:[byId('first').value,byId('second').value],prompt,channel_id:channel,request_id:requestId}),signal:AbortSignal.timeout(90000)});
  if(!response.ok)throw new Error();
  const data=await response.json();if(this.token!==token || !this.user?.isAdmin)return;
  for(const reply of data.replies) {
   const card=document.createElement('article');card.className='xle-character';
   const name=document.createElement('h6');name.textContent=this._xleExchangeTargets.find(c=>c.id===reply.character_id)?.name || reply.character_id;
   const text=document.createElement('p');text.textContent=reply.response;card.append(name,text);byId('results').append(card);
  }
  this._setXleExchangeState({id:data.exchange_id,status:data.complete?'complete':data.stopped?'stopped':'failed',active:false,posted:data.replies.length,total:2});
  byId('message').textContent=t(data.complete?'xle_exchange.complete':data.stopped?'xle_exchange.stopped':'xle_exchange.partial',{count:data.replies.length});
 } catch {if(this.token===token){byId('message').textContent=t('xle_exchange.uncertain');await this._checkXleExchange();}}
 finally {this._xleExchangeBusy=false;for(const id of ['load','first','second','prompt'])byId(id).disabled=false;this._showXleExchange();}
}
};
