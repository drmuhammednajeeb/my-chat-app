import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../modules/conversation-image-policy.js', import.meta.url), 'utf8');
const profile = readFileSync(new URL('../modules/profile-status-and-conversation-images.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const context = { window: {} };
vm.runInNewContext(source, context);
const policy = context.window.BizmindConversationImagePolicy;

test('conversation image policy is a standalone immutable classic-script API', () => {
  assert.ok(policy);
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(Object.isFrozen(policy.IMAGE_TYPES), true);
  assert.deepEqual(Array.from(policy.IMAGE_TYPES), ['image/jpeg', 'image/png', 'image/webp']);
  assert.doesNotMatch(source, /^\s*import\s|^\s*export\s/m);
});

test('image file policy preserves the supported MIME types and 3 MiB inclusive limit', () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
    assert.equal(policy.isSupportedImageFile({ type, size: 3 * 1024 * 1024 }), true);
    assert.equal(policy.isSupportedImageFile({ type, size: 3 * 1024 * 1024 + 1 }), false);
  }
  for (const type of ['image/gif', 'image/svg+xml', 'application/pdf', '']) {
    assert.equal(policy.isSupportedImageFile({ type, size: 1 }), false);
  }
  assert.equal(policy.isSupportedImageFile(null), false);
  assert.equal(policy.isSupportedImageFile(undefined), false);
});

test('prepared image extension mapping preserves PNG, JPEG and WebP behavior', () => {
  assert.equal(policy.extensionForPreparedImageType('image/png'), 'png');
  assert.equal(policy.extensionForPreparedImageType('image/jpeg'), 'jpg');
  assert.equal(policy.extensionForPreparedImageType('image/webp'), 'webp');
  assert.equal(policy.extensionForPreparedImageType('unknown/type'), 'webp');
});

test('conversation image management policy allows creators and owner/admin members only', () => {
  const userId = 'user-1';
  assert.equal(policy.canManageConversation(null, userId), false);
  assert.equal(policy.canManageConversation({ type: 'direct' }, userId), false);
  assert.equal(policy.canManageConversation({ type: 'group', created_by: userId }, userId), true);
  assert.equal(policy.canManageConversation({ type: 'channel', created_by: 'other', members: [{ user_id: userId, role: 'owner' }] }, userId), true);
  assert.equal(policy.canManageConversation({ type: 'group', created_by: 'other', members: [{ user_id: userId, role: 'admin' }] }, userId), true);
  assert.equal(policy.canManageConversation({ type: 'group', created_by: 'other', members: [{ user_id: userId, role: 'member' }] }, userId), false);
  assert.equal(policy.canManageConversation({ type: 'group', created_by: userId }, null), false);
  assert.equal(policy.canManageConversation({ type: 'group', created_by: 'other', members: [{ user_id: 'other', role: 'admin' }] }, userId), false);
});

test('conversation image UI consumes the extracted policy and loads it first', () => {
  assert.match(profile, /window\.BizmindConversationImagePolicy/);
  assert.match(profile, /conversationImagePolicy\.isSupportedImageFile\(file\)/);
  assert.match(profile, /conversationImagePolicy\.canManageConversation\(conversation, currentUserId\(\)\)/);
  assert.match(profile, /conversationImagePolicy\.extensionForPreparedImageType\(prepared\.type\)/);
  const policyIndex = html.indexOf('./modules/conversation-image-policy.js');
  const consumerIndex = html.indexOf('./modules/profile-status-and-conversation-images.js');
  assert.ok(policyIndex >= 0 && consumerIndex > policyIndex, 'policy must load before its consumer');
  assert.match(html, /<script src="\.\/modules\/conversation-image-policy\.js" defer><\/script>/);
});
