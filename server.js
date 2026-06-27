const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

const db = new Database('belege.db');
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS belege (
    id TEXT PRIMARY KEY,
    typ TEXT NOT NULL,
    dateiname TEXT NOT NULL,
    originaler_name TEXT NOT NULL,
    dateipfad TEXT NOT NULL,
    haendler TEXT DEFAULT '',
    beschreibung TEXT DEFAULT '',
    betrag REAL DEFAULT 0,
    mwst REAL DEFAULT 0,
    datum TEXT DEFAULT '',
    notizen TEXT DEFAULT '',
    erstellt_am TEXT DEFAULT (datetime('now'))
  )
`);

const typConfig = {
  quittungen: 'uploads/quittungen',
  bankauszuege: 'uploads/bankauszuege',
  fahrtrechnungen: 'uploads/fahrtrechnungen'
};

Object.values(typConfig).forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

function parseFilename(filename) {
  let haendler = '';
  let datum = '';

  const dateMatch = filename.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (dateMatch) {
    datum = `${dateMatch[3]}.${dateMatch[2]}.${dateMatch[1]}`;
  }

  const nameWithoutExt = path.parse(filename).name;
  const cleaned = nameWithoutExt.replace(/\d{4}-\d{2}-\d{2}/, '').replace(/[_\-]+/g, ' ').trim();
  if (cleaned) {
    haendler = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  return { haendler, datum };
}

function createUpload(typ) {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, typConfig[typ]),
    filename: (req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname))
  });
  return multer({
    storage,
    limits: { fileSize: 20 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const ok = /jpeg|jpg|png|gif|webp|pdf|heic/.test(path.extname(file.originalname).toLowerCase());
      cb(null, ok);
    }
  }).array('dateien', 50);
}

Object.keys(typConfig).forEach(typ => {
  app.post(`/api/upload/${typ}`, (req, res) => {
    createUpload(typ)(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Datei zu groß (max 20MB)' });
        return res.status(500).json({ error: err.message });
      }
      if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'Keine Dateien' });

      const insert = db.prepare('INSERT INTO belege (id,typ,dateiname,originaler_name,dateipfad,haendler,datum) VALUES (?,?,?,?,?,?,?)');
      const results = [];
      db.transaction(() => {
        for (const file of req.files) {
          const id = uuidv4();
          const p = parseFilename(file.originalname);
          insert.run(id, typ, file.filename, file.originalname, file.path, p.haendler, p.datum);
          results.push({ id, typ, dateiname: file.filename, originaler_name: file.originalname, haendler: p.haendler, datum: p.datum });
        }
      })();
      res.json({ success: true, belege: results, anzahl: results.length });
    });
  });
});

app.get('/api/belege', (req, res) => {
  const { typ, suche, von, bis } = req.query;
  let sql = 'SELECT * FROM belege WHERE 1=1';
  const params = [];

  if (typ) { sql += ' AND typ = ?'; params.push(typ); }
  if (suche) {
    sql += ' AND (haendler LIKE ? OR beschreibung LIKE ? OR notizen LIKE ? OR originaler_name LIKE ?)';
    const s = `%${suche}%`;
    params.push(s, s, s, s);
  }
  if (von) {
    sql += ` AND datum != '' AND substr(datum,7,4)||'-'||substr(datum,4,2)||'-'||substr(datum,1,2) >= ?`;
    params.push(von);
  }
  if (bis) {
    sql += ` AND datum != '' AND substr(datum,7,4)||'-'||substr(datum,4,2)||'-'||substr(datum,1,2) <= ?`;
    params.push(bis);
  }
  sql += ' ORDER BY erstellt_am DESC';
  res.json(db.prepare(sql).all(...params));
});

app.get('/api/belege/count', (req, res) => {
  const counts = db.prepare('SELECT typ, COUNT(*) as anzahl FROM belege GROUP BY typ').all();
  const result = { quittungen: 0, bankauszuege: 0, fahrtrechnungen: 0 };
  counts.forEach(c => { result[c.typ] = c.anzahl; });
  result.gesamt = result.quittungen + result.bankauszuege + result.fahrtrechnungen;
  res.json(result);
});

app.get('/api/dashboard', (req, res) => {
  const stats = db.prepare('SELECT COUNT(*) as anzahl, COALESCE(SUM(betrag),0) as gesamtbetrag, COALESCE(SUM(mwst),0) as gesamtmwst FROM belege').get();
  const nachTyp = db.prepare('SELECT typ, COUNT(*) as anzahl, COALESCE(SUM(betrag),0) as betrag FROM belege GROUP BY typ').all();
  const nachMonat = db.prepare(`
    SELECT CASE WHEN datum != '' THEN substr(datum,4,2)||'.'||substr(datum,7,4) ELSE 'Ohne Datum' END as monat,
    COUNT(*) as anzahl, COALESCE(SUM(betrag),0) as betrag FROM belege
    GROUP BY monat ORDER BY CASE WHEN datum != '' THEN substr(datum,7,4)||substr(datum,4,2) ELSE 'ZZZZ' END
  `).all();
  res.json({ stats, nachTyp, nachMonat });
});

app.put('/api/belege/:id', (req, res) => {
  const { haendler, beschreibung, betrag, mwst, datum, notizen } = req.body;
  const r = db.prepare('UPDATE belege SET haendler=?,beschreibung=?,betrag=?,mwst=?,datum=?,notizen=? WHERE id=?')
    .run(haendler||'', beschreibung||'', betrag||0, mwst||0, datum||'', notizen||'', req.params.id);
  if (r.changes === 0) return res.status(404).json({ error: 'Nicht gefunden' });
  res.json({ success: true });
});

app.delete('/api/belege/:id', (req, res) => {
  const b = db.prepare('SELECT * FROM belege WHERE id=?').get(req.params.id);
  if (!b) return res.status(404).json({ error: 'Nicht gefunden' });
  if (fs.existsSync(b.dateipfad)) fs.unlinkSync(b.dateipfad);
  db.prepare('DELETE FROM belege WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

app.get('/api/export/csv', (req, res) => {
  const belege = db.prepare('SELECT * FROM belege ORDER BY datum DESC').all();
  const labels = { quittungen: 'Quittung', bankauszuege: 'Bankauszug', fahrtrechnungen: 'Fahrtrechnung' };
  const bom = '﻿';
  const header = 'Typ;Händler;Beschreibung;Betrag;MwSt;Datum;Notizen;Dateiname\n';
  const rows = belege.map(b =>
    [labels[b.typ]||b.typ, b.haendler, b.beschreibung, String(b.betrag).replace('.',','), String(b.mwst).replace('.',','), b.datum, b.notizen, b.originaler_name]
      .map(f => `"${String(f).replace(/"/g,'""')}"`)
      .join(';')
  ).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=belege_export.csv');
  res.send(bom + header + rows);
});

app.listen(PORT, () => console.log(`Server läuft auf http://localhost:${PORT}`));
