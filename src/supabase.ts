/**
 * Supabase Database Service
 * Handles all database operations for the event check-in application
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type {
  Event,
  Attendee,
  CheckInResult,
  EventStats,
  ImportRow,
  CheckIn,
  ImportLog
} from './types';

function normalizeAttendee(attendee: any) {
  if (!attendee) return null;
  return {
    id: attendee.id,
    eventId: attendee.event_id || attendee.eventId,
    name: attendee.name,
    ticketId: attendee.ticket_id || attendee.ticketId || attendee.barcode || '',
    barcode: attendee.barcode || attendee.ticket_id || attendee.ticketId || '',
    email: attendee.email,
    checkedIn: attendee.checked_in || attendee.checkedIn || false,
    checkedInAt: attendee.checked_in_at || attendee.checkedInAt || null,
    checkedInBy: attendee.checked_in_by || attendee.checkedInBy || null,
    gate: attendee.gate,
    createdAt: attendee.created_at || attendee.createdAt,
    updatedAt: attendee.updated_at || attendee.updatedAt
  };
}

// Initialize Supabase client
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.warn('Supabase URL or key not configured. Running in local mode.');
}

let supabase: SupabaseClient | null = null;

export function initSupabase(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return null;
  }
  if (!supabase) {
    supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
  }
  return supabase;
}

export function getSupabase(): SupabaseClient | null {
  return supabase;
}

export function isSupabaseEnabled(): boolean {
  return supabase !== null;
}

/**
 * EVENT OPERATIONS
 */

export async function createEvent(
  name: string,
  description?: string,
  organizationId?: string
): Promise<Event | null> {
  if (!supabase) return null;

  const row: any = { name, description };
  if (organizationId) row.organization_id = organizationId;

  const { data, error } = await supabase
    .from('events')
    .insert([row])
    .select()
    .single();

  if (error) {
    console.error('Error creating event:', error);
    return null;
  }
  return data;
}

export async function getEvent(eventId: string): Promise<Event | null> {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('events')
    .select('*')
    .eq('id', eventId)
    .single();

  if (error) {
    console.error('Error fetching event:', error);
    return null;
  }
  return data;
}

export async function getOrCreateDefaultEvent(): Promise<Event | null> {
  if (!supabase) return null;

  // Resolve (or lazily create) the event for the CURRENT admin's organization.
  // This RPC is SECURITY DEFINER and scoped to the caller's org via their
  // profile, so each admin gets their own isolated event instead of whatever
  // happened to be the first event in the whole database.
  const { data, error } = await supabase.rpc('get_or_create_org_event');

  if (error) {
    console.error('Error resolving org event:', error);
    return null;
  }
  // RPC returning a table type yields either a single row or a one-element array.
  return Array.isArray(data) ? (data[0] || null) : data;
}

/**
 * ATTENDEE OPERATIONS
 */

export async function getAttendees(eventId: string): Promise<Attendee[]> {
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('attendees')
    .select('*')
    .eq('event_id', eventId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching attendees:', error);
    return [];
  }
  return (data || []).map(normalizeAttendee).filter(Boolean);
}

export async function setAttendees(
  eventId: string,
  attendees: Attendee[]
): Promise<boolean> {
  if (!supabase) return false;

  // This would typically be called after a bulk update
  // For now, we update via importAttendees
  return true;
}

/**
 * IMPORT OPERATIONS
 */

