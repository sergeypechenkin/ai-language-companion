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
    let resultLanguage = '', playbackId = 0, playbackTimer;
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
      clearTimeout(playbackTimer);
      if (!stop.disabled) window.speechSynthesis?.cancel();
      stop.disabled = true;
      update();
    };
    const playResult = (automatic = false) => {
      stopPlayback();
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
        status.textContent = 'Playback is not supported in this browser.';
        return;
      }
      const id = playbackId;
      const utterance = new window.SpeechSynthesisUtterance($('coach-improved').textContent);
      utterance.lang = resultLanguage;
      stop.disabled = false;
      update();
      status.textContent = 'Starting playback...';
      utterance.onstart = () => {
        if (id !== playbackId) return;
        clearTimeout(playbackTimer);
        status.textContent = 'Playing.';
      };
      utterance.onend = () => {
        if (id !== playbackId) return;
        stopPlayback();
        status.textContent = 'Playback finished.';
      };
      utterance.onerror = () => {
        if (id !== playbackId) return;
        stopPlayback();
        status.textContent = 'Playback failed. Press Play to try again.';
      };
      try {
        playbackTimer = setTimeout(() => {
          if (id !== playbackId) return;
          stopPlayback();
          status.textContent = automatic ? 'Autoplay unavailable. Press Play to listen.' : 'Playback could not start. Press Play to try again.';
        }, 3000);
        window.speechSynthesis.speak(utterance);
      } catch {
        stopPlayback();
        status.textContent = 'Playback failed. Press Play to try again.';
      }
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
