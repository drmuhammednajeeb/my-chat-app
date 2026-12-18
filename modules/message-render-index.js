/* Private index of message IDs currently represented by rendered timeline nodes. */
(function(root){
 'use strict';
 function create(options={}){
  const ids=new Set(Array.isArray(options.initialIds)?options.initialIds:[]);
  function add(id){if(!id)return false;const before=ids.size;ids.add(id);return ids.size!==before}
  function remove(id){return ids.delete(id)}
  function has(id){return ids.has(id)}
  function clear(){ids.clear();return true}
  function snapshot(){return new Set(ids)}
  function restore(value){ids.clear();if(value&&typeof value[Symbol.iterator]==='function')for(const id of value)if(id)ids.add(id);return snapshot()}
  return Object.freeze({add,delete:remove,has,clear,snapshot,restore,get size(){return ids.size}});
 }
 root.BizmindMessageRenderIndex=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
