/* Complete message-loading lifecycle.
 * Owns the initial fetch, reconciliation, safe timeline commit and rollback.
 * The application supplies its existing renderer and Supabase client.
 */
(function (root) {
  'use strict';
  const logger = root.console || { warn() {}, error() {} };

  function makeStatus(documentRef, title, description, loading) {
    const box = documentRef.createElement('div');
    box.className = 'welcome';
    if (loading) {
      const icon = documentRef.createElement('div');
      icon.className = 'welcome-icon';
      const glyph = documentRef.createElement('i');
      glyph.className = 'ph ph-spinner-gap';
      icon.append(glyph);
      box.append(icon);
    }
    const heading = documentRef.createElement('h2');
    heading.textContent = title;
    const detail = documentRef.createElement('p');
    detail.textContent = description;
    box.append(heading, detail);
    return box;
  }

  function withTimeout(value, timeoutMs, label) {
    const duration = Number(timeoutMs);
    if (!Number.isFinite(duration) || duration <= 0 ||
        typeof root.setTimeout !== 'function' || typeof root.clearTimeout !== 'function') {
      return Promise.resolve(value);
    }
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = root.setTimeout(() => reject(new Error(label + ' timed out after ' + duration + 'ms')), duration);
    });
    return Promise.race([Promise.resolve(value), timeout]).finally(() => root.clearTimeout(timer));
  }

  function isTransientHistoryError(error) {
    const status = Number(error?.status || error?.statusCode || error?.response?.status);
    return Number.isFinite(status) && status >= 500 && status <= 599;
  }

  async function fetchLatestPageWithRetry(repository, options, timeoutMs, retryDelayMs = 250) {
    let lastResult = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await withTimeout(
        repository.fetchLatestPage(options),
        timeoutMs,
        'Message history fetch'
      );
      lastResult = result;
      if (!result?.error || !isTransientHistoryError(result.error) || attempt === 1) return result;
      await new Promise(resolve => root.setTimeout(resolve, retryDelayMs));
    }
    return lastResult;
  }

  function isAfterClear(message, clearedBefore) {
    if (!clearedBefore) return true;
    const created = Date.parse(message.created_at);
    const boundary = Date.parse(clearedBefore);
    return Number.isFinite(created) && Number.isFinite(boundary) && created > boundary;
  }

  function messageRevisionTime(message) {
    const values = [message?.updated_at, message?.edited_at, message?.deleted_at]
      .map(value => Date.parse(value || ''))
      .filter(Number.isFinite);
    return values.length ? Math.max(...values) : (Date.parse(message?.created_at || '') || 0);
  }

  function mergeWindow(currentRows, fetchedRows, conversationId, syncStartedAt, clearedBefore, compare, loadedHistoryIds) {
    const fetchedIds = new Set((fetchedRows || []).map(row => row.id));
    const newestFetched = fetchedRows?.[0] || null;
    const oldestFetched = fetchedRows?.[fetchedRows.length - 1] || null;
    const loadedHistory = loadedHistoryIds && typeof loadedHistoryIds.has === 'function' ? loadedHistoryIds : new Set();
    const merged = new Map();

    for (const row of currentRows || []) {
      if (!row || row.conversation_id !== conversationId || !isAfterClear(row, clearedBefore)) continue;
      const isFetched = fetchedIds.has(row.id);
      const isNewerRealtime = !!newestFetched && compare(row, newestFetched) > 0;
      const isExplicitlyLoadedHistory = loadedHistory.has(row.id);
      const isOlderLoadedHistory = fetchedRows?.length === 50 && !!oldestFetched && compare(row, oldestFetched) < 0;
      const arrivedDuringEmptyFetch = !newestFetched && Date.parse(row.created_at) >= Date.parse(syncStartedAt);
      if (isFetched || isNewerRealtime || isExplicitlyLoadedHistory || isOlderLoadedHistory || arrivedDuringEmptyFetch) {
        merged.set(row.id, row);
      }
    }

    // Refresh from the server, but do not overwrite a newer realtime edit or
    // tombstone that arrived while the request was in flight.
    for (const row of fetchedRows || []) {
      if (!row || row.conversation_id !== conversationId || !isAfterClear(row, clearedBefore)) continue;
      const existing = merged.get(row.id);
      if (existing && messageRevisionTime(existing) > messageRevisionTime(row)) continue;
      merged.set(row.id, row);
    }

    return Array.from(merged.values()).sort(compare);
  }
  function getRenderIndex(state, renderIndex) {
    if (renderIndex && ['has', 'add', 'delete', 'clear', 'snapshot'].every(method => typeof renderIndex[method] === 'function')) {
      return renderIndex;
    }
    return {
      has: id => !!state?.messageIds?.has?.(id),
      add: id => state?.messageIds?.add?.(id),
      delete: id => state?.messageIds?.delete?.(id),
      clear: () => state?.messageIds?.clear?.(),
      snapshot: () => new Set(state?.messageIds || [])
    };
  }

  function loadMessages(deps) {
    const state = deps?.state;
    const requestedConversationId = state?.active?.id;
    if (!requestedConversationId) return Promise.resolve(false);
    const requestId = (Number(state.messageLoadVersion) || 0) + 1;
    state.messageLoadVersion = requestId;

    // Serialize commits to the same timeline. A newer request invalidates the
    // active request immediately, then starts only after its rollback completes.
    const previous = state.messageLoadPromise;
    const diagnostics = deps?.diagnostics || root.BizmindDiagnostics;
    const stage = diagnostics?.beginStage?.('message_history_load', {
      category: 'messages', operation: 'load-message-history', component: 'message-loader'
    });
    const operation = Promise.resolve(previous)
      .catch(() => false)
      .then(() => {
        if (state.messageLoadVersion !== requestId || state.active?.id !== requestedConversationId) return false;
        return runLoadMessages(deps, requestId, requestedConversationId);
      });
    const trackedOperation = operation.then(result => {
      if (result === false && state.messageLoadVersion === requestId && state.active?.id === requestedConversationId) {
        diagnostics?.failStage?.(stage, new Error('Message history load did not complete'));
      } else {
        diagnostics?.completeStage?.(stage);
      }
      return result;
    }, error => {
      diagnostics?.failStage?.(stage, error);
      throw error;
    });
    state.messageLoadPromise = trackedOperation;
    return trackedOperation.finally(() => {
      if (state.messageLoadPromise === trackedOperation) state.messageLoadPromise = null;
    });
  }

  async function runLoadMessages(deps, requestId, requestedConversationId) {
    const {
      state, $, repository: injectedRepository, timelineStore, renderIndex, replyParentCache: injectedReplyParentCache, historyIndex: injectedHistoryIndex, supabaseClient, document: documentRef,
      updateNewMessagesIndicator = () => {},
      diagLog = () => {},
      recordPerf = () => {},
      compareMessagesChronologically: compare,
      loadMessageReactions = async () => true,
      loadMessagePins = async () => true,
      loadPrivateReplyContexts = async () => true,
      renderMessage,
      markConversationReceipt = async () => {},
      toast = () => {},
      performance: performanceRef = root.performance,
      optionalMetadataTimeoutMs = 4000
    } = deps || {};

    const repository = injectedRepository || root.BizmindChatMessageRepository?.create({ supabaseClient });
    if (!repository) throw new TypeError("MessageLoader requires a chat message repository");

    const conversationId = requestedConversationId;
    if (!timelineStore || typeof timelineStore.replace !== 'function') throw new TypeError('MessageLoader requires timelineStore');
    const activeRenderIndex = getRenderIndex(state, renderIndex);
    const replaceMessages = rows => timelineStore.replace(rows, { conversationId });
    if (!conversationId || typeof renderMessage !== 'function' || typeof compare !== 'function') return false;

    const startedAt = performanceRef.now();
    const syncStartedAt = new Date(Date.now() - 60000).toISOString();
    state.diagnostics ||= {};
    state.messages ||= [];
    const replyCache = injectedReplyParentCache || (state.replyMessages ||= new Map());

    const area = $('messages');
    if (!area) return false;

    const sameConversationTimeline = state.messageTimelineConversationId === conversationId;
    const isCurrent = () => state.messageLoadVersion === requestId && state.active?.id === conversationId;
    const originalNodes = Array.from(area.childNodes || area.children || []);
    const originalMessages = state.messages;
    const originalIds = activeRenderIndex.snapshot();
    const originalReplyMessages = typeof replyCache.snapshot === 'function' ? replyCache.snapshot() : new Map(replyCache);
    const originalTimelineId = state.messageTimelineConversationId;

    const rollbackOwnedRender = () => {
      if (state.active?.id !== conversationId || state.messageTimelineRenderOwner !== requestId) return false;
      const hardDeletedIds = state.messageHardDeletedIds?.get(conversationId) || new Set();
      const restoredNodes = sameConversationTimeline
        ? originalNodes.filter(node => !hardDeletedIds.has(node?.dataset?.messageId))
        : [makeStatus(documentRef, 'تعذر عرض الرسائل', 'اضغط تحديث لإعادة المحاولة.', false)];
      area.replaceChildren(...restoredNodes);
      const restoredMessages = hardDeletedIds.size
        ? originalMessages.filter(message => !hardDeletedIds.has(message.id))
        : originalMessages;
      if (typeof timelineStore.restore === 'function') timelineStore.restore(restoredMessages);
      else replaceMessages(restoredMessages);
      activeRenderIndex.clear();
      originalIds.forEach(id => { if (!hardDeletedIds.has(id)) activeRenderIndex.add(id); });
      if (typeof replyCache.restore === 'function') replyCache.restore(originalReplyMessages);
      else { replyCache.clear(); for (const [id, row] of originalReplyMessages) replyCache.set(id, row); }
      for (const id of hardDeletedIds) replyCache.delete(id);
      state.messageTimelineConversationId = originalTimelineId;
      state.messageTimelineRenderOwner = null;
      state.isLoadingMessages = false;
      return true;
    };

    state.isLoadingMessages = true;
    if (!sameConversationTimeline) {
      // performOpenConversation already owns the conversation-level loading state.
      // Do not replace it with a second, competing loading screen.
      if (!area.querySelector?.('[role="status"]')) {
        area.replaceChildren(makeStatus(documentRef, 'جارٍ تحميل الرسائل', 'يرجى الانتظار...', true));
      }
      activeRenderIndex.clear();
    }
    updateNewMessagesIndicator();
    diagLog('fetch-start', { conversationId, requestId });

    let fetchedRows = [];
    let allMessagesRendered = true;

    try {
      const fetchStartedAt = performanceRef.now();
      const clearedBefore = state.activeChatPreference?.cleared_before;
      const historyTimeoutMs = Number.isFinite(Number(deps?.messageHistoryTimeoutMs))
        ? Math.max(1000, Math.min(30000, Number(deps.messageHistoryTimeoutMs)))
        : 12000;
      const result = await fetchLatestPageWithRetry(
        repository,
        { conversationId, clearedBefore, limit: 50 },
        historyTimeoutMs
      );

      recordPerf('message_fetch', performanceRef.now() - fetchStartedAt, {
        success: !result?.error,
        rows: result?.data?.length || 0
      });
      if (result?.error) throw result.error;
      if (!isCurrent()) return false;

      fetchedRows = (Array.isArray(result?.data) ? result.data : [])
        .filter(row => !state.messageHardDeletedIds?.get(conversationId)?.has(row.id));
      const filterHardDeleted = rows => (rows || []).filter(row => !state.messageHardDeletedIds?.get(conversationId)?.has(row.id));
      let messages = filterHardDeleted(mergeWindow(
        state.messages,
        fetchedRows,
        conversationId,
        syncStartedAt,
        clearedBefore,
        compare,
        injectedHistoryIndex
      ));

      // Reply parents and auxiliary metadata are enrichments, never prerequisites
      // for displaying the authoritative chat_messages rows.
      const replyIds = [...new Set(messages
        .map(message => message.reply_to)
        .filter(id => id && !messages.some(message => message.id === id)))];
      const nextReplyMessages = new Map();

      if (replyIds.length) {
        try {
          const parentsResult = await withTimeout(
            repository.fetchReplyParents({ conversationId, messageIds: replyIds }),
            optionalMetadataTimeoutMs,
            'Reply-parent lookup'
          );
          if (isCurrent() && !parentsResult?.error) {
            (parentsResult?.data || [])
              .filter(parent => parent.conversation_id === conversationId && !state.messageHardDeletedIds?.get(conversationId)?.has(parent.id))
              .forEach(parent => nextReplyMessages.set(parent.id, parent));
          }
        } catch (error) {
          logger.warn('Optional reply-parent lookup failed:', error?.message || error);
        }
      }
      if (!isCurrent()) return false;

      // Reactions and pins enrich already-visible messages; neither is allowed to
      // delay the first paint of the conversation. Their loaders are generation-fenced
      // and update the rendered rows/banner when their data arrives.
      const backgroundEnrichments = [
        withTimeout(Promise.resolve().then(() => loadMessageReactions(conversationId, messages, requestId)), optionalMetadataTimeoutMs, 'Message reactions')
          .catch(error => logger.warn('Optional message reactions failed:', error?.message || error)),
        withTimeout(Promise.resolve().then(() => loadMessagePins(conversationId, requestId)), optionalMetadataTimeoutMs, 'Message pins')
          .catch(error => logger.warn('Optional message pins failed:', error?.message || error))
      ];
      // Private reply contexts remain on the critical path: their source visibility
      // must be verified before a quoted message can be rendered.
      try {
        await withTimeout(
          Promise.resolve().then(() => loadPrivateReplyContexts(conversationId, messages, requestId)),
          optionalMetadataTimeoutMs,
          'Private reply contexts'
        );
      } catch (error) {
        logger.warn('Optional private reply contexts failed:', error?.message || error);
      }
      // Attach a rejection handler immediately; do not await non-critical enrichments.
      void Promise.all(backgroundEnrichments);
      if (!isCurrent()) return false;

      // Reconcile inserts received while the database and metadata requests were in flight.
      messages = filterHardDeleted(mergeWindow(
        messages.concat(state.messages || []),
        fetchedRows,
        conversationId,
        syncStartedAt,
        clearedBefore,
        compare,
        injectedHistoryIndex
      ));
      for (const id of state.messageHardDeletedIds?.get(conversationId) || []) nextReplyMessages.delete(id);
      if (!isCurrent()) return false;

      const wasNearBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 160;
      const anchor = Array.from(area.querySelectorAll?.('.message') || [])
        .find(node => node.getBoundingClientRect().bottom > area.getBoundingClientRect().top);
      const anchorId = anchor?.dataset?.messageId || null;
      const anchorTop = anchor?.getBoundingClientRect?.().top ?? 0;

      // Commit the new model and rebuild only after the authoritative fetch succeeded.
      state.messageTimelineRenderOwner = requestId;
      replaceMessages(messages);
      if (typeof replyCache.replace === 'function') replyCache.replace(nextReplyMessages);
      else { replyCache.clear(); for (const [id, row] of nextReplyMessages) replyCache.set(id, row); }
      area.replaceChildren();
      activeRenderIndex.clear();

      if (!messages.length) {
        area.replaceChildren(makeStatus(
          documentRef,
          'بداية محادثة جديدة',
          'أرسل أول رسالة لبدء التواصل.',
          false
        ));
      } else {
        const renderStartedAt = performanceRef.now();
        for (const message of messages) {
          if (!isCurrent()) { rollbackOwnedRender(); return false; }
          if (state.messageHardDeletedIds?.get(conversationId)?.has(message.id)) continue;
          const rendered = await renderMessage(message, conversationId, requestId);
          if (state.messageHardDeletedIds?.get(conversationId)?.has(message.id)) {
            timelineStore.remove(message.id, { conversationId });
            activeRenderIndex.delete(message.id);
            nextReplyMessages.delete(message.id);
            const deletedNode = Array.from(area.querySelectorAll?.('.message') || []).find(node => node.dataset?.messageId === message.id);
            if (deletedNode) deletedNode.remove();
            continue;
          }
          if (!rendered && !activeRenderIndex.has(message.id)) allMessagesRendered = false;
        }
        if (!isCurrent()) { rollbackOwnedRender(); return false; }
        messages = filterHardDeleted(state.messages || messages);
        replaceMessages(messages);
        for (const id of state.messageHardDeletedIds?.get(conversationId) || []) nextReplyMessages.delete(id);
        if (typeof replyCache.replace === 'function') replyCache.replace(nextReplyMessages);
      else { replyCache.clear(); for (const [id, row] of nextReplyMessages) replyCache.set(id, row); }

        if (allMessagesRendered) {
          if (wasNearBottom || !sameConversationTimeline) {
            area.scrollTop = area.scrollHeight;
          } else if (anchorId) {
            const restored = Array.from(area.querySelectorAll?.('.message') || [])
              .find(node => node.dataset?.messageId === anchorId);
            if (restored) area.scrollTop += restored.getBoundingClientRect().top - anchorTop;
          }
        }
        recordPerf('message_render_batch', performanceRef.now() - renderStartedAt, {
          rows: messages.length,
          complete: allMessagesRendered
        });
      }

      if (!allMessagesRendered) {
        // Roll back the entire DOM/model commit; a partial timeline is not a valid state.
        if (isCurrent()) {
          rollbackOwnedRender();
          state.diagnostics.lastFetchError = 'message_render_incomplete';
          diagLog('render-rollback', { conversationId, requestId });
          toast('تعذر إكمال عرض الرسائل؛ احتفظنا بالعرض السابق دون فقد البيانات.');
        }
        return false;
      }

      if (!isCurrent()) { rollbackOwnedRender(); return false; }
      state.messageTimelineConversationId = conversationId;
      state.messageTimelineCommitVersion = requestId;
      state.messageTimelineRenderOwner = null;
      state.hasMoreMessages = fetchedRows.length === 50;
      state.messagePollLastCheckedAt = syncStartedAt;
      state.messagePollCursor = fetchedRows[0]
        ? { conversationId, created_at: fetchedRows[0].created_at, id: fetchedRows[0].id }
        : null;
      state.diagnostics.lastFetchAt = new Date().toLocaleTimeString('en-GB');
      state.diagnostics.lastFetchCount = fetchedRows.length;
      state.diagnostics.lastFetchError = null;
      state.isLoadingMessages = false;
      diagLog('fetch-success', { count: fetchedRows.length, rendered: messages.length, requestId });

      if (allMessagesRendered) {
        try {
          await markConversationReceipt(
            conversationId,
            documentRef.visibilityState === 'visible',
            requestId
          );
        } catch (error) {
          logger.warn('Message receipt update failed:', error?.message || error);
        }
      }

      recordPerf('message_load_total', performanceRef.now() - startedAt, {
        success: true,
        rows: messages.length
      });
      return true;
    } catch (error) {
      recordPerf('message_load_total', performanceRef.now() - startedAt, { success: false });
      logger.error('Message loading failed:', error);
      root.BizmindDiagnostics?.capture?.(error, { category: 'messages', operation: 'loadMessages', sourceFile: 'modules/message-loader.js', sourceFunction: 'runLoadMessages' });
      rollbackOwnedRender();
      if (isCurrent()) {
        state.isLoadingMessages = false;
        state.diagnostics.lastFetchError = String(error?.message || error);
        diagLog('fetch-error', { error: state.diagnostics.lastFetchError, requestId });

        if (!sameConversationTimeline) {
          area.replaceChildren(makeStatus(
            documentRef,
            'تعذر تحميل الرسائل',
            'لم نفقد بياناتك. اضغط تحديث لإعادة المحاولة.',
            false
          ));
        }
        toast('تعذر استرجاع الرسائل؛ لم يتم مسح المحادثة السابقة.');
      }
      return false;
    } finally {
      if (isCurrent()) state.isLoadingMessages = false;
    }
  }

  function reconcileJumpToMessageWindow(fetchedRows, currentRows, conversationId, initialMessageIds, hardDeletedIds, hiddenMessageIds, isRevisionNewer, compare) {
    const merged = new Map((fetchedRows || [])
      .filter(message => message?.id && message.conversation_id === conversationId
        && !hardDeletedIds.has(message.id) && !hiddenMessageIds.has(message.id))
      .map(message => [message.id, message]));
    (currentRows || [])
      .filter(message => message?.id && message.conversation_id === conversationId
        && !hardDeletedIds.has(message.id) && !hiddenMessageIds.has(message.id))
      .forEach(message => {
        const existing = merged.get(message.id);
        if (!initialMessageIds.has(message.id) || (existing && isRevisionNewer(message, existing))) {
          merged.set(message.id, message);
        }
      });
    return Array.from(merged.values()).sort(compare);
  }

  async function jumpToMessage(deps, messageId) {
    const {
      state, $, document: documentRef, supabaseClient, timelineStore, replyParentCache: injectedReplyParentCache,
      toast = () => {}, isHardDeletedMessage, pruneHardDeletedPollRows,
      isMessageRevisionNewer, compareMessagesChronologically,
      loadMessagePins = async () => true,
      loadPrivateReplyContexts = async () => true,
      messageReactions, renderMessage, renderIndex
    } = deps || {};
    if (!state || !messageId || !documentRef || !supabaseClient || !timelineStore) {
      throw new TypeError('MessageLoader.jumpToMessage requires state, document, Supabase and timelineStore');
    }
    const activeRenderIndex = getRenderIndex(state, renderIndex);
    const replyCache = injectedReplyParentCache || (state.replyMessages ||= new Map());
    if (state.hiddenMessageIdsReady !== true) {
      toast('تعذر تحميل إعدادات إخفاء الرسائل. أعد فتح المحادثة.');
      return false;
    }
    if (state.hiddenMessageIds?.has(messageId)) {
      toast('هذه الرسالة مخفية لديك');
      return false;
    }
    let row = Array.from(documentRef.querySelectorAll('.message'))
      .find(node => node.dataset.messageId === messageId);
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.classList.add('flash');
      root.setTimeout?.(() => row.classList.remove('flash'), 1500);
      return true;
    }

    const conversationId = state.active?.id;
    if (!conversationId) return false;
    if (typeof isHardDeletedMessage !== 'function' || typeof pruneHardDeletedPollRows !== 'function'
      || typeof isMessageRevisionNewer !== 'function' || typeof compareMessagesChronologically !== 'function'
      || typeof renderMessage !== 'function') {
      throw new TypeError('MessageLoader.jumpToMessage requires timeline and renderer contracts');
    }
    const userId = state.user?.id || null;
    const requestId = (Number(state.messageLoadVersion) || 0) + 1;
    state.messageLoadVersion = requestId;
    const initialMessageIds = new Set((state.messages || [])
      .filter(message => message.conversation_id === conversationId).map(message => message.id));
    const isCurrent = () => requestId === state.messageLoadVersion
      && state.active?.id === conversationId && (state.user?.id || null) === userId
      && state.hiddenMessageIdsReady === true;
    const hiddenIds = () => state.hiddenMessageIds instanceof Set ? state.hiddenMessageIds : new Set();
    const hardDeletedIds = () => state.messageHardDeletedIds?.get(conversationId) || new Set();
    const rejectHiddenTarget = () => {
      if (!state.hiddenMessageIdsReady || hiddenIds().has(messageId)) {
        state.isLoadingMessages = false;
        toast('هذه الرسالة مخفية لديك أو لم تكتمل تهيئة إعدادات الإخفاء');
        return true;
      }
      return false;
    };
    state.isLoadingMessages = true;

    try {
      let targetQuery = supabaseClient.from('chat_messages').select('*')
        .eq('conversation_id', conversationId).eq('id', messageId);
      if (state.activeChatPreference?.cleared_before) {
        targetQuery = targetQuery.gt('created_at', state.activeChatPreference.cleared_before);
      }
      const { data: target, error } = await targetQuery.maybeSingle();
      if (!isCurrent()) return false;
      if (rejectHiddenTarget()) return false;
      if (error || !target || isHardDeletedMessage(conversationId, messageId)) {
        state.isLoadingMessages = false;
        toast('تعذر العثور على الرسالة المطلوبة');
        return false;
      }
      if (!target.created_at || !target.id) {
        throw new Error('Target message is missing its chronological cursor');
      }

      const beforeFilter = 'created_at.lt.' + target.created_at
        + ',and(created_at.eq.' + target.created_at + ',id.lt.' + target.id + ')';
      const afterFilter = 'created_at.gt.' + target.created_at
        + ',and(created_at.eq.' + target.created_at + ',id.gt.' + target.id + ')';
      let beforeQuery = supabaseClient.from('chat_messages').select('*')
        .eq('conversation_id', conversationId).or(beforeFilter)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(40);
      const afterQuery = supabaseClient.from('chat_messages').select('*')
        .eq('conversation_id', conversationId).or(afterFilter)
        .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(40);
      if (state.activeChatPreference?.cleared_before) {
        beforeQuery = beforeQuery.gt('created_at', state.activeChatPreference.cleared_before);
      }
      const [beforeResult, afterResult] = await Promise.all([beforeQuery, afterQuery]);
      if (!isCurrent()) return false;
      if (rejectHiddenTarget()) return false;
      if (beforeResult.error || afterResult.error) throw beforeResult.error || afterResult.error;
      if (isHardDeletedMessage(conversationId, messageId)) {
        state.isLoadingMessages = false;
        toast('تعذر العثور على الرسالة المطلوبة');
        return false;
      }

      const rows = reconcileJumpToMessageWindow(
        [...(beforeResult.data || []), target, ...(afterResult.data || [])],
        state.messages || [], conversationId, initialMessageIds,
        hardDeletedIds(), hiddenIds(), isMessageRevisionNewer, compareMessagesChronologically
      );
      if (!rows.some(message => message.id === messageId)) {
        state.isLoadingMessages = false;
        toast('تعذر العثور على الرسالة المطلوبة');
        return false;
      }
      let timelineRows = rows;
      const nextReplyMessages = new Map();
      const replyIds = [...new Set(rows.map(message => message.reply_to)
        .filter(id => id && !rows.some(message => message.id === id)))];
      if (replyIds.length) {
        try {
          const { data: parents, error: parentError } = await supabaseClient.from('chat_messages')
            .select('id,conversation_id,sender_id,content,deleted_at,created_at')
            .eq('conversation_id', conversationId).in('id', replyIds);
          if (!isCurrent()) return false;
          if (rejectHiddenTarget()) return false;
          if (parentError) throw parentError;
          (parents || [])
            .filter(parent => parent.conversation_id === conversationId
              && !isHardDeletedMessage(conversationId, parent.id) && !hiddenIds().has(parent.id))
            .forEach(parent => nextReplyMessages.set(parent.id, parent));
        } catch (error) {
          // Reply-parent rows are presentation metadata. A failed lookup must
          // not abort the authoritative jump or leave the timeline half-committed.
          logger.warn('Optional jump-to-message reply-parent lookup failed:', error?.message || error);
        }
      }
      if (!isCurrent()) return false;
      if (rejectHiddenTarget()) return false;
      timelineRows = pruneHardDeletedPollRows(timelineRows, conversationId)
        .filter(message => !hiddenIds().has(message.id));
      if (!timelineRows.some(message => message.id === messageId)) {
        state.isLoadingMessages = false;
        toast('تعذر العثور على الرسالة المطلوبة');
        return false;
      }

      // Commit the authoritative timeline and its optional parent cache together,
      // only after the parent lookup has settled and visibility has been rechecked.
      timelineStore.replace(timelineRows, { conversationId });
      if (typeof replyCache.replace === 'function') replyCache.replace(nextReplyMessages);
      else { replyCache.clear(); for (const [id, row] of nextReplyMessages) replyCache.set(id, row); }

      const metadataResults = await Promise.allSettled([
        loadMessagePins(conversationId, requestId),
        loadPrivateReplyContexts(conversationId, rows, requestId),
        messageReactions?.load?.(conversationId, rows, requestId)
      ]);
      metadataResults.forEach((result, index) => {
        if (result.status === 'rejected') {
          logger.warn('Optional jump-to-message metadata failed:', index, result.reason?.message || result.reason);
        }
      });
      if (!isCurrent()) return false;
      if (rejectHiddenTarget()) return false;
      timelineRows = pruneHardDeletedPollRows(timelineRows, conversationId)
        .filter(message => !hiddenIds().has(message.id));
      if (!timelineRows.some(message => message.id === messageId)) {
        state.isLoadingMessages = false;
        toast('تعذر العثور على الرسالة المطلوبة');
        return false;
      }
      for (const deletedId of hardDeletedIds()) replyCache.delete(deletedId);
      timelineStore.replace(timelineRows, { conversationId });
      const area = $('messages');
      area.replaceChildren();
      activeRenderIndex.clear();
      state.renderingMessageIds.clear();
      for (const message of timelineRows) {
        if (!isCurrent()) {
          state.isLoadingMessages = false;
          return false;
        }
        if (isHardDeletedMessage(conversationId, message.id) || hiddenIds().has(message.id)) continue;
        await renderMessage(message, conversationId, requestId);
        if (isHardDeletedMessage(conversationId, message.id) || hiddenIds().has(message.id)) {
          timelineStore.remove(message.id, { conversationId });
          activeRenderIndex.delete(message.id);
          replyCache.delete(message.id);
          const deletedRow = Array.from(area.querySelectorAll('.message'))
            .find(node => node.dataset.messageId === message.id);
          if (deletedRow) deletedRow.remove();
        }
      }
      if (!isCurrent()) return false;
      timelineStore.replace(
        pruneHardDeletedPollRows(state.messages || [], conversationId)
          .filter(message => !hiddenIds().has(message.id)),
        { conversationId }
      );
      state.isLoadingMessages = false;
      row = Array.from(documentRef.querySelectorAll('.message'))
        .find(node => node.dataset.messageId === messageId);
      if (row) {
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.classList.add('flash');
        root.setTimeout?.(() => row.classList.remove('flash'), 1500);
      }
      return true;
    } catch (error) {
      if (isCurrent()) state.isLoadingMessages = false;
      logger.error('Jump to message failed:', error);
      root.BizmindDiagnostics?.capture?.(error, { category: 'messages', operation: 'jumpToMessage', sourceFile: 'modules/message-loader.js', sourceFunction: 'jumpToMessage' });
      if (isCurrent()) toast('تعذر تحميل الرسائل المحيطة بالرسالة المطلوبة');
      return false;
    }
  }

  function invalidateVisibilityBoundary(state, conversationId, timelineStore, renderIndex, replyParentCache, pinStore, historyIndex) {
    if (!state || !conversationId || state.active?.id !== conversationId
      || typeof timelineStore?.clear !== 'function') return false;
    state.messageLoadVersion = (Number(state.messageLoadVersion) || 0) + 1;
    state.messagePollGeneration = (Number(state.messagePollGeneration) || 0) + 1;
    state.messagePollBusy = false;
    state.messagePollCursor = null;
    state.messagePollLastCheckedAt = null;
    state.messagePollOffset = 0;
    state.messagePollOffsetConversationId = conversationId;
    state.messageLoadPromise = null;
    state.messageTimelineRenderOwner = null;
    state.messageTimelineCommitVersion = (Number(state.messageTimelineCommitVersion) || 0) + 1;
    state.isLoadingMessages = false;
    state.hasMoreMessages = false;
    state.loadingOlderMessages = false;
    state.loadingOlderRequestId = null;
    state.batchRenderingMessages = false;
    state.batchRenderingConversationId = null;
    if (historyIndex?.clear) historyIndex.clear(); else state.loadedHistoryIds?.clear?.();
    if (renderIndex?.clear) renderIndex.clear(); else state.messageIds?.clear?.();
    state.renderingMessageIds?.clear?.();
    if (replyParentCache?.clear) replyParentCache.clear(); else state.replyMessages?.clear?.();
    state.privateReplyContexts?.clear?.();
    if (pinStore?.clear) pinStore.clear(); else state.pinnedMessages?.clear?.();
    timelineStore.clear();
    state.messageTimelineConversationId = null;
    return true;
  }

  root.BizmindMessageLoader = Object.freeze({ loadMessages, mergeWindow, reconcileJumpToMessageWindow, jumpToMessage, invalidateVisibilityBoundary });
})(typeof window !== 'undefined' ? window : globalThis);
