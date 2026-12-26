/**
 * Optional: Gemini with the visitor's own key. The key stays in this browser
 * and is sent only to Google, in a header so it never lands in a URL or log.
 */
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const KEY = 'gp:gemini-key';

export function getGeminiKey() {
  try { return globalThis.localStorage?.getItem(KEY) || null; } catch { return null; }
}
export function setGeminiKey(value) {
  const key = value?.trim();
  if (key) globalThis.localStorage.setItem(KEY, key);
  else globalThis.localStorage.removeItem(KEY);
}

const MESSAGES = {
  badKey: 'המפתח לא התקבל. בדקו שהועתק במלואו.',
  quota: 'נגמרה המכסה החינמית כרגע. אפשר לנסות שוב מאוחר יותר.',
  offline: 'אין חיבור ל-Google כרגע.',
  blocked: 'Gemini לא החזיר תשובה לשאלה הזאת.',
  other: 'Gemini החזיר שגיאה. אפשר לנסות שוב.',
};
export class GeminiError extends Error {
  constructor(kind) {
    super(MESSAGES[kind]);
    this.kind = kind;
  }
}

async function call(path, key, { fetchImpl = fetch, body, signal } = {}) {
  let res;
  try {
    res = await fetchImpl(`${BASE}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new GeminiError('offline');
  }
  if (res.ok) return res.json();
  if (res.status === 429) throw new GeminiError('quota');
  if ([400, 401, 403].includes(res.status)) {
    const text = await res.text().catch(() => '');
    throw new GeminiError(res.status !== 400 || /api.?key/i.test(text) ? 'badKey' : 'other');
  }
  throw new GeminiError('other');
}

/** Model names change often, so the newest general Flash model is looked up with the user's key. */
export function pickModel(models) {
  const flash = (models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => ({ name: m.name, version: /^models\/gemini-(\d+(?:\.\d+)?)-flash$/.exec(m.name)?.[1] }))
    .filter((m) => m.version)
    .sort((a, b) => Number(b.version) - Number(a.version));
  return flash[0]?.name ?? null;
}

export async function findModel(key, options) {
  const { models } = await call('models?pageSize=200', key, options);
  const model = pickModel(models);
  if (!model) throw new GeminiError('other');
  return model;
}

export async function askGemini(prompt, key, options = {}) {
  const model = await findModel(key, options);
  const data = await call(`${model}:generateContent`, key, {
    ...options,
    body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3 } },
  });
  const text = data.candidates?.[0]?.content?.parts?.filter((x) => !x.thought).map((x) => x.text ?? '').join('').trim();
  if (!text) throw new GeminiError('blocked');
  return { text, model: model.replace('models/', '') };
}
