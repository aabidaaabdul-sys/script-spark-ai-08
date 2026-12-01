CREATE OR REPLACE FUNCTION public.agent_project_allowed(_project_id uuid, _scopes text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = _project_id AND p.owner_id = auth.uid()) AND (coalesce(auth.jwt()->>'client_id','') = '' OR EXISTS (SELECT 1 FROM public.mcp_grants g WHERE g.owner_id = auth.uid() AND g.project_id = _project_id AND g.oauth_client_id = auth.jwt()->>'client_id' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now()) AND g.scopes && _scopes)); $$;
REVOKE ALL ON FUNCTION public.agent_project_allowed(uuid,text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agent_project_allowed(uuid,text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.validate_private_foreign_owners() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE fk record; ref_owner uuid; ref_value text; row_json jsonb := to_jsonb(NEW);
BEGIN
  IF auth.uid() IS NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  IF auth.uid() IS NOT NULL AND (row_json->>'owner_id')::uuid IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Record ownership denied' USING ERRCODE='42501'; END IF;
  FOR fk IN SELECT rn.nspname AS ref_schema, rc.relname AS ref_table, a.attname AS local_column, ra.attname AS ref_column FROM pg_constraint c JOIN pg_class rc ON rc.oid=c.confrelid JOIN pg_namespace rn ON rn.oid=rc.relnamespace JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] JOIN pg_attribute ra ON ra.attrelid=c.confrelid AND ra.attnum=c.confkey[1] WHERE c.contype='f' AND c.conrelid=TG_RELID AND rn.nspname='public' AND cardinality(c.conkey)=1 AND EXISTS (SELECT 1 FROM pg_attribute oa WHERE oa.attrelid=c.confrelid AND oa.attname='owner_id' AND NOT oa.attisdropped) LOOP
    ref_value := row_json->>fk.local_column;
    IF ref_value IS NOT NULL THEN
      EXECUTE format('SELECT owner_id FROM %I.%I WHERE %I = $1',fk.ref_schema,fk.ref_table,fk.ref_column) INTO ref_owner USING ref_value::uuid;
      IF ref_owner IS DISTINCT FROM (row_json->>'owner_id')::uuid THEN RAISE EXCEPTION 'Related record unavailable or access denied' USING ERRCODE='42501'; END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.validate_private_foreign_owners() FROM PUBLIC, anon, authenticated;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['script_versions','scenes','dialogue_lines','assets','storyboards','storyboard_frames','storyboard_settings_history','dubbing_sessions','recording_takes','audio_tracks','audio_clips','export_jobs','mcp_grants','project_settings'] LOOP EXECUTE format('CREATE TRIGGER validate_related_owners BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.validate_private_foreign_owners()',t); END LOOP; END $$;

DO $$ DECLARE t text; cond text; BEGIN
FOR t,cond IN SELECT * FROM (VALUES
 ('projects','public.agent_project_allowed(id, ARRAY[''project:read'',''script:read'',''storyboard:read'',''storyboard:write'',''scene:inspect''])'),
 ('script_versions','public.agent_project_allowed(project_id, ARRAY[''script:read''])'),
 ('scenes','EXISTS (SELECT 1 FROM public.script_versions v WHERE v.id=script_version_id AND public.agent_project_allowed(v.project_id, ARRAY[''script:read'']))'),
 ('dialogue_lines','EXISTS (SELECT 1 FROM public.scenes s JOIN public.script_versions v ON v.id=s.script_version_id WHERE s.id=scene_id AND public.agent_project_allowed(v.project_id, ARRAY[''script:read'']))'),
 ('storyboards','public.agent_project_allowed(project_id, ARRAY[''storyboard:read'',''storyboard:write'',''scene:inspect'',''project:read''])'),
 ('storyboard_frames','EXISTS (SELECT 1 FROM public.storyboards b WHERE b.id=storyboard_id AND public.agent_project_allowed(b.project_id, ARRAY[''storyboard:read'',''scene:inspect'']))'),
 ('assets','type = ''image'' AND bucket = ''storyboard-images'' AND public.agent_project_allowed(project_id, ARRAY[''storyboard:read'',''scene:inspect''])'),
 ('storyboard_settings_history','EXISTS (SELECT 1 FROM public.storyboards b WHERE b.id=storyboard_id AND public.agent_project_allowed(b.project_id, ARRAY[''storyboard:read'',''storyboard:write'']))'),
 ('mcp_grants','oauth_client_id = auth.jwt()->>''client_id'''),
 ('profiles','false'),('project_settings','false'),('audit_events','false'),('dubbing_sessions','false'),('recording_takes','false'),('audio_tracks','false'),('audio_clips','false'),('export_jobs','false')) AS rules(t,cond)
LOOP
 EXECUTE format('CREATE POLICY agent_read_boundary ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (coalesce(auth.jwt()->>''client_id'','''')='''' OR (%s))',t,cond);
 EXECUTE format('CREATE POLICY agent_insert_boundary ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (coalesce(auth.jwt()->>''client_id'','''')='''')',t);
 EXECUTE format('CREATE POLICY agent_delete_boundary ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (coalesce(auth.jwt()->>''client_id'','''')='''')',t);
 IF t='storyboards' THEN
  EXECUTE 'CREATE POLICY agent_update_boundary ON public.storyboards AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.agent_project_allowed(project_id, ARRAY[''storyboard:write''])) WITH CHECK (public.agent_project_allowed(project_id, ARRAY[''storyboard:write'']))';
 ELSE
  EXECUTE format('CREATE POLICY agent_update_boundary ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (coalesce(auth.jwt()->>''client_id'','''')='''') WITH CHECK (coalesce(auth.jwt()->>''client_id'','''')='''')',t);
 END IF;
END LOOP; END $$;

CREATE OR REPLACE FUNCTION public.protect_agent_storyboard_update() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
 IF coalesce(auth.jwt()->>'client_id','') <> '' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.settings_version <> OLD.settings_version+1) THEN RAISE EXCEPTION 'Only versioned storyboard settings may be changed by an agent' USING ERRCODE='42501'; END IF;
 IF coalesce(auth.jwt()->>'client_id','') <> '' AND (jsonb_typeof(NEW.settings) <> 'object' OR NEW.settings - ARRAY['style','customStyle','aspect','quality'] <> '{}'::jsonb OR length(coalesce(NEW.settings->>'customStyle','')) > 300 OR coalesce(NEW.settings->>'aspect','') NOT IN ('16:9','9:16','4:3','1:1','21:9') OR coalesce(NEW.settings->>'quality','') NOT IN ('fast','cinematic','max')) THEN RAISE EXCEPTION 'Invalid storyboard settings' USING ERRCODE='22023'; END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.protect_agent_storyboard_update() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER protect_agent_settings BEFORE UPDATE ON public.storyboards FOR EACH ROW EXECUTE FUNCTION public.protect_agent_storyboard_update();

CREATE POLICY agent_storage_read_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING (coalesce(auth.jwt()->>'client_id','')='' OR (bucket_id='storyboard-images' AND EXISTS (SELECT 1 FROM public.assets a WHERE a.bucket=bucket_id AND a.object_path=name AND a.status='ready' AND public.agent_project_allowed(a.project_id, ARRAY['storyboard:read','scene:inspect']))));
CREATE POLICY agent_storage_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (coalesce(auth.jwt()->>'client_id','')='');
CREATE POLICY agent_storage_update_boundary ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING (coalesce(auth.jwt()->>'client_id','')='') WITH CHECK (coalesce(auth.jwt()->>'client_id','')='');
CREATE POLICY agent_storage_delete_boundary ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING (coalesce(auth.jwt()->>'client_id','')='');

DO $$ DECLARE f record; BEGIN FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' LOOP EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.signature); END LOOP; END $$;
REVOKE EXECUTE ON FUNCTION public.handle_new_user(), public.set_updated_at() FROM authenticated;