export async function importAttendees(
  eventId: string,
  rows: ImportRow[]
): Promise<{ added: number; updated: number; total: number }> {
  if (!supabase) {
    return { added: 0, updated: 0, total: 0 };
  }

  const validRows = rows.filter(r => r.name && String(r.name).trim() !== '');
  let added = 0;
  let updated = 0;

  const { data: existingAttendees } = await supabase
    .from('attendees')
    .select('id, ticket_id, barcode')
    .eq('event_id', eventId);

  const existingByTicketId = new Map();
  const existingByBarcode = new Map();

  (existingAttendees || []).forEach(a => {
    if (a.ticket_id) existingByTicketId.set(a.ticket_id.toLowerCase(), a);
    if (a.barcode) existingByBarcode.set(a.barcode.toLowerCase(), a);
  });

  const toInsert = [];
  const toUpdate = [];

  for (const row of validRows) {
    const ticketId = String(row.ticketId || row.ticket_id || '').trim();
    
    let existing = null;
    if (ticketId) {
      existing = existingByTicketId.get(ticketId.toLowerCase()) || existingByBarcode.get(ticketId.toLowerCase());
    }

    if (existing) {
      toUpdate.push({
        id: existing.id,
        event_id: eventId,
        name: row.name || '(no name)',
        email: row.email || null,
        ticket_id: ticketId || existing.ticket_id || null,
        barcode: existing.barcode,
        updated_at: new Date().toISOString()
      });
      updated++;
    } else {
      const barcode = ticketId || (await generateUniqueBarcode());
      toInsert.push({
        event_id: eventId,
        name: row.name || '(no name)',
        ticket_id: ticketId || null,
        barcode,
        email: row.email || null,
        gate: 'Main Gate'
      });
      added++;
    }
  }

  const chunkSize = 500;
  for (let i = 0; i < toInsert.length; i += chunkSize) {
    await supabase.from('attendees').insert(toInsert.slice(i, i + chunkSize));
  }
  for (let i = 0; i < toUpdate.length; i += chunkSize) {
    await supabase.from('attendees').upsert(toUpdate.slice(i, i + chunkSize));
  }

  const allAttendees = await getAttendees(eventId);
  return {
    added,
    updated,
    total: allAttendees.length
  };
}

/**
 * CHECK-IN OPERATIONS
 */

export async function checkInByTicketId(
  eventId: string,
  barcode: string,
  staffName?: string,
  gate?: string
): Promise<CheckInResult> {
  if (!supabase) {
    return { status: 'not_found', barcode };
  }

  try {
    const { data, error } = await supabase.rpc('check_in_attendee', {
      p_event_id: eventId,
      p_barcode: barcode,
      p_checked_in_by: staffName || '',
      p_gate: gate || 'Main Gate'
    });

    if (error) {
      console.error('Check-in RPC error:', error);
    } else if (data) {
      return {
        status: data.status,
        attendee_id: data.attendee_id,
        name: data.name,
        ticket_id: data.barcode,
        checked_in_at: data.checked_in_at,
        checked_in_by: data.checked_in_by,
        gate: data.gate
      };
    }

    const { data: attendee, error: lookupError } = await supabase
      .from('attendees')
      .select('*')
      .eq('event_id', eventId)
      .or(`barcode.eq.${barcode},ticket_id.eq.${barcode}`)
      .maybeSingle();

    if (lookupError || !attendee) {
      return { status: 'not_found', barcode };
    }

    if (attendee.checked_in) {
      return {
        status: 'duplicate',
        attendee_id: attendee.id,
        name: attendee.name,
        ticket_id: attendee.ticket_id || attendee.barcode,
        checked_in_at: attendee.checked_in_at,
        checked_in_by: attendee.checked_in_by,
        gate: attendee.gate
      };
    }

    const { error: updateError } = await supabase
      .from('attendees')
      .update({
        checked_in: true,
        checked_in_at: new Date().toISOString(),
        checked_in_by: staffName || '',
        gate: gate || 'Main Gate',
        updated_at: new Date().toISOString()
      })
      .eq('id', attendee.id);

    if (updateError) {
      console.error('Check-in fallback update failed:', updateError);
      return { status: 'not_found', barcode };
    }

    await supabase.from('check_ins').insert([
      {
        attendee_id: attendee.id,
        event_id: eventId,
        checked_in_at: new Date().toISOString(),
        checked_in_by: staffName || '',
        gate: gate || 'Main Gate'
      }
    ]);

    return {
      status: 'success',
      attendee_id: attendee.id,
      name: attendee.name,
      ticket_id: attendee.ticket_id || attendee.barcode,
      checked_in_at: new Date().toISOString(),
      checked_in_by: staffName || '',
      gate: gate || 'Main Gate'
    };
  } catch (err) {
    console.error('Check-in exception:', err);
    return { status: 'not_found', barcode };
  }
}

