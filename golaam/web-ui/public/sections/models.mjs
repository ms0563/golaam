// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's provider and model pickers, at the top of the page
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). The lists are the CLI's own, relayed
// by /api/providers and /api/models (routes/lists.mjs); a choice is remembered
// per provider, because a Copilot model id means nothing to Anthropic.
//
// It is handed, under the names it already used: the two pickers and the model
// control around them, the two storage keys, and addError. It gets back
// loadProviders, modelKeyFor, loadModels and canAnswer (anything to answer: board "First run").
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Whether anything can answer (board "First run, nothing connected"): a provider signed in or with its
 * key. One that still needs them comes back configured: false.
 */
export function canAnswerWith(providers) {
  return (providers ?? []).some(p => p.configured !== false);
}

/**
 * A request that could not reach Golaam at all (fetch itself failed: Golaam has stopped, it listens on this
 * computer only), told apart from one Golaam answered with an error (break-it APP3: the page said "Make sure
 * Ollama is running" when it was Golaam that had stopped).
 */
export async function reach(fetchImpl, ...args) {
  try {
    return await fetchImpl(...args);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { unreachable: true });
  }
}

/**
 * Draws the provider and model pickers, and remembers each choice. `onAnswerable(yes)`: after each list.
 * `onUnreachable()`: a list could not reach Golaam (the status pill says Golaam stopped, board H4); no red
 * card then, and `reloadIfMissed()` loads the lists again once Golaam is back.
 */
/** The model menu's last line while Ollama is picked: opens Models for this computer (chat.js hears gl-more). */
export const FIND_LOCAL_MODELS = 'Find models for this computer…';

