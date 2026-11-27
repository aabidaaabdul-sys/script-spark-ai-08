-- 1. Helper trigger function for updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 2. User profiles (references auth.users)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own profile" ON public.profiles FOR SELECT TO authenticated USING (id = auth.uid());
CREATE POLICY "Users insert own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK (id = auth.uid());
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());
CREATE POLICY "Users delete own profile" ON public.profiles FOR DELETE TO authenticated USING (id = auth.uid());
CREATE TRIGGER trg_profiles_updated BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'full_name', ''), NULLIF(NEW.raw_user_meta_data->>'name', ''), split_part(COALESCE(NEW.email, ''), '@', 1)),
    NULLIF(NEW.raw_user_meta_data->>'avatar_url', '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 3. Projects
CREATE TABLE public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  title TEXT NOT NULL DEFAULT 'Untitled Project',
  language TEXT NOT NULL DEFAULT 'hinglish',
  mode TEXT NOT NULL DEFAULT 'screenplay',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects TO authenticated;
GRANT ALL ON public.projects TO service_role;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access projects" ON public.projects FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_projects_owner_updated ON public.projects (owner_id, updated_at DESC);
CREATE TRIGGER trg_projects_updated BEFORE UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Script versions
CREATE TABLE public.script_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  version_no INT NOT NULL DEFAULT 1,
  kind TEXT NOT NULL CHECK (kind IN ('original', 'structured', 'meaning')),
  content TEXT NOT NULL DEFAULT '',
  checksum TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, kind, version_no)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.script_versions TO authenticated;
GRANT ALL ON public.script_versions TO service_role;
ALTER TABLE public.script_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access script_versions" ON public.script_versions FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_script_versions_project ON public.script_versions (project_id, kind, version_no DESC);
CREATE INDEX idx_script_versions_owner_updated ON public.script_versions (owner_id, updated_at DESC);
CREATE TRIGGER trg_script_versions_updated BEFORE UPDATE ON public.script_versions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Scenes
CREATE TABLE public.scenes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  script_version_id UUID NOT NULL REFERENCES public.script_versions(id) ON DELETE CASCADE,
  scene_key TEXT NOT NULL,
  number INT NOT NULL,
  heading TEXT NOT NULL DEFAULT '',
  int_ext TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  time_of_day TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scenes TO authenticated;
GRANT ALL ON public.scenes TO service_role;
ALTER TABLE public.scenes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access scenes" ON public.scenes FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_scenes_version ON public.scenes (script_version_id, number);
CREATE INDEX idx_scenes_owner_updated ON public.scenes (owner_id, updated_at DESC);
CREATE TRIGGER trg_scenes_updated BEFORE UPDATE ON public.scenes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. Dialogue lines
CREATE TABLE public.dialogue_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  scene_id UUID NOT NULL REFERENCES public.scenes(id) ON DELETE CASCADE,
  element_key TEXT NOT NULL,
  character_name TEXT NOT NULL DEFAULT 'NARRATOR',
  parenthetical TEXT,
  text TEXT NOT NULL DEFAULT '',
  order_index INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dialogue_lines TO authenticated;
GRANT ALL ON public.dialogue_lines TO service_role;
ALTER TABLE public.dialogue_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access dialogue_lines" ON public.dialogue_lines FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_dialogue_lines_scene ON public.dialogue_lines (scene_id, order_index);
CREATE INDEX idx_dialogue_lines_owner ON public.dialogue_lines (owner_id, updated_at DESC);
CREATE TRIGGER trg_dialogue_lines_updated BEFORE UPDATE ON public.dialogue_lines FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 7. Assets (metadata for private storage objects)
CREATE TABLE public.assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('image', 'recording', 'derived_audio', 'voiceover', 'export')),
  bucket TEXT NOT NULL CHECK (bucket IN ('recordings', 'audio-derived', 'storyboard-images')),
  object_path TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  sha256 TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed', 'deleted')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assets TO authenticated;
GRANT ALL ON public.assets TO service_role;
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access assets" ON public.assets FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_assets_project ON public.assets (project_id, type);
CREATE INDEX idx_assets_owner_status ON public.assets (owner_id, status, updated_at DESC);
CREATE TRIGGER trg_assets_updated BEFORE UPDATE ON public.assets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 8. Storyboards & frames & settings history
CREATE TABLE public.storyboards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  project_id UUID NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
  settings JSONB NOT NULL DEFAULT '{"style":"cinematic","customStyle":"","aspect":"16:9","quality":"cinematic"}'::jsonb,
  settings_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storyboards TO authenticated;
