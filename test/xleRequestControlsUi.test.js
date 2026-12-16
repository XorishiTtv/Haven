'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
test('channel Stop targets only the active request and stale completion does not hide newer controls',()=>{
 const nodes=Object.fromEntries(['bar','text','stop'].map(id=>['xle-request-'+id,{hidden:true,addEventListener(key,fn){this[key]=fn;}}]));const sent=[];
 const context=vm.createContext({document:{getElementById:id=>nodes[id]},t:key=>key});vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/modules/app-xle-request-controls.js'),'utf8').replace('export default','globalThis.methods='),context);
 const app={...context.methods,socket:{timeout:()=>({emit:(name,data,callback)=>{sent.push({name,data});callback(null,{stopping:true});}})},_showToast(){}};
 app._bindXleRequestControls();app._updateXleRequestControl({state:'working',request_id:'first'});app._updateXleRequestControl({state:'working',request_id:'second'});app._updateXleRequestControl({state:'posted',request_id:'first'});
 assert.equal(nodes['xle-request-bar'].hidden,false);nodes['xle-request-stop'].click();assert.equal(sent[0].name,'xle-stop-request');assert.equal(sent[0].data.request_id,'second');assert.equal(nodes['xle-request-stop'].disabled,true);
 app._updateXleRequestControl({state:'stopped',request_id:'second'});assert.equal(nodes['xle-request-bar'].hidden,true);
});
