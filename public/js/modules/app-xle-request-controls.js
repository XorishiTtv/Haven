export default {
_bindXleRequestControls() {
 const button=document.getElementById('xle-request-stop');if(!button || this._xleRequestControlsBound)return;
 this._xleRequestControlsBound=true;
 button.addEventListener('click',()=>{
  const id=this._xleChannelRequestId;if(!id)return;button.disabled=true;
  this.socket.timeout(10000).emit('xle-stop-request',{request_id:id},(error,result)=>{
   if(this._xleChannelRequestId!==id)return;
   if(error || !result?.stopping){button.disabled=false;this._showToast(t('xle_chat.stop_unconfirmed'),'error');return;}
   document.getElementById('xle-request-text').textContent=t('xle_chat.stopping_reply');
  });
 });
},
_updateXleRequestControl(data) {
 const bar=document.getElementById('xle-request-bar');if(!bar || !data?.request_id)return;
 if(data.state==='working') {
  this._xleChannelRequestId=data.request_id;bar.hidden=false;
  document.getElementById('xle-request-text').textContent=t('xle_chat.generating');document.getElementById('xle-request-stop').disabled=false;
 } else if(this._xleChannelRequestId===data.request_id && ['posted','failed','stopped'].includes(data.state)) {
  this._xleChannelRequestId=null;bar.hidden=true;if(data.state==='stopped')this._showToast(t('xle_chat.reply_stopped'),'info');
 }
}
};
