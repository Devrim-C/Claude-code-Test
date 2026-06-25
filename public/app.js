const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

let categories = [];
let currentScanId = null;

// Navigation
$$('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('.nav-btn').forEach(b => b.classList.remove('active'));
    $$('.view').forEach(v => v.classList.remove('active'));
    btn.classList.add('active');
    $(`#view-${btn.dataset.view}`).classList.add('active');

    if (btn.dataset.view === 'list') loadReceipts();
    if (btn.dataset.view === 'dashboard') loadStats();
  });
});

// Toast
function showToast(msg, duration = 3000) {
  const toast = $('#toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), duration);
}

// Load categories
async function loadCategories() {
  const res = await fetch('/api/categories');
  categories = await res.json();

  [('#resultCategory'), ('#editCategory'), ('#filterCategory')].forEach(sel => {
    const el = $(sel);
    if (!el) return;
    if (sel === '#filterCategory') {
      el.innerHTML = '<option value="alle">Alle Kategorien</option>';
    } else {
      el.innerHTML = '';
    }
    categories.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.key;
      opt.textContent = c.label;
      el.appendChild(opt);
    });
  });
}

// Upload handling
const dropZone = $('#dropZone');
const fileInput = $('#fileInput');

dropZone.addEventListener('click', () => fileInput.click());
$('#cameraBtn').addEventListener('click', () => {
  fileInput.setAttribute('capture', 'environment');
  fileInput.click();
});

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
  if (e.dataTransfer.files.length) processFile(e.dataTransfer.files[0]);
});

fileInput.addEventListener('change', () => {
  if (fileInput.files.length) processFile(fileInput.files[0]);
  fileInput.value = '';
});

async function processFile(file) {
  if (!file.type.startsWith('image/')) {
    showToast('Bitte nur Bilddateien hochladen');
    return;
  }

  $('#processingIndicator').classList.remove('hidden');
  $('#scanResult').classList.add('hidden');

  const formData = new FormData();
  formData.append('receipt', file);

  try {
    const res = await fetch('/api/upload', { method: 'POST', body: formData });
    if (!res.ok) throw new Error('Upload fehlgeschlagen');
    const data = await res.json();

    currentScanId = data.id;
    $('#resultImage').src = `/uploads/${data.filename}`;
    $('#resultCategory').value = data.category;
    $('#resultVendor').value = data.vendor || '';
    $('#resultTotal').value = data.total || '';
    $('#resultTax').value = data.tax || '';
    $('#resultDate').value = data.receipt_date || '';
    $('#resultNotes').value = '';
    $('#ocrText').textContent = data.ocr_text;

    $('#processingIndicator').classList.add('hidden');
    $('#scanResult').classList.remove('hidden');
    showToast(`Kategorie: ${data.category_label}`);
  } catch (err) {
    $('#processingIndicator').classList.add('hidden');
    showToast('Fehler beim Verarbeiten der Quittung');
    console.error(err);
  }
}

