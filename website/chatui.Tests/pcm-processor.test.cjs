const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'chatui', 'wwwroot', 'pcm-processor.js'), 'utf8');

function createProcessor(targetRate) {
  let ProcessorClass;
  class AudioWorkletProcessor {
    constructor() {
      this.port = {
        onmessage: null,
        posts: [],
        postMessage: message => this.port.posts.push(message),
      };
    }
  }

  const context = vm.createContext({
    sampleRate: 44100,
    AudioWorkletProcessor,
    registerProcessor: (_name, processorClass) => {
      ProcessorClass = processorClass;
    },
  });
  vm.runInContext(source, context);

  const processor = new ProcessorClass();
  processor.port.onmessage({ data: { targetRate } });
  return processor;
}

function collectSamples(posts) {
  let total = 0;
  for (const message of posts) {
    if (message?.constructor?.name === 'ArrayBuffer') total += message.byteLength / 2;
  }
  return total;
}

test('preserves fractional phase across frame boundaries', () => {
  const processor = createProcessor(24000);
  let totalInput = 0;

  for (let frame = 0; frame < 200; frame++) {
    const samples = new Float32Array(128);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((totalInput + i) / 20);
    totalInput += samples.length;
    processor.process([[samples]]);
  }

  processor.port.onmessage({ data: { type: 'flush' } });

  const ratio = 44100 / 24000;
  const expected = Math.floor(totalInput / ratio);
  const actual = collectSamples(processor.port.posts);

  assert.equal(actual, expected);
});
