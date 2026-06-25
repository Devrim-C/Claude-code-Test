const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const tesseract = require('node-tesseract-ocr');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);

const db = new Database(path.join(__dirname, 'receipts.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    ocr_text TEXT,
    category TEXT,
    vendor TEXT,
    total REAL,
    tax REAL,
    receipt_date TEXT,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )
`);

const storage = multer.diskStorage({
  destination: uploadsDir,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${uuidv4()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|gif|webp|bmp|tiff/;
    if (allowed.test(path.extname(file.originalname).toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Nur Bilddateien sind erlaubt'));
    }
  }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(uploadsDir));

const CATEGORIES = {
  lebensmittel: {
    label: 'Lebensmittel',
    keywords: ['rewe', 'aldi', 'lidl', 'edeka', 'penny', 'netto', 'kaufland', 'dm', 'rossmann',
      'supermarkt', 'lebensmittel', 'obst', 'gemüse', 'milch', 'brot', 'fleisch', 'käse',
      'getränk', 'wasser', 'saft', 'bio', 'frisch', 'backwaren', 'molkerei', 'migros', 'coop',
      'spar', 'hofer', 'billa', 'denner']
  },
  restaurant: {
    label: 'Restaurant & Gastronomie',
    keywords: ['restaurant', 'gaststätte', 'pizzeria', 'café', 'cafe', 'bistro', 'imbiss',
      'lieferservice', 'mcdonalds', 'burger king', 'subway', 'kebab', 'döner', 'sushi',
      'trinkgeld', 'speisen', 'getränke', 'menü', 'tisch', 'bedienung', 'gasthof', 'kneipe',
      'bar', 'starbucks']
  },
  buero: {
    label: 'Bürobedarf',
    keywords: ['büro', 'office', 'papier', 'drucker', 'toner', 'stift', 'ordner', 'tinte',
      'kopierpapier', 'briefumschlag', 'hefter', 'staples', 'viking', 'bürobedarf',
      'schreibwaren', 'kugelschreiber', 'notizblock', 'aktenvernichter', 'locher']
  },
  reise: {
    label: 'Reise & Transport',
    keywords: ['tankstelle', 'benzin', 'diesel', 'tank', 'aral', 'shell', 'esso', 'total',
      'jet', 'hotel', 'übernachtung', 'flug', 'bahn', 'ticket', 'fahrkarte', 'mietwagen',
      'taxi', 'uber', 'parking', 'parkhaus', 'maut', 'autobahn', 'db', 'deutsche bahn',
      'lufthansa', 'reise', 'reisekosten', 'kilometerstand', 'tanken', 'liter', 'super']
  },
  telekommunikation: {
    label: 'Telekommunikation & Internet',
    keywords: ['telekom', 'vodafone', 'o2', 'mobilfunk', 'internet', 'telefon', 'handy',
      'smartphone', 'tablet', 'dsl', 'glasfaser', 'tarif', 'flatrate', 'datenvolumen',
      'roaming', '1&1', 'congstar', 'swisscom', 'a1']
  },
  versicherung: {
    label: 'Versicherung',
    keywords: ['versicherung', 'police', 'beitrag', 'prämie', 'haftpflicht', 'kasko',
      'krankenversicherung', 'allianz', 'axa', 'ergo', 'huk', 'generali', 'zurich']
  },
  miete: {
    label: 'Miete & Nebenkosten',
    keywords: ['miete', 'nebenkosten', 'strom', 'gas', 'heizung', 'wasser', 'abwasser',
      'müllgebühr', 'grundsteuer', 'hausgeld', 'betriebskosten', 'stadtwerke', 'eon',
      'rwe', 'vattenfall', 'engie']
  },
  it: {
    label: 'IT & Software',
    keywords: ['software', 'lizenz', 'cloud', 'hosting', 'domain', 'server', 'amazon web',
      'aws', 'azure', 'google cloud', 'microsoft', 'adobe', 'antivirus', 'backup',
      'hardware', 'computer', 'laptop', 'monitor', 'tastatur', 'maus', 'kabel', 'usb',
      'festplatte', 'ssd', 'ram', 'apple', 'dell', 'lenovo', 'mediamarkt', 'saturn']
  },
  gesundheit: {
    label: 'Gesundheit',
    keywords: ['apotheke', 'arzt', 'praxis', 'medikament', 'rezept', 'zahnarzt', 'optiker',
      'brille', 'kontaktlinsen', 'physiotherapie', 'krankenhaus', 'labor', 'sanitätshaus']
  },
  sonstiges: {
    label: 'Sonstiges',
    keywords: []
  }
};

function categorizeReceipt(text) {
  const lower = text.toLowerCase();
  let bestCategory = 'sonstiges';
  let bestScore = 0;

  for (const [key, { keywords }] of Object.entries(CATEGORIES)) {
    if (key === 'sonstiges') continue;
    let score = 0;
    for (const kw of keywords) {
      if (lower.includes(kw)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = key;
    }
  }

  return bestCategory;
}

function extractTotal(text) {
  const patterns = [
    /(?:gesamt|summe|total|betrag|zu zahlen|endbetrag|brutto)[:\s]*(\d+[.,]\d{2})\s*(?:€|eur)?/i,
    /(?:€|eur)\s*(\d+[.,]\d{2})/i,
    /(\d+[.,]\d{2})\s*(?:€|eur)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return parseFloat(match[1].replace(',', '.'));
  }
  const amounts = [...text.matchAll(/(\d+[.,]\d{2})/g)]
    .map(m => parseFloat(m[1].replace(',', '.')))
    .filter(n => n > 0 && n < 100000);
  return amounts.length > 0 ? Math.max(...amounts) : null;
}

function extractTax(text) {
  const patterns = [
    /(?:mwst|ust|mehrwertsteuer|umsatzsteuer)[.:\s]*(\d+[.,]\d{2})/i,
    /(?:19|7)[,%]\s*(\d+[.,]\d{2})/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return parseFloat(match[1].replace(',', '.'));
  }
  return null;
}

function extractDate(text) {
  const patterns = [
    /(\d{2})[./](\d{2})[./](\d{4})/,
    /(\d{2})[./](\d{2})[./](\d{2})/,
    /(\d{4})-(\d{2})-(\d{2})/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      if (match[0].includes('-')) return match[0];
      const year = match[3].length === 2 ? `20${match[3]}` : match[3];
      return `${year}-${match[2]}-${match[1]}`;
    }
  }
  return null;
}

function extractVendor(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 2);
  if (lines.length > 0) {
    const candidate = lines[0].replace(/[^a-zA-ZäöüÄÖÜß\s&.-]/g, '').trim();
    if (candidate.length >= 2 && candidate.length <= 60) return candidate;
  }
  return null;
}

app.post('/api/upload', upload.single('receipt'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Keine Datei hochgeladen' });

  const id = path.parse(req.file.filename).name;

  try {
    const text = await tesseract.recognize(req.file.path, {
      lang: 'deu+eng',
      oem: 1,
      psm: 6,
    });

    const category = categorizeReceipt(text);
    const total = extractTotal(text);
    const tax = extractTax(text);
    const receiptDate = extractDate(text);
    const vendor = extractVendor(text);

    db.prepare(`
      INSERT INTO receipts (id, filename, original_name, ocr_text, category, vendor, total, tax, receipt_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.file.filename, req.file.originalname, text, category, vendor, total, tax, receiptDate);

    res.json({
      id,
      filename: req.file.filename,
      ocr_text: text,
      category,
      category_label: CATEGORIES[category].label,
      vendor,
      total,
      tax,
      receipt_date: receiptDate
    });
  } catch (err) {
    console.error('OCR-Fehler:', err);
    res.status(500).json({ error: 'Fehler bei der Texterkennung' });
  }
});

