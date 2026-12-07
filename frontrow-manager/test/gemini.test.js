import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiConfig, classifyFailure, extractHtml, draftWithGemini, DEFAULT_MODEL, levelModels, testGeminiKey, errorReason } from '../lib/gemini.js';

const PAGE = '<!doctype html><html><body><h1>Hi</h1></body></html>';
const reply = (text, status = 200) => async () => new Response(
  status === 200 ? JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) : text, { status });

test('no key, or the switch, means paused', () => {
  assert.deepEqual(geminiConfig({}), { key: '', model: DEFAULT_MODEL, level: 'standard', available: false, reason: 'no_key' });
  assert.equal(geminiConfig({ GEMINI_API_KEY: 'k', GEMINI_PAUSED: 'true' }).reason, 'switched_off');
  assert.equal(geminiConfig({ GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-x' }).model, 'gemini-x');
  assert.equal(geminiConfig({ GEMINI_API_KEY: 'k' }).available, true);
});

test('a rejected key, a missing model, billing and quota each read as what they are', () => {
  assert.equal(classifyFailure(401, '{"error":{"code":401,"message":"API key not valid. Please pass a valid API key.","status":"UNAUTHENTICATED","details":[{"reason":"ACCESS_TOKEN_TYPE_UNSUPPORTED"}]}}'), 'key');
  assert.equal(classifyFailure(400, 'API key not valid'), 'key');
  assert.equal(classifyFailure(403, '{"error":{"details":[{"reason":"API_KEY_SERVICE_BLOCKED"}]}}'), 'key');
  assert.equal(classifyFailure(404, '{"error":{"message":"models/gemini-x is not found"}}'), 'model');
  assert.equal(classifyFailure(429, ''), 'paused');
  assert.equal(classifyFailure(403, '{"error":{"status":"PERMISSION_DENIED"}}'), 'paused');
  assert.equal(classifyFailure(400, 'BILLING_DISABLED'), 'paused');
  assert.equal(classifyFailure(500, 'internal'), 'error');
  assert.equal(classifyFailure(400, 'Invalid JSON payload'), 'error');
});

test('extracts the document from fences and chatter', () => {
  assert.equal(extractHtml('Sure!\n```html\n' + PAGE + '\n```\nEnjoy'), PAGE);
  assert.equal(extractHtml('Here you go: ' + PAGE + ' hope it helps'), PAGE);
});

test('paused without calling Google when there is no key', async () => {
  let called = false;
  const r = await draftWithGemini('p', { env: {}, fetchImpl: async () => { called = true; } });
  assert.equal(r.ok, false); assert.equal(r.paused, true); assert.equal(called, false);
});

test('sends the key in a header, never the URL, and returns the page', async () => {
  let seen;
  const r = await draftWithGemini('prompt', {
    env: { GEMINI_API_KEY: 'secret-key' },
    fetchImpl: async (url, init) => { seen = { url, init }; return reply('```html\n' + PAGE + '\n```')(); }
  });
  assert.equal(r.ok, true); assert.equal(r.html, PAGE);
  assert.doesNotMatch(seen.url, /secret-key/);
  assert.equal(seen.init.headers['x-goog-api-key'], 'secret-key');
  assert.equal(JSON.parse(seen.init.body).contents[0].parts[0].text, 'prompt');
});

test('quota exhaustion comes back as paused; a reply with no page as an error', async () => {
  const env = { GEMINI_API_KEY: 'k' };
  assert.equal((await draftWithGemini('p', { env, fetchImpl: reply('RESOURCE_EXHAUSTED', 429) })).paused, true);
  const r = await draftWithGemini('p', { env, fetchImpl: reply('I cannot help with that.') });
  assert.equal(r.ok, false); assert.equal(r.paused, false);
});

test('a hung request times out with a useful message', async () => {
  const r = await draftWithGemini('p', {
    env: { GEMINI_API_KEY: 'k' }, timeoutMs: 20,
    fetchImpl: (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
  });
  assert.equal(r.ok, false); assert.match(r.message, /too long/);
});

test('three levels, each with its own model; settings override them', () => {
  assert.deepEqual(levelModels({}).map((l) => l.id), ['free', 'standard', 'premium']);
  assert.equal(geminiConfig({ GEMINI_API_KEY: 'k' }, 'premium').model, levelModels({}).find((l) => l.id === 'premium').model);
  assert.equal(geminiConfig({ GEMINI_API_KEY: 'k', GEMINI_MODEL_FREE: 'gemini-lite-x' }, 'free').model, 'gemini-lite-x');
  assert.equal(geminiConfig({ GEMINI_API_KEY: 'k' }, 'nope').level, 'standard');
  assert.equal(geminiConfig({ GEMINI_API_KEY: ' "k-123" ' }).key, 'k-123', 'spaces and pasted quotes are dropped');
});

test('a draft uses the chosen level\'s model; a rejected key says so plainly', async () => {
  let url;
  await draftWithGemini('p', { env: { GEMINI_API_KEY: 'k', GEMINI_MODEL_PREMIUM: 'gemini-big' }, level: 'premium', fetchImpl: async (u) => { url = u; return reply(PAGE)(); } });
  assert.match(url, /models\/gemini-big:generateContent$/);
  const body = JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED', details: [{ reason: 'ACCESS_TOKEN_TYPE_UNSUPPORTED' }] } });
  const r = await draftWithGemini('p', { env: { GEMINI_API_KEY: 'k' }, fetchImpl: async () => new Response(body, { status: 401 }) });
  assert.equal(r.ok, false); assert.equal(r.paused, false); assert.equal(r.keyProblem, true);
  assert.match(r.message, /Google rejected the Gemini key \(401 ACCESS_TOKEN_TYPE_UNSUPPORTED\)/);
  assert.equal(errorReason(body), 'ACCESS_TOKEN_TYPE_UNSUPPORTED');
});

test('testing the key lists what it can use, and explains a rejection', async () => {
  const env = { GEMINI_API_KEY: 'k' };
  const ok = await testGeminiKey({ env, fetchImpl: async (u, init) => {
    assert.equal(init.headers['x-goog-api-key'], 'k'); assert.doesNotMatch(u, /k$/);
    return new Response(JSON.stringify({ models: [{ name: 'models/' + levelModels({})[1].model }] }), { status: 200 });
  } });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.levels.map((l) => l.available), [false, true, false]);
  const bad = await testGeminiKey({ env, fetchImpl: async () => new Response(JSON.stringify({ error: { details: [{ reason: 'ACCESS_TOKEN_TYPE_UNSUPPORTED' }] } }), { status: 401 }) });
  assert.equal(bad.ok, false); assert.equal(bad.status, 401); assert.equal(bad.reason, 'ACCESS_TOKEN_TYPE_UNSUPPORTED');
  assert.match(bad.message, /Google AI Studio/);
  assert.equal((await testGeminiKey({ env: {} })).reason, 'NO_KEY');
});
