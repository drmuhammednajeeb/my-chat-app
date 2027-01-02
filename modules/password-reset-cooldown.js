(function (root) {
  'use strict';

  const DEFAULT_COOLDOWN_MS = 10 * 60 * 1000;
  const DEFAULT_STORAGE_PREFIX = 'bizmindmakers-password-reset-until:';

  function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
    return String(Math.floor(total / 60)).padStart(2, '0') + ':' +
      String(total % 60).padStart(2, '0');
  }

  function create(deps) {
    const storage = deps?.storage;
    const now = typeof deps?.now === 'function' ? deps.now : null;
    const setIntervalRef = typeof deps?.setInterval === 'function' ? deps.setInterval : null;
    const clearIntervalRef = typeof deps?.clearInterval === 'function' ? deps.clearInterval : null;
    const getEmail = deps?.getEmail;
    const getButton = deps?.getButton;
    const getLabel = deps?.getLabel;
    const cooldownMs = Number.isFinite(deps?.cooldownMs) && deps.cooldownMs > 0
      ? deps.cooldownMs : DEFAULT_COOLDOWN_MS;
    const storagePrefix = typeof deps?.storagePrefix === 'string'
      ? deps.storagePrefix : DEFAULT_STORAGE_PREFIX;

    if (!storage || typeof storage.getItem !== 'function' ||
        typeof storage.setItem !== 'function' || typeof storage.removeItem !== 'function' ||
        !now || !setIntervalRef || !clearIntervalRef ||
        typeof getEmail !== 'function' || typeof getButton !== 'function' ||
        typeof getLabel !== 'function') {
      throw new TypeError('PasswordResetCooldown requires storage, clock, timer and UI dependencies');
    }

    let countdownTimer = null;

    function storageKey(email) {
      return storagePrefix + String(email || '').trim().toLowerCase();
    }

    function readExpiry(email) {
      try {
        return Number(storage.getItem(storageKey(email)) || 0) || 0;
      } catch (_) {
        return 0;
      }
    }

    function stop() {
      if (countdownTimer !== null) {
        clearIntervalRef(countdownTimer);
        countdownTimer = null;
      }
      return true;
    }

    function update() {
      const email = String(getEmail() || '').trim();
      const expiry = readExpiry(email);
      const remaining = expiry - now();
      const button = getButton();
      const label = getLabel();

      if (remaining > 0) {
        if (button) {
          button.disabled = true;
          button.textContent = 'يمكنك إعادة الإرسال بعد';
        }
        if (label) {
          label.hidden = false;
          label.innerHTML = 'يرجى الانتظار <strong>' + formatRemaining(remaining) + '</strong> قبل طلب رابط جديد.';
        }
        if (countdownTimer === null) countdownTimer = setIntervalRef(update, 1000);
      } else {
        if (button) {
          button.disabled = false;
          button.textContent = 'نسيت كلمة المرور؟';
        }
        if (label) {
          label.hidden = true;
          label.textContent = '';
        }
        if (expiry) {
          try { storage.removeItem(storageKey(email)); } catch (_) {}
        }
        stop();
      }
      return remaining > 0;
    }

    function start(email) {
      try {
        storage.setItem(storageKey(email), String(now() + cooldownMs));
      } catch (_) {
        throw new Error('تعذر حفظ مؤقت الحماية في المتصفح. فعّل التخزين المحلي ثم أعد المحاولة.');
      }
      update();
      stop();
      countdownTimer = setIntervalRef(update, 1000);
      return readExpiry(email);
    }

    function dispose() {
      stop();
      return true;
    }

    return Object.freeze({ readExpiry, update, start, stop, dispose });
  }

  root.BizmindPasswordResetCooldown = Object.freeze({ create, formatRemaining });
})(typeof window !== 'undefined' ? window : globalThis);
