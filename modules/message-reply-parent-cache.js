/* Conversation-scoped, non-authoritative cache of reply-parent rows. */
(function(root){
 'use strict';
 function cloneRow(row){return row&&typeof row==='object'?{...row}:row}
 function create(options={}){
  const rows=new Map();
  function has(id){return rows.has(id)}
  function get(id){return cloneRow(rows.get(id))}
  function set(id,row){
   if(!id||!row||typeof row!=='object'||row.id!==id)return false;
   rows.set(id,cloneRow(row));return true;
  }
  function remove(id){return rows.delete(id)}
  function clear(){rows.clear();return true}
  function snapshot(){return new Map(Array.from(rows,([id,row])=>[id,cloneRow(row)]))}
  function replace(source){
   rows.clear();
   if(source&&typeof source[Symbol.iterator]==='function'){
    for(const entry of source){
     if(!Array.isArray(entry)||entry.length<2)continue;
     const [id,row]=entry;if(id&&row&&typeof row==='object'&&row.id===id)rows.set(id,cloneRow(row));
    }
   }
   return snapshot();
  }
  function restore(source){return replace(source)}
  if(options.initialRows)replace(options.initialRows);
  return Object.freeze({get,has,set,delete:remove,clear,snapshot,replace,restore,get size(){return rows.size}});
 }
 root.BizmindMessageReplyParentCache=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
