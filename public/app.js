/* =========================================================
   Mira Solveig – Frontend-Logik
   Galerie, Lightbox, Warenkorb, Checkout
   ========================================================= */
const $ = (sel) => document.querySelector(sel);

const state = {
  artworks: [],
  cart: JSON.parse(localStorage.getItem('mira_cart') || '[]')
};

const euro = (cents) => (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

/* ---- Laden ---- */
async function loadArtworks() {
  try {
    const res = await fetch('/api/artworks');
    state.artworks = await res.json();
    renderGallery();
  } catch (e) {
    $('#galleryGrid').innerHTML = '<p class="loading">Konnte Werke nicht laden. Läuft der Server?</p>';
  }
}

function renderGallery() {
  const grid = $('#galleryGrid');
  grid.innerHTML = '';
  state.artworks.forEach((a) => {
    const card = document.createElement('article');
    card.className = 'art-card' + (a.status === 'sold' ? ' sold' : '');
    card.innerHTML = `
      <span class="art-tag ${a.status === 'sold' ? 'sold-tag' : ''}">${a.status === 'sold' ? 'Verkauft' : a.year}</span>
      <img src="${a.image}" alt="${a.title}" loading="lazy" />
      <div class="art-body">
        <h3>${a.title}</h3>
        <p class="art-meta">${a.technique} · ${a.dimensions}</p>
        <p class="art-price">${a.status === 'sold' ? '—' : a.price}</p>
      </div>`;
    card.addEventListener('click', () => openLightbox(a));
    grid.appendChild(card);
  });
}

/* ---- Lightbox ---- */
let activeArtwork = null;
function openLightbox(a) {
  activeArtwork = a;
  $('#lbImg').src = a.image;
  $('#lbImg').alt = a.title;
  $('#lbTitle').textContent = a.title;
  $('#lbMeta').textContent = `${a.year} · ${a.technique} · ${a.dimensions}`;
  $('#lbDesc').textContent = a.description;
  $('#lbPrice').textContent = a.price;
  const sold = a.status === 'sold';
  $('#lbPrice').hidden = sold;
  $('#lbAdd').hidden = sold;
  $('#lbSold').hidden = !sold;
  $('#lbAdd').textContent = inCart(a.id) ? 'Im Warenkorb ✓' : 'In den Warenkorb';
  $('#lbAdd').disabled = inCart(a.id);
  $('#lightbox').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeLightbox() {
  $('#lightbox').hidden = true;
  document.body.style.overflow = '';
}
$('#lightboxClose').addEventListener('click', closeLightbox);
$('#lightbox').addEventListener('click', (e) => { if (e.target.id === 'lightbox') closeLightbox(); });
$('#lbAdd').addEventListener('click', () => { if (activeArtwork) { addToCart(activeArtwork); openLightbox(activeArtwork); } });

/* ---- Warenkorb ---- */
function inCart(id) { return state.cart.some((c) => c.id === id); }
function saveCart() { localStorage.setItem('mira_cart', JSON.stringify(state.cart)); }

function addToCart(a) {
  if (inCart(a.id) || a.status === 'sold') return;
  state.cart.push({ id: a.id, title: a.title, price_cents: a.price_cents, image: a.image, meta: `${a.technique} · ${a.dimensions}` });
  saveCart(); renderCart(); openCart();
}
function removeFromCart(id) { state.cart = state.cart.filter((c) => c.id !== id); saveCart(); renderCart(); }

function renderCart() {
  $('#cartCount').textContent = state.cart.length;
  const items = $('#cartItems');
  if (state.cart.length === 0) {
    items.innerHTML = '<p class="cart-empty">Noch nichts hier – Zeit für ein bisschen Farbe. 🎨</p>';
  } else {
    items.innerHTML = state.cart.map((c) => `
      <div class="cart-item">
        <img src="${c.image}" alt="${c.title}" />
        <div class="ci-info"><strong>${c.title}</strong><span>${c.meta}</span></div>
        <div><div class="ci-price">${euro(c.price_cents)}</div>
        <button class="ci-remove" data-id="${c.id}" aria-label="Entfernen">✕</button></div>
      </div>`).join('');
    items.querySelectorAll('.ci-remove').forEach((b) =>
      b.addEventListener('click', () => removeFromCart(Number(b.dataset.id))));
  }
  const total = state.cart.reduce((s, c) => s + c.price_cents, 0);
  $('#cartTotal').textContent = euro(total);
  $('#checkoutBtn').disabled = state.cart.length === 0;
}

function openCart() { $('#cartDrawer').hidden = false; $('#cartOverlay').hidden = false; }
function closeCart() { $('#cartDrawer').hidden = true; $('#cartOverlay').hidden = true; }
$('#cartBtn').addEventListener('click', openCart);
$('#cartClose').addEventListener('click', closeCart);
$('#cartOverlay').addEventListener('click', closeCart);

/* ---- Checkout ---- */
$('#checkoutBtn').addEventListener('click', async () => {
  const note = $('#checkoutNote');
  note.textContent = 'Checkout wird gestartet…';
  try {
    const res = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: state.cart.map((c) => ({ id: c.id })) })
    });
    const data = await res.json();
    if (!res.ok) { note.textContent = data.error || 'Etwas ist schiefgelaufen.'; return; }
    state.cart = []; saveCart();
    window.location.href = data.url;
  } catch (e) {
    note.textContent = 'Netzwerkfehler – bitte erneut versuchen.';
  }
});

/* ---- Kontaktformular (Demo) ---- */
$('#contactForm').addEventListener('submit', (e) => {
  e.preventDefault();
  $('#contactNote').hidden = false;
  e.target.reset();
});

/* ---- Escape schließt Overlays ---- */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeLightbox(); closeCart(); }
});

/* ---- Init ---- */
$('#year').textContent = new Date().getFullYear();
renderCart();
loadArtworks();