async function lookupBarcodeByTicketId(eventId: string, ticketId: string): Promise<string | null> {
  const { data: attendee, error } = await supabase
    .from('attendees')
    .select('barcode')
    .eq('event_id', eventId)
    .eq('ticket_id', ticketId)
    .maybeSingle();

  if (error || !attendee) {
    return null;
  }

  return attendee.barcode;
}

export async function checkInByTicketIdLegacy(
  eventId: string,
  ticketId: string
): Promise<CheckInResult> {
  if (!supabase) {
    return { status: 'not_found', ticket_id: ticketId };
  }

  const barcode = await lookupBarcodeByTicketId(eventId, ticketId);
  if (!barcode) {
    return { status: 'not_found', ticket_id: ticketId };
  }

  return checkInByTicketId(eventId, barcode);
}

/**
 * STATISTICS
 */

export async function uncheckAttendee(eventId: string, ticketId: string): Promise<boolean> {
  if (!supabase) return false;
  
  const { data: attendee, error: lookupError } = await supabase
    .from('attendees')
    .select('id')
    .eq('event_id', eventId)
    .or(`barcode.eq.${ticketId},ticket_id.eq.${ticketId}`)
    .maybeSingle();

  if (lookupError || !attendee) return false;

  const { error: updateError } = await supabase
    .from('attendees')
    .update({
      checked_in: false,
      checked_in_at: null,
      checked_in_by: null,
      gate: 'Main Gate',
      updated_at: new Date().toISOString()
    })
    .eq('id', attendee.id);

  if (updateError) return false;

  await supabase
    .from('check_ins')
    .delete()
    .eq('attendee_id', attendee.id);

  return true;
}

export async function getEventStats(eventId: string): Promise<EventStats> {
  if (!supabase) {
    return { total: 0, checked_in: 0, remaining: 0 };
  }

  try {
    const { data, error } = await supabase.rpc('get_event_stats', {
      p_event_id: eventId
    });

    if (error || !data) {
      return { total: 0, checked_in: 0, remaining: 0 };
    }

    return {
      total: data.total || 0,
      checked_in: data.checked_in || 0,
      remaining: data.remaining || 0
    };
  } catch (err) {
    console.error('Error fetching stats:', err);
    return { total: 0, checked_in: 0, remaining: 0 };
  }
}

/**
 * RESET AND CLEAR OPERATIONS
 */

export async function resetEventCheckIns(eventId: string): Promise<number> {
  if (!supabase) return 0;

  try {
    const { data, error } = await supabase.rpc('reset_event_check_ins', {
      p_event_id: eventId
    });

    if (error) {
      console.error('Error resetting check-ins:', error);
      return 0;
    }

    return data || 0;
  } catch (err) {
    console.error('Reset exception:', err);
    return 0;
  }
}

export async function clearEventData(eventId: string): Promise<boolean> {
  if (!supabase) return false;

  try {
    const { data, error } = await supabase.rpc('clear_event_data', {
      p_event_id: eventId
    });

    if (error) {
      console.error('Error clearing data:', error);
      return false;
    }

    const { error: logError } = await supabase
      .from('import_logs')
      .delete()
      .eq('event_id', eventId);

    if (logError) {
      console.error('Error clearing import logs:', logError);
      return false;
    }

    return true;
  } catch (err) {
    console.error('Clear exception:', err);
    return false;
  }
}

/**
 * IMPORT LOGS
 */

export async function addImportLog(
  eventId: string,
  filename: string,
  rowCount: number
): Promise<ImportLog | null> {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('import_logs')
    .insert([
      {
        event_id: eventId,
        filename,
        row_count: rowCount
      }
    ])
    .select()
    .single();

  if (error) {
    console.error('Error adding import log:', error);
    return null;
  }
  return data;
}

export async function getImportLogs(eventId: string): Promise<ImportLog[]> {
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('import_logs')
    .select('*')
    .eq('event_id', eventId)
    .order('imported_at', { ascending: false })
    .limit(10);

  if (error) {
    console.error('Error fetching import logs:', error);
    return [];
  }
  return data || [];
}

