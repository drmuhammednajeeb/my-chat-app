(function(root){
 'use strict';
 const definitions=Object.freeze({
  conversationSearch:Object.freeze({
   src:'./modules/conversation-search.js',
   ready:function(){
    return typeof root.BizmindConversationSearch?.searchConversationMessages==='function';
   },
   get:function(){return root.BizmindConversationSearch;}
  }),
  appUpdater:Object.freeze({
   src:'./modules/app-updater.js',
   ready:function(){
    return typeof root.BizmindAppUpdater?.start==='function';
   },
   get:function(){return root.BizmindAppUpdater;}
  })
 });
 const pending=new Map();
 const DEFAULT_TIMEOUT_MS=8000;
 const MAX_ATTEMPTS=2;
 function loadAttempt(name,definition,timeoutMs,attempt){
  if(definition.ready())return Promise.resolve();
  return new Promise(function(resolve,reject){
   const doc=root.document;
   if(!doc||typeof doc.createElement!=='function'){
    reject(new Error('Lazy module loader requires a browser document.'));
    return;
   }
   const script=doc.createElement('script');
   let settled=false;
   const parent=doc.head||doc.body||doc.documentElement;
   if(!parent||typeof parent.appendChild!=='function'){
    reject(new Error('No document insertion point is available for lazy modules.'));
    return;
   }
   script.async=true;
   script.src=definition.src;
   const timer=root.setTimeout(function(){
    finish(new Error('Timed out loading lazy module: '+name));
   },timeoutMs);
   function finish(error){
    if(settled)return;
    settled=true;
    root.clearTimeout(timer);
    script.onload=null;
    script.onerror=null;
    if(error){
     script.remove?.();
     reject(error);
     return;
    }
    if(!definition.ready()){
     script.remove?.();
     reject(new Error('Lazy module loaded without its expected facade: '+name));
     return;
    }
    resolve();
   }
   script.onload=function(){finish(null);};
   script.onerror=function(){finish(new Error('Network error loading lazy module: '+name));};
   try{parent.appendChild(script);}catch(error){finish(error);}
  }).catch(function(error){
   if(attempt>=MAX_ATTEMPTS)throw new Error('Unable to load lazy module '+name+' after '+attempt+' attempts: '+error.message);
   return loadAttempt(name,definition,timeoutMs,attempt+1);
  });
 }
 function load(name,options){
  const definition=definitions[name];
  if(!definition)return Promise.reject(new TypeError('Unknown lazy module: '+String(name)));
  if(definition.ready())return Promise.resolve(definition.get());
  if(pending.has(name))return pending.get(name);
  const requested=Number(options?.timeoutMs);
  const timeoutMs=Number.isFinite(requested)?Math.min(30000,Math.max(1,requested)):DEFAULT_TIMEOUT_MS;
  const promise=loadAttempt(name,definition,timeoutMs,1)
   .then(function(){return definition.get();})
   .finally(function(){pending.delete(name);});
  pending.set(name,promise);
  return promise;
 }
 root.BizmindLazyModuleLoader=Object.freeze({load:load});
})(typeof window!=='undefined'?window:globalThis);
