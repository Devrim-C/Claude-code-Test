/**
 * Mira Solveig – Kunst-Landingpage
 * Express-Server mit SQLite-Datenhaltung, generierten SVG-Kunstwerken
 * und Stripe-Checkout (mit Demo-Modus, falls kein Stripe-Key gesetzt ist).
 */

const path = require('path');
const express = require('express');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// --- Stripe (optional) ------------------------------------------------------
// Ohne STRIPE_SECRET_KEY läuft die Seite im Demo-Modus: Der Checkout
// simuliert eine erfolgreiche Zahlung, damit alles ohne Konto testbar ist.
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
let stripe = null;
if (STRIPE_SECRET_KEY) {
  stripe = require('stripe')(STRIPE_SECRET_KEY);
  console.log('[stripe] Live-Checkout aktiv.');
} else {
  console.log('[stripe] Kein STRIPE_SECRET_KEY gesetzt – Demo-Checkout aktiv.');
}

// --- Datenbank --------------------------------------------------------------
const db = new Database(path.join(__dirname, 'artworks.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS artworks (
    id INTEGER PRIMARY KEY,
    slug TEXT UNIQUE,
    title TEXT NOT NULL,
    year INTEGER,
    technique TEXT,
    dimensions TEXT,
    description TEXT,
    price_cents INTEGER NOT NULL,
    palette TEXT,          -- JSON-Array mit Pastellfarben
    status TEXT DEFAULT 'available'  -- available | sold
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY,
    session_id TEXT,
    email TEXT,
    total_cents INTEGER,
    items TEXT,            -- JSON
    status TEXT DEFAULT 'pending',   -- pending | paid
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

// --- Platzhalter-Kunstwerke (Seed) -----------------------------------------
const SEED = [
  {
    slug: 'bluehende-stille', title: 'Blühende Stille', year: 2024,
    technique: 'Acryl & Öl auf Leinwand', dimensions: '120 × 90 cm',
    description: 'Weiche Farbwolken, die sich wie ein leiser Atemzug über die Leinwand legen.',
    price_cents: 240000, palette: ['#ffd6e8', '#c8e7ff', '#fff3c4', '#d7c4ff']
  },
  {
    slug: 'zuckerwatte-horizont', title: 'Zuckerwatte-Horizont', year: 2024,
    technique: 'Acryl auf Leinwand', dimensions: '100 × 100 cm',
    description: 'Ein Sonnenuntergang aus Erinnerung – kandiert, überzeichnet, glücklich.',
    price_cents: 185000, palette: ['#ffc9de', '#ffe1a8', '#bde0fe', '#caffbf']
  },
  {
    slug: 'traum-in-mint', title: 'Traum in Mint', year: 2023,
    technique: 'Mischtechnik auf Holz', dimensions: '80 × 60 cm',
    description: 'Kühle Minttöne treffen auf ein warmes Pfirsich-Flüstern.',
    price_cents: 132000, palette: ['#b8f2e6', '#ffd6a5', '#e4c1f9', '#a0e7e5']
  },
  {
    slug: 'lavendel-echo', title: 'Lavendel-Echo', year: 2024,
    technique: 'Öl auf Leinwand', dimensions: '90 × 120 cm',
    description: 'Formen, die nachhallen wie ein Lied, das man fast vergessen hat.',
    price_cents: 210000, palette: ['#d7c4ff', '#ffd6e8', '#bde0fe', '#fff3c4']
  },
  {
    slug: 'pfirsich-galaxie', title: 'Pfirsich-Galaxie', year: 2023,
    technique: 'Acryl & Sprühfarbe', dimensions: '150 × 110 cm',
    description: 'Eine ganze Galaxie in Pfirsich, Rosé und einem Hauch Türkis.',
    price_cents: 295000, palette: ['#ffd6a5', '#ffadad', '#a0c4ff', '#bdb2ff']
  },
  {
    slug: 'sanfte-rebellion', title: 'Sanfte Rebellion', year: 2024,
    technique: 'Acryl auf Leinwand', dimensions: '110 × 110 cm',
    description: 'Laut in der Farbe, zärtlich im Ton – ein Widerspruch, der funktioniert.',
    price_cents: 168000, palette: ['#caffbf', '#ffc6ff', '#fdffb6', '#9bf6ff']
  },
  {
    slug: 'morgenkoralle', title: 'Morgenkoralle', year: 2022,
    technique: 'Aquarell & Gouache', dimensions: '70 × 50 cm',
    description: 'Das erste Licht, aufgefangen in Korall- und Himmelstönen.',
    price_cents: 98000, palette: ['#ffb5a7', '#fcd5ce', '#a2d2ff', '#cddafd']
  },
  {
    slug: 'wolkenkuss', title: 'Wolkenkuss', year: 2024,
    technique: 'Öl auf Leinwand', dimensions: '130 × 95 cm',
    description: 'Zwei Farbfelder, die sich berühren, ohne sich je ganz zu vermischen.',
    price_cents: 224000, palette: ['#bde0fe', '#ffc8dd', '#e2c2ff', '#fff0b3'],
    status: 'sold'
  }
];

const count = db.prepare('SELECT COUNT(*) AS c FROM artworks').get().c;
if (count === 0) {
  const insert = db.prepare(`
    INSERT INTO artworks (slug, title, year, technique, dimensions, description, price_cents, palette, status)
    VALUES (@slug, @title, @year, @technique, @dimensions, @description, @price_cents, @palette, @status)
  `);
  const tx = db.transaction((rows) => {
    for (const r of rows) {
      insert.run({ ...r, palette: JSON.stringify(r.palette), status: r.status || 'available' });
    }
  });
  tx(SEED);
  console.log(`[db] ${SEED.length} Platzhalter-Kunstwerke eingefügt.`);
}

// --- Helpers ----------------------------------------------------------------
function serializeArtwork(row) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    year: row.year,
    technique: row.technique,
    dimensions: row.dimensions,
    description: row.description,
    price_cents: row.price_cents,
    price: (row.price_cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }),
    palette: JSON.parse(row.palette || '[]'),
    status: row.status,
    image: `/art/${row.id}.svg`
  };
}

