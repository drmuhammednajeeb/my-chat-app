-- Cover the profile_status_views.viewer_id foreign key for profile deletes/updates.
-- Additive, non-destructive index; production rollout remains separately gated.
BEGIN;
CREATE INDEX IF NOT EXISTS profile_status_views_viewer_id_idx
  ON public.profile_status_views USING btree (viewer_id);
COMMIT;
