-- ===================================================
-- Per-Admin Multi-Tenancy — Hardened (Database-Level) Isolation
-- ===================================================
--
-- Run this in the Supabase SQL Editor AFTER supabase_multitenant_rbac.sql
-- (which creates organizations, profiles, access_tokens, and the base RLS).
-- This script supersedes the shared-org trigger and the wide-open USING(true)
-- policies with true per-tenant isolation.
--
-- Model:
--   * Every signup gets its OWN organization (open sign-up, everyone is admin).
--   * Admins are authenticated Supabase users -> isolated by RLS on auth.uid().
--   * Scanners are NOT authenticated (anon key + access-pass token) -> they read
--     and check people in ONLY through SECURITY DEFINER RPCs authorized by the
--     pass token, never by touching tables directly.
--
-- SAFE TO RUN MULTIPLE TIMES (idempotent).

-- ---------------------------------------------------
-- 1. Per-admin organization on signup
-- ---------------------------------------------------
-- Replaces the previous handle_new_user() that put everyone in one shared org.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  new_org UUID;
  display_name TEXT;
BEGIN
  display_name := COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email);

  -- Create a fresh organization owned by this new admin.
  INSERT INTO organizations (name)
  VALUES (display_name || '''s Organization')
  RETURNING id INTO new_org;

  -- Link the profile to that org.
  INSERT INTO public.profiles (id, organization_id, full_name, role)
  VALUES (NEW.id, new_org, display_name, 'admin')
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ---------------------------------------------------
-- 2. Tenant helper — resolves the caller's org from their profile
-- ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_org_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT organization_id FROM public.profiles WHERE id = auth.uid();
$$;

-- ---------------------------------------------------
-- 3. Org-scoped RLS for authenticated admins
-- ---------------------------------------------------
-- Drop the permissive policies from the earlier migration.
DROP POLICY IF EXISTS "Allow all read on organizations" ON organizations;
DROP POLICY IF EXISTS "Allow all write on organizations" ON organizations;
DROP POLICY IF EXISTS "Allow read profiles" ON profiles;
DROP POLICY IF EXISTS "Allow insert profiles" ON profiles;
DROP POLICY IF EXISTS "Allow all on access_tokens" ON access_tokens;

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE events        ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendees     ENABLE ROW LEVEL SECURITY;
ALTER TABLE check_ins     ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_logs   ENABLE ROW LEVEL SECURITY;

-- organizations: an admin sees only their own org
DROP POLICY IF EXISTS "org_isolation" ON organizations;
CREATE POLICY "org_isolation" ON organizations
  FOR ALL TO authenticated
  USING (id = public.current_org_id())
  WITH CHECK (id = public.current_org_id());

-- profiles: an admin sees only their own profile row
DROP POLICY IF EXISTS "own_profile" ON profiles;
CREATE POLICY "own_profile" ON profiles
  FOR ALL TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- events: scoped to the admin's org
DROP POLICY IF EXISTS "events_org_isolation" ON events;
CREATE POLICY "events_org_isolation" ON events
  FOR ALL TO authenticated
  USING (organization_id = public.current_org_id())
  WITH CHECK (organization_id = public.current_org_id());

-- access_tokens: scoped to the admin's org
DROP POLICY IF EXISTS "tokens_org_isolation" ON access_tokens;
CREATE POLICY "tokens_org_isolation" ON access_tokens
  FOR ALL TO authenticated
  USING (organization_id = public.current_org_id())
  WITH CHECK (organization_id = public.current_org_id());

-- attendees / check_ins / import_logs: scoped via their event's org
DROP POLICY IF EXISTS "attendees_org_isolation" ON attendees;
CREATE POLICY "attendees_org_isolation" ON attendees
  FOR ALL TO authenticated
  USING (event_id IN (SELECT id FROM events WHERE organization_id = public.current_org_id()))
  WITH CHECK (event_id IN (SELECT id FROM events WHERE organization_id = public.current_org_id()));

DROP POLICY IF EXISTS "checkins_org_isolation" ON check_ins;
CREATE POLICY "checkins_org_isolation" ON check_ins
  FOR ALL TO authenticated
  USING (event_id IN (SELECT id FROM events WHERE organization_id = public.current_org_id()))
  WITH CHECK (event_id IN (SELECT id FROM events WHERE organization_id = public.current_org_id()));

DROP POLICY IF EXISTS "logs_org_isolation" ON import_logs;
CREATE POLICY "logs_org_isolation" ON import_logs
  FOR ALL TO authenticated
  USING (event_id IN (SELECT id FROM events WHERE organization_id = public.current_org_id()))
  WITH CHECK (event_id IN (SELECT id FROM events WHERE organization_id = public.current_org_id()));

-- Scanners use the anon key: they must NOT reach these tables directly.
-- (No anon policies are created; anon access is only via the RPCs in section 5.)

-- ---------------------------------------------------
-- 4. Admin event resolver (replaces the global .limit(1) lookup)
-- ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_or_create_org_event()
RETURNS events
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  ev  events;
  org UUID := public.current_org_id();
BEGIN
  IF org IS NULL THEN
    RAISE EXCEPTION 'No organization for current user';
  END IF;

  SELECT * INTO ev
  FROM events
  WHERE organization_id = org
  ORDER BY created_at ASC
  LIMIT 1;

  IF ev.id IS NULL THEN
    INSERT INTO events (name, description, organization_id)
    VALUES ('My Event', 'Default event for check-in', org)
    RETURNING * INTO ev;
  END IF;

  RETURN ev;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_or_create_org_event() TO authenticated;

-- ---------------------------------------------------
-- 5. Scanner (anon, token-scoped) RPCs
-- ---------------------------------------------------
-- Scanners authorize by the access-pass token. These run as owner (SECURITY
-- DEFINER) so they bypass RLS, but each one first validates the token and only
-- ever touches rows belonging to that token's event.

-- 5a. Read attendees for a valid pass token.
CREATE OR REPLACE FUNCTION public.get_attendees_for_token(p_token TEXT)
RETURNS SETOF attendees
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_event_id UUID;
BEGIN
  SELECT event_id INTO v_event_id
  FROM access_tokens
  WHERE token = p_token
    AND is_active = TRUE
    AND (expires_at IS NULL OR expires_at > NOW());

  IF v_event_id IS NULL THEN
    RETURN; -- invalid/expired token -> empty set
  END IF;

  RETURN QUERY
    SELECT * FROM attendees
    WHERE event_id = v_event_id
    ORDER BY created_at DESC;
END;
$$;

-- 5b. Check in an attendee for a valid pass token.
-- Returns the same JSON shape the app already consumes from check_in_attendee.
CREATE OR REPLACE FUNCTION public.check_in_by_token(
  p_token         TEXT,
  p_barcode       TEXT,
  p_checked_in_by TEXT DEFAULT '',
  p_gate          TEXT DEFAULT 'Main Gate'
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_event_id UUID;
  v_att      attendees;
BEGIN
  SELECT event_id INTO v_event_id
  FROM access_tokens
  WHERE token = p_token
    AND is_active = TRUE
    AND (expires_at IS NULL OR expires_at > NOW());

  IF v_event_id IS NULL THEN
    RETURN JSON_BUILD_OBJECT('status', 'not_found', 'barcode', p_barcode,
                             'message', 'Invalid or expired pass token');
  END IF;

  SELECT * INTO v_att
  FROM attendees
  WHERE event_id = v_event_id
    AND (barcode = p_barcode OR ticket_id = p_barcode)
  LIMIT 1;

  IF v_att.id IS NULL THEN
    RETURN JSON_BUILD_OBJECT('status', 'not_found', 'barcode', p_barcode);
  END IF;

  IF v_att.checked_in THEN
    RETURN JSON_BUILD_OBJECT(
      'status', 'duplicate',
      'attendee_id', v_att.id,
      'name', v_att.name,
      'barcode', COALESCE(v_att.ticket_id, v_att.barcode),
      'checked_in_at', v_att.checked_in_at,
      'checked_in_by', v_att.checked_in_by,
      'gate', v_att.gate
    );
  END IF;

  UPDATE attendees
  SET checked_in = TRUE,
      checked_in_at = NOW(),
      checked_in_by = p_checked_in_by,
      gate = p_gate,
      updated_at = NOW()
  WHERE id = v_att.id;

  INSERT INTO check_ins (attendee_id, event_id, checked_in_at, checked_in_by, gate)
  VALUES (v_att.id, v_event_id, NOW(), p_checked_in_by, p_gate);

  RETURN JSON_BUILD_OBJECT(
    'status', 'success',
    'attendee_id', v_att.id,
    'name', v_att.name,
    'barcode', COALESCE(v_att.ticket_id, v_att.barcode),
    'checked_in_at', NOW(),
    'checked_in_by', p_checked_in_by,
    'gate', p_gate
  );
END;
$$;

-- Scanners hit these with the anon key.
GRANT EXECUTE ON FUNCTION public.get_attendees_for_token(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_in_by_token(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- validate_scanner_token already exists (SECURITY DEFINER) from the RBAC migration;
-- ensure anon can execute it so the pass page can verify tokens.
GRANT EXECUTE ON FUNCTION public.validate_scanner_token(TEXT) TO anon, authenticated;

-- ---------------------------------------------------
-- 6. Backfill: give pre-migration accounts their own org
-- ---------------------------------------------------
-- Any auth user who signed up BEFORE the per-admin trigger has no profile
-- (or a profile pointing at the old shared org). Create a fresh org for each
-- such user and link/repair their profile so current_org_id() resolves.
DO $$
DECLARE
  u RECORD;
  new_org UUID;
  display_name TEXT;
BEGIN
  FOR u IN
    SELECT au.id, au.email, au.raw_user_meta_data
    FROM auth.users au
    LEFT JOIN public.profiles p ON p.id = au.id
    WHERE p.id IS NULL
       OR p.organization_id IS NULL
       OR p.organization_id = '00000000-0000-0000-0000-000000000001'
  LOOP
    display_name := COALESCE(u.raw_user_meta_data->>'full_name', u.email);

    INSERT INTO organizations (name)
    VALUES (display_name || '''s Organization')
    RETURNING id INTO new_org;

    INSERT INTO public.profiles (id, organization_id, full_name, role)
    VALUES (u.id, new_org, display_name, 'admin')
    ON CONFLICT (id) DO UPDATE SET organization_id = EXCLUDED.organization_id;
  END LOOP;
END;
$$;

-- ---------------------------------------------------
-- 7. Server-side token creation (org is authoritative)
-- ---------------------------------------------------
-- Create the pass server-side so the organization is taken from the caller's
-- profile, never from a client-supplied value. This removes the class of bug
-- where a stale client org id caused the RLS insert to be silently rejected.
CREATE OR REPLACE FUNCTION public.create_access_token(
  p_name TEXT,
  p_gate TEXT DEFAULT 'Main Gate'
)
RETURNS access_tokens
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  org   UUID := public.current_org_id();
  ev    events;
  tok   access_tokens;
  v_tok TEXT;
BEGIN
  IF org IS NULL THEN
    RAISE EXCEPTION 'No organization for current user';
  END IF;

  ev := public.get_or_create_org_event();

  v_tok := 'PASS-' || UPPER(SUBSTRING(MD5(RANDOM()::TEXT || CLOCK_TIMESTAMP()::TEXT) FROM 1 FOR 6))
         || '-' || UPPER(SUBSTRING(MD5(CLOCK_TIMESTAMP()::TEXT) FROM 1 FOR 4));

  INSERT INTO access_tokens (event_id, organization_id, name, gate, token, is_active)
  VALUES (ev.id, org, p_name, p_gate, v_tok, TRUE)
  RETURNING * INTO tok;

  RETURN tok;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_access_token(TEXT, TEXT) TO authenticated;
