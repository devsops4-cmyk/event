import QRCode from 'qrcode';
import { getCurrentEventId, getOrganizationId, waitForBackend, isUsingSupabase } from '../app.js';
import { createAccessToken, getAccessTokens, deleteAccessToken } from '../supabase.ts';

console.log('Staff page loaded.');

document.addEventListener('DOMContentLoaded', async () => {
  await waitForBackend();
  const getActiveEventId = () => getCurrentEventId() || 'default_event';
  const orgId = getOrganizationId();
  const passListEl = document.getElementById('passList');
  const createPassForm = document.getElementById('createPassForm');

  await loadPasses();

  createPassForm.addEventListener('submit', async (e) => {
    console.log('Creating access token...');
    e.preventDefault();
    const name = document.getElementById('passNameInput').value.trim();
    const gate = document.getElementById('gateInput').value.trim() || 'Main Gate';

    if (!name) return;

    const btn = document.getElementById('createPassBtn');
    btn.disabled = true;
    btn.textContent = 'Generating...';

    const eventId = getActiveEventId();
    let passObj = await createAccessToken(eventId, orgId, name, gate);

    if (!passObj) {
      // In Supabase mode a null result means the DB insert failed. A fake local
      // token would NOT be in access_tokens, so scanners could never validate it
      // ("invalid or expired pass token"). Surface the failure instead of hiding it.
      if (isUsingSupabase()) {
        showPassMessage(
          'Could not create the pass in the database. Make sure you are signed in as an admin and that the tenant-isolation migration has been run, then try again.',
          'error'
        );
        btn.disabled = false;
        btn.textContent = '+ Generate QR Pass';
        return;
      }

      // Local-only mode (no Supabase configured): a local token is expected.
      const token = 'PASS-' + Math.random().toString(36).substring(2, 8).toUpperCase();
      passObj = {
        id: 'token_' + Date.now(),
        name,
        gate,
        token,
        event_id: eventId,
        organization_id: orgId,
        created_at: new Date().toISOString()
      };
    }

    // Keep a local backup copy so the list still renders if a later read fails.
    const localPasses = getLocalPasses();
    localPasses.unshift(passObj);
    saveLocalPasses(localPasses);

    document.getElementById('passNameInput').value = '';
    btn.disabled = false;
    btn.textContent = '+ Generate QR Pass';

    await loadPasses();
  });

  async function loadPasses() {
    passListEl.innerHTML = '<div style="text-align:center; color:var(--muted); padding:20px;">Loading passes...</div>';
    const eventId = getActiveEventId();
    let passes = await getAccessTokens(eventId);

    if (!passes || passes.length === 0) {
      passes = getLocalPasses();
    }

    if (!passes || passes.length === 0) {
      passListEl.innerHTML = `
        <div style="text-align: center; color: var(--muted); padding: 36px; background: #f8fafc; border-radius: 12px; border: 1px dashed #cbd5e1;">
          <div style="font-size: 32px; margin-bottom: 8px;">📷</div>
          <div style="font-weight: 600; color: #334155;">No Scanner Passes Created Yet</div>
          <div style="font-size: 13px; margin-top: 4px;">Use the form above to generate your first QR Pass for scanner staff.</div>
        </div>
      `;
      return;
    }

    passListEl.innerHTML = '';
    for (const p of passes) {
      const card = document.createElement('div');
      card.className = 'pass-card';

      const loginUrl = `${window.location.origin}${window.location.pathname.replace('staff.html', 'pass.html')}?token=${p.token}`;

      card.innerHTML = `
        <div class="pass-qr-box" id="qr_${p.id}"></div>
        <div class="pass-info">
          <div class="pass-title">${escapeHtml(p.name)}</div>
          <div class="pass-meta">Gate: <strong>${escapeHtml(p.gate || 'Main Gate')}</strong></div>
          <div class="pass-token-badge">${p.token}</div>
        </div>
        <div class="pass-actions">
          <button class="btn primary small copy-btn" data-url="${loginUrl}">📋 Copy Link</button>
          <button class="btn ghost small delete-btn" data-id="${p.id}" style="color:#dc2626;">🗑️ Revoke Pass</button>
        </div>
      `;

      passListEl.appendChild(card);

      // Render QR code
      const qrContainer = card.querySelector(`#qr_${p.id}`);
      QRCode.toCanvas(loginUrl, { width: 100, margin: 1 }, (err, canvas) => {
        if (!err && canvas) {
          qrContainer.appendChild(canvas);
        }
      });
    }

    // Event listeners
    passListEl.querySelectorAll('.copy-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const url = btn.dataset.url;
        navigator.clipboard.writeText(url);
        btn.textContent = '✅ Copied!';
        setTimeout(() => { btn.textContent = '📋 Copy Link'; }, 2000);
      });
    });

    passListEl.querySelectorAll('.delete-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        if (confirm('Are you sure you want to revoke this pass?')) {
          const ok = await deleteAccessToken(id);
          if (!ok) {
            deleteLocalPass(id);
          }
          await loadPasses();
        }
      });
    });
  }

  function getLocalPasses() {
    try {
      const eventId = getActiveEventId();
      return JSON.parse(localStorage.getItem(`eventapp_passes_${eventId}`)) || [];
    } catch (e) {
      return [];
    }
  }

  function saveLocalPasses(passes) {
    const eventId = getActiveEventId();
    localStorage.setItem(`eventapp_passes_${eventId}`, JSON.stringify(passes));
    localStorage.setItem('eventapp_local_passes', JSON.stringify(passes));
  }

  function deleteLocalPass(id) {
    const list = getLocalPasses().filter(p => p.id !== id);
    saveLocalPasses(list);
  }

  function showPassMessage(text, type = 'info') {
    let el = document.getElementById('passMessage');
    if (!el) {
      el = document.createElement('div');
      el.id = 'passMessage';
      el.style.cssText = 'margin: 12px 0 0; padding: 10px 14px; border-radius: 8px; font-size: 13px;';
      createPassForm.insertAdjacentElement('afterend', el);
    }
    const palette = {
      error: 'background:#fee2e2; color:#991b1b; border:1px solid #fca5a5;',
      success: 'background:#dcfce7; color:#166534; border:1px solid #86efac;',
      info: 'background:#e0e7ff; color:#3730a3; border:1px solid #a5b4fc;'
    };
    el.style.cssText = 'margin: 12px 0 0; padding: 10px 14px; border-radius: 8px; font-size: 13px;' + (palette[type] || palette.info);
    el.textContent = text;
    el.classList.remove('hidden');
  }

  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
});
