/* Narrow repository boundary for chat-message persistence.
 * UI modules receive domain operations, never a raw Supabase query builder.
 */
(function (root) {
  'use strict';

  const REPLY_PARENT_COLUMNS = 'id,conversation_id,sender_id,content,deleted_at,created_at';

  function create(dependencies) {
    const client = dependencies?.supabaseClient;
    if (!client || (typeof client.from !== 'function' && typeof client.rpc !== 'function')) {
      throw new TypeError('ChatMessageRepository requires an injected Supabase client');
    }

    async function fetchLatestPage(options) {
      const { conversationId, clearedBefore = null, limit = 50 } = options || {};
      if (!conversationId) throw new TypeError('fetchLatestPage requires conversationId');
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('limit must be between 1 and 100');
      let query = client.from('chat_messages').select('*').eq('conversation_id', conversationId);
      if (clearedBefore) query = query.gt('created_at', clearedBefore);
      return await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit);
    }

    async function fetchReplyParents(options) {
      const { conversationId, messageIds } = options || {};
      if (!conversationId) throw new TypeError('fetchReplyParents requires conversationId');
      const ids = [...new Set((messageIds || []).filter(id => typeof id === 'string' && id.trim()))];
      if (!ids.length) return { data: [], error: null };
      return await client.from('chat_messages').select(REPLY_PARENT_COLUMNS)
        .eq('conversation_id', conversationId).in('id', ids);
    }

    async function fetchOlderPage(options) {
      const { conversationId, cursor, clearedBefore = null, limit = 50 } = options || {};
      if (!conversationId || !cursor?.created_at || !cursor?.id) {
        throw new TypeError('fetchOlderPage requires conversationId and a complete cursor');
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('limit must be between 1 and 100');
      const cursorFilter = 'created_at.lt.' + cursor.created_at +
        ',and(created_at.eq.' + cursor.created_at + ',id.lt.' + cursor.id + ')';
      let query = client.from('chat_messages').select('*').eq('conversation_id', conversationId).or(cursorFilter);
      if (clearedBefore) query = query.gt('created_at', clearedBefore);
      return await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit);
    }

    async function loadHiddenMessageIds(options) {
      const { userId, conversationId } = options || {};
      if (!userId || !conversationId) throw new TypeError('loadHiddenMessageIds requires userId and conversationId');
      return await client.from('user_hidden_messages').select('message_id')
        .eq('user_id', userId).eq('conversation_id', conversationId);
    }

    async function hideMessageForUser(options) {
      const { userId, conversationId, messageId } = options || {};
      if (!userId || !conversationId || !messageId) throw new TypeError('hideMessageForUser requires userId, conversationId and messageId');
      return await client.from('user_hidden_messages').insert({
        user_id: userId, conversation_id: conversationId, message_id: messageId
      });
    }

    async function deleteMessageForEveryone(messageId) {
      if (!messageId) throw new TypeError('deleteMessageForEveryone requires messageId');
      if (typeof client.rpc !== 'function') throw new TypeError('Supabase client does not support RPC');
      return await client.rpc('delete_message_secure', { p_message_id: messageId });
    }

    async function listReactions(options) {
      const { conversationId, messageIds } = options || {};
      if (!conversationId) throw new TypeError('listReactions requires conversationId');
      const ids = [...new Set((messageIds || []).filter(id => typeof id === 'string' && id.trim()))];
      if (!ids.length) return { data: [], error: null };
      return await client.from('message_reactions')
        .select('conversation_id,message_id,user_id,reaction_type')
        .eq('conversation_id', conversationId).in('message_id', ids);
    }

    async function getOwnReaction(options) {
      const { conversationId, messageId, userId } = options || {};
      if (!conversationId || !messageId || !userId) throw new TypeError('getOwnReaction requires conversationId, messageId and userId');
      return await client.from('message_reactions')
        .select('conversation_id,message_id,user_id,reaction_type')
        .eq('conversation_id', conversationId).eq('message_id', messageId).eq('user_id', userId).maybeSingle();
    }

    async function insertReaction(value) {
      if (!value?.conversation_id || !value?.message_id || !value?.user_id || !value?.reaction_type) {
        throw new TypeError('insertReaction requires a complete reaction record');
      }
      return await client.from('message_reactions').insert(value);
    }

    async function deleteOwnReaction(options) {
      const { conversationId, messageId, userId } = options || {};
      if (!conversationId || !messageId || !userId) throw new TypeError('deleteOwnReaction requires conversationId, messageId and userId');
      return await client.from('message_reactions').delete()
        .eq('conversation_id', conversationId).eq('message_id', messageId).eq('user_id', userId);
    }

    return Object.freeze({
      fetchLatestPage, fetchReplyParents, fetchOlderPage,
      loadHiddenMessageIds, hideMessageForUser, deleteMessageForEveryone,
      listReactions, getOwnReaction, insertReaction, deleteOwnReaction
    });
  }

  root.BizmindChatMessageRepository = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