/**
 * UTILITY FUNCTIONS
 */

async function generateUniqueBarcode(): Promise<string> {
  // Generate barcode in format: TCKT-YYYYMMDD-XXXXXXXX
  const now = new Date();
  const date = now.toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.random().toString(36).substring(2, 10).toUpperCase();
  return `TCKT-${date}-${random}`;
}

/**
 * SEARCH AND FILTER
 */

export async function searchAttendees(
  eventId: string,
  query: string
): Promise<Attendee[]> {
  if (!supabase) return [];

  const searchTerm = query.toLowerCase();

  const { data, error } = await supabase
    .from('attendees')
    .select('*')
    .eq('event_id', eventId)
    .or(`name.ilike.%${searchTerm}%,ticket_id.ilike.%${searchTerm}%,barcode.ilike.%${searchTerm}%`)
    .limit(50);

  if (error) {
    console.error('Error searching attendees:', error);
    return [];
  }
  return data || [];
}

/**
 * REAL-TIME SUBSCRIPTIONS
 */

export function subscribeToAttendees(
  eventId: string,
  callback: (attendees: Attendee[]) => void
): (() => void) | null {
  if (!supabase) return null;

  const subscription = supabase
    .from('attendees')
    .on('*', (payload) => {
      // Refetch attendees on any change
      getAttendees(eventId).then(callback);
    })
    .subscribe();

  return () => {
    supabase?.removeSubscription(subscription);
  };
}

/**
 * DATA EXPORT
 */

export async function exportAttendancesToJSON(
  eventId: string
): Promise<Attendee[] | null> {
  if (!supabase) return null;
  return getAttendees(eventId);
}

export async function getCheckInHistory(eventId: string): Promise<CheckIn[]> {
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('check_ins')
    .select('*')
    .eq('event_id', eventId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching check-in history:', error);
    return [];
  }
  return data || [];
}

export async function signUpWithEmail(email: string, password: string, role: 'admin' | 'user' = 'user') {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured') };
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { role }
    }
  });
  return { data, error };
}

export async function signInWithEmail(email: string, password: string) {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured') };
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password
  });
  return { data, error };
}

export async function signInWithGoogle() {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured') };
  const redirectTo = `${window.location.origin}/index.html`;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  return { data, error };
}

export async function signOut() {
  if (!supabase) return { error: null };
  const { error } = await supabase.auth.signOut();
  return { error };
}

export async function getCurrentUser() {
  if (!supabase) return null;
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

export async function getCurrentSession() {
  if (!supabase) return null;
  const { data: { session } } = await supabase.auth.getSession();
  return session;
}

export function getUserRole(user: any): 'admin' | 'user' {
  if (!user) return 'user';
  if (user.user_metadata && user.user_metadata.role) {
    return user.user_metadata.role === 'admin' ? 'admin' : 'user';
  }
  if (user.app_metadata && user.app_metadata.role) {
    return user.app_metadata.role === 'admin' ? 'admin' : 'user';
  }
  return 'user';
}

export function onAuthStateChange(callback: (event: string, session: any) => void) {
  if (!supabase) return { unsubscribe: () => {} };
  const { data: { subscription } } = supabase.auth.onAuthStateChange(callback);
  return subscription;
}

/**
 * ORGANIZATION & ACCESS TOKEN OPERATIONS
 */

export async function getOrganizations() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('organizations').select('*').order('name');
  if (error) {
    console.error('Error fetching organizations:', error);
    return [];
  }
  return data || [];
}

export async function createOrganization(name: string) {
  if (!supabase) return null;
  const { data, error } = await supabase.from('organizations').insert([{ name }]).select().single();
  if (error) {
    console.error('Error creating organization:', error);
    return null;
  }
  return data;
}

