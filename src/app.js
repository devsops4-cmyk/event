/**
 * Event Check-In App - Hybrid Backend
 * Automatically uses Supabase if configured, falls back to localStorage
 */

// Lazy load Supabase service to avoid circular dependencies
let supabaseService = null;
let USE_SUPABASE = false;
let CURRENT_EVENT_ID = null;
let BACKEND_READY = false;

async function getSupabaseService() {
  if (!supabaseService) {
    supabaseService = await import('./supabase');
  }
  return supabaseService;
}

async function initializeBackend() {
  try {
    const sb = await getSupabaseService();
    const client = sb.initSupabase();
    USE_SUPABASE = client !== null;

    if (USE_SUPABASE) {
      const event = await sb.getOrCreateDefaultEvent();
      if (event) {
        CURRENT_EVENT_ID = event.id;
        localStorage.setItem('eventapp_event_id', event.id);
        console.log('[EventApp] Connected to Supabase - Event ID:', CURRENT_EVENT_ID);
      }
    } else {
      console.log('[EventApp] Using local storage mode (Supabase not configured)');
    }
  } catch (e) {
    console.log('[EventApp] Using local storage mode (error:', e.message, ')');
  } finally {
    BACKEND_READY = true;
    window.dispatchEvent(new CustomEvent('backend-initialized'));
  }
}

// Local storage keys for fallback mode
const ATTENDEES_KEY = 'eventapp_attendees';
const LOGS_KEY = 'eventapp_import_logs';
const STAFF_KEY = 'eventapp_staff_name';

// Initialize on load
initializeBackend().catch(() => {
  USE_SUPABASE = false;
  BACKEND_READY = true;
});

export function isBackendReady() {
  return BACKEND_READY;
}

export function waitForBackend() {
  return new Promise((resolve) => {
    if (BACKEND_READY) {
      resolve();
    } else {
      window.addEventListener('backend-initialized', resolve, { once: true });
    }
  });
}

export async function getAttendees() {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    const sb = await getSupabaseService();
    return await sb.getAttendees(CURRENT_EVENT_ID);
  }

  try {
    return JSON.parse(localStorage.getItem(ATTENDEES_KEY)) || [];
  } catch (e) {
    return [];
  }
}

export async function setAttendees(list) {
  if (USE_SUPABASE) {
    // Supabase updates happen through other functions
  } else {
    localStorage.setItem(ATTENDEES_KEY, JSON.stringify(list));
  }
  window.dispatchEvent(new CustomEvent('attendees-updated'));
}

export async function getImportLogs() {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    const sb = await getSupabaseService();
    return await sb.getImportLogs(CURRENT_EVENT_ID);
  }

  try {
    return JSON.parse(localStorage.getItem(LOGS_KEY)) || [];
  } catch (e) {
    return [];
  }
}

export async function addImportLog(log) {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    const sb = await getSupabaseService();
    await sb.addImportLog(CURRENT_EVENT_ID, log.filename, log.rowCount);
  } else {
    const logs = await getImportLogs();
    logs.unshift({
      filename: log.filename,
      row_count: log.rowCount,
      imported_at: new Date().toLocaleString()
    });
    localStorage.setItem(LOGS_KEY, JSON.stringify(logs));
  }
}

export function getStaffName() {
  return localStorage.getItem(STAFF_KEY) || '';
}

export function setStaffName(value) {
  localStorage.setItem(STAFF_KEY, value);
}

export function getGate() {
  return 'Main Gate';
}

function generateTicketId() {
  return 'TCKT-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
}

export async function importAttendees(newRows) {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    const sb = await getSupabaseService();
    return await sb.importAttendees(CURRENT_EVENT_ID, newRows);
  }

  // Fallback: local logic
  const existing = await getAttendees();
  const byTicket = new Map(existing.map((attendee) => [attendee.ticketId.toLowerCase(), attendee]));
  let added = 0;
  let updated = 0;

  newRows.forEach((row) => {
    const ticketId = String(row.ticketId || '').trim() || generateTicketId();
    const key = ticketId.toLowerCase();
    if (byTicket.has(key)) {
      const old = byTicket.get(key);
      old.name = row.name || old.name;
      old.email = row.email || old.email;
      updated += 1;
    } else {
      byTicket.set(key, {
        id: 'a_' + Math.random().toString(36).slice(2, 10),
        ticketId,
        name: row.name || '(no name)',
        email: row.email || '',
        checkedIn: false,
        checkedInAt: null,
        checkedInBy: null,
        gate: null
      });
      added += 1;
    }
  });

  await setAttendees(Array.from(byTicket.values()));
  return { added, updated, total: byTicket.size };
}

export async function uncheckAttendee(ticketId) {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    const sb = await getSupabaseService();
    await sb.uncheckAttendee(CURRENT_EVENT_ID, ticketId);
  } else {
    const list = await getAttendees();
    const idx = list.findIndex(
      (attendee) => attendee.ticketId.toLowerCase() === String(ticketId).toLowerCase().trim()
    );
    if (idx !== -1) {
      list[idx].checkedIn = false;
      list[idx].checkedInAt = null;
      list[idx].checkedInBy = null;
      list[idx].gate = null;
      await setAttendees(list);
    }
  }
}

