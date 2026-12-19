import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../supabase/migrations/20261219090000_sticker_notification_preview.sql', import.meta.url), 'utf8');

test('sticker notification migration replaces the existing message trigger function safely', () => {
  assert.match(migration, /create or replace function app_private\.notify_chat_message\(\)/i);
  assert.match(migration, /security definer[\s\S]*set search_path = ''/i);
});

test('current and legacy sticker token formats are decoded and checked against the supported catalog', () => {
  assert.match(migration, /\[\[bizmind-sticker:/);
  assert.match(migration, /:bizmind-sticker\]\]/);
  assert.match(migration, /v_sticker_emoji not in \(/i);
  assert.match(migration, /v_message_preview := 'ملصق ' \|\| v_sticker_emoji/i);
  assert.match(migration, /v_title:='ملصق من '\|\|v_actor_name/i);
});

test('notification keeps the conversation, message id, recipient logic and stable deduplication key', () => {
  assert.match(migration, /cm\.conversation_id=new\.conversation_id/i);
  assert.match(migration, /cm\.user_id<>new\.sender_id/i);
  assert.match(migration, /new\.id,/i);
  assert.match(migration, /'message:'\|\|new\.id::text\|\|':'\|\|v_type/i);
  assert.match(migration, /v_conversation_title\|\|' · '\|\|v_message_preview/i);
});

test('unsupported sticker-like content falls back to ordinary message preview', () => {
  assert.match(migration, /else\s+v_message_preview := left\(/i);
  assert.match(migration, /v_sticker_emoji := null;/i);
});