app.get('/api/receipts', (req, res) => {
  const { category, from, to, search } = req.query;
  let sql = 'SELECT * FROM receipts WHERE 1=1';
  const params = [];

  if (category && category !== 'alle') {
    sql += ' AND category = ?';
    params.push(category);
  }
  if (from) {
    sql += ' AND receipt_date >= ?';
    params.push(from);
  }
  if (to) {
    sql += ' AND receipt_date <= ?';
    params.push(to);
  }
  if (search) {
    sql += ' AND (ocr_text LIKE ? OR vendor LIKE ? OR notes LIKE ?)';
    const s = `%${search}%`;
    params.push(s, s, s);
  }

  sql += ' ORDER BY created_at DESC';
  const rows = db.prepare(sql).all(...params);

  const enriched = rows.map(r => ({
    ...r,
    category_label: CATEGORIES[r.category]?.label || r.category
  }));

  res.json(enriched);
});

app.put('/api/receipts/:id', (req, res) => {
  const { category, vendor, total, tax, receipt_date, notes } = req.body;
  const receipt = db.prepare('SELECT * FROM receipts WHERE id = ?').get(req.params.id);
  if (!receipt) return res.status(404).json({ error: 'Quittung nicht gefunden' });

  db.prepare(`
    UPDATE receipts SET category = ?, vendor = ?, total = ?, tax = ?, receipt_date = ?, notes = ?
    WHERE id = ?
  `).run(
    category ?? receipt.category,
    vendor ?? receipt.vendor,
    total ?? receipt.total,
    tax ?? receipt.tax,
    receipt_date ?? receipt.receipt_date,
    notes ?? receipt.notes,
    req.params.id
  );

  const updated = db.prepare('SELECT * FROM receipts WHERE id = ?').get(req.params.id);
  res.json({ ...updated, category_label: CATEGORIES[updated.category]?.label || updated.category });
});

