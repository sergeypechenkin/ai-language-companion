const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function setup() {
    const ids = ["coach-form", "coach-input", "coach-language", "coach-speech-language", "coach-record",
        "coach-send", "coach-status", "coach-result", "coach-original", "coach-improved", "coach-play",
        "coach-stop", "chat-mode", "coach-mode", "chat-panel", "coach-panel"];
    const elements = Object.fromEntries(ids.map(id => [id, {
        value: "", textContent: "", disabled: false, hidden: false, handlers: {},
        addEventListener(type, handler) { this.handlers[type] = handler; },
        setAttribute() {},
        fire(type, event = {}) { return this.handlers[type]({ preventDefault() {}, ...event }); }
    }]));
    elements["coach-language"].value = "es-ES";
    elements["coach-speech-language"].value = "en-US";
    let recognition;
    class Recognition {
        constructor() { recognition = this; }
        start() {}
        stop() { this.onend(); }
    }
    const audios = [], urls = { created: [], revoked: [] };
    let playResult = () => Promise.resolve();
    class Audio {
        constructor(url) { this.url = url; this.paused = false; audios.push(this); }
        play() { return playResult(); }
        pause() { this.paused = true; }
    }
    const requests = [], ttsRequests = [];
    let respond, respondTts;
    const fetch = (url, options) => {
        if (url === "/api/speech/tts") {
            ttsRequests.push({ url, ...options });
            return new Promise((resolve, reject) => {
                respondTts = resolve;
                options.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
            });
        }
        requests.push({ url, ...options });
        return new Promise(resolve => { respond = resolve; });
    };
    const context = {
        window: { SpeechRecognition: Recognition },
        document: { getElementById: id => elements[id] },
        Audio, AbortController, fetch,
        URL: { createObjectURL: () => { const u = `blob:${urls.created.length}`; urls.created.push(u); return u; },
            revokeObjectURL: u => urls.revoked.push(u) }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../wwwroot/js/coach.js"), "utf8"), context);
    const tick = () => new Promise(resolve => setImmediate(resolve));
    return { elements, requests, ttsRequests, audios, urls, tick, get recognition() { return recognition; },
        setPlay: fn => { playResult = fn; },
        respond: (ok, data) => respond({ ok, json: async () => ({ data }) }),
        respondError: body => respond({ ok: false, json: async () => body }),
        respondInvalidJson: () => respond({ ok: false, json: async () => { throw new SyntaxError("Invalid JSON"); } }),
        ttsOk: () => respondTts({ ok: true, blob: async () => "audio" }),
        ttsFail: () => respondTts({ ok: false, blob: async () => "" }) };
}

test("typed input waits for Send, sends selected language once, and plays only on demand", async () => {
    const app = setup(), e = app.elements;
    e["coach-input"].value = "  ";
    e["coach-input"].fire("input");
    await e["coach-form"].fire("submit");
    assert.equal(app.requests.length, 0);
    e["coach-input"].value = "Hello";
    e["coach-input"].fire("input");
    assert.equal(app.requests.length, 0);
    const pending = e["coach-form"].fire("submit");
    await e["coach-form"].fire("submit");
    assert.equal(app.requests.length, 1);
    assert.deepEqual(JSON.parse(app.requests[0].body), { text: "Hello", language: "es-ES" });
    app.respond(true, "Hola");
    await pending;
    assert.equal(e["coach-original"].textContent, "Hello");
    assert.equal(e["coach-improved"].textContent, "Hola");
    assert.equal(e["coach-improved"].lang, "es-ES");
    assert.equal(app.ttsRequests.length, 0);
    e["coach-play"].fire("click");
    assert.equal(app.ttsRequests.length, 1);
    assert.deepEqual(JSON.parse(app.ttsRequests[0].body),
        { text: "Hola", language: "es-ES", voice: "es-ES-ElviraNeural" });
    app.ttsOk();
    await app.tick();
    assert.equal(app.audios.length, 1);
    assert.equal(e["coach-stop"].disabled, false);
    e["coach-stop"].fire("click");
    assert.equal(e["coach-stop"].disabled, true);
    assert.deepEqual(app.urls.revoked, app.urls.created);
    assert.equal(app.audios[0].paused, true);
});

test("dictation remains editable, waits for Send and shows Play-to-listen when autoplay is blocked", async () => {
    const app = setup(), e = app.elements;
    app.setPlay(() => Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" })));
    e["coach-record"].fire("click");
    assert.equal(app.recognition.lang, "en-US");
    const alternative = [{ transcript: "Hello" }];
    alternative.isFinal = true;
    app.recognition.onresult({ resultIndex: 0, results: [alternative] });
    assert.equal(app.requests.length, 0);
    app.recognition.onend();
    e["coach-input"].value = "Hello there";
    e["coach-input"].fire("input");
    const pending = e["coach-form"].fire("submit");
    app.respond(true, "Hola");
    await pending;
    assert.equal(JSON.parse(app.ttsRequests[0].body).voice, "es-ES-ElviraNeural");
    app.ttsOk();
    await app.tick();
    assert.match(e["coach-status"].textContent, /Autoplay unavailable/);
    assert.equal(e["coach-play"].disabled, false);
    assert.deepEqual(app.urls.revoked, []);
    app.setPlay(() => Promise.resolve());
    e["coach-play"].fire("click");
    await app.tick();
    assert.equal(app.ttsRequests.length, 1);
    assert.equal(app.audios.length, 1);
    app.audios[0].onplaying();
    assert.equal(e["coach-status"].textContent, "Playing.");
    app.audios[0].onended();
    assert.deepEqual(app.urls.revoked, app.urls.created);
    assert.equal(e["coach-play"].disabled, false);
    assert.equal(e["coach-status"].textContent, "Playback finished.");
});

test("TTS failures are visible, retryable and keep the result", async () => {
    const app = setup(), e = app.elements;
    e["coach-input"].value = "Hello";
    const pending = e["coach-form"].fire("submit");
    app.respond(true, "Hola");
    await pending;
    e["coach-play"].fire("click");
    app.ttsFail();
    await app.tick();
    assert.match(e["coach-status"].textContent, /Playback failed\. Press Play to try again/);
    assert.equal(e["coach-play"].disabled, false);
    assert.equal(e["coach-improved"].textContent, "Hola");
    assert.equal(e["coach-input"].value, "Hello");
    e["coach-play"].fire("click");
    assert.equal(app.ttsRequests.length, 2);
});

test("every supported language maps to an explicit neural voice", async () => {
    const app = setup(), e = app.elements;
    const expected = { "en-US": "en-US-AvaMultilingualNeural", "fr-FR": "fr-FR-DeniseNeural", "ja-JP": "ja-JP-NanamiNeural" };
    e["coach-input"].value = "Hello";
    for (const [lang, voice] of Object.entries(expected)) {
        e["coach-language"].value = lang;
        const pending = e["coach-form"].fire("submit");
        app.respond(true, "Text");
        await pending;
        e["coach-play"].fire("click");
        assert.equal(JSON.parse(app.ttsRequests.at(-1).body).voice, voice);
        e["coach-stop"].fire("click");
    }
});

test("request and dictation errors retain input and previous results", async () => {
    const app = setup(), e = app.elements;
    e["coach-input"].value = "Try again";
    e["coach-input"].fire("input");
    const pending = e["coach-form"].fire("submit");
    app.respond(false);
    await pending;
    assert.equal(e["coach-input"].value, "Try again");
    assert.match(e["coach-status"].textContent, /try again/i);
    e["coach-record"].fire("click");
    app.recognition.onerror();
    app.recognition.onend();
    assert.equal(e["coach-input"].value, "Try again");
    assert.match(e["coach-status"].textContent, /Dictation failed/);
});

test("replacing a dictated draft is typed input and recording stops playback", async () => {
    const app = setup(), e = app.elements;
    e["coach-record"].fire("click");
    const alternative = [{ transcript: "Hello" }];
    alternative.isFinal = true;
    app.recognition.onresult({ resultIndex: 0, results: [alternative] });
    app.recognition.onend();
    e["coach-input"].selectionStart = 0;
    e["coach-input"].selectionEnd = e["coach-input"].value.length;
    e["coach-input"].fire("beforeinput", { inputType: "insertText" });
    e["coach-input"].value = "Typed replacement";
    e["coach-input"].fire("input");
    const pending = e["coach-form"].fire("submit");
    app.respond(true, "Replacement");
    await pending;
    assert.equal(app.ttsRequests.length, 0);
    e["coach-play"].fire("click");
    assert.equal(app.ttsRequests[0].signal.aborted, false);
    e["coach-record"].fire("click");
    assert.equal(app.ttsRequests[0].signal.aborted, true);
    assert.equal(e["coach-play"].disabled, true);
    app.recognition.onend();
    assert.equal(e["coach-play"].disabled, false);
});

test("server errors are displayed as text while the draft and previous result are retained", async () => {
    const app = setup(), e = app.elements;
    e["coach-input"].value = "Hello";
    e["coach-input"].fire("input");
    let pending = e["coach-form"].fire("submit");
    app.respond(true, "Hola");
    await pending;
    e["coach-input"].value = "Try again";
    e["coach-input"].fire("input");
    pending = e["coach-form"].fire("submit");
    app.respondError({ error: "Coach is not configured. Please contact the administrator." });
    await pending;
    assert.equal(e["coach-status"].textContent,
        "Coach is not configured. Please contact the administrator. Your text is retained.");
    assert.equal(e["coach-input"].value, "Try again");
    assert.equal(e["coach-original"].textContent, "Hello");
    assert.equal(e["coach-improved"].textContent, "Hola");
    assert.equal(e["coach-send"].disabled, false);
});

test("invalid or missing server error bodies use the generic fallback", async () => {
    const app = setup(), e = app.elements;
    e["coach-input"].value = "Hello";
    for (const body of [null, {}, { error: "" }, { error: 503 }]) {
        const pending = e["coach-form"].fire("submit");
        app.respondError(body);
        await pending;
        assert.match(e["coach-status"].textContent, /Please try again; your text is retained/);
    }
    const pending = e["coach-form"].fire("submit");
    app.respondInvalidJson();
    await pending;
    assert.match(e["coach-status"].textContent, /Please try again; your text is retained/);
    assert.equal(e["coach-input"].value, "Hello");
});

test("resubmitting an unchanged dictated draft autoplays in the newly selected language", async () => {
    const app = setup(), e = app.elements;
    e["coach-record"].fire("click");
    const alternative = [{ transcript: "Hello" }];
    alternative.isFinal = true;
    app.recognition.onresult({ resultIndex: 0, results: [alternative] });
    app.recognition.onend();
    let pending = e["coach-form"].fire("submit");
    app.respond(true, "Hola");
    await pending;
    assert.equal(app.ttsRequests.length, 1);
    e["coach-language"].value = "fr-FR";
    pending = e["coach-form"].fire("submit");
    app.respond(true, "Bonjour");
    await pending;
    assert.equal(app.ttsRequests.length, 2);
    assert.equal(app.ttsRequests[0].signal.aborted, true);
    assert.deepEqual(JSON.parse(app.ttsRequests[1].body),
        { text: "Bonjour", language: "fr-FR", voice: "fr-FR-DeniseNeural" });
    assert.equal(e["coach-improved"].lang, "fr-FR");
});

test("clearing a submitted dictated draft resets autoplay for the next typed draft", async () => {
    const app = setup(), e = app.elements;
    e["coach-record"].fire("click");
    const alternative = [{ transcript: "Hello" }];
    alternative.isFinal = true;
    app.recognition.onresult({ resultIndex: 0, results: [alternative] });
    app.recognition.onend();
    let pending = e["coach-form"].fire("submit");
    app.respond(true, "Hola");
    await pending;
    e["coach-input"].value = "";
    e["coach-input"].fire("input");
    e["coach-input"].value = "Typed draft";
    e["coach-input"].fire("input");
    pending = e["coach-form"].fire("submit");
    app.respond(true, "Texto escrito");
    await pending;
    assert.equal(app.ttsRequests.length, 1);
});

for (const started of [false, true]) {
    test(`switching to Chat cancels ${started ? "active" : "pending"} synthesis without losing the result`, async () => {
        const app = setup(), e = app.elements;
        e["coach-input"].value = "Hello";
        const pending = e["coach-form"].fire("submit");
        app.respond(true, "Hola");
        await pending;
        e["coach-play"].fire("click");
        if (started) {
            app.ttsOk();
            await app.tick();
        }
        const request = app.ttsRequests[0];
        e["chat-mode"].fire("click");
        assert.equal(request.signal.aborted, true);
        assert.equal(e["coach-stop"].disabled, true);
        assert.equal(e["coach-play"].disabled, false);
        if (!started) app.ttsOk();
        await app.tick();
        assert.deepEqual(app.urls.revoked, app.urls.created);
        if (started) assert.equal(app.audios[0].paused, true);
        else assert.equal(app.audios.length, 0);
        e["coach-mode"].fire("click");
        assert.equal(e["coach-status"].textContent, "Playback stopped.");
        assert.equal(e["coach-original"].textContent, "Hello");
        assert.equal(e["coach-improved"].textContent, "Hola");
    });
}

test("switching modes preserves processing and server error status", async () => {
    const app = setup(), e = app.elements;
    e["coach-input"].value = "Hello";
    const pending = e["coach-form"].fire("submit");
    e["chat-mode"].fire("click");
    e["coach-mode"].fire("click");
    assert.equal(e["coach-status"].textContent, "Processing…");
    assert.equal(e["coach-send"].disabled, true);
    app.respondError({ error: "Coach is not configured. Please contact the administrator." });
    await pending;
    const error = e["coach-status"].textContent;
    e["chat-mode"].fire("click");
    e["coach-mode"].fire("click");
    assert.equal(e["coach-status"].textContent, error);
    assert.equal(e["coach-input"].value, "Hello");
});
