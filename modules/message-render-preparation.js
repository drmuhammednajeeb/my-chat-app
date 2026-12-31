/* Data preparation for message rendering. No DOM nodes or message actions are created here. */
(function (root) {
  "use strict";

  function create() {
    async function prepare(options) {
      const input = options || {};
      const message = input.message;
      const isCurrent = input.isCurrent;
      const isHardDeleted = typeof input.isHardDeletedMessage === "function" ? input.isHardDeletedMessage : () => false;
      const replyCache = input.replyParentCache || input.replyMessages;
      if (!message || !message.id || typeof isCurrent !== "function" || !isCurrent() || isHardDeleted(message.id)) return null;

      const conversation = input.conversation || {};
      const members = Array.isArray(conversation.members) ? conversation.members : [];
      const sender = members.find(member => member && member.user_id === message.sender_id);
      const prepared = {
        day: new Date(message.created_at).toLocaleDateString("ar-SA", {
          weekday: "long", day: "numeric", month: "long"
        }),
        senderName: sender && sender.profile && sender.profile.display_name || "عضو",
        privateReply: null,
        reply: null,
        attachment: null
      };

      const privateContext = input.privateReplyContexts && typeof input.privateReplyContexts.get === "function"
        ? input.privateReplyContexts.get(message.id)
        : null;
      if (conversation.type === "direct" && privateContext && !message.deleted_at) {
        prepared.privateReply = Object.freeze({ quotedContent: privateContext.quoted_content });
      }

      if (message.reply_to && !message.deleted_at) {
        const hiddenParent = input.hiddenMessageIds && typeof input.hiddenMessageIds.has === "function"
          && input.hiddenMessageIds.has(message.reply_to);
        let parent = hiddenParent ? null : ((Array.isArray(input.messages) ? input.messages.find(item => item && item.id === message.reply_to) : null)
          || (replyCache && typeof replyCache.get === "function" ? replyCache.get(message.reply_to) : null));
        if (parent && isHardDeleted(parent.id)) {
          replyCache?.delete?.(parent.id);
          parent = null;
        }

        if (!parent && !hiddenParent) {
          try {
            const result = await input.supabaseClient
              .from("chat_messages")
              .select("id,conversation_id,sender_id,content,deleted_at,created_at")
              .eq("conversation_id", input.conversationId || conversation.id)
              .eq("id", message.reply_to)
              .maybeSingle();
            if (!isCurrent()) return null;
            if (!result.error && result.data && !isHardDeleted(result.data.id)
              && result.data.conversation_id === (input.conversationId || conversation.id)) {
              parent = result.data;
              if (replyCache && typeof replyCache.set === "function") {
                replyCache.set(parent.id, parent);
              }
            } else if (result.error && typeof input.warn === "function") {
              root.BizmindDiagnostics?.capture?.(result.error, { category: "messages", operation: "load-reply-parent", sourceFile: "modules/message-render-preparation.js", sourceFunction: "prepare" });
              input.warn("Reply parent could not be loaded:", result.error.message);
            }
          } catch (error) {
            if (!isCurrent()) return null;
            root.BizmindDiagnostics?.capture?.(error, { category: "messages", operation: "load-reply-parent", sourceFile: "modules/message-render-preparation.js", sourceFunction: "prepare" });
            if (typeof input.warn === "function") {
              input.warn("Reply parent could not be loaded:", error && error.message || error);
            }
          }
        }

        const parentMember = members.find(member => member && member.user_id === (parent && parent.sender_id));
        const senderLabel = parent && parent.sender_id === input.currentUserId
          ? "أنت"
          : parentMember && parentMember.profile && parentMember.profile.display_name || "رد على رسالة";
        const preview = hiddenParent ? "رسالة مخفية لديك" : (typeof input.messagePreview === "function"
          ? input.messagePreview(parent)
          : "رسالة غير متاحة");
        prepared.reply = Object.freeze({
          targetId: message.reply_to,
          senderLabel,
          preview
        });
      }

      if (message.attachment_path && !message.deleted_at) {
        const result = await input.supabaseClient
          .storage
          .from("chat-media")
          .createSignedUrl(message.attachment_path, 3600);
        if (!isCurrent()) return null;
        prepared.attachment = Object.freeze({
          signedUrl: result.error ? null : result.data.signedUrl,
          error: result.error || null
        });
      }

      return Object.freeze(prepared);
    }

    return Object.freeze({ prepare });
  }

  root.BizmindMessageRenderPreparation = Object.freeze({ create });
})(typeof window !== "undefined" ? window : globalThis);
