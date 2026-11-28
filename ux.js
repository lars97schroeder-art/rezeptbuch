'use strict';

/* Kleine Helfer rund um die Bedienung: Suche mit Tippfehler-Nachsicht,
   Foto-Platzhalter, leere Rezepte ergänzen, aus dem Rezept einplanen.
   Nutzt zur Laufzeit die Funktionen und Daten aus app.js. */

/* ---------- Suche ---------- */

// Kleinschreibung ohne Umlaute und Akzente: "Käse" findet man auch als "kase"
const plainText = text => String(text).toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '');
const searchText = r => plainText([r.title, ...recipeCategories(r), ...(r.ingredients || [])].join(' '));

// Jedes Suchwort muss vorkommen ("pasta hack")
function matchesQuery(r, q) {
  const hay = searchText(r);
  return plainText(q).split(/\s+/).filter(Boolean).every(word => hay.includes(word));
}

// Anzahl der Änderungen zwischen zwei Wörtern (Buchstabendreher zählt als eine)
function editDistance(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

// Ähnlich geschrieben? Verglichen wird auch mit dem Wortanfang ("kartofel" → "Kartoffelsuppe")
function roughlyMatches(r, q) {
  const tokens = searchText(r).split(/[^a-z0-9]+/).filter(Boolean);
  const words = plainText(q).split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every(word => {
    if (word.length < 4) return tokens.some(t => t.includes(word));
    const allowed = word.length >= 8 ? 2 : 1;
    return tokens.some(t => t.includes(word) || [word.length - 1, word.length, word.length + 1]
      .some(n => t.length >= word.length - allowed && editDistance(word, t.slice(0, n)) <= allowed));
  });
}

/* ---------- Foto-Platzhalter ---------- */

// Solange ein Foto lädt (oder fehlt), steht das Rezept-Emoji an seiner Stelle
function emojiBackdrop(emoji) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="50" y="54" font-size="72" text-anchor="middle" dominant-baseline="middle">${esc(emoji)}</text></svg>`;
  return ` style="background-image:url('data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}')"`;
}

/* ---------- Foto aufnehmen oder hochladen ---------- */

// Zwei Knöpfe statt eines Auswahlfelds: "aufnehmen" öffnet gleich die Kamera
const photoButtonsHTML = (multiple = false) => `<div class="photo-buttons">
  <button type="button" class="photo-take">Foto aufnehmen</button>
  <button type="button" class="photo-pick">Foto hochladen</button>
  <input type="file" class="photo-camera" accept="image/*" capture="environment" hidden>
  <input type="file" class="photo-library" accept="image/*"${multiple ? ' multiple' : ''} hidden>
</div>`;

function wirePhotoButtons(container, onFiles) {
  const camera = container.querySelector('.photo-camera');
  const library = container.querySelector('.photo-library');
  if (!camera) return;
  container.querySelector('.photo-take').onclick = () => camera.click();
  container.querySelector('.photo-pick').onclick = () => library.click();
  for (const input of [camera, library]) {
    input.onchange = async () => {
      const files = [...input.files];
      input.value = '';
      if (files.length) await onFiles(files);
    };
  }
}

/* ---------- Rezept ohne Inhalt ---------- */

const hasRecipeContent = r => !!((r.ingredients || []).length || (r.steps || []).length || r.notes);

function emptyRecipeHTML(r) {
  if (hasRecipeContent(r) || !isEditModeEnabled()) return '';
  return `<div class="recipe-empty">
    <p>Hier fehlen noch die Zutaten und die Zubereitung.</p>
    <div class="recipe-empty-buttons">
      <button type="button" class="recipe-add-text">Zutaten ergänzen</button>
    </div>
    ${imagesOf(r).length ? '' : photoButtonsHTML()}
  </div>`;
}

function wireEmptyRecipe(el, id) {
  el.querySelector('.recipe-add-text')?.addEventListener('click', () => {
    openEditor(id);
    const field = $('#ed-ingredients');
    field?.scrollIntoView({ block: 'center' });
    field?.focus({ preventScroll: true });
  });
  const box = el.querySelector('.recipe-empty');
  if (!box) return;
  wirePhotoButtons(box, async files => {
    showToastWithoutTimeout('Foto wird hochgeladen …');
    try {
      await addPhotoToRecipe(id, files[0]);
      toast('Foto gespeichert ✓');
    } catch (err) {
      toast('Nicht gespeichert: ' + err.message);
    }
  });
}

/* ---------- Aus dem Rezept einplanen ---------- */

const PLAN_DAYS = [['mo', 'Montag'], ['di', 'Dienstag'], ['mi', 'Mittwoch'], ['do', 'Donnerstag'],
  ['fr', 'Freitag'], ['sa', 'Samstag'], ['so', 'Sonntag']];

function openPlanDialog(id) {
  const modal = document.createElement('div');
  modal.className = 'ed-modal-overlay';
  modal.innerHTML = `<div class="ed-modal plan-dialog">
    <h3>In den Wochenplan</h3>
    <div class="plan-weeks">
      <button type="button" data-week="0">Diese Woche</button>
      <button type="button" data-week="1">Nächste Woche</button>
    </div>
    <div class="plan-days"></div>
    <button type="button" class="plan-backlog">Nur ins Backlog (ohne Tag)</button>
    <div class="ed-modal-buttons"><button type="button" class="ed-modal-cancel">Abbrechen</button></div>
  </div>`;
  document.body.appendChild(modal);

  const show = offset => {
    const date = new Date();
    date.setDate(date.getDate() + 7 * offset);
    const key = weekKey(date);
    const plan = getWeekplanFor(key);
    const monday = mondayOf(date);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (const b of modal.querySelectorAll('.plan-weeks button')) b.classList.toggle('active', Number(b.dataset.week) === offset);
    modal.querySelector('.plan-days').innerHTML = PLAN_DAYS.map(([day, label], i) => {
      const when = new Date(monday);
      when.setDate(monday.getDate() + i);
      if (when < today) return ''; // vergangene Tage nicht anbieten
      const count = (plan[day] || []).length;
      return `<button type="button" data-day="${day}" data-label="${label}">
        <span>${label}${when.getTime() === today.getTime() ? ' (heute)' : ''}</span>
        <small>${when.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}${count ? ` · ${count} geplant` : ''}</small>
      </button>`;
    }).join('');
    for (const b of modal.querySelectorAll('.plan-days button')) {
      b.onclick = () => { modal.remove(); planRecipe(id, key, b.dataset.day, b.dataset.label); };
    }
  };
  for (const b of modal.querySelectorAll('.plan-weeks button')) b.onclick = () => show(Number(b.dataset.week));
  show(0);
  modal.querySelector('.plan-backlog').onclick = () => { modal.remove(); addToBacklog(id); };
  modal.querySelector('.ed-modal-cancel').onclick = () => modal.remove();
  modal.onclick = e => { if (e.target === modal) modal.remove(); };
}

// Erst den neuesten Stand holen: beim Speichern gewinnt sonst die ältere Datei
const freshPlan = sync => localStorage.getItem(OFFLINE_MODE_KEY) === 'true'
  ? Promise.resolve() : sync().catch(() => {});

async function planRecipe(id, week, day, label) {
  showToastWithoutTimeout('Wird eingeplant …');
  await freshPlan(syncWeekplanFromRemote);
  const change = edit => {
    const plan = getWeekplanFor(week);
    edit(plan);
    saveWeekplanFor(week, plan);
    weekplanUploadDebounced();
    flushWeekplanUpload()?.catch(() => {});
  };
  change(plan => {
    (plan[day] || (plan[day] = [])).push(id);
    plan.off = (plan.off || []).filter(d => d !== day);
  });
  toastUndo(`Für ${label} eingeplant`, () => change(plan => {
    const i = (plan[day] || []).lastIndexOf(id);
    if (i > -1) plan[day].splice(i, 1);
  }));
}

async function addToBacklog(id) {
  showToastWithoutTimeout('Wird gemerkt …');
  await freshPlan(syncBacklogFromRemote);
  const items = getBacklogItems();
  if (items.includes(id)) return toast('Steht schon im Backlog');
  const save = list => {
    saveBacklogDebounced(list);
    flushBacklogUpload()?.catch(() => {});
  };
  save([...items, id]);
  toastUndo('Ins Backlog gelegt', () => save(getBacklogItems().filter(x => x !== id)));
}
