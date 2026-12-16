'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
class Element {
 constructor(tag){this.tag=tag;this.children=[];this.style={};this.listeners={};}
 append(...items){this.children.push(...items);}
 setAttribute(){}
 addEventListener(name,fn){this.listeners[name]=fn;}
 getContext(){return {clearRect(){},drawImage:(...args)=>{this.draw=args;}};}
 toBlob(fn){fn(new Blob(['cropped-image'],{type:'image/png'}));}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('character picture zoom and position produce a bounded crop and upload only to the existing bot',async()=>{
 const calls=[];
 const sandbox={document:{createElement:tag=>new Element(tag)},Blob,FormData,AbortSignal,
 URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},
 Image:class{constructor(){this.naturalWidth=400;this.naturalHeight=200;}set src(value){queueMicrotask(()=>this.onload());}},
 t:key=>key,fetch:async(url,options)=>{calls.push({url,options});return {ok:true,blob:async()=>new Blob(['source'],{type:'image/png'})};}};
 vm.createContext(sandbox);
 vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../public/js/modules/app-xle-profiles.js'),'utf8').replace('export default','globalThis.methods ='),sandbox);
 const form=new Element('form');
 const controller={...sandbox.methods,token:'test-token',user:{isAdmin:true,avatar:'/uploads/owner.png'},_avatarMaxMb:()=>2,_isAnimatedImageBytes:()=>false};
 controller._renderXlePictureEditor(form,{webhook_id:5,avatar:'/uploads/character.png'},'test-token');
 await tick();await tick();
 const box=form.children[0],canvas=box.children.find(e=>e.tag==='canvas');
 const sliders=box.children.filter(e=>e.tag==='label').map(e=>e.children[0]).filter(e=>e.type==='range');
 assert.deepEqual(canvas.draw.slice(1),[-128,0,512,256]);
 sliders[0].value=200;sliders[0].listeners.input();
 assert.deepEqual(canvas.draw.slice(1),[-384,-128,1024,512]);
 sliders[1].value=100;sliders[1].listeners.input();assert.equal(canvas.draw[1],0);
 const save=box.children.find(e=>e.tag==='button');
 await save.listeners.click();
 const upload=calls.find(c=>c.options?.method==='POST');
 assert.equal(upload.url,'/api/upload-webhook-avatar');
 assert.equal(upload.options.body.get('webhookId'),'5');
 assert.equal(upload.options.body.get('avatar').type,'image/png');
 assert.equal(controller.user.avatar,'/uploads/owner.png');
 assert.ok(!calls.some(c=>c.url==='/api/upload-avatar'));
});

test('live character updates repaint only the current channel and keep its scroll position',()=>{
 const sandbox={};vm.createContext(sandbox);
 vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../public/js/modules/app-xle-profiles.js'),'utf8').replace('export default','globalThis.methods ='),sandbox);
 const profile={id:-5,isXleBot:true,username:'Gnije',loginName:'gnije',avatar:'/uploads/new.png',avatarShape:'hex'};
 const container={scrollTop:123};sandbox.document={getElementById:()=>container};
 let rendered,card;
 const controller={...sandbox.methods,currentChannel:'current',_lastOnlineUsers:[{id:-5}],channelMembers:[{id:-5}],
 _lastRenderedMessages:[{user_id:-5,isXleBot:true,content:'Existing reply'}],_openProfileUserId:-5,
 _renderOnlineUsers(list){this._lastOnlineUsers=list;},_refreshXleMessagePresentation(value){rendered=value;},_showProfilePopup(value){card=value;}};
 controller._applyXleProfileUpdate({channelCode:'other',profile});assert.equal(rendered,undefined);
 controller._applyXleProfileUpdate({channelCode:'current',profile});
 assert.equal(controller._lastRenderedMessages[0].content,'Existing reply');assert.equal(rendered.avatarShape,'hex');
 assert.equal(controller.channelMembers[0].avatar,'/uploads/new.png');assert.equal(card.username,'gnije');
 assert.equal(container.scrollTop,123);
});
