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
    return Object.freeze({
      getSession: (...args) => auth.getSession(...args),
      signUp: (...args) => auth.signUp(...args),
      signInWithPassword: (...args) => auth.signInWithPassword(...args),
      signOut: (...args) => auth.signOut(...args),
      resetPasswordForEmail: (...args) => auth.resetPasswordForEmail(...args),
      resend: (...args) => auth.resend(...args),
      onAuthStateChange: (...args) => auth.onAuthStateChange(...args)
    });
  }
  root.BizmindAuthService = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
