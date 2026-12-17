/* Einführungen (Touren): beim ersten Öffnen einer Ansicht erklärt die App kurz,
   was wo ist. Der Rest des Bildschirms wird abgedunkelt, das erklärte Element
   bleibt hell. Tippen irgendwo geht weiter.

   Neue Tour anlegen: in TOURS eintragen und an passender Stelle maybeTour('name') aufrufen.
   Ein Schritt: { target: CSS-Selektor oder Funktion → Element (leer = ohne Hervorhebung),
                  emoji, title, text, wenn: Funktion → false = Schritt überspringen } */

const TOURS_SEEN_KEY = 'rezeptbuch-tours-seen'; // pro Gerät, nicht pro Bibliothek

const TOURS = {
  start: () => [
    { emoji: '👋', title: `Hey${userName() ? ' ' + userName() : ''}, schön, dass du da bist!`,
      text: 'Ich zeig dir kurz das Wichtigste. Dauert nicht mal eine Minute.' },
    { target: '.search-wrapper', emoji: '🔍', title: 'Suchen',
      text: 'Hier findest du jedes Rezept – nach Name oder Zutat. Tippfehler verzeih ich dir.' },
    { target: '#chips', emoji: '🏷️', title: 'Kategorien',
      text: 'Tipp auf eine Kategorie, um nur die passenden Rezepte zu sehen. Deine ⭐ Favoriten findest du auch hier.' },
    { target: '#mode-btn', emoji: '🍳', title: 'Kochen oder Backen',
      text: 'Hier wechselst du zwischen deinen Koch- und deinen Backrezepten.' },
    { target: '#btn-weekplan', emoji: '📅', title: 'Wochenplan',
      text: 'Plan, was es an welchem Tag gibt. Wer mit dir die Bibliothek teilt, sieht den Plan auch.' },
    { target: '#btn-tinder', emoji: '💘', title: 'Food Match',
      text: 'Keine Idee, was es geben soll? Wisch durch Rezepte, allein oder zu zweit, und die App findet euren Match.' },
    { target: () => document.querySelector('#grid .card'), emoji: '📖', title: 'Rezepte',
      text: 'Tipp auf ein Rezept, um es zu öffnen. Dort kannst du Portionen umrechnen, es favorisieren und im Kochmodus Schritt für Schritt kochen.' },
    { target: '#add-recipe', emoji: '➕', title: 'Neues Rezept',
      text: 'Mit dem Plus legst du ein Rezept an. Du kannst es auch per Link oder Foto einlesen lassen.',
      wenn: () => !document.querySelector('#add-recipe')?.hidden },
    { target: '#btn-settings', emoji: '⚙️', title: 'Einstellungen',
      text: 'Hier findest du alles Weitere – und diese Einführung, falls du sie nochmal sehen willst.' },
    { emoji: '😋', title: 'Das war\'s!',
      text: 'Wenn du etwas Neues öffnest, zeig ich dir dort auch kurz, wie es geht. Viel Spaß beim Schlemmen!',
      last: 'Los geht\'s' },
  ],
};

function toursSeen() {
  try { return JSON.parse(localStorage.getItem(TOURS_SEEN_KEY)) || {}; } catch (e) { return {}; }
}
function markTourSeen(name) {
  const seen = toursSeen();
  seen[name] = Date.now();
  localStorage.setItem(TOURS_SEEN_KEY, JSON.stringify(seen));
}

let tourRunning = false;

// Gerade etwas anderes offen (Einrichtung, Dialog, Rezept)? Dann noch keine Tour.
function screenBusy() {
  return !!document.querySelector('.setup, .ed-modal-overlay, .celebrate, .tour, .app-update-dialog')
    || !$('#detail').hidden || !$('#editor').hidden;
}

// Tour einmalig zeigen, sobald der Bildschirm frei ist
function maybeTour(name) {
  if (toursSeen()[name] || tourRunning) return;
  let tries = 0;
  const check = () => {
    if (toursSeen()[name] || tourRunning) return;
    if (screenBusy() || !document.querySelector('#grid .card')) {
      if (++tries < 120) setTimeout(check, 1000);
      return;
    }
    startTour(name);
  };
  setTimeout(check, 600);
}

