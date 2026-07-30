import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { importAttendees, addImportLog, getImportLogs, getAttendees, loadDemoData, waitForBackend } from '../app.js';

const fileInput = document.getElementById('fileInput');
const clearFileBtn = document.getElementById('clearFileBtn');
const selectedFileName = document.getElementById('selectedFileName');
const mapSection = document.getElementById('mapSection');
const resultSection = document.getElementById('resultSection');
const importSummary = document.getElementById('importSummary');
const historyList = document.getElementById('historyList');
const uploadNotice = document.getElementById('uploadNotice');
const mapName = document.getElementById('mapName');
const mapTicket = document.getElementById('mapTicket');
const previewTable = document.getElementById('previewTable');
const importBtn = document.getElementById('importBtn');

let parsedHeaders = [];
let parsedRows = [];

function resetUploadSelection() {
  fileInput.value = '';
  parsedHeaders = [];
  parsedRows = [];
  mapSection.classList.add('hidden');
  resultSection.classList.add('hidden');
  previewTable.innerHTML = '<div class="muted">No data available to preview.</div>';
  selectedFileName.textContent = 'No file selected';
  clearFileBtn.classList.add('hidden');
}

function guessColumn(headers, keywords) {
  const found = headers.find((header) => keywords.some((keyword) => header.toLowerCase().includes(keyword)));
  return found || headers[0] || '';
}

function renderPreview(headers, rows) {
  if (!headers.length) {
    previewTable.innerHTML = '<div class="muted">No data available to preview.</div>';
    return;
  }

  let html = '<table><tr>' + headers.map((header) => `<th>${header}</th>`).join('') + '</tr>';
  rows.forEach((row) => {
    html += '<tr>' + headers.map((header) => `<td>${row[header] || ''}</td>`).join('') + '</tr>';
  });
  html += '</table>';
  previewTable.innerHTML = html;
}

async function canUpload() {
  const attendees = await getAttendees();
  return !attendees.some((attendee) => attendee.checkedIn);
}

async function updateUploadState() {
  const allowed = await canUpload();
  fileInput.disabled = !allowed;
  if (importBtn) {
    importBtn.disabled = !allowed;
  }

  if (!allowed) {
    uploadNotice.innerHTML =
      'Upload disabled while any attendee is checked in. Clear all data first, or use the attendee list to download DOCX instead.';
    mapSection.classList.add('hidden');
  } else {
    uploadNotice.innerHTML = '';
  }
}

async function renderHistory() {
  const logs = await getImportLogs();
  if (logs.length === 0) {
    historyList.innerHTML = 'No imports yet';
    return;
  }

  historyList.innerHTML = logs
    .map(
      (log) => `
      <div style="padding:8px 0;border-bottom:1px solid var(--border);">
        <b>${log.filename}</b> — ${log.row_count} rows — <span class="muted">${log.imported_at}</span>
      </div>`
    )
    .join('');
}

function onParsed(headers, rows) {
  parsedHeaders = headers;
  parsedRows = rows;
  mapSection.classList.remove('hidden');
  resultSection.classList.add('hidden');

  mapName.innerHTML = headers.map((header) => `<option value="${header}">${header}</option>`).join('');
  mapTicket.innerHTML = ['<option value="">Generate automatically</option>']
    .concat(headers.map((header) => `<option value="${header}">${header}</option>`))
    .join('');

  mapName.value = guessColumn(headers, ['name']);
  mapTicket.value = guessColumn(headers, ['ticket', 'confirmation', 'code', 'id']) || '';
  renderPreview(headers, rows.slice(0, 5));
}

function parseFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();

  if (ext === 'csv') {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => onParsed(results.meta.fields || [], results.data)
    });
    return;
  }

  if (ext === 'xlsx' || ext === 'xls') {
    const reader = new FileReader();
    reader.onload = (event) => {
      const data = new Uint8Array(event.target.result);
      const workbook = XLSX.read(data, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      const headers = json.length ? Object.keys(json[0]) : [];
      onParsed(headers, json);
    };
    reader.readAsArrayBuffer(file);
    return;
  }

  alert('Please upload a .csv, .xlsx or .xls file');
}

function updateSelectedFileLabel() {
  if (fileInput.files.length > 0) {
    selectedFileName.textContent = fileInput.files[0].name;
    clearFileBtn.classList.remove('hidden');
  } else {
    selectedFileName.textContent = 'No file selected';
    clearFileBtn.classList.add('hidden');
  }
}

fileInput.addEventListener('change', async (event) => {
  updateSelectedFileLabel();

  if (!(await canUpload())) {
    event.target.value = '';
    updateSelectedFileLabel();
    alert('You can only upload a new attendee list if no one has been checked in, or after clearing attendee data.');
    return;
  }

  if (event.target.files?.[0]) {
    parseFile(event.target.files[0]);
  }
});

clearFileBtn.addEventListener('click', () => {
  resetUploadSelection();
});

mapSection.querySelector('#importBtn').addEventListener('click', async () => {
  const mapped = parsedRows.map((row) => ({
    name: row[mapName.value],
    ticketId: row[mapTicket.value] || ''
  })).filter(row => row.name && String(row.name).trim() !== '');

  const result = await importAttendees(mapped);
  await addImportLog({
    filename: fileInput.files?.[0]?.name || 'unknown',
    rowCount: mapped.length,
    uploadedAt: new Date().toLocaleString()
  });

  resultSection.classList.remove('hidden');
  importSummary.textContent = `Added ${result.added} new attendees, updated ${result.updated} existing. Total: ${result.total}.`;
  await renderHistory();
  await updateUploadState();
});

// Initialize on page load after backend is ready
(async () => {
  await waitForBackend();
  await updateUploadState();
  await renderHistory();
})();

window.addEventListener('attendees-updated', async () => {
  await updateUploadState();
  await renderHistory();
});
window.addEventListener('storage', async () => {
  await updateUploadState();
  await renderHistory();
});
