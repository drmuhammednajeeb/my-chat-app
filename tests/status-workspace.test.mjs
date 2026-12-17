import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../index.html');
const client = read('../modules/status-workspace.js');
const navigation = read('../modules/conversation-navigation-controller.js');
const css = read('../modules/status-workspace.css');
const videoSql = read('../supabase/migrations/20261112091605_profile_status_video_media.sql');
const combinedSql = read('../supabase/migrations/20261112103237_allow_combined_profile_status_content_and_media.sql');
const baseSql = read('../supabase/migrations/20261112091557_profile_status_and_conversation_images.sql');
const viewerSql = read('../supabase/migrations/20261207090000_profile_status_viewers_secure_tracking.sql');
const audienceSql = read('../supabase/migrations/20261207100000_profile_status_audience_privacy.sql');

test('status workspace parses as an isolated classic browser module', () => {
  assert.doesNotThrow(() => new vm.Script(client, { filename: 'status-workspace.js' }));
  assert.match(client, /window\.BizmindStatusWorkspace/);
  assert.doesNotMatch(client, /from\(['"]chat_messages['"]\)/);
});

test('status workspace is mounted with explicit navigation and a return path', () => {
  assert.match(html, /id="statusTab"/);
  assert.match(html, /id="statusPage"/);
  assert.match(html, /statusPageBack/);
  assert.match(html, /statusPagePublish/);
  assert.match(html, /status-workspace\.css/);
  assert.match(html, /status-workspace\.js/);
  assert.match(html, /setSidebarView\('status'\)/);
  assert.match(css, /\.status-page/);
  assert.match(css, /\.status-viewer-list\[hidden\],\.status-composer-preview\[hidden\]\{display:none\}/);
});

test('publishing accepts text, media, or both and enforces client-side limits', () => {
  assert.match(client, /MAX_TEXT=280/);
  assert.match(client, /MAX_BYTES=25\*1024\*1024/);
  assert.match(client, /video\/mp4/);
  assert.match(client, /video\/webm/);
  assert.match(client, /video\/quicktime/);
  assert.match(client, /upsert:false/);
  assert.match(client, /p_content:content\\|\\|null,p_image_path:path,p_media_type:mediaType/);
  assert.doesNotMatch(client, /content&&file/);
  assert.match(client, /createSignedUrl\(row\.image_path,60\)/);
});

test('profile relation is explicit and status refreshes are not dropped during concurrent loads', () => {
  assert.match(client, /profile:profiles!profile_statuses_user_id_fkey/);
  assert.match(client, /refreshQueued=true/);
  assert.match(client, /loadEpoch\+\+/);
  assert.match(client, /table:'profile_statuses'/);
  assert.match(client, /visibilitychange/);
  assert.match(client, /window.addEventListener\('focus'/);
});

test('video migration keeps private storage and strict media/path validation', () => {
  assert.ok(videoSql.includes("media_type in ('image','video')"));
  assert.ok(videoSql.includes('file_size_limit=26214400'));
  assert.ok(videoSql.includes('public=false'));
  assert.match(videoSql, /video\/mp4[\s\S]*?video\/webm[\s\S]*?video\/quicktime/);
  assert.match(videoSql, /profile_statuses_image_path_check/);
});

test('combined content/media migration preserves active-member and owner checks', () => {
  assert.match(combinedSql, /content is not null or image_path is not null/);
  assert.match(combinedSql, /content is null or char_length\(btrim\(content\)\) between 1 and 280/);
  assert.match(combinedSql, /media_type in \('image', 'video'\)/);
  assert.match(combinedSql, /user_id = \(select auth\.uid\(\)\)/);
  assert.match(combinedSql, /is_active_member/);
  assert.ok(combinedSql.includes(String.raw`{36}\.`));
});

test('base status schema retains 24-hour expiry, RLS, and private bucket policies', () => {
  assert.match(baseSql, /new\.expires_at := new\.created_at \+ interval '24 hours'/);
  assert.match(baseSql, /Users create own profile statuses/);
  assert.match(baseSql, /Users delete own profile statuses/);
  assert.match(baseSql, /values \('profile-status-media', 'profile-status-media', false/);
  assert.match(baseSql, /Read active profile status media/);
});

test('status module remains part of the repository storage inventory input', async () => {
  const inventory = read('../tests/staging/local-supabase/build-database-object-inventory.mjs');
  assert.match(inventory, /statusWorkspaceJs/);
  assert.match(inventory, /profileMediaJs \+ '\\n' \+ statusWorkspaceJs/);
});

test('status workspace binds Realtime to the active account and retries recoverable disconnects', () => {
  assert.match(client, /channelUserId/);
  assert.match(client, /function stopRealtime\(\)/);
  assert.match(client, /function scheduleRealtimeRetry\(uid,generation\)/);
  assert.match(client, /status==='CHANNEL_ERROR'\|\|status==='TIMED_OUT'\|\|status==='CLOSED'/);
  assert.match(client, /Math\.min\(30000,1000\*Math\.pow\(2,realtimeRetryAttempt\+\+\)\)/);
  assert.match(client, /generation===channelGeneration&&actor\(\)===uid&&isOpen\(\)/);
  assert.match(client, /realtimeService\.subscribe/);
  assert.match(client, /key:'status-workspace:'\+uid/);
  assert.doesNotMatch(client, /supabaseClient\.(?:channel|removeChannel)\s*\(/);
});

test('status loading and polling run only while the workspace is active', () => {
  assert.match(client, /if\(!uid\|\|!isOpen\(\)\)return/);
  assert.match(client, /if\(actor\(\)&&isOpen\(\)&&document\.visibilityState==='visible'\)/);
  assert.match(client, /function closeWorkspace\(\)/);
  assert.match(client, /stopRealtime\(\);clearRefreshTimer\(\)/);
  assert.doesNotMatch(client, /if\(actor\(\)\)\{subscribe\(\);ensureTimer\(\);void load\(\)\}/);
});

test('status navigation closes the workspace outside the status tab and preserves mobile return accessibility', () => {
  assert.match(navigation, /if\(view!=='status'\)window\.BizmindStatusWorkspace\?\.close\?\.\(\)/);
  assert.match(html, /statusPageBack/);
  assert.match(html, /id="statusPage"[\s\S]*?aria-hidden="true"/);
  assert.match(navigation, /\$\('statusPage'\)\.setAttribute\('aria-hidden',String\(!status\)\)/);
});

test('successful account entry restores status navigation after an auth identity transition', () => {
  assert.match(client, /if\(result&&state\.sidebarView==='status'\)\{open\(\)\}/);
  assert.match(client, /if\(actor\(\)!==session\.user\.id\)\{sessionGeneration\+\+;closeWorkspace\(\);grouped=new Map\(\);return\}/);
});

test('status views are recorded once per distinct viewer and disclosed only to the owner', () => {
  assert.match(client, /record_profile_status_view/);
  assert.match(client, /get_profile_status_viewers/);
  assert.match(client, /if\(viewerUser!==actor\(\)\)void recordStatusView\(row,seq\)/);
  assert.match(client, /viewerUser===actor\(\)/);
  assert.match(client, /status-viewer-list/);
  assert.match(viewerSql, /create table if not exists public\.profile_status_views/);
  assert.match(viewerSql, /primary key \(status_id, viewer_id\)/);
  assert.match(viewerSql, /on conflict \(status_id, viewer_id\)/);
  assert.match(viewerSql, /v_owner is distinct from v_actor/);
  assert.match(viewerSql, /expires_at > v_now/);
  assert.match(viewerSql, /alter table public\.profile_status_views enable row level security/);
  assert.match(viewerSql, /revoke all on public\.profile_status_views from public, anon, authenticated/);
  assert.match(viewerSql, /grant execute on function public\.get_profile_status_viewers\(uuid\) to authenticated/);
  assert.doesNotMatch(viewerSql, /grant\s+(?:select|insert|update|delete|all).*profile_status_views/i);
});

test('status controls use semantic theme tokens and keep icon color aligned with its label', () => {
  assert.match(css, /\.status-primary\{background:var\(--button-primary-bg\);color:var\(--button-primary-text\)\}/);
  assert.match(css, /\.status-secondary\{background:var\(--panel2\);color:var\(--text\)/);
  assert.match(css, /\.status-danger\{background:var\(--danger-bg\);color:var\(--danger-text\)/);
  assert.match(css, /\.status-modal\{[^}]*background:var\(--overlay-scrim\)/);
  assert.match(css, /\.sidebar-tabs #statusTab i\{color:inherit\}/);
  assert.match(css, /:focus-visible/);
  assert.doesNotMatch(css, /#(?:[0-9a-f]{3,8})\b|rgba?\(/i);
});

test('status primary, secondary, muted, and danger text meet WCAG AA in light and dark chat palettes', () => {
  const tokens = read('../styles/theme-tokens.css');
  const selectors = [
    /:root\s*\{([^}]*)\}/,
    /html\.dark\s*\{([^}]*)\}/,
    /#chat\.chat\[data-chat-theme="light"\]\s*\{([^}]*)\}/,
    /#chat\.chat\[data-chat-theme="dark"\]\s*\{([^}]*)\}/
  ];
  const parseColor = value => {
    const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
    if (hex) return [...hex[1].match(/../g)].map(part => parseInt(part, 16));
    const rgba = value.trim().match(/^rgba?\(([^)]+)\)$/i);
    assert.ok(rgba, 'unsupported theme color: ' + value);
    return rgba[1].split(',').slice(0, 3).map(part => Number(part.trim()));
  };
  const composite = (foreground, background, alpha) =>
    foreground.map((channel, index) => Math.round(channel * alpha + background[index] * (1 - alpha)));
  const luminance = color => {
    const channels = color.map(channel => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const ratio = (a, b) => {
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  for (const selector of selectors) {
    const block = tokens.match(selector)?.[1];
    assert.ok(block, 'missing theme token scope');
    const get = name => {
      const match = block.match(new RegExp('--' + name + ':([^;]+)'));
      assert.ok(match, 'missing --' + name);
      return match[1].trim();
    };
    const primaryRatio = ratio(parseColor(get('button-primary-bg')), parseColor(get('button-primary-text')));
    const secondaryRatio = ratio(parseColor(get('panel2')), parseColor(get('text')));
    const mutedRatio = ratio(parseColor(get('panel')), parseColor(get('muted')));
    const dangerBackground = get('danger-bg');
    const dangerBase = parseColor(get('panel2'));
    const dangerParsed = dangerBackground.startsWith('rgba')
      ? composite(parseColor(dangerBackground), dangerBase, Number(dangerBackground.match(/,\s*([0-9.]+)\s*\)$/)?.[1]))
      : parseColor(dangerBackground);
    const dangerRatio = ratio(dangerParsed, parseColor(get('danger-text')));
    assert.ok(primaryRatio >= 4.5, 'primary action contrast is ' + primaryRatio.toFixed(2));
    assert.ok(secondaryRatio >= 4.5, 'secondary action contrast is ' + secondaryRatio.toFixed(2));
    assert.ok(mutedRatio >= 4.5, 'muted text contrast is ' + mutedRatio.toFixed(2));
    assert.ok(dangerRatio >= 4.5, 'danger action contrast is ' + dangerRatio.toFixed(2));
  }
});

test('status composer supports all-members and selected-only audience with atomic publication', () => {
  assert.match(client, /get_profile_status_audience_candidates/);
  assert.match(client, /create_profile_status/);
  assert.match(client, /statusAudienceMode/);
  assert.match(client, /statusAudienceList/);
  assert.match(client, /audienceMode==='selected'/);
  assert.match(client, /اختر شخصاً واحداً على الأقل لمشاهدة الحالة/);
  assert.match(client, /p_audience_user_ids:selectedIds/);
  assert.match(audienceSql, /create table if not exists public\.profile_status_audience/);
  assert.match(audienceSql, /audience_mode in \('all','selected'\)/);
  assert.match(audienceSql, /create or replace function public\.create_profile_status/);
  assert.match(audienceSql, /create or replace function public\.get_profile_status_audience_candidates/);
  assert.match(audienceSql, /p_audience_mode = 'selected'/);
  assert.match(audienceSql, /revoke insert on public\.profile_statuses from authenticated/);
  assert.match(audienceSql, /app_private\.can_view_profile_status\(id\)/);
  assert.match(audienceSql, /app_private\.can_view_profile_status\(s\.id\)/);
  assert.match(audienceSql, /revoke all on public\.profile_status_audience from public, anon, authenticated/);
  assert.match(audienceSql, /grant execute on function public\.create_profile_status\(text,text,text,text,uuid\[\]\) to authenticated/);
  assert.match(audienceSql, /not app_private\.can_view_profile_status\(p_status_id\)/);
  assert.doesNotMatch(audienceSql, /grant\s+(?:select|insert|update|delete|all).*profile_status_audience/i);
});

test('status audience fixture covers selected recipient, excluded member, media, and direct-insert denial', () => {
  const fixture = read('../tests/staging/local-supabase/fixtures/profile-status-audience.runtime.test.sql');
  assert.match(fixture, /selected recipient/i);
  assert.match(fixture, /excluded member/i);
  assert.match(fixture, /storage\.objects/);
  assert.match(fixture, /Direct status INSERT bypassed/);
  assert.match(fixture, /rollback/i);
});


test('status publication is fenced across sign-out and account replacement', () => {
  assert.match(client, /sessionGeneration=0/);
  assert.match(client, /isCurrentSession=\(uid,generation\)=>actor\(\)===uid&&sessionGeneration===generation/);
  assert.match(client, /const id=crypto\.randomUUID\(\),generation=sessionGeneration/);
  assert.match(client, /if\(!isCurrentSession\(uid,generation\)\|\|composerSeq!==composerRequest\|\|!\$\('statusComposer'\)[?]?[.]classList[.]contains\('open'\)\)\{[\s\S]*?if\(actor\(\)===uid\)[\s\S]*?Stale status upload cleanup failed/);
  assert.match(client, /if\(path&&!persisted\)\{if\(actor\(\)===uid\)/);
  assert.match(client, /persisted=true;\s*if\(!isCurrentSession\(uid,generation\)\|\|composerSeq!==composerRequest\)return/);
  assert.match(client, /if\(path&&!persisted\)/);
  assert.match(client, /function reset\(\)\{\s*sessionGeneration\+\+;closeWorkspace\(\)/);
  assert.match(client, /if\(actor\(\)!==session\.user\.id\)\{sessionGeneration\+\+;closeWorkspace\(\)/);
});


test('status audience candidate lookup cannot update a composer after session replacement', () => {
  assert.match(client, /async function compose\(\)\{\s*const composerUid=actor\(\),composerGeneration=sessionGeneration,composerSeq=\+\+composerRequest/);
  assert.match(client, /get_profile_status_audience_candidates'\);\s*if\(!isCurrentSession\(composerUid,composerGeneration\)\|\|composerSeq!==composerRequest\|\|!m[.]classList[.]contains\('open'\)\)return/);
  assert.match(client, /catch\(error\)\{\s*if\(!isCurrentSession\(composerUid,composerGeneration\)\|\|composerSeq!==composerRequest\|\|!m[.]classList[.]contains\('open'\)\)return;\s*console\.warn\('Status audience candidates failed:'/);
});


test('status deletion completion cannot mutate a replacement session', () => {
  assert.match(client, /const deleteUid=actor\(\),deleteGeneration=sessionGeneration;if\(deleteUid!==row\.user_id\)return/);
  assert.match(client, /delete\(\)\.eq\('id',row\.id\)\.eq\('user_id',deleteUid\);if\(!isCurrentSession\(deleteUid,deleteGeneration\)\)return/);
  assert.match(client, /if\(!isCurrentSession\(deleteUid,deleteGeneration\)\)return;if\(storage\.error\)/);
  assert.match(client, /await load\(\);if\(!isCurrentSession\(deleteUid,deleteGeneration\)\)return/);
});


test('status view recording is scoped to the viewer session and current viewer request', () => {
  assert.match(client, /const viewerId=actor\(\),generation=sessionGeneration/);
  assert.match(client, /seq!==viewerRequest\|\|!isCurrentSession\(viewerId,generation\)/);
  assert.match(client, /if\(!isCurrentSession\(viewerId,generation\)\|\|seq!==viewerRequest\)return/);
});

test('status composer audience and publish requests are invalidated on close or reopen', () => {
  assert.match(client, /composerRequest=0/);
  assert.match(client, /if\(m[.]id==='statusComposer'\)\{composerRequest\+\+;clearPreview\(\)\}/);
  assert.match(client, /const composerUid=actor\(\),composerGeneration=sessionGeneration,composerSeq=\+\+composerRequest/);
  assert.match(client, /composerSeq!==composerRequest\|\|!m[.]classList[.]contains\('open'\)/);
  assert.match(client, /async function publishStatus\(text,input,button,msg,mode,audienceList,composerSeq\)/);
  assert.match(client, /composerSeq!==composerRequest\|\|!\$\('statusComposer'\)[?]?[.]classList[.]contains\('open'\)/);
});
