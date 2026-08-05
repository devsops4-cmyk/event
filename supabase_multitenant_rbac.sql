-- ===================================================
-- Multi-Tenant & Scanner Access Pass Migration Script
-- ===================================================

-- Enable UUID extension if not enabled
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Organizations Table (Companies)
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Default Organization for single-tenant / legacy fallback
INSERT INTO organizations (id, name)
VALUES ('00000000-0000-0000-0000-000000000001', 'Default Company')
ON CONFLICT (id) DO NOTHING;

-- 2. Profiles Table (Admin user profiles linked to auth.users)
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  full_name TEXT,
  role TEXT DEFAULT 'admin', -- 'admin' or 'scanner'
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 3. Update Events Table to include organization_id
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'events' AND column_name = 'organization_id'
  ) THEN
    ALTER TABLE events ADD COLUMN organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Assign default organization to existing events without an organization_id
UPDATE events 
SET organization_id = '00000000-0000-0000-0000-000000000001' 
WHERE organization_id IS NULL;

-- 4. Scanner Access Tokens Table
CREATE TABLE IF NOT EXISTS access_tokens (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  token TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL, -- e.g. "Gate 1 Pass"
  gate TEXT DEFAULT 'Main Gate',
  is_active BOOLEAN DEFAULT TRUE,
  expires_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_access_tokens_token ON access_tokens(token);
CREATE INDEX IF NOT EXISTS idx_access_tokens_event ON access_tokens(event_id);

-- 5. Row Level Security (RLS) Policies
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendees ENABLE ROW LEVEL SECURITY;
ALTER TABLE check_ins ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_logs ENABLE ROW LEVEL SECURITY;

-- Allow all authenticated/anon read/write for basic apps or customize per auth.uid()
CREATE POLICY "Allow all read on organizations" ON organizations FOR SELECT USING (true);
CREATE POLICY "Allow all write on organizations" ON organizations FOR INSERT WITH CHECK (true);

CREATE POLICY "Allow read profiles" ON profiles FOR SELECT USING (true);
CREATE POLICY "Allow insert profiles" ON profiles FOR INSERT WITH CHECK (true);

CREATE POLICY "Allow all on access_tokens" ON access_tokens FOR ALL USING (true) WITH CHECK (true);

-- 5b. Auto-create a profile row whenever a new user signs up.
-- Without this, sign-up succeeds in auth.users but leaves profiles empty,
-- which breaks any flow that expects a profile. Applies to BOTH email/password
-- and Google OAuth, since both create an auth.users row.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, organization_id, full_name, role)
  VALUES (
    NEW.id,
    '00000000-0000-0000-0000-000000000001', -- Default organization
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    'admin' -- Everyone who signs up is Admin by default
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 6. RPC Function: Validate Scanner Token
CREATE OR REPLACE FUNCTION validate_scanner_token(p_token TEXT)
RETURNS JSON AS $$
DECLARE
  v_pass RECORD;
  v_event RECORD;
  v_org RECORD;
BEGIN
  SELECT * INTO v_pass FROM access_tokens
  WHERE token = p_token AND is_active = true
    AND (expires_at IS NULL OR expires_at > NOW());

  IF v_pass.id IS NULL THEN
    RETURN JSON_BUILD_OBJECT('status', 'invalid', 'message', 'Invalid or expired QR pass token');
  END IF;

  SELECT * INTO v_event FROM events WHERE id = v_pass.event_id;
  SELECT * INTO v_org FROM organizations WHERE id = v_pass.organization_id;

  RETURN JSON_BUILD_OBJECT(
    'status', 'valid',
    'token', v_pass.token,
    'token_name', v_pass.name,
    'gate', v_pass.gate,
    'event_id', v_pass.event_id,
    'event_name', v_event.name,
    'organization_id', v_pass.organization_id,
    'organization_name', v_org.name
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
