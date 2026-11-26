CREATE TABLE public.field_agreement_rough_drafts (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('working', 'template')),
  agreement text CHECK (agreement IS NULL OR agreement IN ('supplemental', 'isaias', 'ale', 'flood')),
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 120),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 3000),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT field_agreement_rough_drafts_kind_agreement CHECK ((kind = 'working') = (agreement IS NOT NULL))
);

REVOKE ALL ON public.field_agreement_rough_drafts FROM anon, authenticated;
GRANT ALL ON public.field_agreement_rough_drafts TO service_role;

ALTER TABLE public.field_agreement_rough_drafts ENABLE ROW LEVEL SECURITY;
-- No policies: only server code using the service role can read or write.

CREATE INDEX field_agreement_rough_drafts_live_idx ON public.field_agreement_rough_drafts (updated_at DESC) WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.field_agreement_rough_drafts_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.agreement IS DISTINCT FROM OLD.agreement OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'rough draft identity is immutable';
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'deleted rough draft cannot change';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TRIGGER field_agreement_rough_drafts_guard
BEFORE UPDATE ON public.field_agreement_rough_drafts
FOR EACH ROW EXECUTE FUNCTION public.field_agreement_rough_drafts_guard();
