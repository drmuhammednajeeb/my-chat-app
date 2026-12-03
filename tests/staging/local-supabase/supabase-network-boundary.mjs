// Cloud Supabase endpoints are never valid targets for isolated local E2E.
const CLOUD_SUPABASE_SUFFIXES = ['supabase.co', 'supabase.in', 'supabase.com'];
export const PRODUCTION_SUPABASE_HOST = 'lvkeohpuucuklagvwpnq.supabase.co';

function normalizedHostname(value) {
  return String(value || '').trim().toLowerCase().replace(/\\.$/, '');
}

export function isCloudSupabaseHost(hostname) {
  const host = normalizedHostname(hostname);
  return CLOUD_SUPABASE_SUFFIXES.some(suffix => host === suffix || host.endsWith('.' + suffix));
}

export function isCloudSupabaseUrl(value) {
  try {
    return isCloudSupabaseHost(new URL(String(value)).hostname);
  } catch {
    // Invalid destinations fail closed when evaluated by a network guard.
    return true;
  }
}

export function isProductionSupabaseUrl(value) {
  try {
    return normalizedHostname(new URL(String(value)).hostname) === PRODUCTION_SUPABASE_HOST;
  } catch {
    return false;
  }
}
