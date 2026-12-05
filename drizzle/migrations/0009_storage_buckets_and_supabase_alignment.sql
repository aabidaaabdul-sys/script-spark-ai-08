-- Non-destructive additive migration for target Supabase project alignment.
-- Safe to run after inspecting live schema and existing 0000-0008 migration state.

-- 1. Ensure required private Storage buckets exist with owner-safe limits and MIME types.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'recordings',
    'recordings',
    false,
    52428800,
    ARRAY['audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/mpeg']::text[]
  ),
  (
    'audio-derived',
    'audio-derived',
    false,
    52428800,
    ARRAY['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg']::text[]
  ),
  (
    'storyboard-images',
    'storyboard-images',
    false,
    15728640,
    ARRAY['image/png', 'image/jpeg', 'image/webp']::text[]
  )
ON CONFLICT (id) DO NOTHING;

-- 2. Keep user profile initialization idempotent and safe when Google OAuth supplies updated metadata.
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
    COALESCE(
      NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
      NULLIF(NEW.raw_user_meta_data->>'name', ''),
      split_part(COALESCE(NEW.email, ''), '@', 1)
    ),
    NULLIF(COALESCE(NEW.raw_user_meta_data->>'avatar_url', NEW.raw_user_meta_data->>'picture'), '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
