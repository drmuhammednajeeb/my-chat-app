# Production migration source recovery — 2026-11-30

## Scope and safety boundary

Read-only evidence collection against Supabase project `lvkeohpuucuklagvwpnq` (PostgreSQL 17.11), plus GitHub source and pull-request history. No production SQL was applied. No data, schema, ACL, Storage object, Vault secret, Edge Function, or cron job was changed. No migration was applied, no PR was merged, and `main` was not modified.

The production migration ledger contains 67 versions. The canonical source inventory currently contains 76 CLI migration files, with 65 mapped production versions and the same two unresolved historical source entries.

## Executive conclusion

Both missing historical SQL bodies remain **unrecovered**. The full read-only catalog comparison now provides strong semantic concordance with the corresponding later candidate source files:

- Cleanup version `20261117083059`: 16/16 installed function bodies match the later `20261117130000` candidate after whitespace normalization, and the deployed queue, constraints, indexes, triggers, cron job, Vault metadata, and Edge Function were inspected.
- Conversation-image version `20261117103144`: 3/3 installed function bodies match the later `20261113060002` forward candidate after whitespace normalization; trigger, regex behavior, security modes, search paths, and execute privileges were inspected.

This is enough to create a **semantic reconstruction baseline**, but not enough to claim that either original migration file has been recovered byte-for-byte. The exact historical SQL statement sequence, comments, transaction text, and any statements that left no catalog footprint cannot be reconstructed from the live catalog alone.

## 1. Cleanup migration — 20261117083059

### Source and history evidence

- Production ledger entry: `20261117083059 / message_auto_cleanup_100h_storage`.
- The exact historical canonical file was not found in the inspected repository refs.
- PR #148 introduced `20261117130000_message_auto_cleanup_100h_storage.sql` as a forward-only candidate. PR #148's description explicitly distinguished that candidate from production application at the time.
- The production Vault metadata contains `message_cleanup_token`, created at `2026-11-17T08:30:59.314627Z`, within the same second represented by the production ledger version. This is corroborating chronology, not proof of the original SQL bytes.

### Function-body comparison

All **16/16** functions declared in the later candidate were found in the production catalog, and their `pg_proc.prosrc` bodies matched after whitespace normalization:

- `app_private.guard_official_conversation_flag`
- `app_private.prevent_message_update_while_cleanup_queued`
- `app_private.prevent_pin_while_cleanup_queued`
- `app_private.enqueue_expired_chat_messages`
- `app_private.purge_expired_chat_messages`
- `app_private.claim_message_cleanup_batch`
- `app_private.mark_message_cleanup_storage_deleted`
- `app_private.release_message_cleanup_batch`
- `app_private.complete_message_cleanup_batch`
- `public.verify_message_cleanup_token`
- `public.claim_message_cleanup_batch`
- `public.mark_message_cleanup_storage_deleted`
- `public.release_message_cleanup_batch`
- `public.complete_message_cleanup_batch`
- `app_private.set_message_cleanup_vault_secret`
- `app_private.configure_message_auto_cleanup`

### Structural catalog comparison

- Queue table: `app_private.message_cleanup_queue`, with all ten expected columns and defaults.
- Constraints: primary key, item-kind check, status check, nonnegative attempts, item-shape check, and `message_id -> chat_messages(id) ON DELETE CASCADE`.
- Indexes: claim index, partial unique message index, primary-key index, partial unique storage-path index.
- RLS is enabled on the queue table; FORCE RLS is not enabled.
- Triggers found on the expected relations:
  - `chat_messages.prevent_message_update_while_cleanup_queued`
  - `conversations.guard_official_conversation_flag`
  - `message_pins.prevent_pin_while_cleanup_queued`
- `conversations.is_official` exists as `boolean NOT NULL DEFAULT false`.
- `user_notifications.message_id` has `ON DELETE CASCADE`.
- `chat_messages.reply_to` remains `SET NULL`, with the documented intent to preserve newer or pinned replies.
- Both `pg_net` and `supabase_vault` are installed.
- Cron job `message-auto-cleanup-worker` is active every five minutes and posts to the `message-auto-cleanup` Edge Function using Vault-backed header lookups.
- Vault secret names exist: `message_cleanup_backend_key`, `message_cleanup_project_url`, and `message_cleanup_token`. Secret values were not read.
- Edge Function `message-auto-cleanup` is ACTIVE with `verify_jwt=false`.

### Classification

**SEMANTIC CATALOG CONCORDANCE — ORIGINAL SOURCE UNRESOLVED.**

The later candidate is a strong reconstruction baseline for the deployed behavior and current object definitions. It must not be renamed or recorded as the original `20261117083059` source, and must not be represented as byte-identical.

## 2. Conversation-image migration — 20261117103144

### Source and history evidence

- Production ledger entry: `20261117103144 / fix_conversation_image_extension_validation`.
- The exact historical canonical file was not found in the inspected repository refs.
- PR #149 contains the forward candidate `20261113060002_fix_conversation_image_extension_validation.sql`; the PR description identifies it as forward-only and not applied to production at that time.

### Function-body comparison

All **3/3** function bodies in the forward candidate match the installed production `pg_proc.prosrc` bodies after whitespace normalization:

- `app_private.validate_conversation_image_path()`
- `app_private.set_conversation_image_impl(uuid,text)`
- `public.set_conversation_image(uuid,text)`

### Runtime and security catalog evidence

- Trigger `conversations_validate_image_path` exists on `public.conversations BEFORE UPDATE OF image_path` and invokes the private validator.
- The live stored regex is the literal-dot suffix pattern `\.(jpg|png|webp)$`.
- Direct SQL probes: `sample.jpg`, `sample.PNG`, and `sample.webp` are accepted; `sample.txt` is rejected.
- Public RPC `public.set_conversation_image(uuid,text)` is `SECURITY INVOKER`; execute is granted to `authenticated`, not `anon` or `service_role`.
- Private helper `app_private.set_conversation_image_impl(uuid,text)` is `SECURITY DEFINER`, has an empty `search_path`, and execute is granted to `authenticated` only.
- Trigger validator is `SECURITY DEFINER` with an empty `search_path` and owner-only direct execute.

### Classification

**SEMANTIC CATALOG CONCORDANCE — ORIGINAL SOURCE UNRESOLVED.**

The forward candidate accurately represents the relevant installed function bodies and privilege boundary. It does not prove the full historical migration's SQL statement stream or byte identity. Do not create another production fix or promote the forward candidate into the historical ledger mapping.

## 3. Recovery disposition and next safe action

| Production version | Current catalog comparison | Original SQL bytes | Disposition |
|---|---|---|---|
| `20261117083059` | 16/16 function bodies plus schema/trigger/cron/Vault/Edge evidence concordant with later candidate | Not recovered | Keep unresolved; retain candidate as semantic reconstruction baseline |
| `20261117103144` | 3/3 function bodies plus trigger/regex/security/ACL evidence concordant with later candidate | Not recovered | Keep unresolved; retain candidate as semantic reconstruction baseline |

A later independent review may choose to create explicitly labeled, **non-canonical reconstruction artifacts** from these baselines. Such artifacts must not be placed in `supabase/migrations/`, must not alter the production ledger, and must never claim historical byte identity.

## Verification limitations

The inspection was read-only against the live catalog. It did not execute a new disposable-local Supabase replay on this branch. Existing local runtime evidence belongs to earlier commits and does not certify this new evidence/documentation commit. A fresh isolated replay and audit must be run before this branch is treated as fully validated.