export async function validateScannerToken(token: string) {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc('validate_scanner_token', { p_token: token });
    if (error) {
      // Fallback query if RPC isn't deployed yet
      const { data: pass } = await supabase
        .from('access_tokens')
        .select('*')
        .eq('token', token)
        .eq('is_active', true)
        .single();

      if (pass) {
        return {
          status: 'valid',
          token: pass.token,
          token_name: pass.name,
          gate: pass.gate || 'Main Gate',
          event_id: pass.event_id,
          organization_id: pass.organization_id
        };
      }
      return { status: 'invalid', message: 'Token not found' };
    }
    return data;
  } catch (e) {
    return { status: 'invalid', message: e.message };
  }
}

export async function createAccessToken(eventId: string, orgId: string, name: string, gate: string = 'Main Gate') {
  if (!supabase) return null;

  // Preferred path: create the token server-side so the organization and event
  // come from the caller's profile — no client org id, so RLS can never silently
  // reject it. eventId/orgId args are kept for the legacy fallback below.
  const { data: rpcData, error: rpcError } = await supabase.rpc('create_access_token', {
    p_name: name,
    p_gate: gate
  });
  if (!rpcError && rpcData) {
    return rpcData;
  }

  // Fallback for environments where the RPC isn't deployed yet.
  const token = 'PASS-' + Math.random().toString(36).substring(2, 8).toUpperCase() + '-' + Date.now().toString(36).toUpperCase();
  const { data, error } = await supabase
    .from('access_tokens')
    .insert([{
      event_id: eventId,
      organization_id: orgId,
      name,
      gate,
      token,
      is_active: true
    }])
    .select()
    .single();

  if (error) {
    console.error('Error creating access token:', error, rpcError);
    return null;
  }
  return data;
}

export async function getAccessTokens(eventId: string) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('access_tokens')
    .select('*')
    .eq('event_id', eventId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching access tokens:', error);
    return [];
  }
  return data || [];
}

export async function deleteAccessToken(tokenId: string) {
  if (!supabase) return false;
  const { error } = await supabase.from('access_tokens').delete().eq('id', tokenId);
  return !error;
}

/**
 * SCANNER (TOKEN-SCOPED) OPERATIONS
 *
 * Scanners are not authenticated Supabase users — they hold an access-pass
 * token and use the public anon key. Under hardened RLS they cannot read the
 * attendees/check_ins tables directly, so these calls go through SECURITY
 * DEFINER RPCs that authorize by the pass token and only ever touch rows for
 * that token's event.
 */

export async function getAttendeesForToken(token: string): Promise<Attendee[]> {
  if (!supabase) return [];

  const { data, error } = await supabase.rpc('get_attendees_for_token', { p_token: token });

  if (error) {
    console.error('Error fetching attendees for token:', error);
    return [];
  }
  return (data || []).map(normalizeAttendee).filter(Boolean) as Attendee[];
}

export async function checkInByToken(
  token: string,
  barcode: string,
  staffName?: string,
  gate?: string
): Promise<CheckInResult> {
  if (!supabase) {
    return { status: 'not_found', barcode };
  }

  const { data, error } = await supabase.rpc('check_in_by_token', {
    p_token: token,
    p_barcode: barcode,
    p_checked_in_by: staffName || '',
    p_gate: gate || 'Main Gate'
  });

  if (error || !data) {
    console.error('check_in_by_token error:', error);
    return { status: 'not_found', barcode };
  }

  return {
    status: data.status,
    attendee_id: data.attendee_id,
    name: data.name,
    ticket_id: data.barcode,
    checked_in_at: data.checked_in_at,
    checked_in_by: data.checked_in_by,
    gate: data.gate
  };
}

export default {
  initSupabase,
  getSupabase,
  isSupabaseEnabled,
  createEvent,
  getEvent,
  getOrCreateDefaultEvent,
  getAttendees,
  setAttendees,
  importAttendees,
  checkInByTicketId,
  checkInByTicketIdLegacy,
  uncheckAttendee,
  getEventStats,
  resetEventCheckIns,
  clearEventData,
  addImportLog,
  getImportLogs,
  searchAttendees,
  subscribeToAttendees,
  exportAttendancesToJSON,
  getCheckInHistory,
  signUpWithEmail,
  signInWithEmail,
  signInWithGoogle,
  signOut,
  getCurrentUser,
  getCurrentSession,
  getUserRole,
  onAuthStateChange
};