GRANT ALL ON public.storyboards TO service_role;
ALTER TABLE public.storyboards ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access storyboards" ON public.storyboards FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_storyboards_owner ON public.storyboards (owner_id, updated_at DESC);
CREATE TRIGGER trg_storyboards_updated BEFORE UPDATE ON public.storyboards FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.storyboard_frames (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  storyboard_id UUID NOT NULL REFERENCES public.storyboards(id) ON DELETE CASCADE,
  scene_id UUID REFERENCES public.scenes(id) ON DELETE SET NULL,
  order_index INT NOT NULL DEFAULT 0,
  heading TEXT NOT NULL DEFAULT '',
  original_prompt TEXT NOT NULL DEFAULT '',
  edited_prompt TEXT,
  analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'queued', 'processing', 'completed', 'failed', 'cancelled')),
  current_asset_id UUID REFERENCES public.assets(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storyboard_frames TO authenticated;
GRANT ALL ON public.storyboard_frames TO service_role;
ALTER TABLE public.storyboard_frames ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access storyboard_frames" ON public.storyboard_frames FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_storyboard_frames_sb ON public.storyboard_frames (storyboard_id, order_index);
CREATE INDEX idx_storyboard_frames_owner ON public.storyboard_frames (owner_id, updated_at DESC);
CREATE TRIGGER trg_storyboard_frames_updated BEFORE UPDATE ON public.storyboard_frames FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.storyboard_settings_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  storyboard_id UUID NOT NULL REFERENCES public.storyboards(id) ON DELETE CASCADE,
  version INT NOT NULL,
  settings JSONB NOT NULL,
  changed_by TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('ui', 'mcp')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.storyboard_settings_history TO authenticated;
GRANT ALL ON public.storyboard_settings_history TO service_role;
ALTER TABLE public.storyboard_settings_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner select sb_settings_history" ON public.storyboard_settings_history FOR SELECT TO authenticated USING (owner_id = auth.uid());
CREATE POLICY "Owner insert sb_settings_history" ON public.storyboard_settings_history FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_sb_settings_history_sb ON public.storyboard_settings_history (storyboard_id, version DESC);

-- 9. Dubbing sessions, recording takes, tracks, clips, export jobs
CREATE TABLE public.dubbing_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  script_version_id UUID REFERENCES public.script_versions(id) ON DELETE SET NULL,
  sample_rate INT NOT NULL DEFAULT 48000 CHECK (sample_rate IN (44100, 48000)),
  frame_rate INT NOT NULL DEFAULT 24 CHECK (frame_rate IN (24, 25, 30)),
  snap_mode TEXT NOT NULL DEFAULT 'frame' CHECK (snap_mode IN ('off', 'frame', 'marker')),
  master_gain_db REAL NOT NULL DEFAULT 0,
  markers JSONB NOT NULL DEFAULT '[]'::jsonb,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dubbing_sessions TO authenticated;
GRANT ALL ON public.dubbing_sessions TO service_role;
ALTER TABLE public.dubbing_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access dubbing_sessions" ON public.dubbing_sessions FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_dubbing_sessions_project ON public.dubbing_sessions (project_id, updated_at DESC);
CREATE TRIGGER trg_dubbing_sessions_updated BEFORE UPDATE ON public.dubbing_sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.recording_takes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  session_id UUID NOT NULL REFERENCES public.dubbing_sessions(id) ON DELETE CASCADE,
  dialogue_line_id UUID REFERENCES public.dialogue_lines(id) ON DELETE SET NULL,
  element_key TEXT NOT NULL,
  character_name TEXT NOT NULL DEFAULT 'NARRATOR',
  take_no INT NOT NULL CHECK (take_no >= 1),
  performer_label TEXT NOT NULL DEFAULT 'Me',
  duration_ms INT NOT NULL CHECK (duration_ms > 0),
  sample_rate INT NOT NULL DEFAULT 48000,
  channels INT NOT NULL DEFAULT 1,
  codec TEXT NOT NULL DEFAULT 'audio/wav',
  raw_asset_id UUID REFERENCES public.assets(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'selected', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, element_key, take_no)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.recording_takes TO authenticated;
GRANT ALL ON public.recording_takes TO service_role;
ALTER TABLE public.recording_takes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access recording_takes" ON public.recording_takes FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_recording_takes_session ON public.recording_takes (session_id, element_key);
CREATE TRIGGER trg_recording_takes_updated BEFORE UPDATE ON public.recording_takes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.audio_tracks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  session_id UUID NOT NULL REFERENCES public.dubbing_sessions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('recorded', 'generated')),
  character_name TEXT,
  gain_db REAL NOT NULL DEFAULT 0,
  pan REAL NOT NULL DEFAULT 0 CHECK (pan >= -1 AND pan <= 1),
  mute BOOLEAN NOT NULL DEFAULT false,
  solo BOOLEAN NOT NULL DEFAULT false,
  order_index INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.audio_tracks TO authenticated;
GRANT ALL ON public.audio_tracks TO service_role;
ALTER TABLE public.audio_tracks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access audio_tracks" ON public.audio_tracks FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_audio_tracks_session ON public.audio_tracks (session_id, order_index);
CREATE TRIGGER trg_audio_tracks_updated BEFORE UPDATE ON public.audio_tracks FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.audio_clips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  track_id UUID NOT NULL REFERENCES public.audio_tracks(id) ON DELETE CASCADE,
  take_id UUID REFERENCES public.recording_takes(id) ON DELETE CASCADE,
  voiceover_asset_id UUID REFERENCES public.assets(id) ON DELETE SET NULL,
  element_key TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  raw_duration_ms INT NOT NULL CHECK (raw_duration_ms > 0),
  start_ms INT NOT NULL DEFAULT 0 CHECK (start_ms >= 0),
  edits JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.audio_clips TO authenticated;