export function createModels({ $modelSelect, $modelControl, $providerSelect, MODEL_KEY, PROVIDER_KEY, addError, onSelectionChanged, onAnswerable = () => {}, onUnreachable = () => {}, fetchImpl = (...args) => fetch(...args) }) {
  // ---------- provider + model list ----------
  /** Labels come from the server now — it knows the cloud vendors, this file does not. */
  const providerLabels = new Map();
  /** Unknown until the first list arrives: nothing is held back before then. */
  let answerable = true;
  /** A list missed because Golaam could not be reached: loaded again when it is back. */
  let missed = false;
  /** Golaam gone: said once by the pill, never as a red card about providers or Ollama. */
  function unreachable(err) {
    if (!err?.unreachable) return false;
    missed = true;
    onUnreachable();
    return true;
  }

  function providerLabel(value) {
    return providerLabels.get(value) || value;
  }

  async function loadProviders() {
    try {
      const res = await reach(fetchImpl, '/api/providers');
      const data = await res.json();
      $providerSelect.innerHTML = '';
      const values = [];
      for (const p of data.providers || []) {
        const opt = document.createElement('option');
        opt.value = p.value;
        opt.textContent = p.label;
        // Unconfigured cloud vendors stay visible but unselectable: seeing
        // "Groq — needs GROQ_API_KEY" tells you what to do, where hiding the row
        // makes Groq look unsupported.
        if (p.configured === false) opt.disabled = true;
        providerLabels.set(p.value, p.label);
        values.push(p.value);
        $providerSelect.appendChild(opt);
      }
      // The server's `active` is GOLAAM_WEB_PROVIDER when that is offered, else
      // OpenCode's first provider. A previous in-tab choice wins, being the more
      // recent intent.
      // A provider that cannot answer (its key refused) is not chosen again, even if it was the last choice.
      const usable = values.filter(v => (data.providers || []).find(p => p.value === v)?.configured !== false);
      const saved = localStorage.getItem(PROVIDER_KEY);
      if (saved && usable.includes(saved)) {
        $providerSelect.value = saved;
      } else if (data.active && values.includes(data.active)) {
        $providerSelect.value = data.active;
      }
      answerable = canAnswerWith(data.providers);
      onAnswerable(answerable);
    } catch (err) {
      if (unreachable(err)) return;
      addError(`Could not list providers: ${err.message}`);
    }
  }

  /** Model choice is per provider: a Copilot id means nothing to Anthropic. */
  function modelKeyFor(provider) {
    return `${MODEL_KEY}:${provider}`;
  }

  async function loadModels() {
    const provider = $providerSelect.value || 'local';
    $modelControl.hidden = false;

    // A non-local catalogue spawns a runtime and hits the network, so it can take
    // a few seconds. Without a placeholder the dropdown sits empty and looks
    // broken — which is exactly how the previous version was read.
    $modelSelect.innerHTML = '';
    const loading = document.createElement('option');
    loading.textContent = 'loading…';
    // An empty value, not the text: an option without one takes its text as its
    // value, so a message sent while the list loaded asked the provider for a
    // model called "loading…" (seen: Gemini answered 400 "unexpected model name
    // format"). Empty sends no model, and the provider's default answers.
    loading.value = '';
    $modelSelect.appendChild(loading);
    $modelSelect.disabled = true;

    try {
      const res = await reach(fetchImpl, `/api/models?provider=${encodeURIComponent(provider)}`);
      const data = await res.json();
      if (data.error) throw new Error(data.error);

      // Ignore a response that arrived after the user switched again, or the
      // slower of two in-flight requests would overwrite the newer list.
      if (($providerSelect.value || 'local') !== provider) return;

      const models = data.models || [];
      // Ollama's: how each runs on this computer under its name, and a last line to Models for this computer
      // (board "models for this computer", Menu; routes/local-models.mjs menuFits, listbox.mjs).
      const marks = $modelSelect.dataset ?? {};
      if (provider === 'ollama') marks.more = FIND_LOCAL_MODELS;
      else delete marks.more;
      $modelSelect.innerHTML = '';
      for (const m of models) {
        const opt = document.createElement('option');
        opt.value = m; opt.textContent = m;
        const fit = data.fits?.[m];
        if (fit?.words) Object.assign(opt.dataset ??= {}, { note: fit.words, fit: fit.fit });
        $modelSelect.appendChild(opt);
      }

      if (models.length === 0) {
        const none = document.createElement('option');
        // Say why, when the server explained. "(none)" alone invites the reading
        // that the provider has no models rather than that the list failed.
        none.textContent = data.note ? `(${data.note})` : '(no models)';
        $modelSelect.appendChild(none);
        $modelSelect.disabled = true;
        return;
      }

      $modelSelect.disabled = false;
      const saved = localStorage.getItem(modelKeyFor(provider));
      if (saved && models.includes(saved)) $modelSelect.value = saved;
      else if (data.default && models.includes(data.default)) $modelSelect.value = data.default;
    } catch (err) {
      if (($providerSelect.value || 'local') !== provider) return;
      $modelSelect.innerHTML = '';
      $modelSelect.disabled = true;
      if (unreachable(err)) return;
      addError(
        provider === 'local'
          ? `Could not list Ollama models: ${err.message}. Make sure Ollama is running.`
          : `Could not load models for ${providerLabel(provider)}: ${err.message}`,
      );
    }
  }

  $modelSelect.addEventListener('change', () => {
    localStorage.setItem(modelKeyFor($providerSelect.value || 'local'), $modelSelect.value);
    // Settings -> About reports the model that will actually serve a turn, and
    // these pickers are what decides it. Without this its cached answer keeps
    // naming the previous one.
    onSelectionChanged?.();
  });
  $providerSelect.addEventListener('change', () => {
    localStorage.setItem(PROVIDER_KEY, $providerSelect.value);
    // Reload the model list: the previous provider's ids mean nothing here, and
    // leaving them visible invites picking one that the new backend rejects.
    loadModels();
    onSelectionChanged?.();
  });

  /** Golaam is back: the lists a stop made it miss, loaded now (providers first: models read its choice). */
  async function reloadIfMissed() {
    if (!missed) return;
    missed = false;
    await loadProviders();
    await loadModels();
  }

  return { loadProviders, modelKeyFor, loadModels, reloadIfMissed, canAnswer: () => answerable };
}
