/* Single mutation boundary for the active conversation message collection. */
(function (root) {
  'use strict';
  function create(deps) {
    const state = deps?.state;
    if (!state || typeof state !== 'object') throw new TypeError('MessageTimelineStore requires state');
    const compare = typeof deps.compare === 'function' ? deps.compare
      : (a,b) => Date.parse(a?.created_at || 0)-Date.parse(b?.created_at || 0) || String(a?.id||'').localeCompare(String(b?.id||''));
    const revisionTime = row => Math.max(...[row?.updated_at,row?.edited_at,row?.deleted_at].map(v=>Date.parse(v||'')).filter(Number.isFinite),Date.parse(row?.created_at||'')||0);
    const isRevisionNewer = typeof deps.isRevisionNewer === 'function' ? deps.isRevisionNewer : (a,b)=>revisionTime(a)>=revisionTime(b);
    function orderedUnique(rows, conversationId) {
      const byId=new Map();
      for(const row of Array.isArray(rows)?rows:[]) {
        if(!row?.id||(conversationId&&row.conversation_id!==conversationId))continue;
        const old=byId.get(row.id);if(!old||isRevisionNewer(row,old))byId.set(row.id,row);
      }
      return Array.from(byId.values()).sort(compare);
    }
    function replace(rows,options={}) { state.messages=orderedUnique(rows,options.conversationId);return state.messages; }
    function merge(rows,options={}) {
      const conversationId=options.conversationId||state.active?.id||null;
      const combined=new Map(orderedUnique(state.messages,conversationId).map(row=>[row.id,row]));
      for(const row of Array.isArray(rows)?rows:[]) {
        if(!row?.id||(conversationId&&row.conversation_id!==conversationId))continue;
        const old=combined.get(row.id);if(!old||options.preferIncoming||isRevisionNewer(row,old))combined.set(row.id,row);
      }
      return replace(Array.from(combined.values()),{conversationId});
    }
    function upsert(message,options={}) {
      const conversationId=options.conversationId||state.active?.id||null;
      if(!message?.id||(conversationId&&message.conversation_id!==conversationId))return false;
      const current=Array.isArray(state.messages)?state.messages:[],index=current.findIndex(row=>row?.id===message.id);
      if(index>=0&&!options.force&&!isRevisionNewer(message,current[index]))return false;
      const next=current.slice();if(index>=0)next[index]=message;else next.push(message);
      replace(next,{conversationId});return true;
    }
    function remove(messageId,options={}) {
      if(!messageId)return false;
      const conversationId=options.conversationId||state.active?.id||null,current=Array.isArray(state.messages)?state.messages:[];
      const next=current.filter(row=>row?.id!==messageId||(conversationId&&row.conversation_id!==conversationId));
      if(next.length===current.length)return false;replace(next,{conversationId});return true;
    }
    function restore(snapshot){state.messages=Array.isArray(snapshot)?snapshot:[];return state.messages;}
    function clear(){state.messages=[];return state.messages;}
    function find(messageId){return (state.messages||[]).find(row=>row?.id===messageId)||null;}
    return Object.freeze({replace,merge,upsert,remove,restore,clear,find});
  }
  root.BizmindMessageTimelineStore=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