// Deterministischer Pseudo-Zufall pro Seed
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Generiert eine abstrakte, maximalistische Pastell-Komposition als SVG
function generateArtSVG(id, palette) {
  const rand = mulberry32(id * 9973 + 7);
  const pick = () => palette[Math.floor(rand() * palette.length)];
  const W = 800, H = 800;
  let defs = '';
  let shapes = '';

  // Weicher Farbverlauf als Hintergrund
  const g1 = pick(), g2 = pick();
  defs += `<radialGradient id="bg${id}" cx="${(30 + rand() * 40).toFixed(0)}%" cy="${(30 + rand() * 40).toFixed(0)}%" r="80%">
      <stop offset="0%" stop-color="${g1}"/>
      <stop offset="100%" stop-color="${g2}"/>
    </radialGradient>`;
  shapes += `<rect width="${W}" height="${H}" fill="url(#bg${id})"/>`;

  // Große organische Blobs
  const blobCount = 4 + Math.floor(rand() * 4);
  for (let i = 0; i < blobCount; i++) {
    const cx = rand() * W, cy = rand() * H;
    const r = 90 + rand() * 220;
    shapes += `<circle cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" r="${r.toFixed(0)}" fill="${pick()}" opacity="${(0.35 + rand() * 0.4).toFixed(2)}"/>`;
  }

  // Wellige Bänder
  const bandCount = 2 + Math.floor(rand() * 3);
  for (let i = 0; i < bandCount; i++) {
    const y = rand() * H;
    const amp = 40 + rand() * 120;
    const d = `M0 ${y.toFixed(0)} C ${W * 0.25} ${(y - amp).toFixed(0)}, ${W * 0.5} ${(y + amp).toFixed(0)}, ${W} ${y.toFixed(0)} L ${W} ${H} L 0 ${H} Z`;
    shapes += `<path d="${d}" fill="${pick()}" opacity="${(0.25 + rand() * 0.35).toFixed(2)}"/>`;
  }

  // Kleine Punkte / Konfetti
  const dotCount = 20 + Math.floor(rand() * 30);
  for (let i = 0; i < dotCount; i++) {
    shapes += `<circle cx="${(rand() * W).toFixed(0)}" cy="${(rand() * H).toFixed(0)}" r="${(4 + rand() * 14).toFixed(0)}" fill="${pick()}" opacity="${(0.4 + rand() * 0.5).toFixed(2)}"/>`;
  }

  // Weichzeichner-Filter für malerische Wirkung
  defs += `<filter id="soft${id}"><feGaussianBlur stdDeviation="6"/></filter>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <defs>${defs}</defs>
    <g filter="url(#soft${id})">${shapes}</g>
  </svg>`;
}

