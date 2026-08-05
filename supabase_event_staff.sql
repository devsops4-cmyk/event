-- Run this in your Supabase SQL Editor (supabase.com → Your Project → SQL Editor)
-- Safe to run multiple times (idempotent).

-- Create event_staff table
CREATE TABLE IF NOT EXISTS event_staff (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  assigned_email TEXT NOT NULL,
  assigned_by UUID,
  role TEXT NOT NULL DEFAULT 'scanner',
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(event_id, assigned_email)
);

CREATE INDEX IF NOT EXISTS idx_event_staff_email ON event_staff(assigned_email);
CREATE INDEX IF NOT EXISTS idx_event_staff_event_id ON event_staff(event_id);

-- Enable Row Level Security
ALTER TABLE event_staff ENABLE ROW LEVEL SECURITY;

-- Allow anyone to read (needed so auth guard can check if a user is a scanner)
DROP POLICY IF EXISTS "Allow read event_staff" ON event_staff;
CREATE POLICY "Allow read event_staff" ON event_staff
  FOR SELECT USING (true);

-- Allow insert (admin assigning scanners)
DROP POLICY IF EXISTS "Allow insert event_staff" ON event_staff;
CREATE POLICY "Allow insert event_staff" ON event_staff
  FOR INSERT WITH CHECK (true);

-- Allow delete (admin removing scanners)
DROP POLICY IF EXISTS "Allow delete event_staff" ON event_staff;
CREATE POLICY "Allow delete event_staff" ON event_staff
  FOR DELETE USING (true);
