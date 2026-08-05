/**
 * Event Check-In App - Hybrid Supabase + Local Storage Backend
 * Automatically uses Supabase if configured, falls back to localStorage
 */

import * as supabaseService from './supabase';

// Local storage keys for fallback mode
const ATTENDEES_KEY = 'eventapp_attendees';
const LOGS_KEY = 'eventapp_import_logs';
const STAFF_KEY = 'eventapp_staff_name';
const EVENT_ID_KEY = 'eventapp_event_id';

// Initialize Supabase on app start
let USE_SUPABASE = false;
let CURRENT_EVENT_ID = null;

async function initializeApp() {
  const sb = supabaseService.initSupabase();
  USE_SUPABASE = sb !== null;

  if (USE_SUPABASE) {
    // Get or create default event in Supabase
    const event = await supabaseService.getOrCreateDefaultEvent();
    if (event) {
      CURRENT_EVENT_ID = event.id;
      localStorage.setItem(EVENT_ID_KEY, event.id);
      console.log('Using Supabase with event:', CURRENT_EVENT_ID);
    } else {
      // Fall back to local mode
      USE_SUPABASE = false;
      console.warn('Failed to initialize Supabase, using local storage');
    }
  } else {
    console.log('Supabase not configured, using local storage mode');
  }
}

// Initialize on module load
initializeApp();

/**
 * ATTENDEE OPERATIONS
 */

export async function getAttendees() {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    return await supabaseService.getAttendees(CURRENT_EVENT_ID);
  }

  // Fallback to localStorage
  try {
    return JSON.parse(localStorage.getItem(ATTENDEES_KEY)) || [];
  } catch (e) {
    return [];
  }
}

export async function setAttendees(list) {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    // Supabase updates happen atomically through functions
    // This is mainly for local updates
  } else {
    localStorage.setItem(ATTENDEES_KEY, JSON.stringify(list));
  }
  window.dispatchEvent(new CustomEvent('attendees-updated'));
}

/**
 * IMPORT LOGS
 */

export async function getImportLogs() {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    return await supabaseService.getImportLogs(CURRENT_EVENT_ID);
  }

  // Fallback to localStorage
  try {
    return JSON.parse(localStorage.getItem(LOGS_KEY)) || [];
  } catch (e) {
    return [];
  }
}

export async function addImportLog(log) {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    await supabaseService.addImportLog(
      CURRENT_EVENT_ID,
      log.filename,
      log.rowCount
    );
  } else {
    // Fallback to localStorage
    const logs = await getImportLogs();
    logs.unshift(log);
    localStorage.setItem(LOGS_KEY, JSON.stringify(logs));
  }
}

/**
 * STAFF NAME (local only)
 */

export function getStaffName() {
  return localStorage.getItem(STAFF_KEY) || '';
}

export function setStaffName(value) {
  localStorage.setItem(STAFF_KEY, value);
}

/**
 * GATE (fixed to Main Gate)
 */

export function getGate() {
  return 'Main Gate';
}

/**
 * IMPORT ATTENDEES
 */

export async function importAttendees(newRows) {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    return await supabaseService.importAttendees(CURRENT_EVENT_ID, newRows);
  }

  // Fallback to local logic
  const existing = await getAttendees();
  const byTicket = new Map(
    existing.map((attendee) => [attendee.ticketId.toLowerCase(), attendee])
  );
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

/**
 * CHECK-IN BY TICKET ID
 */

export async function checkInByTicketId(ticketId) {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    // In Supabase mode, ticketId might be a barcode or ticket_id
    const result = await supabaseService.checkInByTicketId(
      CURRENT_EVENT_ID,
      ticketId,
      getStaffName(),
      'Main Gate'
    );

    // Convert Supabase response to local format for compatibility
    if (result.status === 'success') {
      return {
        status: 'success',
        attendee: {
          name: result.name,
          ticketId: result.ticket_id,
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
          ticketId: result.ticket_id,
          checkedInAt: result.checked_in_at,
          checkedInBy: result.checked_in_by,
          gate: result.gate
        }
      };
    }

    return { status: 'not_found', ticketId };
  }

  // Fallback to local logic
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
  attendee.gate = 'Main Gate';
  list[idx] = attendee;
  await setAttendees(list);

  return { status: 'success', attendee };
}

/**
 * AUDIO FEEDBACK
 */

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
    // Audio not available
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

/**
 * RESET AND CLEAR
 */

export async function resetCheckIns() {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    await supabaseService.resetEventCheckIns(CURRENT_EVENT_ID);
  } else {
    // Local fallback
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
    await supabaseService.clearEventData(CURRENT_EVENT_ID);
  } else {
    // Local fallback
    localStorage.removeItem(ATTENDEES_KEY);
    localStorage.removeItem(LOGS_KEY);
  }
  window.dispatchEvent(new CustomEvent('attendees-updated'));
}

/**
 * DEMO DATA
 */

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

/**
 * UTILITY FUNCTIONS
 */

function generateTicketId() {
  return 'TCKT-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
}

/**
 * STATE AND SYNC
 */

export function isUsingSupabase() {
  return USE_SUPABASE;
}

export function getCurrentEventId() {
  return CURRENT_EVENT_ID;
}

/**
 * EXPORT FORMAT
 */

export async function getEventStatistics() {
  if (USE_SUPABASE && CURRENT_EVENT_ID) {
    return await supabaseService.getEventStats(CURRENT_EVENT_ID);
  }

  // Local calculation
  const attendees = await getAttendees();
  const checkedIn = attendees.filter((a) => a.checkedIn).length;
  return {
    total: attendees.length,
    checked_in: checkedIn,
    remaining: attendees.length - checkedIn
  };
}

