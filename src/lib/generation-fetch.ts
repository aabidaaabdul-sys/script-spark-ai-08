import { supabase } from "@/integrations/supabase/client";

/** The server verifies this bearer; browser identity is never used as authorization. */
export async function generationFetch(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  const { data } = await supabase.auth.getSession();
  if (data.session?.access_token) headers.set("Authorization", `Bearer ${data.session.access_token}`);
  return fetch(url, { ...init, headers });
}