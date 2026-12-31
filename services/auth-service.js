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
      const diagnostics = root.BizmindDiagnostics;
      const stageName = method === 'signInWithPassword' || method === 'signUp'
        ? 'authentication'
        : method === 'getSession'
          ? 'session_restore'
          : method === 'signOut'
            ? 'logout'
            : 'authentication';
      const stage = diagnostics?.beginStage?.(stageName, {
        category: 'auth', operation: method, component: 'AuthService'
      });
      return Promise.resolve().then(() => auth[method](...args)).then(result => {
        if (result?.error) {
          if (stage) diagnostics.failStage(stage, result.error, { category: 'auth', operation: method });
          else diagnostics?.captureResult?.(result, { category: 'auth', operation: method });
        } else if (stage) diagnostics.completeStage(stage);
        return result;
      }, error => {
        if (stage) diagnostics.failStage(stage, error, { category: 'auth', operation: method });
        else diagnostics?.capture?.(error, {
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
