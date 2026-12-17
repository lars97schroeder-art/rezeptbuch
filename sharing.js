'use strict';

/* Bibliotheken teilen: Codes, Beitreten (samt Einrichtung einer neuen),
   Entfernen vom Gerät und Rezepte in eine andere Bibliothek kopieren.
   Ein "Code" ist Speicher-Adresse + Token in einem Text.
   Nutzt zur Laufzeit die Funktionen aus app.js und editor.js. */

const CODE_PREFIX = 'SL1.';
// Nur Daten-Speicher dieses Kontos (so prüft auch der KI-Dienst)
const LIBRARY_REPO = /^lars97schroeder-art\/schlemmer-daten-[\w.-]+$/;

function encodeLibraryCode(repo, token) {
  return CODE_PREFIX + btoa(JSON.stringify([repo, token])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Liefert { repo, token } oder null. Ein blanker Token gilt für die erste Bibliothek
function decodeLibraryCode(text) {
  const raw = String(text).replace(/\s+/g, '');
  if (/^(github_pat_|ghp_)\w+$/.test(raw)) return { repo: DATA_REPO, token: raw };
  if (!raw.startsWith(CODE_PREFIX)) return null;
  try {
    const [repo, token] = JSON.parse(atob(raw.slice(CODE_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/')));
    return LIBRARY_REPO.test(repo) && /^\w{20,255}$/.test(token) ? { repo, token } : null;
  } catch (e) { return null; }
}

const libraryToken = lib => lib.id === 'main' ? localStorage.getItem(TOKEN_KEY) || '' : lib.token || '';

// Anfrage an eine Datei in einem beliebigen Speicher
function repoFile(repo, token, path, options = {}) {
  return fetch(`https://api.github.com/repos/${repo}/contents/${encodeURI(path)}${options.method ? '' : '?t=' + Date.now()}`, {
    cache: 'no-store',
    ...options,
    headers: { 'Authorization': 'token ' + token, 'Accept': 'application/vnd.github+json' },
  });
}

// { sha, json } oder null, wenn es die Datei noch nicht gibt
async function readRepoFile(repo, token, path) {
  const res = await repoFile(repo, token, path);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(ghErrorMessage(res.status, path));
  const file = await res.json();
  return { sha: file.sha, json: JSON.parse(utf8b64(file.content)) };
}

async function writeRepoFile(repo, token, path, base64, message, sha) {
  const res = await repoFile(repo, token, path, {
    method: 'PUT',
    body: JSON.stringify({ message: signMessage(message), content: base64, ...(sha ? { sha } : {}) }),
  });
  if (!res.ok) throw new Error(ghErrorMessage(res.status, path));
}

const writeRepoJSON = (repo, token, path, json, message, sha) =>
  writeRepoFile(repo, token, path, b64utf8(JSON.stringify(json, null, 2)), message, sha);

const emptyRecipeFile = name => ({ version: '5.5', updated: new Date().toISOString(), libraryName: name, recipes: [] });

// Frisch angelegter Speicher: die Dateien anlegen, die die App erwartet
async function setUpLibrary(repo, token, name) {
  const updated = new Date().toISOString();
  for (const [path, empty] of [['data/weekplan.json', { updated, weeks: {} }], ['data/backlog.json', { updated, items: [] }]]) {
    if (!await readRepoFile(repo, token, path)) await writeRepoJSON(repo, token, path, empty, 'Bibliothek eingerichtet');
  }
  // zuletzt: erst mit den Rezepten gilt die Bibliothek als eingerichtet
  await writeRepoJSON(repo, token, 'data/recipes.json', emptyRecipeFile(name), `Bibliothek ${name} eingerichtet`);
}

// Bibliothek auf diesem Gerät eintragen und als geöffnet merken
function rememberLibrary({ repo, token, name }) {
  if (repo === DATA_REPO) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(MAIN_MOVED_KEY, 'true');
    localStorage.setItem(ACTIVE_LIBRARY_KEY, 'main');
    return;
  }
  const more = libraries().filter(l => l.id !== 'main');
  let entry = more.find(l => l.repo === repo);
  if (entry) entry.token = token;
  else {
    entry = { id: 'l' + Date.now().toString(36), name, repo, token };
    more.push(entry);
  }
  localStorage.setItem(LIBRARIES_KEY, JSON.stringify(more));
  localStorage.setItem(ACTIVE_LIBRARY_KEY, entry.id);
}

const reloadApp = () => location.replace(location.pathname + '?bib=' + Date.now());

/* ---------- Beitreten ---------- */

// first: Vollbild ohne Abbrechen, solange das Gerät noch keine Bibliothek hat
function openJoinDialog(first = false) {
  if (document.querySelector('.join-dialog')) return;
  const box = document.createElement('div');
  box.className = `${first ? 'setup' : 'ed-modal-overlay'} join-dialog`;
  const iPhoneBrowser = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
  box.innerHTML = `<form class="${first ? 'setup-card' : 'ed-modal'}">
    <h3>${first ? 'Hast du einen Code?' : 'Bibliothek hinzufügen'}</h3>
    <p class="setting-hint join-text">${first && iPhoneBrowser
      ? 'Tipp: Leg die App zuerst auf den Home-Bildschirm (Teilen → „Zum Home-Bildschirm“) und gib den Code dort ein.'
      : 'Den Code bekommst du von jemandem aus der Bibliothek.'}</p>
    <div class="ed-cat-new join-code"><input name="code" placeholder="Code einfügen" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
    <div class="ed-cat-new join-name" hidden><input name="title" maxlength="32" placeholder="Name deiner Bibliothek" autocomplete="off"></div>
    <div class="ed-modal-buttons">${first ? '' : '<button type="button" class="ed-modal-cancel">Abbrechen</button>'}<button type="submit" class="ed-modal-ok">Beitreten</button></div>
    ${first ? '<p class="setup-help">Noch keinen Code? Frag Lars, dann bekommst du deine eigene Bibliothek.</p>' : ''}
  </form>`;
  document.body.appendChild(box);
  box.querySelector('.ed-modal-cancel')?.addEventListener('click', () => { localStorage.removeItem(INVITE_KEY); box.remove(); });
  if (pendingInvite()) box.querySelector('input[name=code]').value = pendingInvite();

  const form = box.querySelector('form');
  const ok = box.querySelector('.ed-modal-ok');
  let pending = null; // geprüfter Code, dessen Bibliothek noch einen Namen braucht

  form.onsubmit = async e => {
    e.preventDefault();
    ok.disabled = true;
    try {
      if (!pending) {
        const code = decodeLibraryCode(form.elements.code.value);
        if (!code) throw new Error('Das ist kein gültiger Code. Bitte ganz kopieren');
        toast('Prüfe Code …');
        if (!await tokenCanWrite(code.repo, code.token)) {
          throw new Error(lastWriteStatus === 409 ? 'Dieser Speicher ist noch ganz leer (README fehlt)'
            : `Der Code funktioniert nicht (${lastWriteStatus})`);
        }
        const file = await readRepoFile(code.repo, code.token, 'data/recipes.json');
        if (!file) {
          // Neue Bibliothek: erst benennen
          pending = code;
          box.querySelector('h3').textContent = 'Deine neue Bibliothek';
          box.querySelector('.join-text').textContent = 'Sie ist noch leer. Wie soll sie heißen?';
          box.querySelector('.join-code').hidden = true;
          box.querySelector('.join-name').hidden = false;
          ok.textContent = 'Einrichten';
          $('#toast').hidden = true;
          return;
        }
        rememberLibrary({ ...code, name: file.json.libraryName || 'Bibliothek' });
        localStorage.removeItem(INVITE_KEY);
      } else {
        const name = form.elements.title.value.trim().replace(/\s+/g, ' ');
        if (!name) throw new Error('Bitte einen Namen eingeben');
        toast('Richte ein …');
        await setUpLibrary(pending.repo, pending.token, name);
        rememberLibrary({ ...pending, name });
        localStorage.removeItem(INVITE_KEY);
        // nach dem Neuladen Klassiker anbieten (nicht für die erste Bibliothek)
        const chosen = localStorage.getItem(ACTIVE_LIBRARY_KEY);
        if (chosen !== 'main') localStorage.setItem(libKey(CLASSICS_OFFER, { id: chosen }), 'true');
      }
      reloadApp();
    } catch (err) {
      toast(err instanceof TypeError ? 'Keine Verbindung. Bitte Internet prüfen' : err.message);
    } finally {
      ok.disabled = false;
    }
  };
}

/* ---------- Einladungslink: der Code steckt schon im Link ---------- */

const INVITE_KEY = 'rezeptbuch-invite-code';

// Link wie https://…/#code=SL1.… – der Teil nach # geht nie an den Server
function inviteLink(code) {
  return location.origin + location.pathname.replace(/index\.html$/, '') + '#code=' + code;
}

// Code aus dem Link merken. Im Browser bleibt er in der Adresse stehen, damit
// "Zum Home-Bildschirm" ihn mitnimmt; in der App wird er aus der Adresse entfernt.
function readInviteFromLink() {
  const m = location.hash.match(/(?:^#|&)code=([^&]+)/);
  if (m) {
    const text = decodeURIComponent(m[1]);
    if (decodeLibraryCode(text)) localStorage.setItem(INVITE_KEY, text);
    if (typeof isInstalledApp === 'function' && isInstalledApp()) history.replaceState(history.state, '', location.pathname + location.search);
  }
  return localStorage.getItem(INVITE_KEY);
}
const pendingInvite = () => localStorage.getItem(INVITE_KEY);

// iPhone: Die Home-Bildschirm-App startet mit eigenem Speicher. Damit sie den Code
// trotzdem kennt, zeigt ihr Start-Link (im Manifest) auf den Einladungslink.
function carryInviteIntoHomeScreenApp() {
  const code = pendingInvite();
  const link = document.querySelector('link[rel=manifest]');
  if (!code || !link || (typeof isInstalledApp === 'function' && isInstalledApp())) return;
  const abs = path => new URL(path, location.href).href;
  fetch(link.href).then(r => r.json()).then(m => {
    m.start_url = inviteLink(code);
    m.scope = abs(m.scope || './');
    m.icons = (m.icons || []).map(i => ({ ...i, src: abs(i.src) }));
    link.href = URL.createObjectURL(new Blob([JSON.stringify(m)], { type: 'application/manifest+json' }));
  }).catch(() => {});
}

// Mit dem Code aus dem Link beitreten, ohne nach dem Code zu fragen.
// true = erledigt (App lädt neu); false = doch fragen (leere Bibliothek, Code kaputt, offline)
async function joinWithInvite() {
  const code = decodeLibraryCode(pendingInvite() || '');
  if (!code) { localStorage.removeItem(INVITE_KEY); return false; }
  const known = libraries().find(l => l.repo === code.repo);
  if (known) { localStorage.removeItem(INVITE_KEY); return false; }
  toast('Du wirst eingeladen …');
  try {
    if (!await tokenCanWrite(code.repo, code.token)) throw new Error('Code ungültig');
    const file = await readRepoFile(code.repo, code.token, 'data/recipes.json');
    if (!file) return false; // leere Bibliothek: erst benennen, das geht im Dialog
    rememberLibrary({ ...code, name: file.json.libraryName || 'Bibliothek' });
    localStorage.removeItem(INVITE_KEY);
    reloadApp();
    return true;
  } catch (err) {
    toast(err instanceof TypeError ? 'Keine Verbindung. Bitte Internet prüfen' : 'Der Einladungslink funktioniert nicht mehr. Bitte den Code eingeben');
    return false;
  }
}

/* ---------- Teilen ---------- */

function showCodeDialog(title, code, introHTML) {
  const modal = document.createElement('div');
  modal.className = 'token-share-modal';
  modal.innerHTML = `
    <div class="token-share-content">
      <button class="token-share-close" aria-label="Schließen">✕</button>
      <h3>${esc(title)}</h3>
      ${introHTML}
      ${navigator.share ? '<button class="token-share-copy token-share-invite">💌 Einladungslink verschicken</button>' : ''}
      <button class="token-share-copy token-share-invite-clip">Einladungslink kopieren</button>
      <p class="token-share-hint">Wer den Link öffnet, gibt nur noch den Namen ein und ist direkt drin.</p>
      <details class="token-share-more"><summary>Nur den Code anzeigen</summary>
        <input type="text" readonly value="${esc(code)}" class="token-share-input">
        <button class="token-share-copy token-share-clip">Code kopieren</button>
        <p class="token-share-hint">Für alle, die die App schon haben: Einstellungen → Bibliotheken → Code eingeben.</p>
      </details>
    </div>`;
  document.body.appendChild(modal);
  modal.querySelector('.token-share-close').onclick = () => modal.remove();
  const link = inviteLink(code);
  modal.querySelector('.token-share-invite')?.addEventListener('click', () =>
    navigator.share({ text: `Komm in unsere Schlemmerliste ${libraryName() ? '„' + libraryName() + '“ ' : ''}🍝`, url: link }).catch(() => {}));
  modal.querySelector('.token-share-invite-clip').onclick = async () => {
    try { await navigator.clipboard.writeText(link); toast('Link kopiert ✓'); }
    catch (e) { toast('Kopieren ging nicht'); }
  };
  modal.querySelector('.token-share-clip').onclick = async () => {
    try { await navigator.clipboard.writeText(code); }
    catch (e) { modal.querySelector('.token-share-input').select(); document.execCommand('copy'); }
    toast('Code kopiert ✓');
  };
  modal.onclick = e => { if (e.target === modal) modal.remove(); };
}

function openShareDialog() {
  const token = ghToken();
  if (!token) return toast('Kein Zugang vorhanden');
  if (activeLibrary().id === 'main' && !mainMoved()) return toast('Bitte erst den Umzug abschließen');
  showCodeDialog('Zugang teilen', encodeLibraryCode(activeLibrary().repo, token), `
    <p>Wer diesen Code hat, darf in <strong>${esc(libraryName())}</strong>:</p>
    <ul class="token-share-rights">
      <li>Rezepte und Fotos hinzufügen, ändern und löschen</li>
      <li>Kategorien, Wochenplan und Backlog bearbeiten</li>
      <li>die Bibliothek umbenennen</li>
      <li>die KI-Erkennung nutzen</li>
      <li>den Code weitergeben</li>
    </ul>
    <p>Gib ihn nur Personen, denen du vertraust. Er lässt sich nicht für Einzelne zurücknehmen.</p>`);
}

// Verwalter: Code für einen frisch bei GitHub angelegten Speicher erzeugen
function openNewLibraryDialog() {
  const box = document.createElement('div');
  box.className = 'ed-modal-overlay';
  box.innerHTML = `<form class="ed-modal">
    <h3>Neue Bibliothek</h3>
    <p class="setting-hint">Vorher bei GitHub anlegen: Speicher „schlemmer-daten-…“ mit README und ein Token nur dafür (Contents: Read and write).</p>
    <div class="ed-cat-new"><input name="repo" placeholder="schlemmer-daten-tom" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
    <div class="ed-cat-new"><input name="token" type="password" placeholder="github_pat_…" autocomplete="off"></div>
    <div class="ed-modal-buttons"><button type="button" class="ed-modal-cancel">Abbrechen</button><button type="submit" class="ed-modal-ok">Code erzeugen</button></div>
  </form>`;
  document.body.appendChild(box);
  box.querySelector('.ed-modal-cancel').onclick = () => box.remove();
  const ok = box.querySelector('.ed-modal-ok');
  box.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const short = e.target.elements.repo.value.trim().replace(/^.*\//, '');
    const repo = `${DATA_REPO.split('/')[0]}/${short}`;
    const token = e.target.elements.token.value.trim();
    if (!LIBRARY_REPO.test(repo)) return toast('Der Speicher muss mit „schlemmer-daten-“ beginnen');
    ok.disabled = true;
    try {
      if (!await tokenCanWrite(repo, token)) return toast(`Der Token darf dort nicht schreiben (${lastWriteStatus})`);
      if (await tokenCanWrite(APP_REPO, token)) return toast('Dieser Token darf auch die App ändern. Bitte einen engeren nehmen');
      box.remove();
      showCodeDialog('Code für die neue Bibliothek', encodeLibraryCode(repo, token),
        `<p>Schick diesen Code an die Person, der <strong>${esc(short)}</strong> gehören soll. Beim ersten Beitritt gibt sie ihr einen Namen.</p>`);
    } catch (err) {
      toast('Keine Verbindung. Bitte Internet prüfen');
    } finally {
      ok.disabled = false;
    }
  };
}

/* ---------- Vom Gerät entfernen ---------- */

// Nimmt die Bibliothek nur von diesem Gerät; für alle anderen bleibt sie
function removeLibrary(id) {
  const lib = libraries().find(l => l.id === id);
  if (!lib || !confirm(`„${libraryName(lib)}“ von diesem Gerät entfernen?\n\nDie Rezepte bleiben erhalten. Zum Zurückholen brauchst du den Code.`)) return;
  const wasActive = id === activeLibrary().id;
  const before = { token: localStorage.getItem(TOKEN_KEY), more: localStorage.getItem(LIBRARIES_KEY) };
  if (id === 'main') localStorage.removeItem(TOKEN_KEY);
  else localStorage.setItem(LIBRARIES_KEY, JSON.stringify(libraries().filter(l => l.id !== 'main' && l.id !== id)));
  // War sie geöffnet, lädt die App neu, sobald "Rückgängig" abgelaufen ist
  const later = wasActive ? setTimeout(reloadApp, 6500) : null;
  if (history.state?.page === 'settings-bibliotheken') openSettings('bibliotheken');
  toastUndo('Bibliothek entfernt', () => {
    clearTimeout(later);
    for (const [key, value] of [[TOKEN_KEY, before.token], [LIBRARIES_KEY, before.more]]) {
      if (value !== null) localStorage.setItem(key, value);
    }
    if (history.state?.page === 'settings-bibliotheken') openSettings('bibliotheken');
    toast('Wiederhergestellt ✓');
  });
}

/* ---------- Rezepte in eine andere Bibliothek kopieren ---------- */

// Fragt nach dem Ziel; ruft done() nach erfolgreichem Kopieren auf
function openCopyDialog(recipes, done) {
  const targets = libraries().filter(l => l.id !== activeLibrary().id && libraryToken(l));
  if (!targets.length) return toast('Es gibt keine andere Bibliothek auf diesem Gerät');
  const modal = document.createElement('div');
  modal.className = 'ed-modal-overlay';
  modal.innerHTML = `<div class="ed-modal"><h3>${recipes.length === 1 ? '1 Rezept' : recipes.length + ' Rezepte'} kopieren nach</h3>
    <div class="library-list">${targets.map(l => `<button type="button" data-id="${esc(l.id)}">${esc(libraryName(l))}</button>`).join('')}</div>
    <div class="ed-modal-buttons"><button type="button" class="ed-modal-cancel">Abbrechen</button></div></div>`;
  document.body.appendChild(modal);
  modal.querySelector('.ed-modal-cancel').onclick = () => modal.remove();
  for (const b of modal.querySelectorAll('.library-list button')) {
    b.onclick = async () => {
      modal.remove();
      const target = targets.find(l => l.id === b.dataset.id);
      try {
        const { lost } = await copyRecipes(recipes, target);
        toast(lost ? `Kopiert, aber ${lost} Fotos fehlen` : `Nach „${libraryName(target)}“ kopiert ✓`);
        done?.();
      } catch (err) {
        toast('Nicht kopiert: ' + err.message);
      }
    };
  }
}

let copying = false;
// source: Bibliothek, aus der die Fotos kommen. Liefert { lost, ids }
async function copyRecipes(recipes, target, source = activeLibrary()) {
  if (copying) throw new Error('Es wird gerade schon kopiert');
  copying = true;
  try {
    const repo = target.repo;
    const token = libraryToken(target);
    const first = await readRepoFile(repo, token, 'data/recipes.json');
    const taken = new Set((first?.json.recipes || []).map(r => r.id));
    const newIds = new Map();
    for (const r of recipes) {
      let id = r.id, n = 2;
      while (taken.has(id)) id = `${r.id}-${n++}`;
      taken.add(id);
      newIds.set(r.id, id);
    }

    const stamp = Math.floor(Date.now() / 1000);
    const copies = [];
    let lost = 0;
    for (const [index, r] of recipes.entries()) {
      showToastWithoutTimeout(`Kopiere ${index + 1} von ${recipes.length} …`);
      const id = newIds.get(r.id);
      const images = [];
      for (const [i, path] of imagesOf(r).entries()) {
        try {
          const res = await fetch(assetURL(path, source));
          if (!res.ok) throw new Error(res.status);
          const base64 = await blobToBase64(await res.blob());
          const to = `data/images/${id}-${stamp}-${i}.jpg`;
          await writeRepoFile(repo, token, to, base64, `Foto: ${r.title} (kopiert)`);
          images.push(to);
        } catch (e) { lost++; }
      }
      const now = new Date().toISOString();
      const { classic, ...original } = r;
      const copy = { ...original, id, images, image: images[0] || '', created: now, updated: now, createdBy: userName(), updatedBy: userName() };
      // Verknüpfungen nur zu Rezepten, die mitkommen
      const related = (r.related || []).map(x => newIds.get(x)).filter(Boolean);
      if (related.length) copy.related = related; else delete copy.related;
      copies.push(copy);
    }

    // frisch lesen: das Hochladen der Fotos kann gedauert haben
    const file = await readRepoFile(repo, token, 'data/recipes.json');
    const json = file?.json || emptyRecipeFile(libraryName(target));
    json.recipes.push(...copies);
    json.updated = new Date().toISOString();
    await writeRepoJSON(repo, token, 'data/recipes.json', json,
      `${copies.length === 1 ? copies[0].title : copies.length + ' Rezepte'} kopiert (vom Handy)`, file?.sha);
    return { lost, ids: copies.map(c => c.id) };
  } finally {
    copying = false;
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/* ---------- Klassiker für neue Bibliotheken ---------- */

// Ausgewählt wird in der ersten Bibliothek: Häkchen "Klassiker" im Rezept.
// Diese drei gelten, solange dort nichts anderes eingestellt ist
const CLASSIC_DEFAULTS = ['spaghetti-carbonara', 'bolognese', 'schnitzel'];
const CLASSICS_SOURCE = { id: 'classics', repo: DATA_REPO };
const CLASSICS_OFFER = 'rezeptbuch-offer-classics';
const isClassic = r => r.classic ?? CLASSIC_DEFAULTS.includes(r.id);

// Immer der aktuelle Stand aus der ersten Bibliothek (öffentlich lesbar)
async function loadClassics() {
  const res = await fetch(`${assetURL('data/recipes.json', CLASSICS_SOURCE)}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Die Klassiker sind gerade nicht abrufbar');
  return (await res.json()).recipes.filter(isClassic);
}

// Beim Start: frisch eingerichtete Bibliotheken bekommen einmal das Angebot
function offerClassics() {
  if (localStorage.getItem(libKey(CLASSICS_OFFER)) === 'true' && ghToken()) openClassicsDialog();
}

async function openClassicsDialog() {
  if (document.querySelector('.classics-dialog')) return;
  const modal = document.createElement('div');
  modal.className = 'ed-modal-overlay classics-dialog';
  modal.innerHTML = `<div class="ed-modal">
    <h3>Ein paar Klassiker?</h3>
    <p class="setting-hint">Magst du diese Rezepte gleich in deiner Bibliothek haben? Du kannst sie später ändern oder löschen.</p>
    <div class="classics-list"><p class="setting-hint">Lade …</p></div>
    <div class="ed-modal-buttons"><button type="button" class="ed-modal-cancel">Nein danke</button><button type="button" class="ed-modal-ok" disabled>Übernehmen</button></div>
  </div>`;
  document.body.appendChild(modal);
  const answered = () => {
    localStorage.removeItem(libKey(CLASSICS_OFFER));
    modal.remove();
  };
  modal.querySelector('.ed-modal-cancel').onclick = answered;
  const list = modal.querySelector('.classics-list');
  const ok = modal.querySelector('.ed-modal-ok');
  let classics;
  try { classics = await loadClassics(); }
  catch (e) {
    // Angebot bleibt gemerkt und kommt beim nächsten Start wieder
    list.innerHTML = '<p class="setting-hint">Gerade nicht abrufbar. Versuch es später unter Einstellungen → Rezepte.</p>';
    modal.querySelector('.ed-modal-cancel').onclick = () => modal.remove();
    modal.querySelector('.ed-modal-cancel').textContent = 'Schließen';
    return;
  }
  const have = new Set(data.recipes.map(r => r.title.trim().toLowerCase()));
  list.innerHTML = classics.map((r, i) => {
    const known = have.has(r.title.trim().toLowerCase());
    const photo = imagesOf(r)[0];
    return `<label class="lib-row">
      <input type="checkbox" data-i="${i}" ${known ? '' : 'checked'}>
      ${photo ? `<img src="${esc(assetURL(photo, CLASSICS_SOURCE))}" alt="">` : `<span class="lib-thumb">${emojiFor(r)}</span>`}
      <span class="lib-text">${esc(r.title)}<small>${known ? 'hast du schon' : MODES[recipeMode(r)].label}</small></span>
    </label>`;
  }).join('') || '<p class="setting-hint">Noch keine Klassiker ausgewählt.</p>';
  const chosen = () => [...list.querySelectorAll('input:checked')].map(c => classics[Number(c.dataset.i)]);
  const update = () => { ok.disabled = !chosen().length; };
  list.onchange = update;
  update();
  ok.onclick = async () => {
    const picked = chosen();
    answered();
    try {
      const { ids } = await copyRecipes(picked, activeLibrary(), CLASSICS_SOURCE);
      await checkAndUpdateIfNeeded({ quiet: true });
      toastUndo(ids.length === 1 ? '1 Klassiker übernommen' : `${ids.length} Klassiker übernommen`, async () => {
        const added = new Set(ids);
        if (await libCommit('Klassiker wieder entfernt (vom Handy)', remote => {
          remote.recipes = remote.recipes.filter(r => !added.has(r.id));
        })) toast('Wieder entfernt ✓');
      }, { ms: 8000 });
    } catch (err) {
      toast('Nicht übernommen: ' + err.message);
    }
  };
}
