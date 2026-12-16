(function (root) {
  'use strict';

  function create(deps) {
    const state = deps?.state;
    const supabaseClient = deps?.supabaseClient;
    const document = deps?.document;
    const window = deps?.window || root;
    const $ = deps?.$;
    const toast = deps?.toast || (() => {});

    if (!state || !supabaseClient || !document || typeof $ !== 'function') {
      throw new TypeError('UserSettingsThemeController requires state, supabaseClient, document and $');
    }

    const APP_THEME_KEY = 'bizmindmakers-chat-theme';
    let appThemePreference = window.__BIZMIND_THEME_PREFERENCE__ || 'system';
    const appThemeMedia = window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
    let initialized = false;

    function applyAppTheme(theme, save = false) {
      const resolved = theme === 'system'
        ? (appThemeMedia?.matches ? 'dark' : 'light')
        : theme;
      const rootElement = document.documentElement;
      rootElement.classList.toggle('dark', resolved === 'dark');
      rootElement.classList.toggle('light', resolved === 'light');
      rootElement.dataset.theme = resolved;
      rootElement.style.colorScheme = resolved;

      if (save) {
        appThemePreference = theme;
        try {
          if (theme === 'system') window.localStorage.removeItem(APP_THEME_KEY);
          else window.localStorage.setItem(APP_THEME_KEY, theme);
        } catch (error) {
          console.warn('Theme preference storage unavailable:', error);
        }
      }

      const button = $('appThemeToggle');
      if (button) {
        button.innerHTML = resolved === 'dark'
          ? '<i class="ph ph-sun"></i>'
          : '<i class="ph ph-moon"></i>';
        button.title = resolved === 'dark'
          ? 'التبديل إلى الوضع الساطع'
          : 'التبديل إلى الوضع المظلم';
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-pressed', String(resolved === 'dark'));
      }
    }

    function resetUserSettings() {
      state.userSettings = {};
      return true;
    }

    async function loadUserSettings() {
      const userId = state.user?.id;
      if (!userId) return false;

      try {
        const { data, error } = await supabaseClient
          .from('user_settings')
          .select('settings')
          .eq('user_id', userId)
          .maybeSingle();
        if (error) throw error;
        if (state.user?.id !== userId) return false;

        const settings = data?.settings
          && typeof data.settings === 'object'
          && !Array.isArray(data.settings)
          ? data.settings
          : {};
        state.userSettings = settings;

        if (['dark', 'light', 'system'].includes(settings.theme)) {
          appThemePreference = settings.theme;
          applyAppTheme(settings.theme, true);
        }
        return true;
      } catch (error) {
        console.warn('Account settings could not be loaded:', error?.message || error);
        return false;
      }
    }

    async function saveUserSetting(key, value) {
      const userId = state.user?.id;
      if (!userId) return false;

      const { data, error } = await supabaseClient.rpc('patch_my_user_settings', {
        p_patch: { [key]: value }
      });
      if (error) throw error;
      if (state.user?.id !== userId) return false;

      state.userSettings = data && typeof data === 'object' && !Array.isArray(data)
        ? data
        : { ...(state.userSettings || {}), [key]: value };
      return true;
    }

    function toggleAppTheme() {
      const current = document.documentElement.dataset.theme || 'light';
      const next = current === 'dark' ? 'light' : 'dark';
      applyAppTheme(next, true);
      void saveUserSetting('theme', next).catch(error => {
        console.warn('Theme preference sync failed:', error);
        toast('تم تغيير المظهر على هذا الجهاز، وتعذرت مزامنته مع حسابك');
      });
    }

    function handleSystemThemeChange() {
      if (appThemePreference === 'system') applyAppTheme('system', false);
    }

    function handleStorage(event) {
      if (event.key !== APP_THEME_KEY) return;
      const next = event.newValue === 'dark' || event.newValue === 'light'
        ? event.newValue
        : 'system';
      appThemePreference = next;
      applyAppTheme(next, false);
    }

    function initialize() {
      if (initialized) return false;
      initialized = true;
      $('appThemeToggle')?.addEventListener('click', toggleAppTheme);
      if (appThemeMedia) {
        if (appThemeMedia.addEventListener) {
          appThemeMedia.addEventListener('change', handleSystemThemeChange);
        } else if (appThemeMedia.addListener) {
          appThemeMedia.addListener(handleSystemThemeChange);
        }
      }
      window.addEventListener('storage', handleStorage);
      applyAppTheme(appThemePreference, false);
      return true;
    }

    function dispose() {
      if (!initialized) return false;
      initialized = false;
      $('appThemeToggle')?.removeEventListener('click', toggleAppTheme);
      if (appThemeMedia) {
        if (appThemeMedia.removeEventListener) {
          appThemeMedia.removeEventListener('change', handleSystemThemeChange);
        } else if (appThemeMedia.removeListener) {
          appThemeMedia.removeListener(handleSystemThemeChange);
        }
      }
      window.removeEventListener('storage', handleStorage);
      return true;
    }

    return {
      initialize,
      dispose,
      applyAppTheme,
      resetUserSettings,
      loadUserSettings,
      saveUserSetting,
      toggleAppTheme
    };
  }

  root.BizmindUserSettingsThemeController = { create };
})(typeof window !== 'undefined' ? window : globalThis);
