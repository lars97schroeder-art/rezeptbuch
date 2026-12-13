// Aufruf von Claude Haiku (kostet etwas, ca. 0,1 Cent pro Rezept).
// Einmal neu versuchen, wenn Anthropic kurz überlastet ist; nach einer
// Minute aufgeben statt ewig zu laden. Rohe Fehlertexte bleiben im Log.

// Haiku ist das günstigste Modell und reicht zum Abschreiben von Rezepten.
// Es denkt vor der Antwort kurz nach ("effort: low"); dafür braucht
// max_tokens Reserve, sonst bricht die Antwort ab.
const MODEL = 'claude-haiku-5-5';
const MAX_TOKENS = 8000;
const API_URL = 'https://api.anthropic.com/v1/messages';
const TIMEOUT_MS = 60_000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 529]);

export class ClaudeError extends Error {}

const sleep = ms => new Promise(done => setTimeout(done, ms));

// content: Liste von Inhaltsblöcken (Bilder und/oder Text) für eine Nutzer-Nachricht
export async function askClaude(env, content, schema) {
  if (!env.ANTHROPIC_API_KEY) throw new ClaudeError('Die KI ist im Dienst noch nicht eingerichtet');
  const body = JSON.stringify({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  });

  for (let attempt = 1; attempt <= 2; attempt++) {
    let res;
    try {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'x-api-key': env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      console.error('Anthropic nicht erreichbar', attempt, err);
      if (attempt === 1) { await sleep(1500); continue; }
      throw new ClaudeError('Die KI antwortet gerade nicht. Bitte gleich nochmal versuchen');
    }

    if (RETRY_STATUS.has(res.status) && attempt === 1) {
      const wait = Math.min(5, Number(res.headers.get('retry-after')) || 2);
      await sleep(wait * 1000);
      continue;
    }
    if (!res.ok) {
      console.error('Anthropic-Fehler', res.status, await res.text());
      throw new ClaudeError(res.status === 429 || res.status === 529
        ? 'Die KI ist gerade überlastet. Bitte in einer Minute nochmal versuchen'
        : 'Die KI hat einen Fehler gemeldet. Bitte nochmal versuchen');
    }

    const result = await res.json();
    if (result.stop_reason === 'refusal') throw new ClaudeError('Anfrage wurde abgelehnt');
    if (result.stop_reason === 'max_tokens') throw new ClaudeError('Das Rezept war zu lang, um es vollständig auszulesen');
    const text = result.content.filter(b => b.type === 'text').pop()?.text;
    try { return JSON.parse(text); } catch { throw new ClaudeError('Rezept konnte nicht ausgelesen werden'); }
  }
}
