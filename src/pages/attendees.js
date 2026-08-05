import { getAttendees, setAttendees, resetCheckIns, clearAllData, waitForBackend, getScannerPassSession, checkInByTicketId, feedback } from '../app.js';
import QRCode from 'qrcode';
import { Document, Packer, Paragraph, Table, TableRow, TableCell, TextRun } from 'docx';

const statTotal = document.getElementById('statTotal');
const statIn = document.getElementById('statIn');
const statOut = document.getElementById('statOut');
const progressFill = document.getElementById('progressFill');
const searchInput = document.getElementById('searchInput');
const resetBtn = document.getElementById('resetBtn');
const downloadBtn = document.getElementById('downloadBtn');
const clearBtn = document.getElementById('clearBtn');
const attendeeBody = document.getElementById('attendeeBody');
const emptyState = document.getElementById('emptyState');
const qrOverlay = document.getElementById('qrOverlay');
const qrCaption = document.getElementById('qrCaption');
const qrcodeBox = document.getElementById('qrcodeBox');
const closeQR = document.getElementById('closeQR');

// Hide Admin action controls for Scanner Pass sessions
const isScannerSession = !!getScannerPassSession();
if (isScannerSession) {
  if (resetBtn) resetBtn.style.display = 'none';
  if (downloadBtn) downloadBtn.style.display = 'none';
  if (clearBtn) clearBtn.style.display = 'none';
}

async function render() {
  const query = searchInput.value.trim().toLowerCase();
  const all = await getAttendees();
  const filtered = query
    ? all.filter((attendee) => {
        const ticketId = attendee.ticketId || attendee.ticket_id || attendee.barcode || '';
        return attendee.name.toLowerCase().includes(query) || ticketId.toLowerCase().includes(query);
      })
    : all;

  const total = all.length;
  const checkedIn = all.filter((attendee) => attendee.checkedIn).length;
  statTotal.textContent = total;
  statIn.textContent = checkedIn;
  statOut.textContent = total - checkedIn;
  progressFill.style.width = total ? `${Math.round((checkedIn / total) * 100)}%` : '0%';

  attendeeBody.innerHTML = '';
  emptyState.classList.toggle('hidden', total !== 0);

  filtered.forEach((attendee) => {
    const tr = document.createElement('tr');
    const ticketId = attendee.ticketId || attendee.ticket_id || attendee.barcode || '';
    tr.innerHTML = `
      <td>${attendee.name}</td>
      <td>${ticketId}</td>
      <td>${attendee.checkedIn ? '<span class="status-badge in">Checked In</span>' : '<span class="status-badge out">Not Yet</span>'}</td>
      <td>${attendee.checkedIn ? `${attendee.checkedInBy} · ${attendee.gate} · ${attendee.checkedInAt}` : '—'}</td>
      <td>
        <button class="btn small ${attendee.checkedIn ? '' : 'primary'} checkin-btn" ${attendee.checkedIn ? 'disabled' : ''}>
          ${attendee.checkedIn ? '✓ Checked In' : 'Check In'}
        </button>
      </td>
      <td><button class="btn small ghost qr-btn">QR</button></td>
    `;

    const checkinBtn = tr.querySelector('.checkin-btn');
    if (!attendee.checkedIn) {
      checkinBtn.addEventListener('click', () => handleCheckIn(ticketId, checkinBtn));
    }

    tr.querySelector('.qr-btn').addEventListener('click', () => showQR(ticketId, attendee.name));
    attendeeBody.appendChild(tr);
  });
}

async function handleCheckIn(ticketId, button) {
  button.disabled = true;
  const result = await checkInByTicketId(ticketId);
  feedback(result.status);

  if (result.status === 'success' || result.status === 'duplicate') {
    button.textContent = '✓ Checked In';
    button.classList.remove('primary');
  } else {
    button.disabled = false;
  }

  // Re-render to refresh stats, status badge, and by/gate columns
  render();
}

function showQR(ticketId, name) {
  qrcodeBox.innerHTML = '';
  const canvas = document.createElement('canvas');
  qrcodeBox.appendChild(canvas);

  QRCode.toCanvas(canvas, ticketId, { width: 200 }).catch(() => {
    qrcodeBox.textContent = 'Unable to generate QR code.';
  });

  qrCaption.textContent = `${name} — ${ticketId}`;
  qrOverlay.classList.remove('hidden');
}

async function downloadDocx() {
  const attendees = await getAttendees();
  const rows = [
    new TableRow({
      children: [
        'Name',
        'Ticket ID',
        'Checked In',
        'Gate',
        'Checked In By',
        'Checked In At'
      ].map((text) =>
        new TableCell({
          children: [
            new Paragraph({
              children: [new TextRun({ text, bold: true })]
            })
          ]
        })
      )
    })
  ];

  attendees.forEach((attendee) => {
    rows.push(
      new TableRow({
        children: [
          attendee.name,
          attendee.ticketId,
          attendee.checkedIn ? 'Yes' : 'No',
          attendee.gate || 'Main Gate',
          attendee.checkedInBy || '—',
          attendee.checkedInAt || '—'
        ].map((text) =>
          new TableCell({
            children: [new Paragraph(String(text))]
          })
        )
      })
    );
  });

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [new TextRun({ text: 'Attendee Check-In List', bold: true, size: 24 })]
          }),
          new Paragraph({ text: `Generated on ${new Date().toLocaleString()}` }),
          new Paragraph({ text: '' }),
          new Table({ rows })
        ]
      }
    ]
  });

  Packer.toBlob(doc).then((blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'attendees.docx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
}

searchInput.addEventListener('input', render);
downloadBtn.addEventListener('click', downloadDocx);
resetBtn.addEventListener('click', async () => {
  if (!confirm('Reset all check-in statuses? (Attendee list stays)')) return;
  await resetCheckIns();
  render();
});

clearBtn.addEventListener('click', async () => {
  if (!confirm('Delete ALL attendee data? This cannot be undone.')) return;
  await clearAllData();
  render();
});

closeQR.addEventListener('click', () => qrOverlay.classList.add('hidden'));
window.addEventListener('attendees-updated', render);
window.addEventListener('storage', render);

// Wait for backend initialization before first render
waitForBackend().then(() => {
  render();
});

