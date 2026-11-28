ALTER TABLE public.projects ADD COLUMN last_save_key TEXT;

CREATE FUNCTION public.save_workspace_atomic(p_project_id UUID, p_expected_version INTEGER, p_creation_key TEXT, p_save_key TEXT, p_title TEXT, p_language TEXT, p_mode TEXT, p_scripts JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_owner UUID := auth.uid();
  v_project public.projects%ROWTYPE;
  v_script JSONB;
  v_scene JSONB;
  v_dialogue JSONB;
  v_latest public.script_versions%ROWTYPE;
  v_version_id UUID;
  v_scene_id UUID;
  v_version_no INTEGER;
BEGIN
  IF v_owner IS NULL THEN RAISE EXCEPTION 'Sign in to save a cloud project' USING ERRCODE = '42501'; END IF;
  IF p_save_key IS NULL OR length(p_save_key) NOT BETWEEN 1 AND 120 OR length(coalesce(p_creation_key, '')) > 120 THEN
    RAISE EXCEPTION 'Invalid save identifier' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_scripts) IS DISTINCT FROM 'array' OR jsonb_array_length(p_scripts) <> 3 THEN
    RAISE EXCEPTION 'A complete workspace requires three script representations' USING ERRCODE = '22023';
  END IF;
  IF NOT (p_scripts @> '[{"kind":"original"}]'::jsonb AND p_scripts @> '[{"kind":"meaning"}]'::jsonb AND (p_scripts @> '[{"kind":"structured"}]'::jsonb OR p_scripts @> '[{"kind":"revision"}]'::jsonb)) THEN
    RAISE EXCEPTION 'Invalid script representations' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL THEN
    IF coalesce(p_creation_key, '') = '' THEN RAISE EXCEPTION 'Missing creation identifier' USING ERRCODE = '22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_owner::text || ':' || p_creation_key, 0));
    SELECT * INTO v_project FROM public.projects WHERE owner_id = v_owner AND client_idempotency_key = p_creation_key FOR UPDATE;
    IF FOUND THEN RETURN jsonb_build_object('projectId', v_project.id, 'version', v_project.version); END IF;
    INSERT INTO public.projects(owner_id, title, language, mode, client_idempotency_key, last_save_key)
    VALUES (v_owner, coalesce(nullif(left(trim(p_title), 120), ''), 'Untitled Project'), left(p_language, 40), left(p_mode, 40), p_creation_key, p_save_key)
    RETURNING * INTO v_project;
  ELSE
    SELECT * INTO v_project FROM public.projects WHERE id = p_project_id AND owner_id = v_owner FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Project unavailable or access denied' USING ERRCODE = '42501'; END IF;
    IF v_project.last_save_key = p_save_key THEN RETURN jsonb_build_object('projectId', v_project.id, 'version', v_project.version); END IF;
    IF p_expected_version IS DISTINCT FROM v_project.version THEN
      RETURN jsonb_build_object('conflict', true, 'projectId', v_project.id, 'version', v_project.version);
    END IF;
    UPDATE public.projects SET title = coalesce(nullif(left(trim(p_title), 120), ''), 'Untitled Project'), language = left(p_language, 40), mode = left(p_mode, 40), version = version + 1, last_save_key = p_save_key
    WHERE id = v_project.id RETURNING * INTO v_project;
  END IF;

  INSERT INTO public.project_settings(project_id, owner_id, default_mode, default_language, version)
  VALUES (v_project.id, v_owner, p_mode, p_language, v_project.version)
  ON CONFLICT (project_id) DO UPDATE SET default_mode = EXCLUDED.default_mode, default_language = EXCLUDED.default_language, version = EXCLUDED.version;
  INSERT INTO public.storyboards(owner_id, project_id) VALUES (v_owner, v_project.id) ON CONFLICT (project_id) DO NOTHING;

  FOR v_script IN SELECT value FROM jsonb_array_elements(p_scripts) LOOP
    IF jsonb_typeof(v_script->'content') IS DISTINCT FROM 'string' OR length(v_script->>'content') > 2000000 OR jsonb_typeof(v_script->'scenes') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid or oversized script' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_latest FROM public.script_versions WHERE project_id = v_project.id AND kind = v_script->>'kind' ORDER BY version_no DESC LIMIT 1;
    IF FOUND AND v_latest.content = v_script->>'content' THEN CONTINUE; END IF;
    v_version_no := coalesce(v_latest.version_no, 0) + 1;
    INSERT INTO public.script_versions(owner_id, project_id, version_no, kind, content, checksum, parent_version_id, is_complete, generation_status)
    VALUES (v_owner, v_project.id, v_version_no, v_script->>'kind', v_script->>'content', coalesce(v_script->>'checksum', ''), v_latest.id, true, 'complete') RETURNING id INTO v_version_id;
    FOR v_scene IN SELECT value FROM jsonb_array_elements(v_script->'scenes') LOOP
      INSERT INTO public.scenes(owner_id, script_version_id, scene_key, number, heading, int_ext, location, time_of_day, action)
      VALUES (v_owner, v_version_id, v_scene->>'id', (v_scene->>'number')::integer, left(v_scene->>'heading', 200), coalesce(v_scene->>'intExt', ''), left(coalesce(v_scene->>'location', ''), 200), left(coalesce(v_scene->>'timeOfDay', ''), 80), coalesce(v_scene->>'action', '')) RETURNING id INTO v_scene_id;
      FOR v_dialogue IN SELECT value FROM jsonb_array_elements(v_scene->'dialogue') LOOP
        INSERT INTO public.dialogue_lines(owner_id, scene_id, element_key, character_name, parenthetical, text, order_index)
        VALUES (v_owner, v_scene_id, v_dialogue->>'elementKey', coalesce(nullif(v_dialogue->>'character', ''), 'NARRATOR'), v_dialogue->>'parenthetical', coalesce(v_dialogue->>'text', ''), (v_dialogue->>'orderIndex')::integer);
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('projectId', v_project.id, 'version', v_project.version);
END;
$$;
REVOKE ALL ON FUNCTION public.save_workspace_atomic(UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_workspace_atomic(UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated;