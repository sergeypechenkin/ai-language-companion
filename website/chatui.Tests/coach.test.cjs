const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'chatui', 'wwwroot', 'coach.js'), 'utf8')
  .replace('export class Coach', 'globalThis.Coach = class Coach');

function setup(improve = async () => ({ data: 'Improved' }), speech = true) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', disabled: false, hidden: false, listeners: {},
      addEventListener(name, handler) { this.listeners[name] = handler; },
      appendChild(option) { if (!this.value) this.value = option.value; },
    });
    return elements.get(id);
  };
  element('coach-stop').disabled = true;
  element('coach-result').hidden = true;
  let recognition;
  const spoken = [], requests = [], revoked = [];
  let play = () => Promise.resolve();
  const context = vm.createContext({
    document: { getElementById: element, createElement: () => ({}) },
    window: {
      addEventListener() {},
      SpeechRecognition: speech ? class {
        constructor() { recognition = this; }
        start() {}
        stop() { this.onend(); }
      } : undefined,
    },
    AbortController,
    fetch: async (url, options) => {
      requests.push({ url, ...options });
      return { ok: true, blob: async () => ({}) };
    },
    URL: { createObjectURL: () => `blob:${requests.length}`, revokeObjectURL: url => revoked.push(url) },
    Audio: class {
      constructor(url) { this.url = url; spoken.push(this); }
      play() { return play(); }
      pause() {}
    },
  });
  vm.runInContext(source, context);
  const coach = new context.Coach({ improve });
  const submit = () => element('coach-form').listeners.submit({ preventDefault() {} });
  return { element, submit, coach, spoken, requests, revoked, recognition: () => recognition,
    setPlay: fn => { play = fn; }, tick: () => new Promise(resolve => setImmediate(resolve)) };
}

test('typed input works without browser dictation and renders output as text', async () => {
  let request;
  const { element, submit, spoken } = setup(async (text, language) => {
    request = { text, language };
    return { data: '<script>not markup</script>' };
  }, false);
  assert.equal(element('coach-record').disabled, true);
  element('coach-input').value = 'Original';
  element('coach-language').value = 'fr-FR';
  await submit();
  assert.deepEqual(request, { text: 'Original', language: 'fr-FR' });
  assert.equal(element('coach-improved').textContent, '<script>not markup</script>');
  assert.equal(element('coach-improved').lang, 'fr-FR');
  assert.equal(spoken.length, 0);
});

test('upstream errors retain input and restore controls', async () => {
  const { element, submit } = setup(async () => { throw new Error('Service unavailable.'); });
  element('coach-input').value = 'Retain me';
  await submit();
  assert.equal(element('coach-input').value, 'Retain me');
  assert.match(element('coach-status').textContent, /Service unavailable.*retained/);
  assert.equal(element('coach-send').disabled, false);
});

test('empty responses are reported instead of displaying success', async () => {
  const { element, submit } = setup(async () => ({ data: '' }));
  element('coach-input').value = 'Hello';
  await submit();
  assert.match(element('coach-status').textContent, /empty response/);
  assert.equal(element('coach-result').hidden, true);
});

test('duplicate submissions and submissions during dictation are blocked', async () => {
  let calls = 0, resolve;
  const { element, submit, recognition } = setup(() => {
    calls++;
    return new Promise(done => { resolve = done; });
  });
  element('coach-input').value = 'Hello';
  element('coach-record').listeners.click();
  await submit();
  assert.equal(calls, 0);
  recognition().stop();
  const pending = submit();
  await submit();
  assert.equal(calls, 1);
  resolve({ data: 'Hello' });
  await pending;
});

test('dictated input autoplays only when Coach is visible', async () => {
  const { element, submit, recognition, spoken, coach, tick } = setup();
  element('coach-record').listeners.click();
  const result = [{ transcript: 'Dictated' }];
  result.isFinal = true;
  recognition().onresult({ resultIndex: 0, results: [result] });
  recognition().stop();
  await submit();
  await tick();
  assert.equal(spoken.length, 1);
  spoken[0].onplaying();
  coach.stop();
  assert.equal(element('coach-stop').disabled, true);
  element('screen-coach').hidden = true;
  await submit();
  assert.equal(spoken.length, 1);
});

test('neural playback retries blocked audio without resynthesizing', async () => {
  const { element, submit, spoken, requests, setPlay, tick } = setup();
  element('coach-input').value = 'Hello';
  await submit();
  setPlay(() => Promise.reject(Object.assign(new Error(), { name: 'NotAllowedError' })));
  element('coach-play').listeners.click();
  await tick();
  assert.match(element('coach-status').textContent, /blocked/);
  setPlay(() => Promise.resolve());
  element('coach-play').listeners.click();
  await tick();
  assert.equal(requests.length, 1);
  assert.equal(spoken.length, 1);
  assert.equal(JSON.parse(requests[0].body).voice, 'en-US-AvaMultilingualNeural');
});

test('long results are synthesized completely in bounded chunks', async () => {
  const text = 'x'.repeat(799) + '😀' + 'y'.repeat(801);
  const { element, submit, spoken, requests, revoked, tick } = setup(async () => ({ data: text }));
  element('coach-input').value = 'Hello';
  await submit();
  element('coach-play').listeners.click();
  await tick();
  while (requests.map(request => JSON.parse(request.body).text).join('').length < text.length) {
    spoken.at(-1).onended();
    await tick();
  }
  const chunks = requests.map(request => JSON.parse(request.body).text);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every(chunk => chunk.length <= 800));
  spoken.at(-1).onended();
  assert.equal(element('coach-status').textContent, 'Playback finished.');
  assert.equal(revoked.length, chunks.length);
});

test('leaving Coach stops recording and prevents stale playback events', async () => {
  const { element, coach, recognition } = setup();
  element('coach-record').listeners.click();
  coach.stop();
  assert.equal(element('coach-record').textContent, 'Start dictation');
  assert.equal(typeof recognition().onend, 'function');
});

test('Translator router retains Talk and Training alongside Coach', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'chatui', 'wwwroot', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'chatui', 'wwwroot', 'index.html'), 'utf8');
  for (const screen of ['talk', 'training', 'coach']) {
    assert.ok(html.includes(`id="screen-${screen}"`));
    assert.ok(app.includes(`addRoute(/^#\\/${screen}$/`));
  }
  assert.ok(app.includes("api._req('/api/coach'"));
});
