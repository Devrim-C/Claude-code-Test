const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);

const typLabels = { quittungen: 'Quittung', bankauszuege: 'Bankauszug', fahrtrechnungen: 'Fahrtrechnung' };

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function formatEuro(n) {
  return (n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}

// Navigation
$$('.nav-link').forEach(link => {
  link.addEventListener('click', e => {
    e.preventDefault();
    const section = link.dataset.section;
    $$('.section').forEach(s => s.classList.remove('active'));
    $$('.nav-link').forEach(l => l.classList.remove('active'));
    $(`#${section}`).classList.add('active');
    link.classList.add('active');
    if (section === 'zeitstrahl') loadZeitstrahl();
    if (section === 'uebersicht') loadDashboard();
  });
});

// Upload
$$('.drop-zone').forEach(zone => {
  const typ = zone.id.replace('drop-', '');

  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragover'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.classList.remove('dragover');
    uploadFiles(typ, e.dataTransfer.files);
  });

  zone.querySelector('.file-input').addEventListener('change', e => {
    uploadFiles(typ, e.target.files);
    e.target.value = '';
  });
});

async function uploadFiles(typ, files) {
  if (!files.length) return;
  const fd = new FormData();
  for (const f of files) fd.append('dateien', f);

  try {
    const res = await fetch(`/api/upload/${typ}`, { method: 'POST', body: fd });
    const data = await res.json();
    if (data.success) {
      toast(`${data.anzahl} Beleg(e) hochgeladen`);
      loadCounts();
    } else {
      toast(data.error || 'Fehler beim Upload');
    }
  } catch {
    toast('Netzwerkfehler');
  }
}

async function loadCounts() {
  try {
    const res = await fetch('/api/belege/count');
    const data = await res.json();
    for (const typ of ['quittungen', 'bankauszuege', 'fahrtrechnungen']) {
      $(`#count-${typ}`).textContent = `${data[typ]} Belege`;
    }
  } catch {}
}

// Zeitstrahl
let filterTimeout;
$$('#filter-typ, #filter-von, #filter-bis, #filter-suche').forEach(el => {
  el.addEventListener('input', () => {
    clearTimeout(filterTimeout);
    filterTimeout = setTimeout(loadZeitstrahl, 300);
  });
});

async function loadZeitstrahl() {
  const params = new URLSearchParams();
  const typ = $('#filter-typ').value;
  const suche = $('#filter-suche').value;
  const von = $('#filter-von').value;
  const bis = $('#filter-bis').value;
  if (typ) params.set('typ', typ);
  if (suche) params.set('suche', suche);
  if (von) params.set('von', von);
  if (bis) params.set('bis', bis);

  try {
    const res = await fetch('/api/belege?' + params);
    const belege = await res.json();
    renderZeitstrahl(belege);
  } catch {}
}

function parseDatum(d) {
  if (!d) return null;
  const parts = d.split('.');
  if (parts.length === 3) return `${parts[2]}-${parts[1]}-${parts[0]}`;
  return d;
}