/**
 * AUTHENTICATION (Hybrid Supabase / Local Fallback)
 * Everyone who signs in is an Admin by default.
 * Scanners are users whose email is assigned in the event_staff table.
 */

const LOCAL_USER_KEY = 'eventapp_auth_user';
const LOCAL_STAFF_KEY = 'eventapp_event_staff';

export async function getCurrentUser() {
  if (USE_SUPABASE) {
    const user = await supabaseService.getCurrentUser();
    if (user) return user;
  }
  try {
    const saved = localStorage.getItem(LOCAL_USER_KEY);
    return saved ? JSON.parse(saved) : null;
  } catch (e) {
    return null;
  }
}

/** Check if a given email is assigned as a scanner in any event */
export async function getEventStaffRole(email) {
  if (!email) return null;
  if (USE_SUPABASE) {
    const sb = supabaseService.getSupabase();
    if (!sb) return null;
    const { data } = await sb
      .from('event_staff')
      .select('*')
      .eq('assigned_email', email.toLowerCase())
      .limit(1)
      .maybeSingle();
    return data || null; // returns { role: 'scanner', event_id, ... } or null
  }
  // Local fallback
  try {
    const staff = JSON.parse(localStorage.getItem(LOCAL_STAFF_KEY) || '[]');
    return staff.find((s) => s.assigned_email === email.toLowerCase()) || null;
  } catch (e) {
    return null;
  }
}

/** Admin: assign a user (by email) as a scanner for a specific event */
export async function assignScanner(email, eventId) {
  const targetEventId = eventId || CURRENT_EVENT_ID;
  if (!targetEventId) return { error: 'No event active' };

  if (USE_SUPABASE) {
    const sb = supabaseService.getSupabase();
    if (!sb) return { error: 'Supabase not configured' };
    const { data, error } = await sb.from('event_staff').upsert([
      {
        event_id: targetEventId,
        assigned_email: email.toLowerCase(),
        role: 'scanner'
      }
    ], { onConflict: 'event_id,assigned_email' });
    return { data, error };
  }
  // Local fallback
  try {
    const staff = JSON.parse(localStorage.getItem(LOCAL_STAFF_KEY) || '[]');
    const existing = staff.findIndex(
      (s) => s.assigned_email === email.toLowerCase() && s.event_id === targetEventId
    );
    const entry = { id: 'staff_' + Date.now(), event_id: targetEventId, assigned_email: email.toLowerCase(), role: 'scanner' };
    if (existing >= 0) staff[existing] = entry;
    else staff.push(entry);
    localStorage.setItem(LOCAL_STAFF_KEY, JSON.stringify(staff));
    return { data: entry, error: null };
  } catch (e) {
    return { error: e.message };
  }
}

/** Admin: remove a scanner assignment */
export async function removeScanner(email, eventId) {
  const targetEventId = eventId || CURRENT_EVENT_ID;

  if (USE_SUPABASE) {
    const sb = supabaseService.getSupabase();
    if (!sb) return { error: 'Supabase not configured' };
    const { error } = await sb
      .from('event_staff')
      .delete()
      .eq('assigned_email', email.toLowerCase())
      .eq('event_id', targetEventId);
    return { error };
  }
  // Local fallback
  try {
    const staff = JSON.parse(localStorage.getItem(LOCAL_STAFF_KEY) || '[]');
    const updated = staff.filter(
      (s) => !(s.assigned_email === email.toLowerCase() && s.event_id === targetEventId)
    );
    localStorage.setItem(LOCAL_STAFF_KEY, JSON.stringify(updated));
    return { error: null };
  } catch (e) {
    return { error: e.message };
  }
}

/** Get all scanners assigned to a specific event */
export async function listEventScanners(eventId) {
  const targetEventId = eventId || CURRENT_EVENT_ID;
  if (!targetEventId) return [];

  if (USE_SUPABASE) {
    const sb = supabaseService.getSupabase();
    if (!sb) return [];
    const { data } = await sb
      .from('event_staff')
      .select('*')
      .eq('event_id', targetEventId)
      .eq('role', 'scanner');
    return data || [];
  }
  // Local fallback
  try {
    const staff = JSON.parse(localStorage.getItem(LOCAL_STAFF_KEY) || '[]');
    return staff.filter((s) => s.event_id === targetEventId && s.role === 'scanner');
  } catch (e) {
    return [];
  }
}

export async function signUpWithEmail(email, password) {
  // Everyone who signs up becomes an Admin (no role param)
  if (USE_SUPABASE) {
    return await supabaseService.signUpWithEmail(email, password, 'admin');
  }
  const mockUser = {
    id: 'usr_' + Math.random().toString(36).slice(2, 9),
    email,
    user_metadata: {}
  };
  localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(mockUser));
  return { data: { user: mockUser }, error: null };
}

export async function signInWithEmail(email, password) {
  if (USE_SUPABASE) {
    return await supabaseService.signInWithEmail(email, password);
  }
  const mockUser = {
    id: 'usr_' + Math.random().toString(36).slice(2, 9),
    email,
    user_metadata: {}
  };
  localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(mockUser));
  return { data: { user: mockUser }, error: null };
}

export async function signInWithGoogle() {
  if (USE_SUPABASE) {
    return await supabaseService.signInWithGoogle();
  }
  // Local demo: simulate google sign-in
  const mockUser = {
    id: 'usr_google_' + Math.random().toString(36).slice(2, 9),
    email: 'admin@gmail.com',
    user_metadata: { full_name: 'Demo Admin' }
  };
  localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(mockUser));
  window.location.href = './index.html';
  return { data: { user: mockUser }, error: null };
}

export async function signOut() {
  if (USE_SUPABASE) {
    await supabaseService.signOut();
  }
  localStorage.removeItem(LOCAL_USER_KEY);
  window.location.href = './login.html';
}


