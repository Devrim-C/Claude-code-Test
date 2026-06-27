const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

let docTypes = [];

// Navigation
$$('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('.nav-btn').forEach(b => b.classList.remove('active'));
    $$('.view').forEach(v => v.classList.remove('active'));
    btn.classList.add('active');
    $(`#view-${btn.dataset.view}`).classList.add('active');

    if (btn.dataset.view === 'timeline') loadDocuments();
    if (btn.dataset.view === 'dashboard') loadStats();
    if (btn.dataset.view === 'folders') loadFolderCounts();
  });
});

function showToast(msg, duration = 3000) {
  const toast = $('#toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), duration);
}

async function loadDocTypes() {
  const res = await fetch('/api/document-types');
  docTypes = await res.json();

  const filterEl = $('#filterType');
  filterEl.innerHTML = '<option value="alle">Alle Typen</option>';
  docTypes.forEach(t => {
    const opt = document.createElement('option');
    opt.value = t.key;
    opt.textContent = t.label;
    filterEl.appendChild(opt);
  });
}

// Folder upload handling
$$('.folder-card').forEach(card => {
  const type = card.dataset.type;
  const dropZone = card.querySelector('.folder-drop');
  const fileInput = card.querySelector('input[type="file"]');
  const uploadBtn = card.querySelector('.folder-upload-btn');

  uploadBtn.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('click', () => fileInput.click());

  dropZone.addEventListener('dragover', e => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });

  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('dragover');
  });

  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) uploadFiles(type, e.dataTransfer.files);
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files.length) uploadFiles(type, fileInput.files);
    fileInput.value = '';
  });
});

async function uploadFiles(docType, files) {
  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }

  try {
    showToast(`${files.length} Datei(en) werden hochgeladen...`);
    const res = await fetch(`/api/upload/${docType}`, { method: 'POST', body: formData });
    if (!res.ok) throw new Error('Upload fehlgeschlagen');
    const data = await res.json();
    showToast(`${data.length} Beleg(e) erfolgreich hochgeladen`);
    loadFolderCounts();
  } catch (err) {
    showToast('Fehler beim Hochladen');
    console.error(err);
  }
}

async function loadFolderCounts() {
  const res = await fetch('/api/documents');
  const docs = await res.json();
  const counts = { quittungen: 0, bankauszuege: 0, fahrtrechnungen: 0 };
  docs.forEach(d => { if (counts[d.doc_type] !== undefined) counts[d.doc_type]++; });
  for (const [type, count] of Object.entries(counts)) {
    const el = $(`#count-${type}`);
    if (el) el.textContent = `${count} Beleg${count !== 1 ? 'e' : ''}`;
  }
}

// Timeline / Document list
async function loadDocuments() {
  const params = new URLSearchParams();
  const type = $('#filterType').value;
  const from = $('#filterFrom').value;
  const to = $('#filterTo').value;
  const search = $('#filterSearch').value;

  if (type !== 'alle') params.set('doc_type', type);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (search) params.set('search', search);

  const res = await fetch(`/api/documents?${params}`);
  const docs = await res.json();
  const list = $('#documentList');

  if (docs.length === 0) {
    list.innerHTML = '<div class="empty-state"><p>Keine Belege gefunden</p><p>Laden Sie Belege in den Ordnern hoch!</p></div>';
    return;
  }

  let currentMonth = '';
  let html = '';

  for (const doc of docs) {
    const month = doc.doc_date ? doc.doc_date.substring(0, 7) : 'Ohne Datum';
    if (month !== currentMonth) {
      if (currentMonth) html += '</div>';
      currentMonth = month;
      const monthLabel = doc.doc_date
        ? new Date(doc.doc_date + 'T00:00:00').toLocaleDateString('de-DE', { year: 'numeric', month: 'long' })
        : 'Ohne Datum';
      html += `<div class="timeline-month"><h3 class="month-header">${monthLabel}</h3>`;
    }

    const isPdf = doc.original_name.toLowerCase().endsWith('.pdf');
    const typeColors = { quittungen: '#34c759', bankauszuege: '#0071e3', fahrtrechnungen: '#ff9500' };

    html += `
      <div class="doc-card" data-id="${doc.id}">
        <div class="doc-type-indicator" style="background: ${typeColors[doc.doc_type] || '#6e6e73'}"></div>
        <div class="doc-icon">${isPdf ? '📄' : '🖼️'}</div>
        <div class="doc-info">
          <h4>${doc.vendor || doc.original_name}</h4>
          <div class="doc-meta">
            <span class="type-badge" style="background: ${typeColors[doc.doc_type] || '#6e6e73'}20; color: ${typeColors[doc.doc_type] || '#6e6e73'}">${doc.doc_type_label}</span>
            ${doc.doc_date ? `<span>${formatDate(doc.doc_date)}</span>` : ''}
            ${doc.description ? `<span>${doc.description}</span>` : ''}
          </div>
        </div>
        <div class="doc-amount">${doc.amount != null ? formatCurrency(doc.amount) : '---'}</div>
      </div>
    `;
  }
  if (currentMonth) html += '</div>';

  list.innerHTML = html;

  $$('.doc-card').forEach(card => {
    card.addEventListener('click', () => openEditModal(docs.find(d => d.id === card.dataset.id)));
  });
}

