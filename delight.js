'use strict';

/* Kleine Freuden: Favoriten-Stern, Portionen umrechnen, Konfetti und ein
   kurzer Feier-Bildschirm nach dem Speichern bzw. am Ende des Kochmodus.
   Nutzt zur Laufzeit die Funktionen und Daten aus app.js. */

/* ---------- Favoriten (nur auf diesem Gerät, je Bibliothek) ---------- */

const FAVORITES_KEY = libKey('rezeptbuch-favorites');
const FAV_CATEGORY = '⭐ Favoriten';

function favoriteIds() {
  try { return new Set(JSON.parse(localStorage.getItem(FAVORITES_KEY)) || []); } catch (e) { return new Set(); }
}
const isFavorite = id => favoriteIds().has(id);

function toggleFavorite(id) {
  const favs = favoriteIds();
  const now = !favs.has(id);
  if (now) favs.add(id); else favs.delete(id);
  localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favs]));
  return now;
}

// Stern-Knopf in der Rezeptansicht
function wireFavoriteButton(el, id) {
  const btn = el.querySelector('.detail-fav');
  if (!btn) return;
  const show = () => {
    const on = isFavorite(id);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on);
    btn.setAttribute('aria-label', on ? 'Aus den Favoriten nehmen' : 'Zu den Favoriten');
  };
  show();
  btn.onclick = () => {
    const on = toggleFavorite(id);
    show();
    btn.classList.remove('pop');
    void btn.offsetWidth; // Animation neu starten
    btn.classList.add('pop');
    if (on) {
      const box = btn.getBoundingClientRect();
      confetti({ x: box.left + box.width / 2, y: box.top + box.height / 2, count: 28, spread: 'burst', emojis: ['⭐', '✨', '💛'] });
      toast('Zu den Favoriten ⭐');
    } else {
      toast('Aus den Favoriten genommen');
    }
    render();
  };
}

/* ---------- Portionen umrechnen ---------- */

// Gewählter Faktor je Rezept, gilt bis die App neu startet
const servingFactors = new Map();
const FACTOR_STEPS = [0.5, 1, 1.5, 2, 3, 4];
const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };

// "2 Portionen", "4 Personen", "18 Stück" → Grundmenge + Wort dahinter
function baseServings(r) {
  const m = String(r.servings || '').match(/^\s*(\d+)\s*(portionen?|personen?|pers\.?|stück|stk\.?)?\s*$/i);
  return m ? { count: Number(m[1]), unit: m[2] || 'Portionen' } : null;
}

function parseAmount(raw) {
  raw = raw.trim();
  if (FRACTIONS[raw] != null) return FRACTIONS[raw];
  let m = raw.match(/^(\d+)\s*([½¼¾⅓⅔])$/);
  if (m) return Number(m[1]) + FRACTIONS[m[2]];
  m = raw.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return Number(m[1]) + m[2] / m[3];
  m = raw.match(/^(\d+)\/(\d+)$/);
  if (m) return m[1] / m[2];
  return Number(raw.replace(',', '.'));
}

// Zahl hübsch: kleine Mengen mit Brüchen (1½), große gerundet
function formatAmount(n) {
  if (n >= 100) return String(Math.round(n / 5) * 5);
  if (n >= 10) return String(Math.round(n));
  const quarters = Math.round(n * 4) / 4;
  if (quarters === 0) return String(Math.round(n * 100) / 100).replace('.', ',');
  const whole = Math.floor(quarters);
  const rest = { 0: '', 0.25: '¼', 0.5: '½', 0.75: '¾' }[quarters - whole];
  return (whole ? String(whole) : '') + rest;
}

const AMOUNT = '\\d+\\s*[½¼¾⅓⅔]|\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?|[½¼¾⅓⅔]';
const AMOUNT_AT_START = new RegExp(`^(\\s*)(${AMOUNT})(?:(\\s*(?:-|–|bis)\\s*)(${AMOUNT}))?`);

// Nur die Menge am Zeilenanfang wird umgerechnet ("1 Dose (400 g)" → "2 Dosen (400 g)" wäre zu kühn)
function scaleIngredient(text, factor) {
  if (factor === 1 || ingredientHeading(text)) return text;
  return text.replace(AMOUNT_AT_START, (all, space, a, sep, b) => {
    const first = parseAmount(a);
    if (!Number.isFinite(first)) return all;
    let out = space + formatAmount(first * factor);
    if (b) {
      const second = parseAmount(b);
      out += Number.isFinite(second) ? sep + formatAmount(second * factor) : sep + b;
    }
    // "375g" bleibt zusammengeschrieben
    return out;
  });
}

const hasScalableAmounts = r => (r.ingredients || []).some(x => !ingredientHeading(String(x).trim()) && AMOUNT_AT_START.test(String(x).trim()));
const servingFactor = id => servingFactors.get(id) || 1;
const scaledIngredients = r => (r.ingredients || []).map(x => scaleIngredient(String(x), servingFactor(r.id)));

function factorLabel(f) {
  return (f === 0.5 ? '½' : formatAmount(f)) + '×';
}

function servingsStepperHTML(r) {
  if (!hasScalableAmounts(r)) return '';
  return `<div class="servings-stepper" role="group" aria-label="Menge anpassen">
    <button type="button" class="servings-minus" aria-label="Weniger">−</button>
    <span class="servings-value" aria-live="polite"></span>
    <button type="button" class="servings-plus" aria-label="Mehr">+</button>
  </div>`;
}

