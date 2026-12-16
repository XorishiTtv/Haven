'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
function setup(text='A generated reply') {
 const events=[],calls=[],toasts=[];
 const select={value:'other',options:[{value:'gnije'},{value:'zytheris'}],dispatchEvent:event=>events.push(event.type)};
 const input={value:'Existing voice draft',dispatchEvent:event=>events.push(event.type),focus(){this.focused=true;}};
 const nodes={'xle-chat-prepare-voice':{disabled:false},'xle-channel-character':select,'xle-channel-text':input};
 const sandbox={document:{getElementById:id=>nodes[id]},Event:class{constructor(type){this.type=type;}},t:key=>key};vm.createContext(sandbox);
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-chat.js'),'utf8').replace('export default','globalThis.methods='),sandbox);
 const app={...sandbox.methods,user:{id:1,isAdmin:true},token:'admin',_xleCategory:'chat',_xleCategoriesBound:true,
 _xleChatVoiceReply:{character_id:'gnije',text,owner:1,token:'admin'},
 _loadXleVoice:async function(){calls.push('settings-read');this._xleVoiceLoaded=true;},
 _loadXleVoiceChannels:async()=>calls.push('channels-read'),_selectXleCategory:function(id){this._xleCategory=id;},
 _showToast:message=>toasts.push(message),_actXleChannelVoice:()=>assert.fail('Preparing must not join or speak')};
 return {app,input,select,nodes,calls,toasts,events};
}
test('preparing a reply selects the originating character and fills editable voice text using only settings/channel reads',async()=>{
 const {app,input,select,calls,events}=setup();await app._prepareXleReplyForVoice();
 assert.equal(app._xleCategory,'voice');assert.equal(select.value,'gnije');assert.equal(input.value,'A generated reply');
 assert.deepEqual(calls,['settings-read','channels-read']);assert.deepEqual(events,['change','input']);assert.equal(input.focused,true);
});
test('long voice excerpts are bounded without splitting an emoji and existing voice configuration drafts are preserved',async()=>{
 const {app,input,calls,toasts}=setup('a'.repeat(229)+'😀 trailing text');app._xleVoiceLoaded=true;app._xleVoiceDirty=true;app.unsavedVoice='Edited voice mix';
 await app._prepareXleReplyForVoice();assert.equal(input.value.length,229);assert.deepEqual(calls,['channels-read']);assert.equal(app.unsavedVoice,'Edited voice mix');assert.equal(app._xleVoiceDirty,true);
 assert.equal(toasts[0],'xle_chat.voice_prepared_excerpt');
});
test('account changes or a replaced reply discard pending preparation without changing the speech draft',async()=>{
 for(const change of ['account','reply']) {
  const {app,input,calls}=setup();let release;app._loadXleVoice=async()=>{calls.push('settings-read');await new Promise(resolve=>{release=resolve;});app._xleVoiceLoaded=true;};
  const pending=app._prepareXleReplyForVoice();await app._prepareXleReplyForVoice();assert.equal(calls.length,1);
  if(change==='account')app.token='other';else app._clearXleReplyVoice();release();await pending;
  assert.equal(input.value,'Existing voice draft');assert.equal(app._xleCategory,'chat');
 }
});
test('non-admins and busy voice operations cannot prepare or speak a reply',async()=>{
 const {app,calls,input}=setup();app.user.isAdmin=false;await app._prepareXleReplyForVoice();assert.deepEqual(calls,[]);
 app.user.isAdmin=true;app._xleChannelBusy=true;await app._prepareXleReplyForVoice();assert.deepEqual(calls,[]);assert.equal(input.value,'Existing voice draft');
});