// --- Stripe Webhook (muss VOR express.json stehen, Raw-Body!) ---------------
app.post('/api/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  if (!stripe || !STRIPE_WEBHOOK_SECRET) return res.json({ received: true, demo: true });
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('[stripe] Webhook-Signatur ungültig:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }
  if (event.type === 'checkout.session.completed') {
    markOrderPaid(event.data.object.id);
  }
  res.json({ received: true });
});

app.use(express.json());
app.use(express.static(PUBLIC_DIR));

// --- API --------------------------------------------------------------------
app.get('/api/artworks', (req, res) => {
  const rows = db.prepare('SELECT * FROM artworks ORDER BY id').all();
  res.json(rows.map(serializeArtwork));
});

app.get('/api/artworks/:slug', (req, res) => {
  const row = db.prepare('SELECT * FROM artworks WHERE slug = ?').get(req.params.slug);
  if (!row) return res.status(404).json({ error: 'Kunstwerk nicht gefunden.' });
  res.json(serializeArtwork(row));
});

app.get('/art/:id.svg', (req, res) => {
  const row = db.prepare('SELECT * FROM artworks WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).send('not found');
  const svg = generateArtSVG(row.id, JSON.parse(row.palette || '["#ffd6e8"]'));
  res.set('Content-Type', 'image/svg+xml');
  res.set('Cache-Control', 'public, max-age=86400');
  res.send(svg);
});

// Checkout: validiert die Artikel serverseitig anhand der DB-Preise
app.post('/api/checkout', async (req, res) => {
  const requested = Array.isArray(req.body.items) ? req.body.items : [];
  if (requested.length === 0) return res.status(400).json({ error: 'Warenkorb ist leer.' });

  const lineItems = [];
  const orderItems = [];
  let total = 0;
  for (const item of requested) {
    const row = db.prepare('SELECT * FROM artworks WHERE id = ?').get(Number(item.id));
    if (!row) return res.status(400).json({ error: `Unbekanntes Werk (${item.id}).` });
    if (row.status === 'sold') return res.status(409).json({ error: `„${row.title}" ist bereits verkauft.` });
    total += row.price_cents;
    orderItems.push({ id: row.id, title: row.title, price_cents: row.price_cents });
    lineItems.push({
      price_data: {
        currency: 'eur',
        product_data: { name: row.title, description: `${row.technique}, ${row.dimensions}` },
        unit_amount: row.price_cents
      },
      quantity: 1
    });
  }

  // Demo-Modus: ohne Stripe-Key sofort als bezahlt behandeln
  if (!stripe) {
    const info = db.prepare(
      'INSERT INTO orders (session_id, total_cents, items, status) VALUES (?, ?, ?, ?)'
    ).run('demo_' + Date.now(), total, JSON.stringify(orderItems), 'paid');
    markSold(orderItems.map((i) => i.id));
    return res.json({ demo: true, url: `/success.html?demo=1&order=${info.lastInsertRowid}` });
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: lineItems,
      success_url: `${BASE_URL}/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${BASE_URL}/#galerie`
    });
    db.prepare('INSERT INTO orders (session_id, total_cents, items, status) VALUES (?, ?, ?, ?)')
      .run(session.id, total, JSON.stringify(orderItems), 'pending');
    res.json({ url: session.url });
  } catch (err) {
    console.error('[stripe] Checkout-Fehler:', err.message);
    res.status(500).json({ error: 'Checkout konnte nicht gestartet werden.' });
  }
});

function markSold(ids) {
  const stmt = db.prepare("UPDATE artworks SET status = 'sold' WHERE id = ?");
  const tx = db.transaction((list) => list.forEach((id) => stmt.run(id)));
  tx(ids);
}

function markOrderPaid(sessionId) {
  const order = db.prepare('SELECT * FROM orders WHERE session_id = ?').get(sessionId);
  if (!order) return;
  db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").run(order.id);
  const items = JSON.parse(order.items || '[]');
  markSold(items.map((i) => i.id));
}

app.listen(PORT, () => {
  console.log(`Mira Solveig läuft auf ${BASE_URL}`);
});
