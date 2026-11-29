(() => {
    const $ = id => document.getElementById(id);
    const form = $("coach-form"), input = $("coach-input"), language = $("coach-language");
    const record = $("coach-record"), send = $("coach-send"), status = $("coach-status");
    const result = $("coach-result"), original = $("coach-original"), improved = $("coach-improved");
    const play = $("coach-play"), stop = $("coach-stop");
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let recognition, recording = false, processing = false, dictated = false;
    let resultLanguage = "", playbackId = 0;

    function updateControls() {
        send.disabled = processing || recording || !input.value.trim();
        record.disabled = processing || !Recognition;
        language.disabled = processing || recording;
        $("coach-speech-language").disabled = processing || recording;
        input.readOnly = processing || recording;
        record.textContent = recording ? "Stop dictation" : "Start dictation";
        if (recording || processing) play.disabled = true;
        else if (stop.disabled) play.disabled = false;
    }

    const Voices = {
        "en-US": "en-US-AvaMultilingualNeural", "es-ES": "es-ES-ElviraNeural", "fr-FR": "fr-FR-DeniseNeural",
        "de-DE": "de-DE-KatjaNeural", "it-IT": "it-IT-ElsaNeural", "pt-BR": "pt-BR-FranciscaNeural",
        "ja-JP": "ja-JP-NanamiNeural", "zh-CN": "zh-CN-XiaoxiaoNeural"
    };
    let controller, audio, audioUrl, blocked = false;

    function releaseAudio() {
        blocked = false;
        if (audio) { audio.onplaying = audio.onended = audio.onerror = null; audio.pause(); audio = null; }
        if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null; }
    }

    function stopPlayback() {
        playbackId++;
        if (controller) { controller.abort(); controller = null; }
        releaseAudio();
        stop.disabled = true;
        play.disabled = recording || processing;
    }

    async function playResult(automatic = false) {
        if (audio && blocked) {
            const id = playbackId;
            blocked = false;
            stop.disabled = false;
            play.disabled = true;
            status.textContent = "Starting playback…";
            try {
                await audio.play();
            } catch (error) {
                if (id !== playbackId || error?.name === "AbortError") return;
                if (error?.name === "NotAllowedError") {
                    blocked = true;
                    stop.disabled = true;
                    play.disabled = recording || processing;
                    status.textContent = "Playback was blocked by the browser. Press Play to listen.";
                } else {
                    stopPlayback();
                    status.textContent = "Playback failed. Press Play to try again; your text is retained.";
                }
            }
            return;
        }
        stopPlayback();
        const voice = Voices[resultLanguage];
        if (!voice) {
            status.textContent = "No Azure neural voice is available for this language.";
            return;
        }
        const id = playbackId;
        const text = improved.textContent;
        controller = new AbortController();
        const signal = controller.signal;
        stop.disabled = false;
        play.disabled = true;
        status.textContent = "Starting playback…";
        const fail = message => {
            if (id !== playbackId) return;
            stopPlayback();
            status.textContent = message;
        };
        try {
            const response = await fetch("/api/speech/tts", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text, language: resultLanguage, voice }),
                signal
            });
            if (id !== playbackId) return;
            if (!response.ok) return fail("Playback failed. Press Play to try again; your text is retained.");
            const blob = await response.blob();
            if (id !== playbackId) return;
            audioUrl = URL.createObjectURL(blob);
            audio = new Audio(audioUrl);
            audio.onplaying = () => { if (id === playbackId) status.textContent = "Playing."; };
            audio.onended = () => {
                if (id !== playbackId) return;
                stopPlayback();
                status.textContent = "Playback finished.";
            };
            audio.onerror = () => fail("Playback failed. Press Play to try again; your text is retained.");
            await audio.play();
        } catch (error) {
            if (id !== playbackId || error?.name === "AbortError") return;
            if (error?.name === "NotAllowedError" && audio) {
                blocked = true;
                stop.disabled = true;
                play.disabled = recording || processing;
                status.textContent = automatic
                    ? "Autoplay unavailable. Press Play to listen."
                    : "Playback was blocked by the browser. Press Play to listen.";
                return;
            }
            fail("Playback failed. Press Play to try again; your text is retained.");
        }
    }

    $("chat-mode").addEventListener("click", () => {
        $("chat-panel").hidden = false;
        $("coach-panel").hidden = true;
        $("chat-mode").setAttribute("aria-pressed", "true");
        $("coach-mode").setAttribute("aria-pressed", "false");
        if (recording) recognition.stop();
        if (!stop.disabled && (status.textContent === "Playing." || status.textContent === "Starting playback…"))
            status.textContent = "Playback stopped.";
        stopPlayback();
    });
    $("coach-mode").addEventListener("click", () => {
        $("chat-panel").hidden = true;
        $("coach-panel").hidden = false;
        $("chat-mode").setAttribute("aria-pressed", "false");
        $("coach-mode").setAttribute("aria-pressed", "true");
    });
    input.addEventListener("input", () => {
        if (!input.value.trim()) dictated = false;
        updateControls();
    });
    input.addEventListener("beforeinput", event => {
        if (event.inputType?.startsWith("insert") && input.selectionStart === 0 &&
            input.selectionEnd === input.value.length) dictated = false;
    });
    record.addEventListener("click", () => {
        if (recording) {
            recognition.stop();
            return;
        }
        if (!Recognition) return;
        stopPlayback();
        recognition = new Recognition();
        recognition.lang = $("coach-speech-language").value;
        recognition.interimResults = false;
        recognition.onresult = event => {
            let transcript = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
                if (event.results[i].isFinal) transcript += event.results[i][0].transcript;
            }
            if (transcript) {
                input.value += (input.value && !/\s$/.test(input.value) ? " " : "") + transcript;
                dictated = true;
            }
        };
        recognition.onerror = () => {
            status.textContent = "Dictation failed. Check microphone permissions and try again; your text is retained.";
        };
        recognition.onend = () => {
            recording = false;
            updateControls();
            if (status.textContent === "Recording…") status.textContent = "Dictation stopped. Review your text before sending.";
        };
        try {
            recording = true;
            updateControls();
            status.textContent = "Recording…";
            recognition.start();
        } catch {
            recording = false;
            updateControls();
            status.textContent = "Could not start dictation. Check microphone permissions and try again.";
        }
    });
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (processing || recording || !input.value.trim()) return;
        const text = input.value, selectedLanguage = language.value, wasDictated = dictated;
        processing = true;
        updateControls();
        stopPlayback();
        status.textContent = "Processing…";
        try {
            const response = await fetch("/coach", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text, language: selectedLanguage })
            });
            const data = await response.json().catch(() => null);
            if (!response.ok) {
                status.textContent = typeof data?.error === "string" && data.error.trim()
                    ? `${data.error} Your text is retained.`
                    : "Coach could not process your text. Please try again; your text is retained.";
                return;
            }
            if (typeof data?.data !== "string" || !data.data.trim()) throw new Error("empty response");
            original.textContent = text;
            improved.textContent = data.data;
            improved.lang = selectedLanguage;
            resultLanguage = selectedLanguage;
            result.hidden = false;
            status.textContent = "Ready.";
            if (wasDictated && !$("coach-panel").hidden) playResult(true);
        } catch {
            status.textContent = "Coach could not process your text. Please try again; your text is retained.";
        } finally {
            processing = false;
            updateControls();
        }
    });
    play.addEventListener("click", () => playResult());
    stop.addEventListener("click", () => {
        stopPlayback();
        status.textContent = "Playback stopped.";
    });
    updateControls();
    if (!Recognition) status.textContent = "Dictation is not supported in this browser. You can still type.";
})();
