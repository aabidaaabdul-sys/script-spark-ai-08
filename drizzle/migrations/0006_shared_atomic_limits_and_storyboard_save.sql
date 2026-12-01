CREATE TABLE public.request_rate_limits (subject text NOT NULL, bucket text NOT NULL, window_start timestamptz NOT NULL, request_count integer NOT NULL CHECK(request_count > 0), expires_at timestamptz NOT NULL, PRIMARY KEY(subject,bucket,window_start));
GRANT ALL ON public.request_rate_limits TO service_role;
ALTER TABLE public.request_rate_limits ENABLE ROW LEVEL SECURITY;
CREATE INDEX request_rate_limits_expiry ON public.request_rate_limits(expires_at);
CREATE FUNCTION public.consume_shared_rate_limit(p_subject text,p_bucket text,p_window_seconds integer,p_limit integer) RETURNS TABLE(allowed boolean,retry_after integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE win timestamptz; cnt integer; BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF length(p_subject) NOT BETWEEN 8 AND 160 OR length(p_bucket) NOT BETWEEN 1 AND 100 OR p_window_seconds NOT BETWEEN 1 AND 86400 OR p_limit NOT BETWEEN 1 AND 10000 THEN RAISE EXCEPTION 'Invalid limit arguments' USING ERRCODE='22023'; END IF;
 win := to_timestamp(floor(extract(epoch FROM now())/p_window_seconds)*p_window_seconds);
 INSERT INTO public.request_rate_limits(subject,bucket,window_start,request_count,expires_at) VALUES(p_subject,p_bucket,win,1,win+make_interval(secs=>p_window_seconds*2)) ON CONFLICT(subject,bucket,window_start) DO UPDATE SET request_count=public.request_rate_limits.request_count+1 WHERE public.request_rate_limits.request_count < p_limit RETURNING request_count INTO cnt;
 RETURN QUERY SELECT cnt IS NOT NULL, GREATEST(1,ceil(extract(epoch FROM win+make_interval(secs=>p_window_seconds)-now()))::integer);
END; $$;
REVOKE ALL ON FUNCTION public.consume_shared_rate_limit(text,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_shared_rate_limit(text,text,integer,integer) TO service_role;

CREATE FUNCTION public.enforce_cloud_write_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE win timestamptz; cnt integer; uid uuid:=auth.uid(); BEGIN
 IF uid IS NULL THEN RETURN NEW; END IF;
 win:=to_timestamp(floor(extract(epoch FROM now())/60)*60);
 INSERT INTO public.request_rate_limits(subject,bucket,window_start,request_count,expires_at) VALUES('user:'||uid::text,'cloud-write',win,1,win+interval '2 minutes') ON CONFLICT(subject,bucket,window_start) DO UPDATE SET request_count=public.request_rate_limits.request_count+1 WHERE public.request_rate_limits.request_count<240 RETURNING request_count INTO cnt;
 IF cnt IS NULL THEN RAISE sqlstate 'PGRST' USING message='{"code":"RATE_LIMITED","message":"Too many cloud changes. Retry shortly.","details":null,"hint":null}', detail='{"status":429,"headers":{"Retry-After":"60"}}'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enforce_cloud_write_limit() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER cloud_write_limit BEFORE INSERT OR UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.enforce_cloud_write_limit();
CREATE TRIGGER cloud_write_limit BEFORE INSERT OR UPDATE ON public.storyboards FOR EACH ROW EXECUTE FUNCTION public.enforce_cloud_write_limit();
CREATE TRIGGER cloud_write_limit BEFORE INSERT OR UPDATE ON public.assets FOR EACH ROW EXECUTE FUNCTION public.enforce_cloud_write_limit();
CREATE TRIGGER cloud_write_limit BEFORE INSERT OR UPDATE ON public.mcp_grants FOR EACH ROW EXECUTE FUNCTION public.enforce_cloud_write_limit();

CREATE OR REPLACE FUNCTION public.consume_mcp_rate_limit(_client_id text,_bucket_key text,_window_seconds integer,_max_requests integer) RETURNS TABLE(allowed boolean,current_count integer,reset_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE uid uuid:=auth.uid(); cid text:=coalesce(auth.jwt()->>'client_id',''); win timestamptz; cnt integer; lim integer; secs integer; BEGIN
 IF uid IS NULL OR cid='' OR cid IS DISTINCT FROM _client_id THEN RAISE EXCEPTION 'Verified OAuth client required' USING ERRCODE='42501'; END IF;
 IF _bucket_key='mcp:general' THEN lim:=60;secs:=60;
 ELSIF _bucket_key LIKE 'mcp:inspect:%' THEN lim:=20;secs:=86400;
 ELSE RAISE EXCEPTION 'Unsupported request bucket' USING ERRCODE='22023'; END IF;
 win:=to_timestamp(floor(extract(epoch FROM now())/secs)*secs);
 INSERT INTO public.mcp_rate_limits(owner_id,client_id,bucket_key,window_start,request_count) VALUES(uid,cid,_bucket_key,win,1) ON CONFLICT(owner_id,client_id,bucket_key,window_start) DO UPDATE SET request_count=public.mcp_rate_limits.request_count+1 WHERE public.mcp_rate_limits.request_count<lim RETURNING request_count INTO cnt;
 RETURN QUERY SELECT cnt IS NOT NULL,coalesce(cnt,lim),win+make_interval(secs=>secs);
END; $$;
REVOKE ALL ON FUNCTION public.consume_mcp_rate_limit(text,text,integer,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.consume_mcp_rate_limit(text,text,integer,integer) TO authenticated;

CREATE FUNCTION public.save_storyboard_atomic(p_project_id uuid,p_expected_version integer,p_settings jsonb,p_frames jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$ DECLARE b public.storyboards%ROWTYPE; f jsonb; BEGIN
 IF auth.uid() IS NULL OR coalesce(auth.jwt()->>'client_id','')<>'' OR NOT public.user_owns_project(p_project_id) THEN RAISE EXCEPTION 'Project unavailable or access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_settings) IS DISTINCT FROM 'object' OR jsonb_typeof(p_frames) IS DISTINCT FROM 'array' OR jsonb_array_length(p_frames)>80 OR length(p_settings::text)>10000 OR length(p_frames::text)>1000000 THEN RAISE EXCEPTION 'Invalid storyboard payload' USING ERRCODE='22023'; END IF;
 SELECT * INTO b FROM public.storyboards WHERE project_id=p_project_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Storyboard unavailable' USING ERRCODE='42501'; END IF;
 IF b.settings_version IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('conflict',true,'version',b.settings_version); END IF;
 UPDATE public.storyboards SET settings=p_settings,settings_version=settings_version+1 WHERE id=b.id RETURNING * INTO b;
 INSERT INTO public.storyboard_settings_history(owner_id,storyboard_id,version,settings,changed_by,source) VALUES(auth.uid(),b.id,b.settings_version,p_settings,auth.uid()::text,'ui');
 DELETE FROM public.storyboard_frames WHERE storyboard_id=b.id;
 FOR f IN SELECT value FROM jsonb_array_elements(p_frames) LOOP
  INSERT INTO public.storyboard_frames(owner_id,storyboard_id,order_index,heading,original_prompt,edited_prompt,analysis,status,current_asset_id) VALUES(auth.uid(),b.id,(f->>'order_index')::integer,left(coalesce(f->>'heading',''),200),left(coalesce(f->>'original_prompt',''),4000),left(f->>'edited_prompt',4000),coalesce(f->'analysis','{}'),coalesce(f->>'status','idle'),(f->>'current_asset_id')::uuid);
 END LOOP;
 RETURN jsonb_build_object('storyboardId',b.id,'version',b.settings_version);
END; $$;
REVOKE ALL ON FUNCTION public.save_storyboard_atomic(uuid,integer,jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_storyboard_atomic(uuid,integer,jsonb,jsonb) TO authenticated;

CREATE FUNCTION public.update_agent_storyboard_settings(p_project_id uuid,p_expected_version integer,p_settings jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE b public.storyboards%ROWTYPE; cid text:=coalesce(auth.jwt()->>'client_id',''); BEGIN
 IF cid='' OR NOT public.agent_project_allowed(p_project_id,ARRAY['storyboard:write']) THEN RAISE EXCEPTION 'Storyboard update denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM public.storyboards WHERE project_id=p_project_id AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Storyboard unavailable' USING ERRCODE='42501'; END IF;
 IF b.settings_version IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('conflict',true,'version',b.settings_version); END IF;
 UPDATE public.storyboards SET settings=p_settings,settings_version=settings_version+1 WHERE id=b.id RETURNING * INTO b;
 INSERT INTO public.storyboard_settings_history(owner_id,storyboard_id,version,settings,changed_by,source) VALUES(auth.uid(),b.id,b.settings_version,p_settings,cid,'mcp');
 INSERT INTO public.audit_events(owner_id,actor,client_id,action,project_id,details) VALUES(auth.uid(),'mcp_client',cid,'storyboard.update_settings',p_project_id,jsonb_build_object('version',b.settings_version));
 RETURN jsonb_build_object('storyboardId',b.id,'version',b.settings_version,'updatedAt',b.updated_at);
END; $$;
REVOKE ALL ON FUNCTION public.update_agent_storyboard_settings(uuid,integer,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.update_agent_storyboard_settings(uuid,integer,jsonb) TO authenticated;