GRANT ALL ON public.audio_clips TO service_role;
ALTER TABLE public.audio_clips ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access audio_clips" ON public.audio_clips FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_audio_clips_track ON public.audio_clips (track_id, start_ms);
CREATE TRIGGER trg_audio_clips_updated BEFORE UPDATE ON public.audio_clips FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.export_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('line', 'scene', 'project')),
  format TEXT NOT NULL DEFAULT 'wav',
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  output_asset_id UUID REFERENCES public.assets(id) ON DELETE SET NULL,
  error_message TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.export_jobs TO authenticated;
GRANT ALL ON public.export_jobs TO service_role;
ALTER TABLE public.export_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access export_jobs" ON public.export_jobs FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_export_jobs_project ON public.export_jobs (project_id, created_at DESC);
CREATE TRIGGER trg_export_jobs_updated BEFORE UPDATE ON public.export_jobs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 10. MCP grants (per-client, per-project, scoped, revocable, expiring)
CREATE TABLE public.mcp_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid(),
  oauth_client_id TEXT NOT NULL,
  client_name TEXT NOT NULL DEFAULT '',
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['project:read']::TEXT[],
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_id, oauth_client_id, project_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_grants TO authenticated;
GRANT ALL ON public.mcp_grants TO service_role;
ALTER TABLE public.mcp_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner full access mcp_grants" ON public.mcp_grants FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE INDEX idx_mcp_grants_lookup ON public.mcp_grants (owner_id, oauth_client_id, project_id);
CREATE TRIGGER trg_mcp_grants_updated BEFORE UPDATE ON public.mcp_grants FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 11. Audit events (append-only for users via security definer RPC)
CREATE TABLE public.audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('user', 'mcp_client')),
  client_id TEXT,
  action TEXT NOT NULL,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.audit_events TO authenticated;
GRANT ALL ON public.audit_events TO service_role;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner reads own audit_events" ON public.audit_events FOR SELECT TO authenticated USING (owner_id = auth.uid());
CREATE INDEX idx_audit_events_owner_created ON public.audit_events (owner_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.log_audit_event(
  _actor TEXT,
  _client_id TEXT,
  _action TEXT,
  _project_id UUID DEFAULT NULL,
  _details JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid UUID := auth.uid();
  _id UUID;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  INSERT INTO public.audit_events (owner_id, actor, client_id, action, project_id, details)
  VALUES (_uid, _actor, _client_id, _action, _project_id, COALESCE(_details, '{}'::jsonb))
  RETURNING id INTO _id;
  RETURN _id;
END;
$$;
GRANT EXECUTE ON FUNCTION public.log_audit_event(TEXT, TEXT, TEXT, UUID, JSONB) TO authenticated;

-- 12. Stateless-friendly MCP rate limiting table & RPC
CREATE TABLE public.mcp_rate_limits (
  owner_id UUID NOT NULL,
  client_id TEXT NOT NULL,
  bucket_key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  request_count INT NOT NULL DEFAULT 1,
  PRIMARY KEY (owner_id, client_id, bucket_key, window_start)
);
GRANT ALL ON public.mcp_rate_limits TO service_role;
ALTER TABLE public.mcp_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consume_mcp_rate_limit(
  _client_id TEXT,
  _bucket_key TEXT,
  _window_seconds INT,
  _max_requests INT
)
RETURNS TABLE (allowed BOOLEAN, current_count INT, reset_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid UUID := auth.uid();
  _epoch BIGINT;
  _win_start TIMESTAMPTZ;
  _count INT;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  _epoch := floor(extract(epoch FROM now()) / GREATEST(1, _window_seconds))::BIGINT * GREATEST(1, _window_seconds);
  _win_start := to_timestamp(_epoch);

  INSERT INTO public.mcp_rate_limits (owner_id, client_id, bucket_key, window_start, request_count)
  VALUES (_uid, COALESCE(_client_id, 'unknown'), _bucket_key, _win_start, 1)
  ON CONFLICT (owner_id, client_id, bucket_key, window_start)
  DO UPDATE SET request_count = public.mcp_rate_limits.request_count + 1
  RETURNING request_count INTO _count;

  -- Prune expired buckets for this caller
  DELETE FROM public.mcp_rate_limits
  WHERE owner_id = _uid AND bucket_key = _bucket_key AND window_start < _win_start - make_interval(secs => GREATEST(60, _window_seconds * 2));

  RETURN QUERY SELECT (_count <= _max_requests), _count, _win_start + make_interval(secs => GREATEST(1, _window_seconds));
END;
$$;
GRANT EXECUTE ON FUNCTION public.consume_mcp_rate_limit(TEXT, TEXT, INT, INT) TO authenticated;

-- 13. Private Storage RLS policies on storage.objects (first path segment = auth.uid())
CREATE POLICY "Owners read own private media"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "Owners upload own private media"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "Owners update own private media"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "Owners delete own private media"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id IN ('recordings', 'audio-derived', 'storyboard-images')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
