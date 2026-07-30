/**
 * Supabase Database Types
 */

export type Event = {
  id: string;
  name: string;
  description?: string;
  created_at: string;
  updated_at: string;
};

export type Attendee = {
  id: string;
  event_id: string;
  name: string;
  ticket_id?: string;
  barcode: string;
  email?: string;
  checked_in: boolean;
  checked_in_at?: string;
  checked_in_by?: string;
  gate: string;
  created_at: string;
  updated_at: string;
};

export type CheckIn = {
  id: string;
  attendee_id: string;
  event_id: string;
  checked_in_at: string;
  checked_in_by?: string;
  gate?: string;
  device_id?: string;
  created_at: string;
};

export type ImportLog = {
  id: string;
  event_id: string;
  filename: string;
  row_count: number;
  imported_at: string;
};

// Check-in response types
export type CheckInResult = {
  status: 'success' | 'duplicate' | 'not_found';
  attendee_id?: string;
  name?: string;
  ticket_id?: string;
  checked_in_at?: string;
  checked_in_by?: string;
  gate?: string;
  barcode?: string;
};

export type EventStats = {
  total: number;
  checked_in: number;
  remaining: number;
};

// Import row type
export type ImportRow = {
  name: string;
  email?: string;
  ticket_id?: string;
};
