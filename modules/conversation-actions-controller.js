(function (root) {
  function create(deps = {}) {
    const state = deps.state;
    const saveUserConversationSettings = deps.saveUserConversationSettings;
    const toast = deps.toast;
    const prompt = deps.prompt;
    const windowRef = deps.window;
    const $ = deps.$;
    const openGroupManagement = deps.openGroupManagement;
    const setMessageSelectionMode = deps.setMessageSelectionMode;
    const openStarredMessages = deps.openStarredMessages;
    const toggleFavoriteConversation = deps.toggleFavoriteConversation;
    const openCustomListPicker = deps.openCustomListPicker;
    const clearActiveConversation = deps.clearActiveConversation;
    const leaveActiveGroup = deps.leaveActiveGroup;
    const getNavigationHistoryController = deps.getNavigationHistoryController;
    const groupRole = deps.groupRole;

    if (!state || typeof saveUserConversationSettings !== "function" || typeof toast !== "function"
      || typeof prompt !== "function" || !windowRef || typeof $ !== "function"
      || typeof openGroupManagement !== "function" || typeof setMessageSelectionMode !== "function"
      || typeof openStarredMessages !== "function" || typeof toggleFavoriteConversation !== "function"
      || typeof openCustomListPicker !== "function" || typeof clearActiveConversation !== "function"
      || typeof leaveActiveGroup !== "function" || typeof getNavigationHistoryController !== "function"
      || typeof groupRole !== "function") {
      throw new Error("ConversationActions requires state, preference, browser and action dependencies");
    }

    async function toggleMuteConversation() {
      const current = state.userConversationSettings.get(state.active?.id)
        || { is_muted: false, notification_tone: "default", is_favorite: false };
      const next = !current.is_muted;
      if (await saveUserConversationSettings({ is_muted: next })) {
        toast(next ? "تم كتم إشعارات هذه المحادثة" : "تم إلغاء كتم الإشعارات");
      }
    }

    async function setNotificationTone() {
      const current = state.userConversationSettings.get(state.active?.id) || { notification_tone: "default" };
      const options = [["default", "الافتراضي"], ["soft", "هادئ"], ["bell", "جرس"], ["chime", "رنين"], ["silent", "صامت"]];
      const answer = prompt("اختر نغمة الإشعار:\n" + options.map((item, index) => (index + 1) + " - " + item[1]).join("\n"),
        String(Math.max(1, options.findIndex(item => item[0] === current.notification_tone) + 1)));
      if (answer === null) return;
      const choice = options[Number(answer) - 1];
      if (!choice) return toast("اختيار غير صالح");
      if (await saveUserConversationSettings({ notification_tone: choice[0] })) {
        playNotificationTone(choice[0]);
        toast("تم تحديث نغمة الإشعار");
      }
    }

    function playNotificationTone(tone) {
      if (tone === "silent" || tone === "default") return;
      try {
        const AudioContextRef = windowRef.AudioContext || windowRef.webkitAudioContext;
        if (!AudioContextRef) return;
        const context = new AudioContextRef();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = tone === "bell" ? 880 : tone === "chime" ? 660 : 440;
        gain.gain.setValueAtTime(0.0001, context.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.06, context.currentTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.24);
        oscillator.connect(gain);
        gain.connect(context.destination);
        context.resume().catch(() => {});
        oscillator.start();
        oscillator.stop(context.currentTime + 0.25);
        oscillator.onended = () => context.close();
      } catch (_) {}
    }

    function applyGroupComposerOnOpen() {
      const role = groupRole();
      const blocked = state.active?.type === "group" && state.groupSettings?.only_admins_can_send
        && !["owner", "admin"].includes(role);
      const channelBlocked = state.active?.type === "channel" && !["owner", "admin"].includes(role);
      const input = $("messageInput");
      const sendButton = $("sendBtn");
      input.disabled = !!(blocked || channelBlocked);
      sendButton.disabled = !!(blocked || channelBlocked);
      input.placeholder = blocked ? "الإرسال متاح لمشرفي المجموعة فقط"
        : channelBlocked ? "النشر متاح لمشرفي القناة فقط" : "اكتب رسالتك هنا…";
    }

    function bindMenuActions() {
      $("groupInfoBtn").onclick = openGroupManagement;
      $("selectMessagesBtn").onclick = () => setMessageSelectionMode(!state.selectionMode);
      $("muteNotificationsBtn").onclick = toggleMuteConversation;
      $("notificationSettingsBtn").onclick = setNotificationTone;
      $("disappearingBtn").onclick = () => openGroupManagement();
      $("starredMessagesBtn").onclick = openStarredMessages;
      $("groupThemeBtn").onclick = () => openGroupManagement();
      $("favoriteConversationBtn").onclick = toggleFavoriteConversation;
      $("addToCustomListBtn").onclick = openCustomListPicker;
      $("closeConversationBtn").onclick = () => {
        const history = getNavigationHistoryController();
        if (!history?.back()) windowRef.closeActiveConversation?.();
      };
      $("clearConversationBtn").onclick = clearActiveConversation;
      $("leaveGroupBtn").onclick = leaveActiveGroup;
    }

    return Object.freeze({ bindMenuActions, toggleMuteConversation, setNotificationTone, playNotificationTone, applyGroupComposerOnOpen });
  }

  root.BizmindConversationActions = Object.freeze({ create });
})(typeof window !== "undefined" ? window : globalThis);
