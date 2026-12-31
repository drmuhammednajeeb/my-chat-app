/* Supabase Auth boundary: expose only the authentication operations used by the app. */
(function (root) {
  'use strict';
  function create(dependencies) {
    const client = dependencies?.supabaseClient;
    const auth = client?.auth;
    if (!auth) throw new TypeError('AuthService requires an injected Supabase client with auth');
    const required = ['getSession', 'signUp', 'signInWithPassword', 'signOut', 'resetPasswordForEmail', 'resend', 'onAuthStateChange'];
    for (const method of required) {
      if (typeof auth[method] !== 'function') throw new TypeError('AuthService requires auth.' + method);
    }
    function invoke(method, args) {
      return Promise.resolve().then(() => auth[method](...args)).then(result => {
        if (result?.error) root.BizmindDiagnostics?.captureResult?.(result, {
          category: 'auth', operation: method
        });
        return result;
      }, error => {
        root.BizmindDiagnostics?.capture?.(error, {
          category: 'auth', operation: method, sourceFile: 'services/auth-service.js', sourceFunction: 'AuthService.' + method
        });
        throw error;
      });
    }
    return Object.freeze({
      getSession: (...args) => invoke('getSession', args),
      signUp: (...args) => invoke('signUp', args),
      signInWithPassword: (...args) => invoke('signInWithPassword', args),
      signOut: (...args) => invoke('signOut', args),
      resetPasswordForEmail: (...args) => invoke('resetPasswordForEmail', args),
      resend: (...args) => invoke('resend', args),
      onAuthStateChange: (...args) => auth.onAuthStateChange(...args)
    });
  }
  root.BizmindAuthService = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