export async function checkInByTicketId(ticketId) {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    const sb = await getSupabaseService();
    const result = await sb.checkInByTicketId(
      CURRENT_EVENT_ID,
      ticketId,
      getStaffName(),
      'Main Gate'
    );

    // Convert Supabase response to local format
    const finalTicketId = result.ticket_id || result.barcode || ticketId;
    if (result.status === 'success') {
      return {
        status: 'success',
        attendee: {
          name: result.name,
          ticketId: finalTicketId,
          checkedInAt: result.checked_in_at,
          checkedInBy: result.checked_in_by,
          gate: result.gate
        }
      };
    } else if (result.status === 'duplicate') {
      return {
        status: 'duplicate',
        attendee: {
          name: result.name,
          ticketId: finalTicketId,
          checkedInAt: result.checked_in_at,
          checkedInBy: result.checked_in_by,
          gate: result.gate
        }
      };
    }
    return { status: 'not_found', ticketId };
  }

  // Fallback: local logic
  const list = await getAttendees();
  const idx = list.findIndex(
    (attendee) => attendee.ticketId.toLowerCase() === String(ticketId).toLowerCase().trim()
  );

  if (idx === -1) {
    return { status: 'not_found', ticketId };
  }

  const attendee = { ...list[idx] };
  if (attendee.checkedIn) {
    return { status: 'duplicate', attendee };
  }

  attendee.checkedIn = true;
  attendee.checkedInAt = new Date().toLocaleTimeString();
  attendee.checkedInBy = getStaffName();
  attendee.gate = getGate();
  list[idx] = attendee;
  await setAttendees(list);

  return { status: 'success', attendee };
}

function playTone(freq, duration = 150) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = 'sine';
    osc.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    osc.start();
    osc.stop(ctx.currentTime + duration / 1000);
  } catch (e) {
    // Audio not available.
  }
}

export function feedback(status) {
  if (status === 'success') {
    playTone(880, 180);
    if (navigator.vibrate) navigator.vibrate(100);
  } else if (status === 'duplicate') {
    playTone(440, 220);
    if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
  } else {
    playTone(180, 300);
    if (navigator.vibrate) navigator.vibrate([150, 80, 150, 80, 150]);
  }
}

export async function resetCheckIns() {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    const sb = await getSupabaseService();
    await sb.resetEventCheckIns(CURRENT_EVENT_ID);
  } else {
    const list = await getAttendees();
    const resetList = list.map((attendee) => ({
      ...attendee,
      checkedIn: false,
      checkedInAt: null,
      checkedInBy: null,
      gate: null
    }));
    await setAttendees(resetList);
  }
  window.dispatchEvent(new CustomEvent('attendees-updated'));
}

export async function clearAllData() {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    const sb = await getSupabaseService();
    const success = await sb.clearEventData(CURRENT_EVENT_ID);
    if (!success) {
      alert("Failed to clear data from Supabase. You likely need to add SECURITY DEFINER to your clear_event_data RPC function to bypass the RLS Delete restriction.");
    }
  } else {
    localStorage.removeItem(ATTENDEES_KEY);
    localStorage.removeItem(LOGS_KEY);
  }
  window.dispatchEvent(new CustomEvent('attendees-updated'));
  window.dispatchEvent(new CustomEvent('import-logs-cleared'));
}

export async function loadDemoData() {
  const names = [
    'Ada Lovelace',
    'Grace Hopper',
    'Alan Turing',
    'Katherine Johnson',
    'Tim Berners-Lee',
    'Vint Cerf',
    'Hedy Lamarr',
    'Dennis Ritchie',
    'Anita Borg',
    'Steve Wozniak'
  ];

  const rows = names.map((name, index) => ({
    name,
    email: name.toLowerCase().replace(/\s+/g, '.') + '@example.com',
    ticketId: 'TIX-' + (1000 + index)
  }));

  const extra = [
    { name: 'Abdulrahman Abdulrahim', email: 'abdulrahman.abdulrahim@example.com', ticketId: '01' },
    { name: 'Muhammad Ahmad', email: 'muhammad.ahmad@example.com', ticketId: '100' },
    { name: 'Yusuf Ibrahim', email: 'yusuf.ibrahim@example.com', ticketId: '102' },
    { name: 'Shehu Ahmad', email: 'shehu.ahmad@example.com', ticketId: '103' },
    { name: 'Usman Ali', email: 'usman.ali@example.com', ticketId: '104' }
  ];

  const allRows = rows.concat(extra);
  const result = await importAttendees(allRows);
  await addImportLog({
    filename: 'demo-seed-data.csv',
    rowCount: allRows.length,
    uploadedAt: new Date().toLocaleString()
  });

  return result;
}

export function isUsingSupabase() {
  return USE_SUPABASE;
}

export function getCurrentEventId() {
  return CURRENT_EVENT_ID;}