function tourTarget(step) {
  const t = typeof step.target === 'function' ? step.target() : (step.target ? document.querySelector(step.target) : null);
  if (!t || t.hidden) return null;
  const r = t.getBoundingClientRect();
  return r.width && r.height ? t : null;
}

function startTour(name) {
  const steps = (TOURS[name]?.() || []).filter(s => !s.wenn || s.wenn());
  if (!steps.length || tourRunning) return;
  tourRunning = true;
  if (name === 'start') window.scrollTo({ top: 0 });

  const box = document.createElement('div');
  box.className = 'tour';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-live', 'polite');
  // Abdunkeln per SVG-Maske: überall dunkel, nur das Loch über dem Element bleibt frei
  box.innerHTML = `<svg class="tour-shade" aria-hidden="true"><defs><mask id="tour-mask">
      <rect width="100%" height="100%" fill="#fff"/><rect class="tour-cut" rx="14" fill="#000"/></mask></defs>
      <rect width="100%" height="100%" mask="url(#tour-mask)"/></svg>
    <div class="tour-hole"></div><div class="tour-card"></div>`;
  document.body.appendChild(box);
  const hole = box.querySelector('.tour-hole');
  const cut = box.querySelector('.tour-cut');
  const setCut = (x, y, w, h) => { for (const [k, v] of Object.entries({ x, y, width: w, height: h })) cut.setAttribute(k, v); };
  const card = box.querySelector('.tour-card');
  let i = 0;

  const finish = () => {
    markTourSeen(name);
    tourRunning = false;
    window.removeEventListener('resize', place);
    box.classList.add('tour-out');
    setTimeout(() => box.remove(), 250);
  };

  function place() {
    const step = steps[i];
    const t = tourTarget(step);
    const pad = 6;
    if (t) {
      const r = t.getBoundingClientRect();
      Object.assign(hole.style, { top: r.top - pad + 'px', left: r.left - pad + 'px',
        width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
      hole.classList.remove('tour-hole-none');
      setCut(r.left - pad, r.top - pad, r.width + pad * 2, r.height + pad * 2);
      // Karte dorthin, wo mehr Platz ist
      const below = r.top + r.height / 2 < window.innerHeight / 2;
      card.classList.toggle('tour-card-below', below);
      card.classList.toggle('tour-card-above', !below);
      card.style.top = below ? Math.min(r.bottom + pad + 14, window.innerHeight - card.offsetHeight - 16) + 'px' : '';
      card.style.bottom = below ? '' : Math.min(window.innerHeight - r.top + pad + 14, window.innerHeight - card.offsetHeight - 16) + 'px';
    } else {
      // ohne Ziel: alles abgedunkelt, Karte in der Mitte
      Object.assign(hole.style, { top: '50%', left: '50%', width: '0px', height: '0px' });
      hole.classList.add('tour-hole-none');
      setCut(0, 0, 0, 0);
      card.classList.remove('tour-card-below', 'tour-card-above');
      card.style.top = '';
      card.style.bottom = '';
    }
  }

  function show() {
    const step = steps[i];
    const t = tourTarget(step);
    if (t) t.scrollIntoView({ block: 'nearest' });
    const last = i === steps.length - 1;
    card.innerHTML = `
      ${step.emoji ? `<div class="tour-emoji">${step.emoji}</div>` : ''}
      <div class="tour-title">${esc(step.title)}</div>
      <div class="tour-text">${esc(step.text)}</div>
      <div class="tour-foot">
        <span class="tour-dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</span>
        ${last ? `<span class="tour-next tour-next-last">${esc(step.last || 'Fertig')}</span>`
               : '<span class="tour-next">Tippen zum Fortfahren</span>'}
      </div>
      ${last ? '' : '<button type="button" class="tour-skip">Überspringen</button>'}`;
    card.querySelector('.tour-skip')?.addEventListener('click', e => { e.stopPropagation(); finish(); });
    card.classList.remove('tour-pop');
    void card.offsetWidth;
    card.classList.add('tour-pop');
    place();
  }

  box.addEventListener('click', () => {
    if (i >= steps.length - 1) return finish();
    i++;
    show();
  });
  window.addEventListener('resize', place);
  show();
}

// Aus den Einstellungen: Einführung nochmal ansehen
function replayTour(name) {
  const seen = toursSeen();
  delete seen[name];
  localStorage.setItem(TOURS_SEEN_KEY, JSON.stringify(seen));
  maybeTour(name);
}
