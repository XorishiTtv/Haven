'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const ids=['overview','characters','chat','connection','voice','memories'];
function setup(isAdmin=true) {
 const buttons=ids.map(id=>({dataset:{xleCategory:id},attributes:{},listeners:{},setAttribute(key,value){this.attributes[key]=value;},addEventListener(key,fn){this.listeners[key]=fn;},focus(){this.focused=true;}}));
 const panels=ids.map(id=>({id:'xle-category-'+id,hidden:id!=='overview'}));
 const section={querySelectorAll:selector=>selector==='[data-xle-category]'?buttons:panels};
 const sandbox={document:{getElementById:()=>section},Set};vm.createContext(sandbox);
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-categories.js'),'utf8').replace('export default','globalThis.methods='),sandbox);
 const calls=[];const app={...sandbox.methods,user:{isAdmin},_loadXleProfiles:()=>calls.push('characters'),_loadXleProviders(){calls.push('connection');this._xleProvidersLoaded=true;},_loadXleVoice(){calls.push('voice');this._xleVoiceLoaded=true;},_loadXleChatTargets(){calls.push('chat');this._xleChatTargets=[];}};
 return {app,buttons,panels,calls};
}
test('XLE opens on Overview without background loads, loads categories on demand and preserves existing controls/drafts',()=>{
 const {app,buttons,panels,calls}=setup();app._bindXleCategories();app._bindXleCategories();assert.equal(app._xleCategory,'overview');assert.deepEqual(calls,[]);
 app.profileDraft='Unsaved bio';app._selectXleCategory('characters');app._selectXleCategory('voice');app._selectXleCategory('characters');app._selectXleCategory('connection');app._selectXleCategory('chat');app._selectXleCategory('memories');
 assert.deepEqual(calls,['characters','voice','connection','chat']);assert.equal(app.profileDraft,'Unsaved bio');
 assert.equal(panels.filter(p=>!p.hidden).length,1);assert.equal(panels.find(p=>!p.hidden).id,'xle-category-memories');
 assert.equal(buttons.filter(b=>b.tabIndex===0).length,1);assert.equal(buttons[5].attributes['aria-selected'],'true');
});
test('keyboard arrows wrap across XLE categories and Home/End select the first/last tab',()=>{
 const {app,buttons}=setup();app._bindXleCategories();let prevented=0;
 buttons[0].listeners.keydown({key:'ArrowLeft',preventDefault(){prevented++;}});assert.equal(app._xleCategory,'memories');assert.equal(buttons[5].focused,true);
 buttons[5].listeners.keydown({key:'Home',preventDefault(){prevented++;}});assert.equal(app._xleCategory,'overview');
 buttons[0].listeners.keydown({key:'End',preventDefault(){prevented++;}});assert.equal(app._xleCategory,'memories');assert.equal(prevented,3);
});
test('unknown categories and non-admin sessions cannot activate or load XLE panels',()=>{
 const {app,panels,calls}=setup(false);app._bindXleCategories();app._selectXleCategory('connection');assert.deepEqual(calls,[]);assert.equal(panels[0].hidden,false);
 app.user.isAdmin=true;app._bindXleCategories();app._selectXleCategory('unknown');assert.equal(app._xleCategory,'overview');
});
test('every XLE control is grouped with its accessible tab and Settings search can reveal inactive panels',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../public/app.html'),'utf8');
 const controls={overview:['xle-results','xle-run-checks'],characters:['xle-profiles','xle-profiles-refresh'],chat:['xle-access-panel','xle-chat-ask','xle-exchange-stop'],connection:['xle-provider-save','xle-provider-openai-key','xle-provider-xai-key'],voice:['xle-voice-preview','xle-channel-join'],memories:['xle-memory-results','xle-memory-load']};
 for(const id of ids) {
  const start=html.indexOf('id="xle-category-'+id+'"');assert.ok(start>=0);
  const panel=html.slice(start,html.indexOf('</section>',start));assert.ok(panel.includes('aria-labelledby="xle-tab-'+id+'"'));
  for(const control of controls[id]){assert.ok(panel.includes('id="'+control+'"'),control);assert.equal(html.split('id="'+control+'"').length,2);}
  assert.ok(html.includes('id="xle-tab-'+id+'" data-xle-category="'+id+'" aria-controls="xle-category-'+id+'"'));
 }
 const css=fs.readFileSync(path.join(__dirname,'../public/css/style-xle.css'),'utf8');assert.ok(css.includes('#settings-modal.sp-search #section-xle .xle-category-panel[hidden] { display:block !important; }'));
});
