export class Coach {
  constructor({ improve }) {
    const $ = id => document.getElementById(id);
    const input = $('coach-input'), language = $('coach-language');
    const record = $('coach-record'), send = $('coach-send'), status = $('coach-status');
    const play = $('coach-play'), stop = $('coach-stop');
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const languages = [
      ['en-US', 'English'], ['es-ES', 'Spanish'], ['fr-FR', 'French'],
      ['de-DE', 'German'], ['it-IT', 'Italian'], ['pt-BR', 'Brazilian Portuguese'],
      ['ja-JP', 'Japanese'], ['zh-CN', 'Simplified Chinese'],
    ];
    for (const id of ['coach-language', 'coach-speech-language']) {
      for (const [code, name] of languages) {
        const option = document.createElement('option');
        option.value = code;
        option.textContent = name;
        $(id).appendChild(option);
      }
    }
    let recognition, recording = false, processing = false, dictated = false;
    const voices = {
      'en-US': 'en-US-AvaMultilingualNeural', 'es-ES': 'es-ES-ElviraNeural',
      'fr-FR': 'fr-FR-DeniseNeural', 'de-DE': 'de-DE-KatjaNeural',
      'it-IT': 'it-IT-ElsaNeural', 'pt-BR': 'pt-BR-FranciscaNeural',
      'ja-JP': 'ja-JP-NanamiNeural', 'zh-CN': 'zh-CN-XiaoxiaoNeural',
    };
    let resultLanguage = '', playbackId = 0, controller, audio, audioUrl, blocked = false;
    const update = () => {
      send.disabled = processing || recording || !input.value.trim();
      record.disabled = processing || !Recognition;
      language.disabled = processing || recording;
      $('coach-speech-language').disabled = processing || recording;
      input.readOnly = processing || recording;
      record.textContent = recording ? 'Stop dictation' : 'Start dictation';
      play.disabled = processing || recording || !stop.disabled || !resultLanguage;
    };
    const stopPlayback = () => {
      playbackId++;
      controller?.abort();
      controller = null;
      if (audio) {
        audio.onplaying = audio.onended = audio.onerror = null;
        audio.pause();
        audio = null;
      }
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      audioUrl = null;
      blocked = false;
      stop.disabled = true;
      update();
    };
    const playResult = async (automatic = false) => {
      if (audio && blocked) {
        const id = playbackId;
        blocked = false;
        stop.disabled = false;
        update();
        try {
          await audio.play();
        } catch (error) {
          if (id !== playbackId || error?.name === 'AbortError') return;
          if (error?.name === 'NotAllowedError') {
            blocked = true;
            stop.disabled = true;
            update();
            status.textContent = 'Playback was blocked by the browser. Press Play to listen.';
          } else {
            stopPlayback();
            status.textContent = 'Playback failed. Press Play to try again; your text is retained.';
          }
        }
        return;
      }
      stopPlayback();
      const voice = voices[resultLanguage];
      if (!voice) {
        status.textContent = 'No Azure neural voice is available for this language.';
        return;
      }
      const id = playbackId;
      const text = $('coach-improved').textContent;
      let offset = 0;
      controller = new AbortController();
      stop.disabled = false;
      update();
      status.textContent = 'Starting playback...';
      const fail = () => {
        if (id !== playbackId) return;
        stopPlayback();
        status.textContent = 'Playback failed. Press Play to try again; your text is retained.';
      };
      const playNext = async () => {
        if (audio) {
          audio.onplaying = audio.onended = audio.onerror = null;
          audio.pause();
          audio = null;
        }
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        audioUrl = null;
        while (offset < text.length && !text.slice(offset, offset + 800).trim()) offset += 800;
        if (offset >= text.length) {
          stopPlayback();
          status.textContent = 'Playback finished.';
          return;
        }
        let end = Math.min(offset + 800, text.length);
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
        const chunk = text.slice(offset, end);
        offset = end;
        try {
          const response = await fetch('/api/speech/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: chunk, language: resultLanguage, voice }),
            signal: controller.signal,
          });
          if (id !== playbackId) return;
          if (!response.ok) return fail();
          const blob = await response.blob();
          if (id !== playbackId) return;
          audioUrl = URL.createObjectURL(blob);
          audio = new Audio(audioUrl);
          audio.onplaying = () => { if (id === playbackId) status.textContent = 'Playing.'; };
          audio.onended = () => { if (id === playbackId) playNext(); };
          audio.onerror = fail;
          await audio.play();
        } catch (error) {
          if (id !== playbackId) return;
          if (error?.name === 'AbortError') return;
          if (error?.name === 'NotAllowedError' && audio) {
            blocked = true;
            stop.disabled = true;
            update();
            status.textContent = automatic ? 'Autoplay unavailable. Press Play to listen.' : 'Playback was blocked by the browser. Press Play to listen.';
          } else fail();
        }
      };
      await playNext();
    };
    this.stop = () => {
      if (recording) recognition.stop();
      stopPlayback();
    };
    window.addEventListener('pagehide', this.stop);
    input.addEventListener('input', () => {
      if (!input.value.trim()) dictated = false;
      update();
    });
    input.addEventListener('beforeinput', event => {
      if (event.inputType?.startsWith('insert') && input.selectionStart === 0
          && input.selectionEnd === input.value.length) dictated = false;
    });
    record.addEventListener('click', () => {
      if (recording) {
        recognition.stop();
        return;
      }
      if (!Recognition) return;
      stopPlayback();
      recognition = new Recognition();
      recognition.lang = $('coach-speech-language').value;
      recognition.interimResults = false;
      recognition.onresult = event => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) transcript += event.results[i][0].transcript;
        }
        if (transcript) {
          input.value += (input.value && !/\s$/.test(input.value) ? ' ' : '') + transcript;
          dictated = true;
        }
      };
      recognition.onerror = () => {
        status.textContent = 'Dictation failed. Check microphone permissions and try again; your text is retained.';
      };
      recognition.onend = () => {
        recording = false;
        update();
        if (status.textContent === 'Recording...') status.textContent = 'Dictation stopped. Review your text before sending.';
      };
      try {
        recording = true;
        update();
        status.textContent = 'Recording...';
        recognition.start();
      } catch {
        recording = false;
        update();
        status.textContent = 'Could not start dictation. Check microphone permissions and try again.';
      }
    });
    $('coach-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (processing || recording || !input.value.trim()) return;
      const text = input.value, selectedLanguage = language.value, wasDictated = dictated;
      processing = true;
      stopPlayback();
      status.textContent = 'Processing...';
      try {
        const response = await improve(text, selectedLanguage);
        if (typeof response?.data !== 'string' || !response.data.trim()) throw new Error('Coach returned an empty response.');
        $('coach-original').textContent = text;
        $('coach-improved').textContent = response.data;
        $('coach-improved').lang = selectedLanguage;
        resultLanguage = selectedLanguage;
        $('coach-result').hidden = false;
        status.textContent = 'Ready.';
        if (wasDictated && !$('screen-coach').hidden) playResult(true);
      } catch (error) {
        status.textContent = `${error.message || 'Coach could not process your text.'} Your text is retained.`;
      } finally {
        processing = false;
        update();
      }
    });
    play.addEventListener('click', () => playResult());
    stop.addEventListener('click', () => {
      stopPlayback();
      status.textContent = 'Playback stopped.';
    });
    update();
    if (!Recognition) status.textContent = 'Dictation is not supported in this browser. You can still type.';
  }
}
