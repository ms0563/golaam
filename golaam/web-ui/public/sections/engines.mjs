// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's media pickers: Settings → Pictures, Settings → Videos, Settings → Voices
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). Each list is the CLI's own engine
// table, relayed by the server (routes/engines.mjs), so nothing here knows an
// engine by name: it draws what it is given and writes back only the choice.
// It also prices a video for the approval dialog, from the same live list.
//
// It needs nothing from the page. videoCostText is exported for
// engines.test.mjs. The page gets back loadPictureEngines, loadVideoEngines
// and loadVoiceEngines (each redrawn after a key changes) and videoCostNote.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A video's price for the approval dialog, from the video list (report) and
 * MakeVideo's input: the engine and model asked for, or the saved choice; the
 * nearest length that model makes; per second when the list says so, unless
 * sound is asked for, which is priced differently.
 */
export function videoCostText(report, input) {
  const engine = report?.engines?.find(e => e.id === (input?.engine?.toLowerCase?.() ?? report?.next?.engine)) ?? null;
  const model = engine?.models.find(m => m.id === (input?.model ?? report?.next?.model));
  if (!engine || !model) return 'Paid: every video engine charges per second of video.';
  const wanted = Number(input?.seconds) || 5;
  const seconds = model.durations.reduce((best, n) => (Math.abs(n - wanted) < Math.abs(best - wanted) ? n : best), model.durations[0] ?? wanted);
  // Starting from a picture is priced apart on several models.
  const perSecond = input?.image ? model.perSecondFromImage ?? model.perSecond : model.perSecond;
  const estimate = perSecond !== undefined && !input?.audio
    ? `about $${(perSecond * seconds).toFixed(2)}`
    : model.pricing;
  return `Paid: ${estimate} for ${seconds} seconds with ${engine.label}, ${model.label} (${model.pricing}).`;
}

