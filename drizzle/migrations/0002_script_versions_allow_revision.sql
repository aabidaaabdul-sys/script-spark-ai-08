ALTER TABLE public.script_versions
  DROP CONSTRAINT IF EXISTS script_versions_kind_check;

ALTER TABLE public.script_versions
  ADD CONSTRAINT script_versions_kind_check
  CHECK (kind IN ('original', 'structured', 'meaning', 'revision'));