function wireServingsStepper(el, r) {
  const box = el.querySelector('.servings-stepper');
  if (!box) return;
  const base = baseServings(r);
  const list = el.querySelector('.detail-ingredients');
  const value = box.querySelector('.servings-value');
  const minus = box.querySelector('.servings-minus');
  const plus = box.querySelector('.servings-plus');

  const show = () => {
    const f = servingFactor(r.id);
    if (base) {
      const count = Math.round(base.count * f);
      value.textContent = `${count} ${count === 1 ? base.unit.replace(/en$/, '') : base.unit}`;
      minus.disabled = count <= 1;
      plus.disabled = count >= base.count * 6;
    } else {
      value.textContent = f === 1 ? 'Originalmenge' : factorLabel(f) + ' Menge';
      minus.disabled = f <= FACTOR_STEPS[0];
      plus.disabled = f >= FACTOR_STEPS[FACTOR_STEPS.length - 1];
    }
    box.classList.toggle('changed', f !== 1);
    list.innerHTML = ingredientsHTML(scaledIngredients(r));
  };

  const step = dir => {
    const f = servingFactor(r.id);
    let next;
    if (base) {
      next = Math.max(1, Math.round(base.count * f) + dir) / base.count;
    } else {
      const i = FACTOR_STEPS.findIndex(x => x >= f - 1e-9);
      next = FACTOR_STEPS[Math.min(FACTOR_STEPS.length - 1, Math.max(0, i + dir))];
    }
    if (Math.abs(next - 1) < 1e-9) servingFactors.delete(r.id); else servingFactors.set(r.id, next);
    show();
    value.classList.remove('bump');
    void value.offsetWidth;
    value.classList.add('bump');
  };
  minus.onclick = () => step(-1);
  plus.onclick = () => step(1);
  show();
}

/* ---------- Konfetti ---------- */

const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Kleine Konfetti-Explosion auf einer Leinwand über allem
function confetti({ x = window.innerWidth / 2, y = window.innerHeight * 0.35, count = 90, spread = 'rain', emojis = null } = {}) {
  if (reducedMotion()) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti-canvas';
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const styles = getComputedStyle(document.documentElement);
  const colors = [styles.getPropertyValue('--accent').trim() || '#B8470F', '#F2B134', '#2E7D4F', '#E86A5A', '#5B8DEF', '#F7D6B5'];
  const parts = Array.from({ length: count }, () => {
    const angle = spread === 'burst' ? Math.random() * Math.PI * 2 : -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
    const speed = spread === 'burst' ? 2 + Math.random() * 5 : 7 + Math.random() * 8;
    return {
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 5 + Math.random() * 6,
      color: colors[Math.floor(Math.random() * colors.length)],
      emoji: emojis ? emojis[Math.floor(Math.random() * emojis.length)] : null,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      wobble: Math.random() * 10,
    };
  });
  const start = performance.now();
  const life = spread === 'burst' ? 1100 : 2600;
  const tick = now => {
    const t = now - start;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    ctx.globalAlpha = Math.max(0, 1 - Math.max(0, t - life * 0.6) / (life * 0.4));
    for (const p of parts) {
      p.vy += 0.22;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.x += p.vx + Math.sin((t / 120) + p.wobble) * 0.6;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.emoji) {
        ctx.font = `${p.size * 2.2}px system-ui`;
        ctx.fillText(p.emoji, -p.size, p.size);
      } else {
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      }
      ctx.restore();
    }
    if (t < life) requestAnimationFrame(tick);
    else canvas.remove();
  };
  requestAnimationFrame(tick);
}

/* ---------- Feier-Bildschirm ---------- */

const CELEBRATE_LINES = {
  neu: ['Neues Rezept im Buch!', 'Frisch eingetragen!', 'Wieder ein Schatz mehr!'],
  gespeichert: ['Gespeichert!', 'Alles gesichert!', 'Schon erledigt!'],
};

// Kurzer, freundlicher Bildschirm: Emoji, Satz, Konfetti. Tippen schließt ihn.
function celebrate({ emoji = '🎉', kind = 'gespeichert', title = '', ms = 1700 } = {}) {
  const lines = CELEBRATE_LINES[kind] || CELEBRATE_LINES.gespeichert;
  const box = document.createElement('div');
  box.className = 'celebrate';
  box.setAttribute('role', 'status');
  box.innerHTML = `<div class="celebrate-card">
    <div class="celebrate-emoji">${esc(emoji)}</div>
    <div class="celebrate-line">${esc(lines[Math.floor(Math.random() * lines.length)])}</div>
    ${title ? `<div class="celebrate-title">${esc(title)}</div>` : ''}
  </div>`;
  document.body.appendChild(box);
  requestAnimationFrame(() => box.classList.add('show'));
  confetti({ count: kind === 'neu' ? 120 : 70 });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    box.classList.remove('show');
    setTimeout(() => box.remove(), 250);
  };
  box.onclick = close;
  setTimeout(close, ms);
}

/* ---------- Leere Seiten freundlicher ---------- */

const EMPTY_TEXTS = [
  ['🥄', 'Hier ist es noch ganz leer.'],
  ['🍳', 'Die Pfanne ist noch kalt.'],
  ['🧺', 'Der Korb ist noch leer.'],
];

function emptyStateHTML({ emoji, text, hint = '', button = '' }) {
  return `<div class="empty empty-friendly">
    <div class="empty-emoji">${emoji}</div>
    <div class="empty-text">${text}</div>
    ${hint ? `<div class="empty-hint">${hint}</div>` : ''}
    ${button}
  </div>`;
}

function randomEmptyText() {
  return EMPTY_TEXTS[Math.floor(Math.random() * EMPTY_TEXTS.length)];
}
