/* Private conversation-scoped index of messages retained from older history pages. */
(function(root){
  'use strict';
  function create(options={}){
    const ids=new Set();
    function has(id){return ids.has(id)}
    function add(id){if(!id)return false;const size=ids.size;ids.add(id);return ids.size!==size}
    function remove(id){return ids.delete(id)}
    function clear(){ids.clear();return true}
    function replace(values){ids.clear();if(values&&typeof values[Symbol.iterator]==='function')for(const id of values)if(id)ids.add(id);return snapshot()}
    function snapshot(){return new Set(ids)}
    if(options.initialIds)replace(options.initialIds);
    return Object.freeze({has,add,delete:remove,clear,replace,snapshot,values:()=>Array.from(ids),get size(){return ids.size}});
  }
  root.BizmindMessageHistoryIndex=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