/** Draws Settings → Pictures and Settings → Videos. */
export function createEngines() {
  /**
   * What a paid video will cost, for the approval dialog. The CLI's own question
   * says it ("It is paid: about $0.12"), but the approval channel carries only
   * the tool and its input — so the page works it out from the same live list
   * the Videos tab shows.
   */
  function videoCostNote(input) {
    return videoCostText(videoReport, input);
  }

  /* ---------- picture engine ----------
     Which engine makes pictures, in chat and in Studio. The list is the CLI's
     own engine table, relayed by the server, so nothing here knows an engine
     by name: it draws what it is given and writes back only the choice. */
  const $pictureEngine = document.getElementById('studio-picture-engine');
  const $pictureModel = document.getElementById('studio-picture-model');
  const $pictureHint = document.getElementById('studio-picture-hint');
  let pictureReport = null;

  function pictureEngineById(id) {
    return pictureReport?.engines?.find(e => e.id === id) ?? null;
  }

  async function loadPictureEngines({ fresh = false } = {}) {
    if (!$pictureEngine) return;
    try {
      pictureReport = await (await fetch(`/api/engines/picture${fresh ? '?fresh=1' : ''}`)).json();
    } catch {
      pictureReport = null;
    }
    drawPictureEngines();
  }

  function drawPictureEngines() {
    if (!$pictureEngine || !$pictureModel) return;
    $pictureEngine.textContent = '';
    const engines = pictureReport?.engines ?? [];
    if (!engines.length) {
      $pictureEngine.append(new Option('Could not load the engines', ''));
      $pictureEngine.disabled = true;
      $pictureModel.textContent = '';
      $pictureModel.disabled = true;
      if ($pictureHint) $pictureHint.textContent = 'Golaam could not list its picture engines. Reload the page to try again.';
      return;
    }
    $pictureEngine.disabled = false;
    const auto = pictureEngineById(pictureReport.auto?.engine);
    $pictureEngine.append(new Option(auto ? `Auto — free first (now ${auto.label})` : 'Auto — free first', 'auto'));
    // Unconnected engines stay listed but unselectable, saying what they need:
    // hiding them would make an engine the user has heard of look unsupported.
    for (const e of engines) {
      const opt = new Option(
        `${e.label} — ${e.free ? 'free' : 'paid'}${e.connected ? '' : ` (needs ${e.missing.join(' + ')})`}`,
        e.id,
      );
      opt.disabled = !e.connected;
      $pictureEngine.append(opt);
    }
    $pictureEngine.value = pictureReport.choice?.engine ?? 'auto';
    if (!$pictureEngine.value) $pictureEngine.value = 'auto';
    drawPictureModels();
  }

  function drawPictureModels() {
    if (!$pictureModel) return;
    $pictureModel.textContent = '';
    const engineId = $pictureEngine.value;
    if (engineId === 'auto') {
      const auto = pictureEngineById(pictureReport?.auto?.engine);
      const model = auto?.models.find(m => m.id === pictureReport.auto.model);
      $pictureModel.append(new Option(model ? model.label : 'nothing connected', ''));
      $pictureModel.disabled = true;
    } else {
      for (const m of pictureEngineById(engineId)?.models ?? []) $pictureModel.append(new Option(m.label, m.id));
      $pictureModel.disabled = false;
      const saved = pictureReport?.choice;
      if (saved?.engine === engineId && saved.model
          && [...$pictureModel.options].some(o => o.value === saved.model)) {
        $pictureModel.value = saved.model;
      }
    }
    drawPictureHint();
  }

  function drawPictureHint() {
    if (!$pictureHint || !pictureReport) return;
    const next = pictureReport.next;
    const engine = pictureEngineById(next?.engine);
    // Studio's one line about pictures; the picker itself lives in Settings.
    const summary = document.getElementById('studio-picture-summary');
    if (summary) {
      const model = engine?.models.find(m => m.id === next.model);
      summary.textContent = engine ? `${engine.label}, ${model?.label ?? next.model}` : 'no engine yet';
    }
    if (!engine) {
      const free = pictureReport.engines.find(e => e.free);
      $pictureHint.textContent = 'No picture engine is connected.'
        + (free ? ` The free one is ${free.label}: add its key in Accounts & models.` : '');
      return;
    }
    const model = engine.models.find(m => m.id === next.model);
    $pictureHint.textContent = `Pictures in chat and Studio use ${engine.label}, `
      + `${model?.label ?? next.model}: ${engine.cost}. `
      + (engine.live ? `${engine.models.length} models, listed live by ${engine.label}. ` : '')
      + (engine.listError ? `Its full list could not be fetched just now: ${engine.listError} ` : '')
      + 'Asking for a particular engine in a message still wins.';
  }

  async function savePictureChoice() {
    const engine = $pictureEngine.value;
    const body = engine === 'auto' ? { engine } : { engine, model: $pictureModel.value || undefined };
    try {
      const res = await fetch('/api/engines/picture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      if ($pictureHint) $pictureHint.textContent = 'Could not save the picture engine. Choose it again to retry.';
      return;
    }
    await loadPictureEngines();
  }

  $pictureEngine?.addEventListener('change', () => {
    drawPictureModels();
    savePictureChoice();
  });
  $pictureModel?.addEventListener('change', savePictureChoice);
  loadPictureEngines();

  /* ---------- videos ----------
     Settings → Videos: which engine and model make videos, from the CLI's own
     list. Unlike pictures, each engine's models arrive live from its own
     catalogue, prices included, so nothing here goes stale. Every video engine
     is paid; MakeVideo asks before each video. */
  const $videoEngine = document.getElementById('settings-video-engine');
  const $videoModel = document.getElementById('settings-video-model');
  const $videoHint = document.getElementById('settings-video-hint');
  let videoReport = null;

  function videoEngineById(id) {
    return videoReport?.engines?.find(e => e.id === id) ?? null;
  }

  function videoModelLabel(model) {
    // Which models can animate a photo is the catalogue's own answer, so the
    // picker says it rather than leaving it to be found out by trying.
    const fromPicture = (model.frameImages ?? []).includes('first_frame') ? ' — can start from a picture' : '';
    return `${model.label} — ${model.pricing}${fromPicture}`;
  }

  async function loadVideoEngines({ fresh = false } = {}) {
    if (!$videoEngine) return;
    try {
      videoReport = await (await fetch(`/api/engines/video${fresh ? '?fresh=1' : ''}`)).json();
    } catch {
      videoReport = null;
    }
    drawVideoEngines();
  }

  function drawVideoEngines() {
    if (!$videoEngine || !$videoModel) return;
    $videoEngine.textContent = '';
    const engines = videoReport?.engines ?? [];
    if (!engines.length) {
      $videoEngine.append(new Option('Could not load the engines', ''));
      $videoEngine.disabled = true;
      $videoModel.textContent = '';
      $videoModel.disabled = true;
      if ($videoHint) $videoHint.textContent = 'Golaam could not list its video engines. Reload the page to try again.';
      return;
    }
    $videoEngine.disabled = false;
    const auto = videoEngineById(videoReport.auto?.engine);
    $videoEngine.append(new Option(auto ? `Auto — cheapest model (now ${auto.label})` : 'Auto — cheapest model', 'auto'));
    for (const e of engines) {
      const opt = new Option(`${e.label} — paid${e.connected ? '' : ` (needs ${e.missing.join(' + ')})`}`, e.id);
      opt.disabled = !e.connected;
      $videoEngine.append(opt);
    }
    $videoEngine.value = videoReport.choice?.engine ?? 'auto';
    if (!$videoEngine.value) $videoEngine.value = 'auto';
    drawVideoModels();
  }

  function drawVideoModels() {
    if (!$videoModel) return;
    $videoModel.textContent = '';
    const engineId = $videoEngine.value;
    if (engineId === 'auto') {
      const auto = videoEngineById(videoReport?.auto?.engine);
      const model = auto?.models.find(m => m.id === videoReport.auto.model);
      $videoModel.append(new Option(model ? videoModelLabel(model) : 'nothing connected', ''));
      $videoModel.disabled = true;
    } else {
      // Cheapest first, as the engine's list comes.
      const engine = videoEngineById(engineId);
      for (const m of engine?.models ?? []) $videoModel.append(new Option(videoModelLabel(m), m.id));
      $videoModel.disabled = !engine?.models?.length;
      const saved = videoReport?.choice;
      if (saved?.engine === engineId && saved.model
          && [...$videoModel.options].some(o => o.value === saved.model)) {
        $videoModel.value = saved.model;
      }
    }
    drawVideoHint();
  }

  function drawVideoHint() {
    if (!$videoHint || !videoReport) return;
    const next = videoReport.next;
    const engine = videoEngineById(next?.engine);
    if (!engine) {
      const failed = videoReport.engines.find(e => e.error);
      $videoHint.textContent = failed
        ? `The video models could not be listed: ${failed.error}`
        : 'No video engine is connected. Every one is paid; OpenRouter uses the OpenRouter key in Accounts & models.';
      return;
    }
    const model = engine.models.find(m => m.id === next.model);
    $videoHint.textContent = `Videos in chat and Studio use ${engine.label}, ${model?.label ?? next.model}: `
      + `${model?.pricing ?? engine.cost}. ${engine.models.length} models, listed live by ${engine.label}. `
      + 'Golaam asks before each video and says what it will cost.';
  }

  async function saveVideoChoice() {
    const engine = $videoEngine.value;
    const body = engine === 'auto' ? { engine } : { engine, model: $videoModel.value || undefined };
    try {
      const res = await fetch('/api/engines/video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      if ($videoHint) $videoHint.textContent = 'Could not save the video engine. Choose it again to retry.';
      return;
    }
    await loadVideoEngines();
  }

  $videoEngine?.addEventListener('change', () => {
    drawVideoModels();
    saveVideoChoice();
  });
  $videoModel?.addEventListener('change', saveVideoChoice);
  loadVideoEngines();

  /* ---------- voices ----------
     Settings → Voices: which engine, model and voice speak when Golaam reads
     something aloud. Each engine's models and their voices arrive live from its
     own catalogue, so a service that adds a voice shows up here by itself.
     Cloudflare's are free; the others ask before each use. */
  const $voiceEngine = document.getElementById('settings-voice-engine');
  const $voiceModel = document.getElementById('settings-voice-model');
  const $voiceName = document.getElementById('settings-voice-name');
  const $voiceHint = document.getElementById('settings-voice-hint');
  let voiceReport = null;

  function voiceEngineById(id) {
    return voiceReport?.engines?.find(e => e.id === id) ?? null;
  }

  function voiceModelById(engineId, modelId) {
    return voiceEngineById(engineId)?.models.find(m => m.id === modelId) ?? null;
  }

  async function loadVoiceEngines({ fresh = false } = {}) {
    if (!$voiceEngine) return;
    try {
      voiceReport = await (await fetch(`/api/engines/voice${fresh ? '?fresh=1' : ''}`)).json();
    } catch {
      voiceReport = null;
    }
    // The speaker under an answer reads with this choice (transcript.mjs).
    document.dispatchEvent(new CustomEvent('golaam:voice-choice', { detail: voiceReport?.choice ?? null }));
    drawVoiceEngines();
  }

  function drawVoiceEngines() {
    if (!$voiceEngine || !$voiceModel || !$voiceName) return;
    $voiceEngine.textContent = '';
    const engines = voiceReport?.engines ?? [];
    if (!engines.length) {
      $voiceEngine.append(new Option('Could not load the engines', ''));
      $voiceEngine.disabled = true;
      for (const select of [$voiceModel, $voiceName]) {
        select.textContent = '';
        select.disabled = true;
      }
      if ($voiceHint) $voiceHint.textContent = 'Golaam could not list its voice engines. Reload the page to try again.';
      return;
    }
    $voiceEngine.disabled = false;
    const auto = voiceEngineById(voiceReport.auto?.engine);
    $voiceEngine.append(new Option(auto ? `Auto — free first (now ${auto.label})` : 'Auto — free first', 'auto'));
    for (const e of engines) {
      const opt = new Option(
        `${e.label} — ${e.free ? 'free' : 'paid'}${e.connected ? '' : ` (needs ${e.missing.join(' + ')})`}`,
        e.id,
      );
      opt.disabled = !e.connected;
      $voiceEngine.append(opt);
    }
    $voiceEngine.value = voiceReport.choice?.engine ?? 'auto';
    if (!$voiceEngine.value) $voiceEngine.value = 'auto';
    drawVoiceModels();
  }

  function drawVoiceModels() {
    if (!$voiceModel) return;
    $voiceModel.textContent = '';
    const engineId = $voiceEngine.value;
    if (engineId === 'auto') {
      const model = voiceModelById(voiceReport?.auto?.engine, voiceReport?.auto?.model);
      $voiceModel.append(new Option(model ? model.label : 'nothing connected', ''));
      $voiceModel.disabled = true;
    } else {
      for (const m of voiceEngineById(engineId)?.models ?? []) $voiceModel.append(new Option(m.label, m.id));
      $voiceModel.disabled = !$voiceModel.options.length;
      const saved = voiceReport?.choice;
      if (saved?.engine === engineId && saved.model
          && [...$voiceModel.options].some(o => o.value === saved.model)) {
        $voiceModel.value = saved.model;
      }
    }
    drawVoices();
  }

  function drawVoices() {
    if (!$voiceName) return;
    $voiceName.textContent = '';
    const engineId = $voiceEngine.value;
    if (engineId === 'auto') {
      const model = voiceModelById(voiceReport?.auto?.engine, voiceReport?.auto?.model);
      const voice = model?.voices.find(v => v.id === voiceReport?.auto?.voice);
      $voiceName.append(new Option(voice ? voice.label : 'nothing connected', ''));
      $voiceName.disabled = true;
    } else {
      const model = voiceModelById(engineId, $voiceModel.value);
      for (const v of model?.voices ?? []) $voiceName.append(new Option(v.label, v.id));
      $voiceName.disabled = !$voiceName.options.length;
      const saved = voiceReport?.choice;
      if (saved?.engine === engineId && saved.voice
          && [...$voiceName.options].some(o => o.value === saved.voice)) {
        $voiceName.value = saved.voice;
      }
    }
    drawVoiceHint();
  }

  function drawVoiceHint() {
    if (!$voiceHint || !voiceReport) return;
    const next = voiceReport.next;
    const engine = voiceEngineById(next?.engine);
    if (!engine) {
      const failed = voiceReport.engines.find(e => e.error);
      const free = voiceReport.engines.find(e => e.free);
      $voiceHint.textContent = failed
        ? `The voices could not be listed: ${failed.error}`
        : 'No voice engine is connected.' + (free ? ` The free one is ${free.label}: add its key in Accounts & models.` : '');
      return;
    }
    const model = voiceModelById(next.engine, next.model);
    const voice = model?.voices.find(v => v.id === next.voice);
    $voiceHint.textContent = `Golaam speaks with ${engine.label}, ${model?.label ?? next.model}, `
      + `voice ${voice?.label ?? next.voice}: ${engine.cost}. `
      + `${model?.voices.length ?? 0} voices, listed live by ${engine.label}. `
      + 'Asking for a particular voice in a message still wins. '
      + (next.how === 'saved'
        ? `The speaker under an answer reads with it too${engine.free ? '' : ', after asking once'}.`
        : "The speaker under an answer uses your computer's own voice until you pick one here.");
  }

  async function saveVoiceChoice() {
    const engine = $voiceEngine.value;
    const body = engine === 'auto'
      ? { engine }
      : { engine, model: $voiceModel.value || undefined, voice: $voiceName.value || undefined };
    try {
      const res = await fetch('/api/engines/voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      if ($voiceHint) $voiceHint.textContent = 'Could not save the voice. Choose it again to retry.';
      return;
    }
    await loadVoiceEngines();
  }

  $voiceEngine?.addEventListener('change', () => {
    drawVoiceModels();
    saveVoiceChoice();
  });
  $voiceModel?.addEventListener('change', () => {
    drawVoices();
    saveVoiceChoice();
  });
  $voiceName?.addEventListener('change', saveVoiceChoice);
  loadVoiceEngines();

  return { loadPictureEngines, loadVideoEngines, loadVoiceEngines, videoCostNote };
}
