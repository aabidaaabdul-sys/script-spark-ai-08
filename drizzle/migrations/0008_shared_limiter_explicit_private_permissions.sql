REVOKE ALL ON TABLE public.request_rate_limits FROM anon,authenticated;
REVOKE ALL ON TABLE public.mcp_rate_limits FROM anon,authenticated;
GRANT ALL ON TABLE public.request_rate_limits, public.mcp_rate_limits TO service_role;