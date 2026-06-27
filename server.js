const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;

const DOCUMENT_TYPES = {
  quittungen: { label: 'Quittungen', folder: 'quittungen' },
  bankauszuege: { label: 'Bankauszüge', folder: 'bankauszuege' },
  fahrtrechnungen: { label: 'Uber / Bolt / FreeNow', folder: 'fahrtrechnungen' }
};

const uploadsDir = path.join(__dirname, 'uploads');
for (const { folder } of Object.values(DOCUMENT_TYPES)) {
  const dir = path.join(uploadsDir, folder);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const db = new Database(path.join(__dirname, 'taxi_tax.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    doc_type TEXT NOT NULL,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    vendor TEXT,
    description TEXT DEFAULT '',
    amount REAL,
    tax REAL,
    doc_date TEXT,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const docType = req.params.docType || 'quittungen';
    const dir = path.join(uploadsDir, DOCUMENT_TYPES[docType]?.folder || 'quittungen');
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${uuidv4()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|gif|webp|bmp|tiff|pdf/;
    if (allowed.test(path.extname(file.originalname).toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Nur Bild- und PDF-Dateien sind erlaubt'));
    }
  }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(uploadsDir));

function extractDateFromFilename(name) {
  const patterns = [
    /(\d{4})-(\d{2})-(\d{2})/,
    /(\d{2})[./](\d{2})[./](\d{4})/,
    /(\d{2})[./](\d{2})[./](\d{2})/,
  ];
  for (const pattern of patterns) {
    const match = name.match(pattern);
    if (match) {
      if (match[0].includes('-')) return match[0];
      const year = match[3].length === 2 ? `20${match[3]}` : match[3];
      return `${year}-${match[2]}-${match[1]}`;
    }
  }
  return null;
}

function detectVendor(filename) {
  const lower = filename.toLowerCase();
  const vendors = ['uber', 'bolt', 'freenow', 'lyft', 'mytaxi', 'shell', 'aral', 'total', 'esso', 'jet'];
  for (const v of vendors) {
    if (lower.includes(v)) return v.charAt(0).toUpperCase() + v.slice(1);
  }
  return null;
}

app.post('/api/upload/:docType', upload.array('files', 20), (req, res) => {
  const { docType } = req.params;
  if (!DOCUMENT_TYPES[docType]) {
    return res.status(400).json({ error: 'Ungültiger Dokumenttyp' });
  }
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'Keine Dateien hochgeladen' });
  }

  const results = [];
  const insert = db.prepare(`
    INSERT INTO documents (id, doc_type, filename, original_name, vendor, amount, tax, doc_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const file of req.files) {
    const id = path.parse(file.filename).name;
    const docDate = extractDateFromFilename(file.originalname);
    const vendor = detectVendor(file.originalname);

    insert.run(id, docType, file.filename, file.originalname, vendor, null, null, docDate);

    results.push({
      id,
      doc_type: docType,
      doc_type_label: DOCUMENT_TYPES[docType].label,
      filename: file.filename,
      original_name: file.originalname,
      vendor,
      doc_date: docDate
    });
  }

  res.json(results);
});

app.get('/api/documents', (req, res) => {
  const { doc_type, from, to, search } = req.query;
  let sql = 'SELECT * FROM documents WHERE 1=1';
  const params = [];

  if (doc_type && doc_type !== 'alle') {
    sql += ' AND doc_type = ?';
    params.push(doc_type);
  }
  if (from) {
    sql += ' AND doc_date >= ?';
    params.push(from);
  }
  if (to) {
    sql += ' AND doc_date <= ?';
    params.push(to);
  }
  if (search) {
    sql += ' AND (original_name LIKE ? OR vendor LIKE ? OR description LIKE ? OR notes LIKE ?)';
    const s = `%${search}%`;
    params.push(s, s, s, s);
  }

  sql += ' ORDER BY doc_date ASC, created_at ASC';
  const rows = db.prepare(sql).all(...params);

  const enriched = rows.map(r => ({
    ...r,
    doc_type_label: DOCUMENT_TYPES[r.doc_type]?.label || r.doc_type,
    file_url: `/uploads/${DOCUMENT_TYPES[r.doc_type]?.folder || 'quittungen'}/${r.filename}`
  }));

  res.json(enriched);
});

app.put('/api/documents/:id', (req, res) => {
  const { vendor, description, amount, tax, doc_date, notes } = req.body;
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });

  db.prepare(`
    UPDATE documents SET vendor = ?, description = ?, amount = ?, tax = ?, doc_date = ?, notes = ?
    WHERE id = ?
  `).run(
    vendor ?? doc.vendor,
    description ?? doc.description,
    amount ?? doc.amount,
    tax ?? doc.tax,
    doc_date ?? doc.doc_date,
    notes ?? doc.notes,
    req.params.id
  );

  const updated = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  res.json({
    ...updated,
    doc_type_label: DOCUMENT_TYPES[updated.doc_type]?.label || updated.doc_type,
    file_url: `/uploads/${DOCUMENT_TYPES[updated.doc_type]?.folder || 'quittungen'}/${updated.filename}`
  });
});

app.delete('/api/documents/:id', (req, res) => {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });

  const folder = DOCUMENT_TYPES[doc.doc_type]?.folder || 'quittungen';
  const filepath = path.join(uploadsDir, folder, doc.filename);
  if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
  db.prepare('DELETE FROM documents WHERE id = ?').run(req.params.id);

  res.json({ success: true });
});

app.get('/api/stats', (req, res) => {
  const { from, to } = req.query;
  let dateFilter = '';
  const params = [];

  if (from) { dateFilter += ' AND doc_date >= ?'; params.push(from); }
  if (to) { dateFilter += ' AND doc_date <= ?'; params.push(to); }

  const byType = db.prepare(`
    SELECT doc_type, COUNT(*) as count, COALESCE(SUM(amount), 0) as total_amount
    FROM documents WHERE 1=1 ${dateFilter}
    GROUP BY doc_type ORDER BY doc_type
  `).all(...params);

  const overall = db.prepare(`
    SELECT COUNT(*) as count, COALESCE(SUM(amount), 0) as total_amount, COALESCE(SUM(tax), 0) as total_tax
    FROM documents WHERE 1=1 ${dateFilter}
  `).get(...params);

  const monthly = db.prepare(`
    SELECT strftime('%Y-%m', doc_date) as month,
           doc_type,
           COUNT(*) as count,
           COALESCE(SUM(amount), 0) as total_amount
    FROM documents WHERE doc_date IS NOT NULL ${dateFilter}
    GROUP BY month, doc_type ORDER BY month ASC
  `).all(...params);

  res.json({
    by_type: byType.map(r => ({
      ...r,
      doc_type_label: DOCUMENT_TYPES[r.doc_type]?.label || r.doc_type
    })),
    overall,
    monthly
  });
});

app.get('/api/export', (req, res) => {
  const { format, from, to, doc_type } = req.query;
  let sql = 'SELECT * FROM documents WHERE 1=1';
  const params = [];

  if (doc_type && doc_type !== 'alle') { sql += ' AND doc_type = ?'; params.push(doc_type); }
  if (from) { sql += ' AND doc_date >= ?'; params.push(from); }
  if (to) { sql += ' AND doc_date <= ?'; params.push(to); }
  sql += ' ORDER BY doc_date ASC';

  const rows = db.prepare(sql).all(...params);

  if (format === 'csv') {
    const header = 'Datum;Typ;Händler;Beschreibung;Betrag;MwSt;Notizen;Dateiname\n';
    const lines = rows.map(r =>
      `${r.doc_date || ''};${DOCUMENT_TYPES[r.doc_type]?.label || r.doc_type};${(r.vendor || '').replace(/;/g, ',')};${(r.description || '').replace(/;/g, ',')};${r.amount || ''};${r.tax || ''};${(r.notes || '').replace(/;/g, ',')};${r.original_name}`
    ).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="taxi_steuer_belege.csv"');
    res.send('﻿' + header + lines);
  } else {
    res.json(rows.map(r => ({
      ...r,
      doc_type_label: DOCUMENT_TYPES[r.doc_type]?.label || r.doc_type
    })));
  }
});

app.get('/api/document-types', (req, res) => {
  res.json(Object.entries(DOCUMENT_TYPES).map(([key, { label }]) => ({ key, label })));
});

app.listen(PORT, () => {
  console.log(`Taxi-Steuer App läuft auf http://localhost:${PORT}`);
});
