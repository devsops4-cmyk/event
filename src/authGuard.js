/**
 * Auth & Role Guard — Revised Model
 *
 * EVERYONE who signs in is an Admin by default.
 * An Admin can assign any other registered user as a "Scanner" for a specific event.
 * A Scanner can only access the check-in front page (index.html).
 */

import { getCurrentUser, signOut } from './appSupabase.js';
import { getScannerPassSession, setScannerPassSession } from './app.js';

let _cachedUser = null;
let _cachedRole = null; // 'admin' | 'scanner'

export async function initAuthGuard() {
  const currentPath = window.location.pathname.toLowerCase();
  const isLoginPage = currentPath.endsWith('login.html');

  // Check URL parameters for pass token auto-login
  const urlParams = new URLSearchParams(window.location.search);
  const tokenInUrl = urlParams.get('token') || urlParams.get('pass');
  if (tokenInUrl && !isLoginPage) {
    window.location.href = `./login.html?token=${encodeURIComponent(tokenInUrl)}`;
    return;
  }

  // 1. Check Scanner Pass session
  const scannerSession = getScannerPassSession();
  if (scannerSession) {
    _cachedRole = 'scanner';
    _cachedUser = { email: scannerSession.token_name || 'Scanner Operator', name: scannerSession.token_name };

    // Restrict Scanner users away from admin-only pages (upload.html, staff.html)
    if (currentPath.endsWith('upload.html') || currentPath.endsWith('staff.html')) {
      console.warn('[AuthGuard] Scanner operators cannot access upload or staff pages. Redirecting...');
      window.location.href = './index.html';
      return;
    }

    renderScannerNavigation(scannerSession);
    return;
  }

  // 2. Check Admin user session
  const user = await getCurrentUser();

  if (!user && !isLoginPage) {
    window.location.href = './login.html';
    return;
  }

  if (user && isLoginPage) {
    window.location.href = './index.html';
    return;
  }

  if (!user) return;

  _cachedUser = user;
  _cachedRole = 'admin';

  renderAdminNavigation(user);
}

function renderScannerNavigation(session) {
  const navContainer = document.querySelector('.nav');
  if (!navContainer) return;

  const currentPath = window.location.pathname.toLowerCase();

  navContainer.innerHTML = `
    <div class="nav-brand">
      <h1>🎟️ Event Check-In</h1>
    </div>
    <div class="nav-links">
      <a href="index.html" class="${currentPath.endsWith('index.html') || currentPath === '/' || currentPath.endsWith('/') ? 'active' : ''}">📷 Scan / Check-In</a>
      <a href="attendees.html" class="${currentPath.endsWith('attendees.html') ? 'active' : ''}">📋 View List</a>
    </div>
    <div class="nav-user">
      <span class="role-badge scanner" style="background:#e0e7ff; color:#3730a3; padding: 4px 10px; border-radius:12px; font-weight:600; font-size:13px;">📷 Scanner: ${session.gate || 'Main Gate'}</span>
      <button class="btn ghost small" id="navExitPassBtn">Exit Pass</button>
    </div>
  `;

  document.getElementById('navExitPassBtn')?.addEventListener('click', () => {
    setScannerPassSession(null);
    window.location.href = './login.html';
  });
}

function renderAdminNavigation(user) {
  const navContainer = document.querySelector('.nav');
  if (!navContainer) return;

  const currentPath = window.location.pathname.toLowerCase();
  const emailDisplay = user.email || 'Admin';
  const displayName = user.user_metadata?.full_name || emailDisplay;

  navContainer.innerHTML = `
    <div class="nav-brand">
      <h1>🎟️ Event Check-In</h1>
    </div>
    <div class="nav-links">
      <a href="index.html" class="${currentPath.endsWith('index.html') || currentPath === '/' || currentPath.endsWith('/') ? 'active' : ''}">Scan / Check-In</a>
      <a href="upload.html" class="${currentPath.endsWith('upload.html') ? 'active' : ''}">Upload Attendees</a>
      <a href="attendees.html" class="${currentPath.endsWith('attendees.html') ? 'active' : ''}">View List</a>
      <a href="staff.html" class="${currentPath.endsWith('staff.html') ? 'active' : ''}">Manage Passes</a>
    </div>
    <div class="nav-user">
      <span class="role-badge admin" style="background:#fef3c7; color:#92400e; padding: 4px 10px; border-radius:12px; font-weight:600; font-size:13px;">👑 Admin</span>
      <span class="user-email" title="${emailDisplay}" style="font-size:13px; font-weight:500;">${displayName}</span>
      <button class="btn ghost small" id="navSignOutBtn">Sign Out</button>
    </div>
  `;

  document.getElementById('navSignOutBtn')?.addEventListener('click', async () => {
    await signOut();
    window.location.href = './login.html';
  });
}

export function getCachedUser() {
  return _cachedUser;
}

export function getCachedRole() {
  return _cachedRole;
}

// Auto-init on DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAuthGuard);
} else {
  initAuthGuard();
}