// Save scan result
$('#saveResult').addEventListener('click', async () => {
  if (!currentScanId) return;

  try {
    const res = await fetch(`/api/receipts/${currentScanId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: $('#resultCategory').value,
        vendor: $('#resultVendor').value,
        total: parseFloat($('#resultTotal').value) || null,
        tax: parseFloat($('#resultTax').value) || null,
        receipt_date: $('#resultDate').value || null,
        notes: $('#resultNotes').value
      })
    });

    if (!res.ok) throw new Error('Speichern fehlgeschlagen');
    showToast('Quittung gespeichert');
    $('#scanResult').classList.add('hidden');
    currentScanId = null;
  } catch (err) {
    showToast('Fehler beim Speichern');
    console.error(err);
  }
});

$('#discardResult').addEventListener('click', async () => {
  if (currentScanId) {
    await fetch(`/api/receipts/${currentScanId}`, { method: 'DELETE' });
  }
  $('#scanResult').classList.add('hidden');
  currentScanId = null;
});

// Receipt list
async function loadReceipts() {
  const params = new URLSearchParams();
  const cat = $('#filterCategory').value;
  const from = $('#filterFrom').value;
  const to = $('#filterTo').value;
  const search = $('#filterSearch').value;

  if (cat !== 'alle') params.set('category', cat);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (search) params.set('search', search);

  const res = await fetch(`/api/receipts?${params}`);
  const receipts = await res.json();
  const list = $('#receiptList');

  if (receipts.length === 0) {
    list.innerHTML = '<div class="empty-state"><p>Keine Quittungen gefunden</p><p>Scannen Sie Ihre erste Quittung!</p></div>';
    return;
  }

  list.innerHTML = receipts.map(r => `
    <div class="receipt-card" data-id="${r.id}">
      <img class="receipt-thumb" src="/uploads/${r.filename}" alt="${r.vendor || 'Quittung'}" loading="lazy">
      <div class="receipt-info">
        <h3>${r.vendor || 'Unbekannt'}</h3>
        <div class="receipt-meta">
          <span class="category-badge">${r.category_label}</span>
          ${r.receipt_date ? ` &middot; ${formatDate(r.receipt_date)}` : ''}
        </div>
      </div>
      <div class="receipt-amount">${r.total != null ? formatCurrency(r.total) : '---'}</div>
    </div>
  `).join('');

  $$('.receipt-card').forEach(card => {
    card.addEventListener('click', () => openEditModal(receipts.find(r => r.id === card.dataset.id)));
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
['#filterCategory', '#filterFrom', '#filterTo'].forEach(sel => {
  $(sel).addEventListener('change', loadReceipts);
});

let searchTimeout;
$('#filterSearch').addEventListener('input', () => {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(loadReceipts, 300);
});

// CSV Export
$('#exportCsv').addEventListener('click', () => {
  const params = new URLSearchParams();
  params.set('format', 'csv');
  const cat = $('#filterCategory').value;
  const from = $('#filterFrom').value;
  const to = $('#filterTo').value;

  if (cat !== 'alle') params.set('category', cat);
  if (from) params.set('from', from);
  if (to) params.set('to', to);

  window.open(`/api/export?${params}`, '_blank');
});

// Edit Modal
function openEditModal(receipt) {
  $('#editId').value = receipt.id;
  $('#editImage').src = `/uploads/${receipt.filename}`;
  $('#editCategory').value = receipt.category;
  $('#editVendor').value = receipt.vendor || '';
  $('#editTotal').value = receipt.total || '';
  $('#editTax').value = receipt.tax || '';
  $('#editDate').value = receipt.receipt_date || '';
  $('#editNotes').value = receipt.notes || '';
  $('#editOcrText').textContent = receipt.ocr_text || '';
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
    const res = await fetch(`/api/receipts/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: $('#editCategory').value,
        vendor: $('#editVendor').value,
        total: parseFloat($('#editTotal').value) || null,
        tax: parseFloat($('#editTax').value) || null,
        receipt_date: $('#editDate').value || null,
        notes: $('#editNotes').value
      })
    });
    if (!res.ok) throw new Error('Speichern fehlgeschlagen');
    showToast('Aenderungen gespeichert');
    $('#editModal').classList.add('hidden');
    loadReceipts();
  } catch (err) {
    showToast('Fehler beim Speichern');
    console.error(err);
  }
});

$('#deleteReceipt').addEventListener('click', async () => {
  const id = $('#editId').value;
  if (!confirm('Quittung wirklich loeschen?')) return;

  try {
    await fetch(`/api/receipts/${id}`, { method: 'DELETE' });
    showToast('Quittung geloescht');
    $('#editModal').classList.add('hidden');
    loadReceipts();
  } catch (err) {
    showToast('Fehler beim Loeschen');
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

  const categoryChart = $('#categoryChart');
  if (stats.by_category.length === 0) {
    categoryChart.innerHTML = '<div class="empty-state">Noch keine Daten</div>';
  } else {
    const maxAmount = Math.max(...stats.by_category.map(c => c.total_amount), 1);
    categoryChart.innerHTML = stats.by_category.map(c => `
      <div class="bar-row">
        <span class="bar-label">${c.category_label}</span>
        <div class="bar-track">
          <div class="bar-fill" style="width: ${(c.total_amount / maxAmount) * 100}%"></div>
        </div>
        <span class="bar-value">${formatCurrency(c.total_amount)}</span>
      </div>
    `).join('');
  }

  const monthlyChart = $('#monthlyChart');
  if (stats.monthly.length === 0) {
    monthlyChart.innerHTML = '<div class="empty-state">Noch keine Daten</div>';
  } else {
    const maxMonthly = Math.max(...stats.monthly.map(m => m.total_amount), 1);
    monthlyChart.innerHTML = stats.monthly.map(m => {
      const [y, mo] = m.month.split('-');
      const label = `${mo}/${y}`;
      return `
        <div class="bar-row">
          <span class="bar-label">${label}</span>
          <div class="bar-track">
            <div class="bar-fill" style="width: ${(m.total_amount / maxMonthly) * 100}%"></div>
          </div>
          <span class="bar-value">${formatCurrency(m.total_amount)}</span>
        </div>
      `;
    }).join('');
  }
}

// Init
loadCategories();
