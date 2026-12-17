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

/* ---------- App auf den Startbildschirm: Anleitung je Handy ---------- */

const INSTALL_SKIP_KEY = 'rezeptbuch-install-skipped';
let installPrompt = null; // Android/Chrome: echter "Installieren"-Dialog, falls der Browser ihn anbietet
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

const isInstalledApp = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

function phoneKind() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS/.test(ua) ? 'ios-other' : 'ios-safari';
  if (/Android/.test(ua)) return /SamsungBrowser/.test(ua) ? 'android-samsung' : 'android';
  return 'desktop';
}

const SHARE_ICON = '<svg class="install-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
const PLUS_ICON = '<svg class="install-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
const DOTS_ICON = '<b class="install-key">⋮</b>';

const INSTALL_STEPS = {
  'ios-safari': [
    `Tippe unten in Safari auf <b>Teilen</b> ${SHARE_ICON}`,
    `Scroll etwas runter und tippe auf <b>„Zum Home-Bildschirm“</b> ${PLUS_ICON}`,
    'Tippe oben rechts auf <b>„Hinzufügen“</b>',
    'Öffne die Schlemmerliste ab jetzt über das neue Symbol auf deinem Home-Bildschirm',
  ],
  'ios-other': [
    `Tippe oben in der Adressleiste auf <b>Teilen</b> ${SHARE_ICON}`,
    `Tippe auf <b>„Zum Home-Bildschirm“</b> ${PLUS_ICON}. Fehlt der Punkt, öffne den Link in Safari.`,
    'Tippe auf <b>„Hinzufügen“</b>',
    'Öffne die Schlemmerliste ab jetzt über das neue Symbol auf deinem Home-Bildschirm',
  ],
  'android': [
    `Tippe oben rechts im Browser auf das Menü ${DOTS_ICON}`,
    'Tippe auf <b>„App installieren“</b> oder <b>„Zum Startbildschirm hinzufügen“</b>',
    'Bestätige mit <b>„Installieren“</b> bzw. <b>„Hinzufügen“</b>',
    'Öffne die Schlemmerliste ab jetzt über das neue Symbol auf deinem Startbildschirm',
  ],
  'android-samsung': [
    'Tippe unten rechts auf das Menü <b class="install-key">≡</b>',
    'Tippe auf <b>„Seite hinzufügen zu“</b> und dann <b>„Startbildschirm“</b>',
    'Bestätige mit <b>„Hinzufügen“</b>',
    'Öffne die Schlemmerliste ab jetzt über das neue Symbol auf deinem Startbildschirm',
  ],
};

// Beim allerersten Start im Browser: erst installieren, dann Name usw.
// (Auf dem iPhone hat die Home-Bildschirm-App einen eigenen Speicher – was man vorher im Browser eingibt, ist dort weg.)
function needsInstallGuide() {
  return !isInstalledApp() && phoneKind() !== 'desktop' && localStorage.getItem(INSTALL_SKIP_KEY) !== 'true';
}

function openInstallGuide({ first = false, onDone } = {}) {
  const kind = phoneKind();
  const steps = INSTALL_STEPS[kind] || INSTALL_STEPS['ios-safari'];
  const box = document.createElement('div');
  box.className = first ? 'setup install-guide' : 'ed-modal-overlay install-guide';
  box.innerHTML = `<div class="${first ? 'setup-card' : 'ed-modal'}">
    ${first ? '<div class="install-hero">👨🏻‍🍳👩🏼‍🍳</div>' : ''}
    <h3>${first ? 'Willkommen!' : 'App auf den Startbildschirm'}</h3>
    <p class="setup-intro">${first ? 'Hol dir die Schlemmerliste als App auf dein Handy. Dann ist sie immer mit einem Tipp da – wie jede andere App.' : 'So hast du die Schlemmerliste immer mit einem Tipp griffbereit.'}</p>
    ${installPrompt ? '<button type="button" class="install-now">📲 Jetzt installieren</button><p class="install-or">oder von Hand:</p>' : ''}
    <ol class="install-steps">${steps.map(s => `<li>${s}</li>`).join('')}</ol>
    ${kind.startsWith('ios') && first ? '<p class="setup-help">Wichtig: Gib deinen Namen erst in der App auf dem Home-Bildschirm ein. Was du hier im Browser eingibst, kennt die App dort nicht.</p>' : ''}
    ${kind.startsWith('ios') && first && pendingInvite() ? '<button type="button" class="install-copy-code">Einladungscode kopieren</button><p class="install-or">Nur falls die App danach fragt: einfach einfügen.</p>' : ''}
    <div class="ed-modal-buttons install-buttons">
      <button type="button" class="ed-modal-cancel install-later">${first ? 'Erstmal im Browser weiter' : 'Schließen'}</button>
    </div>
  </div>`;
  document.body.appendChild(box);
  const close = () => { box.remove(); onDone?.(); };
  box.querySelector('.install-later').onclick = () => {
    if (first) localStorage.setItem(INSTALL_SKIP_KEY, 'true');
    close();
  };
  if (!first) box.addEventListener('click', e => { if (e.target === box) close(); });
  box.querySelector('.install-copy-code')?.addEventListener('click', async e => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(pendingInvite()); toast('Code kopiert ✓'); }
    catch (err) { toast('Kopieren ging nicht'); }
  });
  box.querySelector('.install-now')?.addEventListener('click', async () => {
    const prompt = installPrompt;
    installPrompt = null;
    prompt.prompt();
    const { outcome } = await prompt.userChoice.catch(() => ({}));
    if (outcome === 'accepted') {
      box.querySelector('.setup-intro').textContent = 'Super! Öffne die Schlemmerliste jetzt über das neue Symbol auf deinem Startbildschirm.';
      box.querySelector('.install-now')?.remove();
    }
  });
}
