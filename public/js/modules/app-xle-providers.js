// Write-only API key fields. Never place credentials in browser storage.
export default {
_bindXleProviders() {
  const load = document.getElementById('xle-provider-load');
  if (!load || this._xleProvidersBound) return;
  this._xleProvidersBound = true;
  load.addEventListener('click', () => this._loadXleProviders());
  document.getElementById('xle-provider-save').addEventListener('click', () => this._saveXleProviders());
  document.querySelector('.settings-nav-item[data-target="section-xle"]')?.addEventListener('click', () => {
    if (!this._xleCategoriesBound && !this._xleProvidersLoaded) this._loadXleProviders();
  });
  document.getElementById('close-settings-btn')?.addEventListener('click', () => this._clearXleKeys());
  const modal = document.getElementById('settings-modal');
  if (modal && typeof MutationObserver !== 'undefined') {
    new MutationObserver(() => {
      if (modal.style.display === 'none') this._clearXleKeys();
    }).observe(modal, { attributes: true, attributeFilter: ['style'] });
  }
},
_clearXleKeys() {
  for (const id of ['openai', 'xai']) {
    const input = document.getElementById(`xle-provider-${id}-key`);
    if (input) input.value = '';
  }
},
_syncXleProviderControls() {
  for (const suffix of ['save', 'direct', 'openai-fields', 'xai-fields']) {
    const element = document.getElementById('xle-provider-' + suffix);
    if (element) element.disabled = !!this._xleProviderBusy || !this._xleProvidersLoaded;
  }
  const load = document.getElementById('xle-provider-load');
  if (load) load.disabled = !!this._xleProviderBusy;
},
_renderXleProviders(data) {
  document.getElementById('xle-provider-direct').checked = data.direct_enabled;
  for (const id of ['openai', 'xai']) {
    document.getElementById(`xle-provider-${id}-model`).value = data.providers[id].model;
    document.getElementById(`xle-provider-${id}-status`).textContent = t(data.providers[id].key_configured
      ? 'xle_providers.key_set' : 'xle_providers.key_missing');
    document.getElementById(`xle-provider-${id}-remove`).checked = false;
  }
  this._clearXleKeys();
  document.getElementById('xle-provider-message').textContent = t(data.gateway_configured
    ? 'xle_providers.gateway_priority' : 'xle_providers.loaded');
},
async _loadXleProviders() {
  if (!this.user?.isAdmin || this._xleProviderBusy) return;
  this._xleProviderBusy = true;
  this._syncXleProviderControls();
  const token = this.token;
  try {
    const response = await fetch('/api/xle/providers/settings', {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error('Unavailable');
    const data = await response.json();
    if (!this.user?.isAdmin || this.token !== token) return;
    this._renderXleProviders(data);
    this._xleProvidersLoaded = true;
  } catch {
    if (this.user?.isAdmin && this.token === token) document.getElementById('xle-provider-message').textContent = t('xle_providers.failed');
  } finally { this._xleProviderBusy = false; this._syncXleProviderControls(); }
},
async _saveXleProviders() {
  if (!this.user?.isAdmin || this._xleProviderBusy || !this._xleProvidersLoaded) return;
  const byId = id => document.getElementById(id);
  const input = { direct_enabled: byId('xle-provider-direct').checked, providers: {} };
  for (const id of ['openai', 'xai']) {
    const key = byId(`xle-provider-${id}-key`).value.trim();
    input.providers[id] = { model: byId(`xle-provider-${id}-model`).value.trim(),
      remove_key: byId(`xle-provider-${id}-remove`).checked,
      ...(key ? { key } : {}) };
  }
  if (Object.values(input.providers).some(provider => provider.key) && window.location.protocol !== 'https:') {
    this._clearXleKeys();
    byId('xle-provider-message').textContent = t('xle_providers.https_required'); return;
  }
  const token = this.token;
  this._xleProviderBusy = true;
  this._syncXleProviderControls();
  try {
    const response = await fetch('/api/xle/providers/settings', {
      method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input), cache: 'no-store', signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error('Unavailable');
    const data = await response.json();
    if (!this.user?.isAdmin || this.token !== token) return;
    this._renderXleProviders(data);
    byId('xle-provider-message').textContent = t('xle_providers.saved');
    this._loadXleStatus();
  } catch {
    if (this.user?.isAdmin && this.token === token) byId('xle-provider-message').textContent = t('xle_providers.failed');
  } finally {
    this._clearXleKeys();
    this._xleProviderBusy = false;
    this._syncXleProviderControls();
  }
}
};
