import { validateScannerToken } from '../supabase.ts';
import { setScannerPassSession, validateLocalScannerToken, isUsingSupabase, waitForBackend } from '../app.js';

document.addEventListener('DOMContentLoaded', () => {
  const passForm = document.getElementById('passForm');
  const passInput = document.getElementById('passInput');
  const passSubmitBtn = document.getElementById('passSubmitBtn');
  const passMessage = document.getElementById('passMessage');

  // Auto-activate when a token is supplied via URL (QR code / shared link).
  const params = new URLSearchParams(window.location.search);
  const tokenParam = params.get('token') || params.get('pass');
  if (tokenParam) {
    passInput.value = String(tokenParam).toUpperCase();
    showMessage('Validating Scanner Access Pass...', 'info');
    handleScannerToken(tokenParam);
  }

  passForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearMessage();
    const passToken = passInput.value.trim().toUpperCase();
    if (!passToken) {
      showMessage('Please enter an Access Pass token.', 'error');
      return;
    }
    passSubmitBtn.disabled = true;
    await handleScannerToken(passToken);
  });

  async function handleScannerToken(tokenStr) {
    const cleanToken = String(tokenStr || '').trim().toUpperCase();
    if (!cleanToken) {
      showMessage('Please enter an Access Pass token.', 'error');
      passSubmitBtn.disabled = false;
      return;
    }

    // Under Supabase (multi-tenant) mode a pass must be a real, active token —
    // there is no permissive "any 6-char string" fallback, since that would let
    // anyone read another tenant's attendees. The local fallback is only for
    // offline/localStorage mode.
    await waitForBackend();
    const supabaseMode = isUsingSupabase();

    try {
      let res = await validateScannerToken(cleanToken);

      if ((!res || res.status !== 'valid') && !supabaseMode) {
        res = validateLocalScannerToken(cleanToken);
      }

      if (res && res.status === 'valid') {
        activate(res);
      } else {
        showMessage('Invalid or expired Access Pass token.', 'error');
        passSubmitBtn.disabled = false;
      }
    } catch (err) {
      if (!supabaseMode) {
        const localRes = validateLocalScannerToken(cleanToken);
        if (localRes) {
          activate(localRes);
          return;
        }
      }
      showMessage('Error validating token. Check connection.', 'error');
      passSubmitBtn.disabled = false;
    }
  }

  function activate(res) {
    setScannerPassSession({
      token: res.token,
      token_name: res.token_name,
      gate: res.gate || 'Main Gate',
      event_id: res.event_id,
      organization_id: res.organization_id
    });
    showMessage(`✅ Access Pass Verified (${res.gate || 'Main Gate'})! Opening Scanner...`, 'success');
    setTimeout(() => {
      window.location.href = './index.html';
    }, 700);
  }

  function showMessage(msg, type) {
    passMessage.textContent = msg;
    passMessage.classList.remove('hidden');
    passMessage.style.color = type === 'error' ? '#dc2626' : type === 'success' ? '#16a34a' : '#4f46e5';
  }

  function clearMessage() {
    passMessage.textContent = '';
    passMessage.classList.add('hidden');
  }
});
