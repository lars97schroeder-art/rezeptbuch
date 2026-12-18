'use strict';

// Cloudflare Worker: nimmt Rezeptfotos ODER einen Rezept-Link entgegen und
// gibt Titel/Zutaten/Zubereitung als JSON zurück.
//  - Links: meist kostenlos, Claude nur als Ersatz (siehe link.js)
//  - Fotos: Claude Haiku (ca. 0,1 Cent pro Rezept, siehe claude.js). Der
//    Anthropic-API-Key liegt als Secret (wrangler secret put ANTHROPIC_API_KEY)
//    und wird dem Browser nie sichtbar.

import { readRecipeFromLink, readRecipeFromText, LinkError } from './link.js';
import { askClaude, ClaudeError } from './claude.js';
import { handleWish } from './wishes.js';

// Zugang: Nur wer in den Speicher einer Bibliothek schreiben darf, darf die KI
// benutzen (Fotos kosten Geld). Neue Bibliotheken zählen automatisch, wenn ihr
// Speicher so heißt.
const LIBRARY_REPO = /^lars97schroeder-art\/schlemmer-daten-[\w.-]+$/;
const DEFAULT_REPOS = [
  'lars97schroeder-art/schlemmer-daten-lars-annika',
  'lars97schroeder-art/rezeptbuch', // Geräte vor dem Umzug
];

// Echte Prüfung auf Schreibrecht: einen losen Datenblock anlegen, der in keiner
// Datei auftaucht (lesen darf bei öffentlichen Speichern jeder; GitHub räumt
// solche losen Blöcke selbst wieder weg). Nur Schreibrechte des Tokens selbst
// zählen, darum diese Probe statt einer reinen Abfrage. Ein bestandener Test
// gilt eine Stunde, solange dieser Worker läuft: weniger Wartezeit beim Scannen.
const ACCESS_TTL_MS = 60 * 60 * 1000;
const accessOk = new Map(); // Hash von Token+Speicher → gültig bis

async function accessKey(token, repos) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token + '|' + repos.join(',')));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hasAccess(token, wanted) {
  if (typeof token !== 'string' || !/^[\w]{20,255}$/.test(token)) return false;
  const repos = typeof wanted === 'string' && LIBRARY_REPO.test(wanted) ? [wanted] : DEFAULT_REPOS;
  const key = await accessKey(token, repos);
  if ((accessOk.get(key) || 0) > Date.now()) return true;
  if (await probeAccess(token, repos)) {
    if (accessOk.size > 500) accessOk.clear();
    accessOk.set(key, Date.now() + ACCESS_TTL_MS);
    return true;
  }
  return false;
}

async function probeAccess(token, repos) {
  for (const repo of repos) {
    const res = await fetch(`https://api.github.com/repos/${repo}/git/blobs`, {
      method: 'POST',
      headers: {
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'rezeptbuch-scan',
      },
      body: JSON.stringify({ content: 'Zugangsprüfung', encoding: 'utf-8' }),
    });
    if (res.ok) return true;
  }
  return false;
}

const ALLOWED_ORIGINS = [
  'https://lars97schroeder-art.github.io',
  'http://localhost:8123',
];

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    servings: { type: 'string' },
    time: { type: 'string' },
    ingredients: { type: 'array', items: { type: 'string' } },
    steps: { type: 'array', items: { type: 'string' } },
    emoji: { type: 'string' },
  },
  required: ['title', 'ingredients', 'steps'],
  additionalProperties: false,
};

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers });
    }
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: 'Ungültiger Request-Body' }),
        { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } });
    }

    // "images" (mehrere Fotos, z.B. mehrseitiges Rezept) oder das ältere
    // einzelne "image" — beide werden unterstützt
    const { image, mediaType, images, url, text, token, repo } = body || {};
    if (!await hasAccess(token, repo)) {
      return new Response(JSON.stringify({ error: 'Kein Zugang: Bitte App updaten und Token in den Einstellungen prüfen' }),
        { status: 401, headers: { ...headers, 'Content-Type': 'application/json' } });
    }
    if (typeof body.action === 'string' && body.action.startsWith('wish')) {
      const [status, answer] = await handleWish(body, env);
      return new Response(JSON.stringify(answer),
        { status, headers: { ...headers, 'Content-Type': 'application/json' } });
    }

    const imageList = Array.isArray(images) && images.length
      ? images
      : (image ? [{ data: image, mediaType: mediaType || 'image/jpeg' }] : []);

    if (!imageList.length && !url && !text) {
      return new Response(JSON.stringify({ error: 'Kein Foto und kein Link übergeben' }),
        { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } });
    }

    if (!imageList.length) {
      const json = { ...headers, 'Content-Type': 'application/json' };
      try {
        const recipe = typeof text === 'string' && text.trim()
          ? await readRecipeFromText(text, env, SCHEMA)
          : await readRecipeFromLink(url, env, SCHEMA);
        return new Response(JSON.stringify(recipe), { headers: json });
      } catch (err) {
        if (!(err instanceof LinkError)) console.error(err);
        const message = err instanceof LinkError ? err.message : 'Rezept konnte nicht ausgelesen werden';
        return new Response(JSON.stringify({ error: message }), { status: 422, headers: json });
      }
    }

    const prompt = (imageList.length > 1
      ? `Das sind ${imageList.length} Fotos EINES zusammenhängenden Rezepts (z.B. mehrere Seiten ` +
        'oder Ausschnitte). Kombiniere den Inhalt aller Fotos zu einem Rezept und gib '
      : 'Lies dieses abfotografierte Rezept aus und gib ') +
      'Titel, Zutaten (eine pro Zeile, mit Menge falls angegeben), Zubereitungsschritte ' +
      '(ein Schritt pro Zeile), Portionen und Zubereitungszeit (falls erkennbar, sonst leer ' +
      'lassen) auf Deutsch zurück. Wähle außerdem ein passendes einzelnes Emoji für das Gericht.';
    const json = { ...headers, 'Content-Type': 'application/json' };
    try {
      const recipe = await askClaude(env, [
        ...imageList.map(img => ({
          type: 'image',
          source: { type: 'base64', media_type: img.mediaType || 'image/jpeg', data: img.data },
        })),
        { type: 'text', text: prompt },
      ], SCHEMA);
      return new Response(JSON.stringify(recipe), { headers: json });
    } catch (err) {
      if (!(err instanceof ClaudeError)) console.error(err);
      const message = err instanceof ClaudeError ? err.message : 'Rezept konnte nicht ausgelesen werden';
      return new Response(JSON.stringify({ error: message }), { status: 422, headers: json });
    }
  },
};
