-- ===================================================
-- One-Time Cleanup: Remove Duplicate Attendee Rows
-- ===================================================
--
-- Duplicates are created when a list is imported without a Ticket ID:
-- the importer can't match the existing person, so it inserts a new row
-- with a fresh auto-generated barcode (TCKT-...). Same name, new barcode.
--
-- This mirrors the app's read-time dedupe (dedupeAttendees in src/app.js):
--   * Rows with a real ticket_id are grouped by (event_id, ticket_id).
--   * Rows whose ticket_id is empty or an auto-barcode (TCKT-...) are
--     grouped by (event_id, lower(name)).
--   * The CHECKED-IN copy is kept; ties break to the earliest created row.
--   * All other copies in the group are deleted.
--
-- Deleting an attendee cascades to its check_ins rows (ON DELETE CASCADE),
-- which is fine because we keep the checked-in survivor and only drop
-- redundant copies.
--
-- SAFE TO RUN MULTIPLE TIMES. Run in Supabase SQL Editor.
-- Recommended: run the SELECT preview first, then the DELETE.

-- ---------------------------------------------------
-- STEP 1 (optional preview): see which rows WOULD be deleted
-- ---------------------------------------------------
WITH ranked AS (
  SELECT
    id,
    event_id,
    name,
    ticket_id,
    checked_in,
    ROW_NUMBER() OVER (
      PARTITION BY
        event_id,
        CASE
          WHEN ticket_id IS NULL
            OR btrim(ticket_id) = ''
            OR ticket_id ILIKE 'TCKT-%'
          THEN 'n:' || lower(btrim(name))
          ELSE 't:' || lower(btrim(ticket_id))
        END
      ORDER BY
        checked_in DESC,        -- keep the checked-in copy
        created_at ASC,         -- then the oldest
        id ASC                  -- final deterministic tiebreak
    ) AS rn
  FROM attendees
)
SELECT id, event_id, name, ticket_id, checked_in
FROM ranked
WHERE rn > 1
ORDER BY name;

-- ---------------------------------------------------
-- STEP 2: delete the duplicate copies (keep rn = 1)
-- ---------------------------------------------------
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY
        event_id,
        CASE
          WHEN ticket_id IS NULL
            OR btrim(ticket_id) = ''
            OR ticket_id ILIKE 'TCKT-%'
          THEN 'n:' || lower(btrim(name))
          ELSE 't:' || lower(btrim(ticket_id))
        END
      ORDER BY
        checked_in DESC,
        created_at ASC,
        id ASC
    ) AS rn
  FROM attendees
)
DELETE FROM attendees
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);
