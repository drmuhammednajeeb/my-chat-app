/* BizmindMakers Chat Pro service worker
 * Cache only the application shell and version-pinned static CDN assets.
 * Never cache Supabase/API requests, authenticated data, or user messages.
 */
const CACHE_PREFIX = "ultra-chat-pro";
/* v126 adds the authentication mode controller to the offline shell. */
const CACHE_VERSION = "v126";
const SHELL_CACHE = `${CACHE_PREFIX}-shell-${CACHE_VERSION}`;
const CDN_CACHE = `${CACHE_PREFIX}-cdn-${CACHE_VERSION}`;
const CDN_ORIGINS = new Set([
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://fonts.googleapis.com",
  "https://fonts.gstatic.com"
]);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const base = self.registration.scope;
    await cache.addAll([
      new URL("./", base).href,
      new URL("./index.html", base).href,
      new URL("./services/auth-service.js", base).href,
      new URL("./services/chat-message-repository.js", base).href,
      new URL("./services/realtime-service.js", base).href,
      new URL("./manifest.json", base).href,
      new URL("./modules/runtime-config.js", base).href,
      new URL("./modules/password-strength.js", base).href,
      new URL("./modules/signup-name-validation.js", base).href,
      new URL("./modules/password-reset-cooldown.js", base).href,
      new URL("./modules/password-reset-request.js", base).href,
      new URL("./modules/auth-mode-controller.js", base).href,
      new URL("./lazy-module-loader.js", base).href,
      new URL("./modules/conversation-search.js", base).href,
      new URL("./modules/performance-analytics.js", base).href,
      new URL("./services/diagnostics-service.js", base).href,
      new URL("./modules/diagnostics-controller.js", base).href,
      new URL("./modules/notifications-controller.js", base).href,
      new URL("./modules/conversation-workspace.js", base).href,
      new URL("./modules/user-directory-query-policy.js", base).href,
      new URL("./services/user-directory-service.js", base).href,
      new URL("./modules/user-directory-data-controller.js", base).href,
      new URL("./modules/user-directory-view-controller.js", base).href,
      new URL("./modules/conversation-navigation-controller.js", base).href,
      new URL("./modules/conversation-lifecycle-controller.js", base).href,
      new URL("./modules/navigation-history-controller.js", base).href,
      new URL("./modules/conversation-actions-controller.js", base).href,
      new URL("./modules/conversation-read-state.js", base).href,
      new URL("./modules/team-search-state.js", base).href,
      new URL("./modules/group-settings-state.js", base).href,
      new URL("./modules/conversation-realtime-controller.js", base).href,
      new URL("./modules/conversation-realtime-events.js", base).href,
      new URL("./modules/personal-chat-realtime-events.js", base).href,
      new URL("./modules/list-pane-state-controller.js", base).href,
      new URL("./modules/workspace-host-controller.js", base).href,
      new URL("./modules/conversation-organization-controller.js", base).href,
      new URL("./modules/conversation-composer-view.js", base).href,
      new URL("./modules/composer-attachment-state.js", base).href,
      new URL("./modules/conversation-drafts.js", base).href,
      new URL("./icon-192.png", base).href,
      new URL("./icon-512.png", base).href,
      new URL("./icon-1024.png", base).href,
      new URL("./apple-touch-icon.png", base).href,
      new URL("./membership.js", base).href,
      new URL("./membership.css", base).href,
      new URL("./modules/app-shell.css", base).href,
      new URL("./modules/conversation-menu-ux.css", base).href,
      new URL("./conversation-menu-ux.js", base).href,
      new URL("./modules/loading-diagnostics.css", base).href,
      new URL("./modules/interface-polish.css", base).href,
      new URL("./modules/user-directory-dashboard.css", base).href,
      new URL("./modules/message-interactions.css", base).href,
      new URL("./modules/notifications-center.css", base).href,
      new URL("./modules/composer-layout.css", base).href,
      new URL("./modules/theme-and-workspace.css", base).href,
      new URL("./modules/responsive-layout.css", base).href,
      new URL("./modules/directory-identity.css", base).href,
      new URL("./modules/application-shell.css", base).href,
      new URL("./styles/theme-tokens.css", base).href,
      new URL("./app-overrides.css", base).href,
      new URL("./modules/backup-restore.js", base).href,
      new URL("./modules/audio-player.js", base).href,
      new URL("./modules/audio-player.css", base).href,
      new URL("./modules/app-updater.js", base).href,
      new URL("./modules/auth-error-messages.js", base).href,
      new URL("./modules/auth-light.js", base).href,
      new URL("./modules/auth-light.css", base).href,
      new URL("./modules/app-updater.css", base).href,
      new URL("./modules/voice-recorder.js", base).href,
      new URL("./modules/voice-recorder.css", base).href,
      new URL("./modules/message-timeline-store.js", base).href,
      new URL("./modules/message-render-index.js", base).href,
      new URL("./modules/message-reply-parent-cache.js", base).href,
      new URL("./modules/message-pin-store.js", base).href,
      new URL("./modules/message-history-index.js", base).href,
      new URL("./modules/message-loader.js", base).href,
      new URL("./modules/older-message-loader.js", base).href,
      new URL("./modules/message-render-preparation.js", base).href,
      new URL("./modules/message-lifecycle.js", base).href,
      new URL("./modules/user-settings-theme-controller.js", base).href,
      new URL("./modules/session-identity-controller.js", base).href,
      new URL("./modules/team-state-controller.js", base).href,
      new URL("./modules/group-membership-history-controller.js", base).href,
      new URL("./modules/message-timeline-renderer.js", base).href,
      new URL("./modules/message-bubble-structure.js", base).href,
      new URL("./modules/message-text-sticker-renderer.js", base).href,
      new URL("./modules/message-media-presentation.js", base).href,
      new URL("./modules/message-options-presentation.js", base).href,
      new URL("./modules/message-gesture-presentation.js", base).href,
      new URL("./modules/message-status-presentation.js", base).href,
      new URL("./modules/message-pin-presentation.js", base).href,
      new URL("./modules/custom-lists-view.js", base).href,
      new URL("./modules/custom-lists-controller.js", base).href,
      new URL("./modules/message-reactions.js", base).href,
      new URL("./modules/message-reactions.css", base).href,
      new URL("./modules/conversation-image-policy.js", base).href,
      new URL("./modules/profile-status-and-conversation-images.js", base).href,
      new URL("./modules/profile-status-and-conversation-images.css", base).href,
      new URL("./modules/status-workspace.js", base).href,
      new URL("./modules/status-workspace.css", base).href,
      new URL("./modules/boot-screen.css", base).href,
      new URL("./modules/custom-list-editor.css", base).href
    ]);
  })());
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, CDN_CACHE]);
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith(CACHE_PREFIX + "-") && !keep.has(key))
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (CDN_ORIGINS.has(url.origin)) {
    event.respondWith((async () => {
      const cache = await caches.open(CDN_CACHE);
      const cached = await cache.match(request);
      const network = fetch(request).then(response => {
        if (response && (response.ok || response.type === "opaque")) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      });
      if (cached) {
        network.catch(() => {});
        return cached;
      }
      try {
        return await network;
      } catch {
        return new Response("", {
          status: 503,
          statusText: "Offline static asset unavailable"
        });
      }
    })());
    return;
  }

  if (url.origin !== self.location.origin) return;

  const scopeUrl = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scopeUrl.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          cache.put(new URL("./index.html", scopeUrl).href, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        return (await cache.match(new URL("./index.html", scopeUrl).href))
          || (await cache.match(new URL("./", scopeUrl).href))
          || new Response("أنت غير متصل بالإنترنت. أعد الاتصال لفتح BizmindMakers Chat Pro.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
      }
    })());
    return;
  }

  if (url.pathname.endsWith("/deployment-config.js")) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: "no-store" });
        if (!response || !response.ok) return response;
        const headers = new Headers(response.headers);
        headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
        headers.set("Pragma", "no-cache");
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      } catch (_) {
        return new Response("", { status: 503, statusText: "Runtime configuration unavailable", headers: { "Cache-Control": "no-store" } });
      }
    })());
    return;
  }

  const isShellAsset = url.pathname.endsWith("/manifest.json")
    || url.pathname.endsWith("/modules/runtime-config.js")
    || url.pathname.endsWith("/icons/ultra-chat.svg");
  if (!isShellAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
    return response;
  })());
});
