import test from 'node:test';
import assert from 'node:assert/strict';
import { askGemini, pickModel } from '../src/ai/gemini.js';
import { buildAnalysisPrompt } from '../src/ai/prompt.js';
import { runAnalysis } from '../src/services/analysis.js';

const gen = ['generateContent'];
const models = ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.9-flash-lite', 'gemini-3.8-pro'].map((m) => ({ name: `models/${m}`, supportedGenerationMethods: gen }));
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

test('the newest general Flash model is chosen', () => {
  assert.equal(pickModel(models), 'models/gemini-3.8-flash');
  assert.equal(pickModel([]), null);
});

test('the key travels in a header, never in the address', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, init]);
    return reply(200, url.includes('models?') ? { models } : { candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: 'שלום' }] } }] });
  };
  assert.deepEqual(await askGemini('q', 'test-key', { fetchImpl }), { text: 'שלום', model: 'gemini-3.8-flash' });
  for (const [url, init] of calls) {
    assert.doesNotMatch(url, /test-key/);
    assert.equal(init.headers['x-goog-api-key'], 'test-key');
  }
});

test('failures say what happened', async () => {
  const ask = (status, body = {}) => askGemini('q', 'k', { fetchImpl: async () => reply(status, body) });
  await assert.rejects(ask(429), { kind: 'quota' });
  await assert.rejects(ask(403), { kind: 'badKey' });
  await assert.rejects(ask(400, { error: { message: 'API key not valid' } }), { kind: 'badKey' });
  await assert.rejects(ask(500), { kind: 'other' });
  await assert.rejects(askGemini('q', 'k', { fetchImpl: async () => { throw new TypeError('x'); } }), { kind: 'offline' });
});

test('the prompt has the stock data, no broken values, and nothing about the portfolio', async () => {
  for (const t of ['ORVANT', 'PYRELA', 'CORVAK', 'GPXMKT']) {
    const text = buildAnalysisPrompt(await runAnalysis(t));
    assert.match(text, new RegExp(t));
    assert.doesNotMatch(text, /undefined|NaN|null/);
    assert.doesNotMatch(text, /בתיק|אחזק|כמות/);
  }
});