function renderZeitstrahl(belege) {
  const container = $('#zeitstrahl-content');
  if (!belege.length) {
    container.innerHTML = '<div class="empty-state">Keine Belege vorhanden</div>';
    return;
  }

  const groups = {};
  belege.forEach(b => {
    const key = b.datum ? b.datum.substring(3) : 'Ohne Datum';
    if (!groups[key]) groups[key] = [];
    groups[key].push(b);
  });

  const sortedKeys = Object.keys(groups).sort((a, b) => {
    if (a === 'Ohne Datum') return 1;
    if (b === 'Ohne Datum') return -1;
    const [ma, ya] = a.split('.');
    const [mb, yb] = b.split('.');
    return (yb + mb).localeCompare(ya + ma);
  });

  container.innerHTML = sortedKeys.map(key => `
    <div class="month-group">
      <h3>${key}</h3>
      <div class="beleg-list">
        ${groups[key].map(b => `
          <div class="beleg-item ${b.typ}" data-id="${b.id}" onclick="openEdit('${b.id}')">
            <span class="beleg-typ ${b.typ}">${typLabels[b.typ] || b.typ}</span>
            <div class="beleg-info">
              <div class="beleg-name">${b.haendler || b.originaler_name}</div>
              <div class="beleg-meta">${b.datum || 'Kein Datum'} · ${b.originaler_name}</div>
            </div>
            <div class="beleg-betrag">${b.betrag ? formatEuro(b.betrag) : '—'}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `).join('');
}

// Modal
let currentBeleg = null;

window.openEdit = async function(id) {
  try {
    const res = await fetch('/api/belege');
    const belege = await res.json();
    currentBeleg = belege.find(b => b.id === id);
    if (!currentBeleg) return;

    $('#edit-id').value = currentBeleg.id;
    $('#edit-haendler').value = currentBeleg.haendler || '';
    $('#edit-beschreibung').value = currentBeleg.beschreibung || '';
    $('#edit-betrag').value = currentBeleg.betrag || '';
    $('#edit-mwst').value = currentBeleg.mwst || '';
    $('#edit-datum').value = currentBeleg.datum || '';
    $('#edit-notizen').value = currentBeleg.notizen || '';
    $('#modal').classList.add('open');
  } catch {}
};

$('#modal-close').addEventListener('click', () => $('#modal').classList.remove('open'));
$('#modal').addEventListener('click', e => { if (e.target === $('#modal')) $('#modal').classList.remove('open'); });

$('#edit-form').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#edit-id').value;
  try {
    await fetch(`/api/belege/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        haendler: $('#edit-haendler').value,
        beschreibung: $('#edit-beschreibung').value,
        betrag: parseFloat($('#edit-betrag').value) || 0,
        mwst: parseFloat($('#edit-mwst').value) || 0,
        datum: $('#edit-datum').value,
        notizen: $('#edit-notizen').value
      })
    });
    toast('Beleg gespeichert');
    $('#modal').classList.remove('open');
    loadZeitstrahl();
    loadCounts();
  } catch {
    toast('Fehler beim Speichern');
  }
});

$('#btn-delete').addEventListener('click', async () => {
  const id = $('#edit-id').value;
  if (!confirm('Beleg wirklich löschen?')) return;
  try {
    await fetch(`/api/belege/${id}`, { method: 'DELETE' });
    toast('Beleg gelöscht');
    $('#modal').classList.remove('open');
    loadZeitstrahl();
    loadCounts();
  } catch {
    toast('Fehler beim Löschen');
  }
});

// Dashboard
async function loadDashboard() {
  try {
    const res = await fetch('/api/dashboard');
    const data = await res.json();

    $('#stat-anzahl').textContent = data.stats.anzahl;
    $('#stat-betrag').textContent = formatEuro(data.stats.gesamtbetrag);
    $('#stat-mwst').textContent = formatEuro(data.stats.gesamtmwst);

    const maxTyp = Math.max(...data.nachTyp.map(t => t.betrag), 1);
    $('#chart-typ').innerHTML = data.nachTyp.map(t => `
      <div class="bar-row">
        <div class="bar-label">${typLabels[t.typ] || t.typ}</div>
        <div class="bar-track"><div class="bar-fill ${t.typ}" style="width:${(t.betrag/maxTyp*100)}%">${t.anzahl}</div></div>
        <div class="bar-value">${formatEuro(t.betrag)}</div>
      </div>
    `).join('') || '<div class="empty-state">Keine Daten</div>';

    const maxMonat = Math.max(...data.nachMonat.map(m => m.betrag), 1);
    $('#chart-monat').innerHTML = data.nachMonat.map(m => `
      <div class="bar-row">
        <div class="bar-label">${m.monat}</div>
        <div class="bar-track"><div class="bar-fill monat" style="width:${(m.betrag/maxMonat*100)}%">${m.anzahl}</div></div>
        <div class="bar-value">${formatEuro(m.betrag)}</div>
      </div>
    `).join('') || '<div class="empty-state">Keine Daten</div>';
  } catch {}
}

$('#btn-export').addEventListener('click', () => {
  window.location.href = '/api/export/csv';
});

// Init
loadCounts();
