/* Conversation-scoped private owner for pinned-message rows. */
(function(root){
  'use strict';
  function clonePin(row){return row&&typeof row==='object'?{...row}:row}
  function create(options={}){
    const pins=new Map();
    function valid(id,row){return Boolean(id&&row&&typeof row==='object'&&row.message_id===id)}
    function get(id){return clonePin(pins.get(id))}
    function has(id){return pins.has(id)}
    function set(id,row){if(!valid(id,row))return false;pins.set(id,clonePin(row));return true}
    function remove(id){return pins.delete(id)}
    function clear(){pins.clear();return true}
    function snapshot(){return new Map(Array.from(pins,([id,row])=>[id,clonePin(row)]))}
    function replace(source){
      pins.clear();
      if(source&&typeof source[Symbol.iterator]==='function'){
        for(const entry of source){
          if(!Array.isArray(entry)||entry.length<2)continue;
          const [id,row]=entry;if(valid(id,row))pins.set(id,clonePin(row));
        }
      }
      return snapshot();
    }
    function values(){return Array.from(pins.values(),clonePin)}
    function entries(){return Array.from(pins,([id,row])=>[id,clonePin(row)])}
    if(options.initialRows)replace(options.initialRows);
    return Object.freeze({get,has,set,delete:remove,clear,replace,snapshot,values,entries,get size(){return pins.size}});
  }
  root.BizmindMessagePinStore=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
