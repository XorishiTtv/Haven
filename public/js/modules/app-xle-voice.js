// Admin-only Kokoro configuration and browser audio previews.
export default {
_bindXleVoice() {
  this._bindXleChannelVoice?.();
  const load = document.getElementById('xle-voice-load');
  if (!load || this._xleVoiceBound) return;
  this._xleVoiceBound = true;
  const byId = id => document.getElementById(id);
  load.addEventListener('click', async () => {
    if (this._xleVoiceDirty && !await this._showConfirmModal(t('xle_voice.discard'), '')) return;
    this._loadXleVoice();
  });
  document.querySelector('.settings-nav-item[data-target="section-xle"]')?.addEventListener('click', () => {
    if (!this._xleCategoriesBound && !this._xleVoiceLoaded) this._loadXleVoice();
  });
  byId('xle-voice-save').addEventListener('click', () => this._saveXleVoice());
  byId('xle-voice-check').addEventListener('click', () => this._testXleVoice(false));
  byId('xle-voice-preview').addEventListener('click', () => this._testXleVoice(true));
  for (const id of ['xle-voice-character', 'xle-voice-text']) {
    byId(id).addEventListener('input', () => {
      this._xleVoiceRevision = (this._xleVoiceRevision || 0) + 1;
      this._clearXleVoiceAudio();
      byId('xle-voice-message').textContent = '';
    });
  }
  byId('close-settings-btn')?.addEventListener('click', () => {
    this._xleVoiceRevision = (this._xleVoiceRevision || 0) + 1;
    this._clearXleVoiceAudio();
  });
  byId('xle-voice-form').addEventListener('input', () => {
    this._xleVoiceDirty = true;
    this._xleVoiceRevision = (this._xleVoiceRevision || 0) + 1;
    this._clearXleVoiceAudio();
    byId('xle-voice-message').textContent = t('xle_voice.unsaved');
    this._syncXleVoiceButtons();
  });
},
_clearXleVoiceAudio() {
  const audio = document.getElementById('xle-voice-audio');
  if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); audio.hidden = true; }
  if (this._xleVoiceAudioUrl) URL.revokeObjectURL(this._xleVoiceAudioUrl);
  this._xleVoiceAudioUrl = null;
},
_syncXleVoiceButtons() {
  const loaded = !!this._xleVoiceLoaded;
  const enabled = !!document.getElementById('xle-voice-enabled')?.checked;
  for (const id of ['xle-voice-load', 'xle-voice-save', 'xle-voice-check', 'xle-voice-preview']) {
    const button = document.getElementById(id);
    if (button) button.disabled = !this.user?.isAdmin || !!this._xleVoiceBusy ||
      (id !== 'xle-voice-load' && !loaded) ||
      (['xle-voice-check', 'xle-voice-preview'].includes(id) && (!enabled || this._xleVoiceDirty));
  }
},
async _xleVoiceRequest(path, options = {}) {
  const response = await fetch('/api/xle/voice/' + path, {
    ...options, cache: 'no-store', signal: AbortSignal.timeout(65000),
    headers: { Authorization: `Bearer ${this.token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) }
  });
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403
    ? 'access_denied' : response.status === 429 ? 'rate_limited' : 'failed');
  return response;
},
async _loadXleVoice() {
  if (!this.user?.isAdmin || this._xleVoiceBusy) return;
  this._xleVoiceBusy = true;
  this._syncXleVoiceButtons();
  const message = document.getElementById('xle-voice-message');
  message.textContent = t('xle_voice.loading');
  const token = this.token;
  try {
    const data = await (await this._xleVoiceRequest('settings')).json();
    if (!this.user?.isAdmin || this.token !== token) return;
    this._renderXleVoiceSettings(data);
    this._xleVoiceLoaded = true;
    this._xleVoiceDirty = false;
    this._xleVoiceSaved = data.settings;
    this._clearXleVoiceAudio();
    message.textContent = t('xle_voice.loaded');
  } catch { if (this.user?.isAdmin && this.token === token) message.textContent = t('xle_voice.load_failed'); }
  finally { this._xleVoiceBusy = false; this._syncXleVoiceButtons(); }
},
_renderXleVoiceSettings(data) {
  this._setXleChannelCharacters?.(data.characters);
  const byId = id => document.getElementById(id);
  byId('xle-voice-enabled').checked = data.settings.enabled;
  byId('xle-voice-endpoint').value = data.settings.endpoint;
  const cards = document.createDocumentFragment();
  const select = byId('xle-voice-character');
  select.replaceChildren();
  this._xleVoiceInputs = new Map();
  for (const character of data.characters) {
    const values = data.settings.characters[character.id];
    const card = document.createElement('div');
    card.className = 'xle-character';
    const heading = document.createElement('h6');
    heading.textContent = character.name;
    card.append(heading);
    const fields = {};
    for (const key of ['voice', 'speed', 'mode']) {
      const label = document.createElement('label');
      label.textContent = t(`xle_voice.${key}`);
      const field = document.createElement(key === 'mode' ? 'select' : 'input');
      field.id = `xle-voice-${character.id}-${key}`;
      label.htmlFor = field.id;
      if (key === 'mode') {
        for (const mode of ['speech', 'phonemes']) {
          const option = document.createElement('option');
          option.value = mode; option.textContent = t(`xle_voice.${mode}`); field.append(option);
        }
      } else {
        field.type = key === 'speed' ? 'number' : 'text';
        if (key === 'speed') { field.min = '0.5'; field.max = '2'; field.step = '0.05'; }
        else { field.maxLength = 400; field.spellcheck = false; }
      }
      field.value = String(values[key]);
      fields[key] = field;
      card.append(label, field);
    }
    this._xleVoiceInputs.set(character.id, fields);
    cards.append(card);
    const option = document.createElement('option');
    option.value = character.id; option.textContent = character.name; select.append(option);
  }
  byId('xle-voice-mappings').replaceChildren(cards);
},
async _saveXleVoice() {
  if (!this.user?.isAdmin || this._xleVoiceBusy || !this._xleVoiceLoaded) return;
  const byId = id => document.getElementById(id);
  const settings = { version: 1, enabled: byId('xle-voice-enabled').checked,
    endpoint: byId('xle-voice-endpoint').value.trim(), characters: {} };
  for (const [id, fields] of this._xleVoiceInputs) {
    settings.characters[id] = { voice: fields.voice.value.trim(), speed: Number(fields.speed.value), mode: fields.mode.value };
  }
  this._xleVoiceBusy = true;
  this._syncXleVoiceButtons();
  const token = this.token, revision = this._xleVoiceRevision;
  try {
    const data = await (await this._xleVoiceRequest('settings', { method: 'PUT', body: JSON.stringify(settings) })).json();
    if (!this.user?.isAdmin || this.token !== token) return;
    this._xleVoiceSaved = data.settings;
    if (this._xleVoiceRevision === revision) {
      this._xleVoiceDirty = false;
      byId('xle-voice-endpoint').value = data.settings.endpoint;
      byId('xle-voice-message').textContent = t('xle_voice.saved');
    }
  } catch { if (this.user?.isAdmin && this.token === token) byId('xle-voice-message').textContent = t('xle_voice.save_failed'); }
  finally { this._xleVoiceBusy = false; this._syncXleVoiceButtons(); }
},
async _testXleVoice(preview) {
  if (!this.user?.isAdmin || this._xleVoiceBusy || this._xleVoiceDirty || !this._xleVoiceSaved?.enabled) return;
  const byId = id => document.getElementById(id), text = byId('xle-voice-text').value;
  if (preview && (!text.trim() || text.length > 230)) {
    byId('xle-voice-message').textContent = t('xle_voice.text_required'); return;
  }
  this._xleVoiceBusy = true;
  this._syncXleVoiceButtons();
  this._clearXleVoiceAudio();
  const token = this.token, revision = this._xleVoiceRevision;
  byId('xle-voice-message').textContent = t(preview ? 'xle_voice.generating' : 'xle_voice.connecting');
  try {
    const response = await this._xleVoiceRequest(preview
      ? 'preview/' + encodeURIComponent(byId('xle-voice-character').value) : 'check', {
      method: 'POST', ...(preview ? { body: JSON.stringify({ text }) } : {})
    });
    const result = preview ? await response.blob() : await response.json();
    if (!this.user?.isAdmin || this.token !== token || this._xleVoiceRevision !== revision) return;
    if (preview) {
      this._xleVoiceAudioUrl = URL.createObjectURL(result);
      const audio = byId('xle-voice-audio');
      audio.src = this._xleVoiceAudioUrl; audio.hidden = false;
      byId('xle-voice-message').textContent = t(response.headers.get('X-XLE-Voice-Route') === 'speech-fallback'
        ? 'xle_voice.fallback_ready' : 'xle_voice.preview_ready');
    } else {
      byId('xle-voice-message').textContent = t('xle_voice.connected', { count: result.voices.length })
        + ' ' + result.voices.join(', ');
    }
  } catch (err) {
    if (this.user?.isAdmin && this.token === token && this._xleVoiceRevision === revision) {
      byId('xle-voice-message').textContent = t(['access_denied', 'rate_limited'].includes(err.message)
        ? `xle.${err.message}` : 'xle_voice.failed');
    }
  } finally { this._xleVoiceBusy = false; this._syncXleVoiceButtons(); }
}
};
