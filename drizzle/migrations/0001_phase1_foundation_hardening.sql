-- 1. Idempotency key on projects to prevent duplicate creation on network retries
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS client_idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_owner_idempotency
  ON public.projects (owner_id, client_idempotency_key)
  WHERE client_idempotency_key IS NOT NULL;

-- 2. Completeness & lineage fields on script_versions (protect last complete output from partial streams)
ALTER TABLE public.script_versions
  ADD COLUMN IF NOT EXISTS is_complete BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS generation_status TEXT NOT NULL DEFAULT 'complete' CHECK (generation_status IN ('complete', 'partial', 'draft')),
  ADD COLUMN IF NOT EXISTS parent_version_id UUID REFERENCES public.script_versions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_script_versions_complete
  ON public.script_versions (project_id, kind, is_complete, version_no DESC);

-- 3. Dedicated project_settings table (additive, 1:1 with projects)
CREATE TABLE IF NOT EXISTS public.project_settings (
  project_id UUID PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  autosave_enabled BOOLEAN NOT NULL DEFAULT true,
  default_mode TEXT NOT NULL DEFAULT 'standard',
  default_language TEXT NOT NULL DEFAULT 'hinglish',
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_settings TO authenticated;
GRANT ALL ON public.project_settings TO service_role;
ALTER TABLE public.project_settings ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_project_settings_updated ON public.project_settings;
CREATE TRIGGER trg_project_settings_updated
  BEFORE UPDATE ON public.project_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Ownership verification helpers (validate BOTH auth.uid() AND parent FK ownership)
CREATE OR REPLACE FUNCTION public.user_owns_project(_project_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = _project_id AND p.owner_id = auth.uid()
  );
$$;
GRANT EXECUTE ON FUNCTION public.user_owns_project(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.user_owns_script_version(_version_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.script_versions sv
    JOIN public.projects p ON p.id = sv.project_id
    WHERE sv.id = _version_id AND sv.owner_id = auth.uid() AND p.owner_id = auth.uid()
  );
$$;
GRANT EXECUTE ON FUNCTION public.user_owns_script_version(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.user_owns_scene(_scene_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.scenes sc
    JOIN public.script_versions sv ON sv.id = sc.script_version_id
    JOIN public.projects p ON p.id = sv.project_id
    WHERE sc.id = _scene_id AND sc.owner_id = auth.uid() AND p.owner_id = auth.uid()
  );
$$;
GRANT EXECUTE ON FUNCTION public.user_owns_scene(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.user_owns_storyboard(_storyboard_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.storyboards sb
    JOIN public.projects p ON p.id = sb.project_id
    WHERE sb.id = _storyboard_id AND sb.owner_id = auth.uid() AND p.owner_id = auth.uid()
  );
$$;
GRANT EXECUTE ON FUNCTION public.user_owns_storyboard(UUID) TO authenticated;

-- Verify Storage path "{user_id}/{project_id}/..." against BOTH auth.uid() AND an owned project row
CREATE OR REPLACE FUNCTION public.storage_path_owned_by_user(_object_name TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  _parts TEXT[];
  _uid UUID := auth.uid();
  _proj_id UUID;
BEGIN
  IF _uid IS NULL THEN
    RETURN false;
  END IF;
  _parts := storage.foldername(_object_name);
  IF array_length(_parts, 1) < 2 THEN
    RETURN false;
  END IF;
  IF _parts[1] <> _uid::text THEN
    RETURN false;
  END IF;
  BEGIN
    _proj_id := _parts[2]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  RETURN EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = _proj_id AND p.owner_id = _uid
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.storage_path_owned_by_user(TEXT) TO authenticated;

-- 5. Strengthen RLS policies on all Phase 1 child tables to enforce FK ownership
DROP POLICY IF EXISTS "Owner full access project_settings" ON public.project_settings;
CREATE POLICY "Owner full access project_settings" ON public.project_settings
  FOR ALL TO authenticated
  USING (owner_id = auth.uid() AND public.user_owns_project(project_id))
  WITH CHECK (owner_id = auth.uid() AND public.user_owns_project(project_id));

DROP POLICY IF EXISTS "Owner full access script_versions" ON public.script_versions;
CREATE POLICY "Owner full access script_versions" ON public.script_versions
  FOR ALL TO authenticated
  USING (owner_id = auth.uid() AND public.user_owns_project(project_id))
  WITH CHECK (owner_id = auth.uid() AND public.user_owns_project(project_id));

DROP POLICY IF EXISTS "Owner full access scenes" ON public.scenes;
CREATE POLICY "Owner full access scenes" ON public.scenes
  FOR ALL TO authenticated
  USING (owner_id = auth.uid() AND public.user_owns_script_version(script_version_id))
  WITH CHECK (owner_id = auth.uid() AND public.user_owns_script_version(script_version_id));

DROP POLICY IF EXISTS "Owner full access dialogue_lines" ON public.dialogue_lines;
CREATE POLICY "Owner full access dialogue_lines" ON public.dialogue_lines
  FOR ALL TO authenticated
  USING (owner_id = auth.uid() AND public.user_owns_scene(scene_id))
  WITH CHECK (owner_id = auth.uid() AND public.user_owns_scene(scene_id));

DROP POLICY IF EXISTS "Owner full access assets" ON public.assets;
CREATE POLICY "Owner full access assets" ON public.assets
  FOR ALL TO authenticated
  USING (owner_id = auth.uid() AND public.user_owns_project(project_id))
  WITH CHECK (owner_id = auth.uid() AND public.user_owns_project(project_id));

DROP POLICY IF EXISTS "Owner full access storyboards" ON public.storyboards;
CREATE POLICY "Owner full access storyboards" ON public.storyboards
  FOR ALL TO authenticated
  USING (owner_id = auth.uid() AND public.user_owns_project(project_id))
  WITH CHECK (owner_id = auth.uid() AND public.user_owns_project(project_id));

DROP POLICY IF EXISTS "Owner full access storyboard_frames" ON public.storyboard_frames;
CREATE POLICY "Owner full access storyboard_frames" ON public.storyboard_frames
  FOR ALL TO authenticated
  USING (owner_id = auth.uid() AND public.user_owns_storyboard(storyboard_id))
  WITH CHECK (owner_id = auth.uid() AND public.user_owns_storyboard(storyboard_id));

DROP POLICY IF EXISTS "Owner select sb_settings_history" ON public.storyboard_settings_history;
CREATE POLICY "Owner select sb_settings_history" ON public.storyboard_settings_history
  FOR SELECT TO authenticated
  USING (owner_id = auth.uid() AND public.user_owns_storyboard(storyboard_id));

DROP POLICY IF EXISTS "Owner insert sb_settings_history" ON public.storyboard_settings_history;
CREATE POLICY "Owner insert sb_settings_history" ON public.storyboard_settings_history
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid() AND public.user_owns_storyboard(storyboard_id));

-- 6. Strengthen private Storage policies to validate BOTH auth.uid() AND owned project_id in path
DROP POLICY IF EXISTS "Owners read own private media" ON storage.objects;
CREATE POLICY "Owners read own private media"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND public.storage_path_owned_by_user(name)
  );

DROP POLICY IF EXISTS "Owners upload own private media" ON storage.objects;
CREATE POLICY "Owners upload own private media"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND public.storage_path_owned_by_user(name)
  );

DROP POLICY IF EXISTS "Owners update own private media" ON storage.objects;
CREATE POLICY "Owners update own private media"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND public.storage_path_owned_by_user(name)
  )
  WITH CHECK (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND public.storage_path_owned_by_user(name)
  );

DROP POLICY IF EXISTS "Owners delete own private media" ON storage.objects;
CREATE POLICY "Owners delete own private media"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND public.storage_path_owned_by_user(name)
  );