function formatCurrency(val) {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(val);
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('de-DE');
}

// Filters
['#filterType', '#filterFrom', '#filterTo'].forEach(sel => {
  $(sel).addEventListener('change', loadDocuments);
});

let searchTimeout;
$('#filterSearch').addEventListener('input', () => {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(loadDocuments, 300);
});

$('#exportCsv').addEventListener('click', () => {
  const params = new URLSearchParams();
  params.set('format', 'csv');
  const type = $('#filterType').value;
  const from = $('#filterFrom').value;
  const to = $('#filterTo').value;

  if (type !== 'alle') params.set('doc_type', type);
  if (from) params.set('from', from);
  if (to) params.set('to', to);

  window.open(`/api/export?${params}`, '_blank');
});

// Edit Modal
function openEditModal(doc) {
  $('#editId').value = doc.id;
  const isPdf = doc.original_name.toLowerCase().endsWith('.pdf');
  const img = $('#editImage');
  if (isPdf) {
    img.style.display = 'none';
  } else {
    img.style.display = 'block';
    img.src = doc.file_url;
  }
  $('#editVendor').value = doc.vendor || '';
  $('#editDescription').value = doc.description || '';
  $('#editAmount').value = doc.amount || '';
  $('#editTax').value = doc.tax || '';
  $('#editDate').value = doc.doc_date || '';
  $('#editNotes').value = doc.notes || '';
  $('#editModal').classList.remove('hidden');
}

$('#closeModal').addEventListener('click', () => {
  $('#editModal').classList.add('hidden');
});

$('#editModal').addEventListener('click', e => {
  if (e.target === $('#editModal')) $('#editModal').classList.add('hidden');
});

$('#saveEdit').addEventListener('click', async () => {
  const id = $('#editId').value;
  try {
    const res = await fetch(`/api/documents/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendor: $('#editVendor').value,
        description: $('#editDescription').value,
        amount: parseFloat($('#editAmount').value) || null,
        tax: parseFloat($('#editTax').value) || null,
        doc_date: $('#editDate').value || null,
        notes: $('#editNotes').value
      })
    });
    if (!res.ok) throw new Error('Speichern fehlgeschlagen');
    showToast('Änderungen gespeichert');
    $('#editModal').classList.add('hidden');
    loadDocuments();
  } catch (err) {
    showToast('Fehler beim Speichern');
    console.error(err);
  }
});

$('#deleteDoc').addEventListener('click', async () => {
  const id = $('#editId').value;
  if (!confirm('Beleg wirklich löschen?')) return;
  try {
    await fetch(`/api/documents/${id}`, { method: 'DELETE' });
    showToast('Beleg gelöscht');
    $('#editModal').classList.add('hidden');
    loadDocuments();
    loadFolderCounts();
  } catch (err) {
    showToast('Fehler beim Löschen');
    console.error(err);
  }
});

// Dashboard
async function loadStats() {
  const res = await fetch('/api/stats');
  const stats = await res.json();

  $('#statCount').textContent = stats.overall.count;
  $('#statTotal').textContent = formatCurrency(stats.overall.total_amount);
  $('#statTax').textContent = formatCurrency(stats.overall.total_tax);

  const typeChart = $('#typeChart');
  if (stats.by_type.length === 0) {
    typeChart.innerHTML = '<div class="empty-state">Noch keine Daten</div>';
  } else {
    const maxCount = Math.max(...stats.by_type.map(c => c.count), 1);
    const typeColors = { quittungen: '#34c759', bankauszuege: '#0071e3', fahrtrechnungen: '#ff9500' };
    typeChart.innerHTML = stats.by_type.map(c => `
      <div class="bar-row">
        <span class="bar-label">${c.doc_type_label}</span>
        <div class="bar-track">
          <div class="bar-fill" style="width: ${(c.count / maxCount) * 100}%; background: ${typeColors[c.doc_type] || 'var(--primary)'}"></div>
        </div>
        <span class="bar-value">${c.count} (${formatCurrency(c.total_amount)})</span>
      </div>
    `).join('');
  }

  const monthlyChart = $('#monthlyChart');
  if (stats.monthly.length === 0) {
    monthlyChart.innerHTML = '<div class="empty-state">Noch keine Daten</div>';
  } else {
    const grouped = {};
    stats.monthly.forEach(m => {
      if (!grouped[m.month]) grouped[m.month] = 0;
      grouped[m.month] += m.total_amount;
    });
    const months = Object.entries(grouped);
    const maxMonthly = Math.max(...months.map(([, v]) => v), 1);
    monthlyChart.innerHTML = months.map(([month, amount]) => {
      const [y, mo] = month.split('-');
      return `
        <div class="bar-row">
          <span class="bar-label">${mo}/${y}</span>
          <div class="bar-track">
            <div class="bar-fill" style="width: ${(amount / maxMonthly) * 100}%"></div>
          </div>
          <span class="bar-value">${formatCurrency(amount)}</span>
        </div>
      `;
    }).join('');
  }
}

// Init
loadDocTypes();
loadFolderCounts();
