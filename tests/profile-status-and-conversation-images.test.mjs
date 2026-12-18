import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const client = readFileSync(new URL('../modules/profile-status-and-conversation-images.js', import.meta.url), 'utf8');
const imagePolicy = readFileSync(new URL('../modules/conversation-image-policy.js', import.meta.url), 'utf8');
const navigation = readFileSync(new URL('../modules/conversation-navigation-controller.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261112091557_profile_status_and_conversation_images.sql', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../modules/profile-status-and-conversation-images.css', import.meta.url), 'utf8');

test('conversation image client remains a valid standalone browser module', () => {
  assert.doesNotThrow(() => new vm.Script(client, { filename: 'profile-status-and-conversation-images.js' }));
  assert.doesNotMatch(client, /profile_statuses|profile-status-media|statusChannel|profileStatusStrip/);
});

test('conversation image assets remain wired and target the correct conversations', () => {
  assert.match(html, /\.\/modules\/profile-status-and-conversation-images\.css/);
  assert.ok(html.includes('<script src="./modules/conversation-image-policy.js" defer></script>'));
  assert.ok(html.includes('<script src="./modules/profile-status-and-conversation-images.js" defer></script>'));
  assert.ok(html.indexOf('./modules/conversation-image-policy.js') < html.indexOf('./modules/profile-status-and-conversation-images.js'));
  assert.match(navigation, /row\.dataset\.conversationId=c\.id/);
  assert.match(html, /card\.dataset\.conversationId=channel\.id/);
  assert.match(styles, /\.has-conversation-image/);
});

test('status database foundation remains owner-scoped and expires after 24 hours', () => {
  assert.match(migration, /create table if not exists public\.profile_statuses/);
  assert.match(migration, /new\.expires_at := new\.created_at \+ interval '24 hours'/);
  assert.match(migration, /expires_at > now\(\)/);
  assert.match(migration, /Users create own profile statuses[\s\S]*?user_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /Users delete own profile statuses[\s\S]*?user_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /grant select, insert, delete on public\.profile_statuses to authenticated/);
  assert.doesNotMatch(migration, /grant [^;]*update on public\.profile_statuses to authenticated/i);
});

test('conversation images retain private storage and manager authorization', () => {
  assert.match(migration, /values \('conversation-avatars', 'conversation-avatars', false/);
  assert.match(migration, /app_private\.can_manage_conversation\(\(\(storage\.foldername\(name\)\)\[1\]\)::uuid\)/);
  assert.match(migration, /create or replace function public\.set_conversation_image/);
  assert.match(migration, /if not app_private\.can_manage_conversation\(p_conversation_id\)/);
  assert.match(migration, /grant execute on function public\.set_conversation_image\(uuid,text\) to authenticated/);
  assert.match(client, /rpc\('set_conversation_image'/);
  assert.match(client, /canManageConversation\(conversation\)/);
});

test('security-definer conversation image mutation paths require active membership', () => {
  const triggerStart = migration.indexOf('create or replace function app_private.validate_conversation_image_path()');
  const rpcStart = migration.indexOf('create or replace function public.set_conversation_image(');
  assert.ok(triggerStart >= 0 && rpcStart > triggerStart);
  const triggerEnd = migration.indexOf('$;', triggerStart);
  const rpcEnd = migration.indexOf('$;', rpcStart);
  assert.ok(migration.slice(triggerStart, triggerEnd).includes('actor is null or not app_private.is_active_member()'));
  assert.ok(migration.slice(rpcStart, rpcEnd).includes('if not app_private.is_active_member() then'));
});

test('conversation image uploads remain type- and size-bounded without overwrite', () => {
  assert.ok(imagePolicy.includes("MAX_IMAGE_BYTES = 3 * 1024 * 1024"));
  assert.ok(imagePolicy.includes("IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp'])"));
  assert.ok(client.includes("conversationImagePolicy.isSupportedImageFile(file)"));
  assert.match(client, /upsert: false/);
  assert.match(client, /createSignedUrl/);
});

test('conversation image changes are published and reconciled through Realtime', () => {
  assert.ok(migration.includes("tablename = 'conversations'") && migration.includes('alter publication supabase_realtime add table public.conversations'));
  assert.ok(client.includes("table: 'conversations'") && client.includes('conversation.image_path = updated.image_path'));
  assert.ok(client.includes('subscribeConversationImageRealtime'));
  assert.match(client, /realtimeService\.subscribe/);
  assert.match(client, /key: 'conversation-images:' \+ userId/);
  assert.doesNotMatch(client, /supabaseClient\.(?:channel|removeChannel)\s*\(/);
});


test('conversation image async work is fenced by the initiating account generation', () => {
  assert.match(client, /const editorUserId = currentUserId\(\), editorGeneration = conversationImageGeneration/);
  assert.match(client, /const isCurrentEditor = \(\) => currentUserId\(\) === editorUserId[\s\S]*?conversationImageGeneration === editorGeneration/);
  assert.match(client, /await prepareAvatarImage\(file\);\s*if \(!isCurrentEditor\(\)\) return;/);
  assert.match(client, /if \(!isCurrentEditor\(\)\) \{\s*if \(currentUserId\(\) === editorUserId\) await supabaseClient\.storage[\s\S]*?return;\s*\}\s*const oldPath = conversation\.image_path/);
  assert.match(client, /if \(!isCurrentEditor\(\)\) return;\s*if \(error\)/);
  assert.match(client, /currentUserId\(\) !== userId \|\| conversationImageGeneration !== generation/);
});


test('signed conversation image URLs cannot repopulate the cache after an account transition', () => {
  assert.match(client, /async function getConversationImageUrl\(path\)[\s\S]*?const userId = currentUserId\(\), generation = conversationImageGeneration/);
  assert.match(client, /let signedImageCacheUserId = null/);
  assert.match(client, /if \(signedImageCacheUserId !== userId\) \{\s*signedImageCache\.clear\(\);\s*signedImageCacheUserId = userId;/);
  assert.match(client, /createSignedUrl\(path, SIGNED_URL_TTL_SECONDS\);\s*if \(currentUserId\(\) !== userId \|\| conversationImageGeneration !== generation\) return null;/);
  assert.match(client, /if \(!url \|\| currentUserId\(\) !== userId \|\| conversationImageGeneration !== generation/);
});

test('group management image controls cannot attach after account or conversation changes', () => {
  assert.match(client, /const initiatingUserId = currentUserId\(\);[\s\S]*?const initiatingGeneration = conversationImageGeneration;[\s\S]*?const initiatingConversationId = state[.]active[?][.]id \|\| null;[\s\S]*?await originalOpenGroupManagement[.]apply\(this, arguments\);[\s\S]*?currentUserId\(\) !== initiatingUserId[\s\S]*?state[.]active[?][.]id !== initiatingConversationId\) return result;/);
});
