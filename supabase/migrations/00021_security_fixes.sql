
-- ═════════════════════════════════════════════════════════════════════════════
-- Security fixes from the 2026-12-15 audit.
--
--   1. profiles: any signed-in user could promote themselves to admin.
--      The 00015 `profiles_update_own` policy checked only `auth.uid() = id`,
--      and permissive policies are OR-ed, so it overrode the role guard that
--      00004's `users_update_own` policy had. The INSERT policy had the same
--      gap. A role guard trigger adds defense in depth.
--   2. storage.objects policies for the public `oauth-metadata` bucket had no
--      TO clause and therefore applied to PUBLIC/anon/authenticated. Scope the
--      write policies to service_role; keep the public SELECT policy.
--   3. cleanup_expired_oauth() was executable by PUBLIC/anon. Only the
--      service role needs it.
--   4. get_user_role(uuid) is SECURITY DEFINER and accepted any uid, letting
--      any signed-in user enumerate other users' roles. Gate it to the
--      caller's own row (or admins).
-- ═════════════════════════════════════════════════════════════════════════════

-- ── 1. profiles: prevent self-service role escalation ───────────────────────

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;

CREATE POLICY profiles_update_own
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id OR is_admin())
  WITH CHECK (
    is_admin()
    OR (
      auth.uid() = id
      AND role IS NOT DISTINCT FROM public.get_user_role(auth.uid())
    )
  );

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;

CREATE POLICY profiles_insert_own
  ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id AND role = 'user'::public.user_role);

-- Defense in depth: even if a future policy regresses, a non-admin cannot
-- change a profile role through the API.
CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND NOT COALESCE(public.is_admin(), false)
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND auth.uid() IS NOT NULL
  THEN
    RAISE EXCEPTION 'Only administrators can change profile roles';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_prevent_role_escalation ON public.profiles;
CREATE TRIGGER profiles_prevent_role_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_role_escalation();

-- ── 2. oauth-metadata storage bucket: write only as service_role ────────────

DROP POLICY IF EXISTS oauth_metadata_service_insert ON storage.objects;
CREATE POLICY oauth_metadata_service_insert
  ON storage.objects FOR INSERT TO service_role
  WITH CHECK (bucket_id = 'oauth-metadata');

DROP POLICY IF EXISTS oauth_metadata_service_update ON storage.objects;
CREATE POLICY oauth_metadata_service_update
  ON storage.objects FOR UPDATE TO service_role
  USING (bucket_id = 'oauth-metadata');

DROP POLICY IF EXISTS oauth_metadata_service_delete ON storage.objects;
CREATE POLICY oauth_metadata_service_delete
  ON storage.objects FOR DELETE TO service_role
  USING (bucket_id = 'oauth-metadata');

-- ── 3. cleanup_expired_oauth: service_role only ─────────────────────────────

REVOKE EXECUTE ON FUNCTION public.cleanup_expired_oauth() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_oauth() TO service_role;

-- ── 4. get_user_role: caller's own role, or admin ───────────────────────────

CREATE OR REPLACE FUNCTION public.get_user_role(uid uuid)
RETURNS public.user_role
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles
  WHERE id = uid
    AND (uid = auth.uid() OR public.is_admin());
$$;