app.delete('/api/receipts/:id', (req, res) => {
  const receipt = db.prepare('SELECT * FROM receipts WHERE id = ?').get(req.params.id);
  if (!receipt) return res.status(404).json({ error: 'Quittung nicht gefunden' });

  const filepath = path.join(uploadsDir, receipt.filename);
  if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
  db.prepare('DELETE FROM receipts WHERE id = ?').run(req.params.id);

  res.json({ success: true });
});

app.get('/api/stats', (req, res) => {
  const { from, to } = req.query;
  let dateFilter = '';
  const params = [];

  if (from) { dateFilter += ' AND receipt_date >= ?'; params.push(from); }
  if (to) { dateFilter += ' AND receipt_date <= ?'; params.push(to); }

  const byCategory = db.prepare(`
    SELECT category, COUNT(*) as count, COALESCE(SUM(total), 0) as total_amount
    FROM receipts WHERE 1=1 ${dateFilter}
    GROUP BY category ORDER BY total_amount DESC
  `).all(...params);

  const overall = db.prepare(`
    SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total_amount, COALESCE(SUM(tax), 0) as total_tax
    FROM receipts WHERE 1=1 ${dateFilter}
  `).get(...params);

  const monthly = db.prepare(`
    SELECT strftime('%Y-%m', receipt_date) as month,
           COUNT(*) as count,
           COALESCE(SUM(total), 0) as total_amount
    FROM receipts WHERE receipt_date IS NOT NULL ${dateFilter}
    GROUP BY month ORDER BY month DESC LIMIT 12
  `).all(...params);

  res.json({
    by_category: byCategory.map(r => ({
      ...r,
      category_label: CATEGORIES[r.category]?.label || r.category
    })),
    overall,
    monthly
  });
});

app.get('/api/export', (req, res) => {
  const { format, from, to, category } = req.query;
  let sql = 'SELECT * FROM receipts WHERE 1=1';
  const params = [];

  if (category && category !== 'alle') { sql += ' AND category = ?'; params.push(category); }
  if (from) { sql += ' AND receipt_date >= ?'; params.push(from); }
  if (to) { sql += ' AND receipt_date <= ?'; params.push(to); }
  sql += ' ORDER BY receipt_date ASC';

  const rows = db.prepare(sql).all(...params);

  if (format === 'csv') {
    const header = 'Datum;Händler;Kategorie;Betrag;MwSt;Notizen\n';
    const lines = rows.map(r =>
      `${r.receipt_date || ''};${(r.vendor || '').replace(/;/g, ',')};${CATEGORIES[r.category]?.label || r.category};${r.total || ''};${r.tax || ''};${(r.notes || '').replace(/;/g, ',')}`
    ).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="quittungen.csv"');
    res.send('﻿' + header + lines);
  } else {
    res.json(rows.map(r => ({
      ...r,
      category_label: CATEGORIES[r.category]?.label || r.category
    })));
  }
});

app.get('/api/categories', (req, res) => {
  res.json(Object.entries(CATEGORIES).map(([key, { label }]) => ({ key, label })));
});

app.listen(PORT, () => {
  console.log(`Quittungsscanner läuft auf http://localhost:${PORT}`);
});
