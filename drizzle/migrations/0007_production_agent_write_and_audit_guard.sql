ALTER POLICY agent_update_boundary ON public.storyboards USING (coalesce(auth.jwt()->>'client_id','')='') WITH CHECK (coalesce(auth.jwt()->>'client_id','')='');
CREATE FUNCTION public.validate_storyboard_settings() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
 IF jsonb_typeof(NEW.settings) IS DISTINCT FROM 'object' OR NEW.settings - ARRAY['style','customStyle','aspect','quality'] <> '{}'::jsonb OR jsonb_typeof(NEW.settings->'customStyle') IS DISTINCT FROM 'string' OR length(NEW.settings->>'customStyle')>300 OR coalesce(NEW.settings->>'style','') NOT IN ('cinematic','realistic','3d','2d','anime','comic','illustrative','documentary','thriller','fantasy','scifi','custom') OR coalesce(NEW.settings->>'aspect','') NOT IN ('16:9','9:16','4:3','1:1','21:9') OR coalesce(NEW.settings->>'quality','') NOT IN ('fast','cinematic','max') THEN RAISE EXCEPTION 'Invalid storyboard settings' USING ERRCODE='22023'; END IF; RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.validate_storyboard_settings() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER validate_storyboard_settings BEFORE INSERT OR UPDATE OF settings ON public.storyboards FOR EACH ROW EXECUTE FUNCTION public.validate_storyboard_settings();
CREATE OR REPLACE FUNCTION public.log_audit_event(_actor text,_client_id text,_action text,_project_id uuid DEFAULT NULL,_details jsonb DEFAULT '{}'::jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE uid uuid:=auth.uid(); cid text:=nullif(auth.jwt()->>'client_id',''); result uuid; BEGIN
 IF uid IS NULL OR length(_action) NOT BETWEEN 1 AND 100 OR length(coalesce(_details,'{}')::text)>10000 OR jsonb_typeof(coalesce(_details,'{}')) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid audit request' USING ERRCODE='42501'; END IF;
 IF _project_id IS NOT NULL AND NOT public.agent_project_allowed(_project_id,ARRAY['project:read','script:read','storyboard:read','storyboard:write','scene:inspect']) THEN RAISE EXCEPTION 'Project access denied' USING ERRCODE='42501'; END IF;
 IF cid IS NOT NULL AND (cid IS DISTINCT FROM _client_id OR _actor IS DISTINCT FROM 'mcp_client') THEN RAISE EXCEPTION 'Audit identity denied' USING ERRCODE='42501'; END IF;
 INSERT INTO public.audit_events(owner_id,actor,client_id,action,project_id,details) VALUES(uid,CASE WHEN cid IS NULL THEN 'user' ELSE 'mcp_client' END,CASE WHEN cid IS NULL THEN _client_id ELSE cid END,_action,_project_id,coalesce(_details,'{}')) RETURNING id INTO result; RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.log_audit_event(text,text,text,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.log_audit_event(text,text,text,uuid,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.consume_mcp_rate_limit(_client_id text,_bucket_key text,_window_seconds integer,_max_requests integer) RETURNS TABLE(allowed boolean,current_count integer,reset_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE uid uuid:=auth.uid(); cid text:=coalesce(auth.jwt()->>'client_id',''); win timestamptz; cnt integer; lim integer; secs integer; pid uuid; BEGIN
 IF uid IS NULL OR cid='' OR cid IS DISTINCT FROM _client_id THEN RAISE EXCEPTION 'Verified OAuth client required' USING ERRCODE='42501'; END IF;
 IF _bucket_key='mcp:general' THEN lim:=60;secs:=60;
 ELSIF _bucket_key LIKE 'mcp:inspect:%' THEN pid:=substring(_bucket_key FROM 13)::uuid; IF NOT public.agent_project_allowed(pid,ARRAY['scene:inspect']) THEN RAISE EXCEPTION 'Inspection access denied' USING ERRCODE='42501'; END IF; lim:=20;secs:=86400;
 ELSE RAISE EXCEPTION 'Unsupported request bucket' USING ERRCODE='22023'; END IF;
 win:=to_timestamp(floor(extract(epoch FROM now())/secs)*secs);
 INSERT INTO public.mcp_rate_limits(owner_id,client_id,bucket_key,window_start,request_count) VALUES(uid,cid,_bucket_key,win,1) ON CONFLICT(owner_id,client_id,bucket_key,window_start) DO UPDATE SET request_count=public.mcp_rate_limits.request_count+1 WHERE public.mcp_rate_limits.request_count<lim RETURNING request_count INTO cnt;
 DELETE FROM public.mcp_rate_limits WHERE owner_id=uid AND client_id=cid AND bucket_key=_bucket_key AND window_start<win-make_interval(secs=>secs*2);
 RETURN QUERY SELECT cnt IS NOT NULL,coalesce(cnt,lim),win+make_interval(secs=>secs);
END; $$;