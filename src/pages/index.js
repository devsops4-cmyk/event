import { Html5QrcodeScanner } from 'html5-qrcode';
import { checkInByTicketId, feedback, getAttendees, waitForBackend } from '../app.js';

const actionRow = document.getElementById('actionRow');
const scanSection = document.getElementById('scanSection');
const manualSection = document.getElementById('manualSection');
const manualInput = document.getElementById('manualInput');
const manualResults = document.getElementById('manualResults');
const resultPanel = document.getElementById('resultPanel');
const countHint = document.getElementById('countHint');

let scanner = null;
let lastCode = null;
let lastTime = 0;

// Gate input removed; gate is fixed to 'Main Gate' in app logic.

async function updateHint() {
  const attendees = await getAttendees();
  countHint.textContent = attendees.length
    ? `${attendees.filter((attendee) => attendee.checkedIn).length}/${attendees.length} checked in`
    : 'No attendees loaded yet';
}

function resetResultPanel() {
  resultPanel.className = 'result';
  resultPanel.innerHTML = `
    <div class="icon">🎫</div>
    <div class="name">Ready to check someone in</div>
    <div class="sub">Scan a badge or search manually above</div>
  `;
}

function showResult(result) {
  resultPanel.className = 'result';

  if (result.status === 'success') {
    resultPanel.classList.add('success');
    resultPanel.innerHTML = `
      <div class="icon">✅</div>
      <div class="name">${result.attendee.name}</div>
      <div class="sub">Checked in at ${result.attendee.checkedInAt} · ${result.attendee.gate}</div>
    `;
  } else if (result.status === 'duplicate') {
    resultPanel.classList.add('duplicate');
    resultPanel.innerHTML = `
      <div class="icon">🟠</div>
      <div class="name">${result.attendee.name}</div>
      <div class="sub">Already checked in by ${result.attendee.checkedInBy} at ${result.attendee.checkedInAt} (${result.attendee.gate})</div>
    `;
  } else {
    resultPanel.classList.add('error');
    resultPanel.innerHTML = `
      <div class="icon">❌</div>
      <div class="name">Not Found</div>
      <div class="sub">Code "${result.ticketId}" doesn't match any attendee for this event</div>
    `;
  }
}

async function handleCode(code) {
  const result = await checkInByTicketId(code);
  showResult(result);
  feedback(result.status);
  updateHint();
}

function onScanSuccess(decodedText) {
  const now = Date.now();
  if (decodedText === lastCode && now - lastTime < 3000) {
    return;
  }

  lastCode = decodedText;
  lastTime = now;
  handleCode(decodedText);
}

function openScan() {
  actionRow.classList.add('hidden');
  manualSection.classList.add('hidden');
  scanSection.classList.remove('hidden');

  if (!scanner) {
    scanner = new Html5QrcodeScanner('reader', { fps: 10, qrbox: 250 }, false);
    scanner.render(onScanSuccess);
  }
}

function closeScan() {
  scanSection.classList.add('hidden');
  actionRow.classList.remove('hidden');

  if (scanner) {
    scanner.clear().catch(() => {});
    scanner = null;
  }
}

function openManual() {
  actionRow.classList.add('hidden');
  scanSection.classList.add('hidden');
  manualSection.classList.remove('hidden');
  manualInput.value = '';
  manualResults.innerHTML = '';
  manualInput.focus();
}

function closeManual() {
  manualSection.classList.add('hidden');
  actionRow.classList.remove('hidden');
}

function updateManualResults(query) {
  const q = query.trim().toLowerCase();
  manualResults.innerHTML = '';

  if (!q) {
    return;
  }

  getAttendees().then((attendeeList) => {
    const matches = attendeeList
      .filter((attendee) => {
        const ticketId = attendee.ticketId || attendee.ticket_id || attendee.barcode || '';
        return attendee.name.toLowerCase().includes(q) || ticketId.toLowerCase().includes(q);
      })
      .slice(0, 8);

    if (matches.length === 0) {
      manualResults.innerHTML = '<div class="muted">No matches found</div>';
      return;
    }

    matches.forEach((attendee) => {
      const row = document.createElement('div');
      row.className = 'manual-row';
      const ticketId = attendee.ticketId || attendee.ticket_id || attendee.barcode || '';
      row.innerHTML = `
        <div>
          <div class="mr-name">${attendee.name}</div>
          <div class="mr-ticket">${ticketId} ${attendee.checkedIn ? '· <span class="tag-done">checked in</span>' : ''}</div>
        </div>
        <button class="btn small primary" ${attendee.checkedIn ? 'disabled' : ''}>${attendee.checkedIn ? 'Checked In' : 'Check In'}</button>
      `;
      const button = row.querySelector('button');
      if (!attendee.checkedIn) {
        button.addEventListener('click', () => {
          handleCode(ticketId);
          setTimeout(() => updateManualResults(manualInput.value), 200);
        });
      } else {
        button.textContent = 'Checked In';
        button.classList.remove('primary');
        button.style.backgroundColor = '#cbd5e1';
        button.style.color = '#64748b';
        button.disabled = true;
      }
      manualResults.appendChild(row);
    });
  });
}

document.getElementById('scanBtn').addEventListener('click', openScan);
document.getElementById('cancelScan').addEventListener('click', closeScan);
document.getElementById('manualBtn').addEventListener('click', openManual);
document.getElementById('cancelManual').addEventListener('click', closeManual);
manualInput.addEventListener('input', (event) => updateManualResults(event.target.value));
window.addEventListener('attendees-updated', updateHint);
window.addEventListener('storage', updateHint);

// Wait for backend initialization before first hint update
waitForBackend().then(updateHint);
