// Presentation only: category navigation never submits settings, model or voice actions.
export default {
_bindXleCategories() {
 const section=document.getElementById('section-xle');
 if(!section || this._xleCategoriesBound || !this.user?.isAdmin)return;
 this._xleCategoriesBound=true;this._xleCategoryVisited=new Set();
 const buttons=[...section.querySelectorAll('[data-xle-category]')];
 for(const button of buttons) {
  button.addEventListener('click',()=>this._selectXleCategory(button.dataset.xleCategory));
  button.addEventListener('keydown',event=>{
   const index=buttons.indexOf(button);let next;
   if(event.key==='ArrowRight')next=(index+1)%buttons.length;
   else if(event.key==='ArrowLeft')next=(index+buttons.length-1)%buttons.length;
   else if(event.key==='Home')next=0;
   else if(event.key==='End')next=buttons.length-1;
   else return;
   event.preventDefault();this._selectXleCategory(buttons[next].dataset.xleCategory,true);
  });
 }
 this._selectXleCategory('overview',false,false);
},
_selectXleCategory(id,focus=false,load=true) {
 if(!this.user?.isAdmin)return;
 const section=document.getElementById('section-xle');if(!section)return;
 const buttons=[...section.querySelectorAll('[data-xle-category]')];
 const current=buttons.find(button=>button.dataset.xleCategory===id);if(!current)return;
 for(const button of buttons){const selected=button===current;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;}
 for(const panel of section.querySelectorAll('.xle-category-panel'))panel.hidden=panel.id!=='xle-category-'+id;
 this._xleCategory=id;if(focus)current.focus();
 if(!load)return;
 this._xleCategoryVisited ||= new Set();
 if(id==='characters' && !this._xleCategoryVisited.has(id))this._loadXleProfiles?.();
 if(id==='connection' && !this._xleProvidersLoaded)this._loadXleProviders?.();
 if(id==='voice' && !this._xleVoiceLoaded)this._loadXleVoice?.();
 if(id==='chat' && !this._xleChatTargets)this._loadXleChatTargets?.();
 this._xleCategoryVisited.add(id);
}
};
