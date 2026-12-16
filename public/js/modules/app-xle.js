// XLE status and local checks are read-only. Kokoro controls bind separately.
export default {
_bindXleSettings() {
  this._bindXleRequestControls?.();
  this._bindXleCategories?.();
  this._bindXleCompanions?.();
  this._bindXleAccess?.();
  this._bindXleExchange?.();
  this._bindXleMemory?.();
  this._bindXleProfiles?.();
  this._bindXleChat?.();
  this._bindXleProviders?.();
  this._bindXleVoice?.();
  const refresh = document.getElementById('xle-refresh');
  if (!refresh || this._xleSettingsBound) return;
  this._xleSettingsBound = true;
  refresh.addEventListener('click', () => this._loadXleStatus());
  document.getElementById('xle-run-checks')
    ?.addEventListener('click', () => this._runXleChecks());
  document.querySelector('.settings-nav-item[data-target="section-xle"]')
    ?.addEventListener('click', () => this._loadXleStatus());
},

async _runXleChecks() {
  const button = document.getElementById('xle-run-checks');
  const message = document.getElementById('xle-checks-message');
  const results = document.getElementById('xle-checks-results');
  if (!button || !message || !results) return;
  if (!this.user?.isAdmin) {
    results.replaceChildren();
    message.textContent = '';
    return;
  }
  if (this._xleChecksLoading) return;
  this._xleChecksLoading = true;
  button.disabled = true;
  results.setAttribute('aria-busy', 'true');
  results.replaceChildren();
  message.textContent = t('xle.checks_loading');
  const token = this.token;
  try {
    const response = await fetch('/api/xle/diagnostics', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store', signal: AbortSignal.timeout(10000)
    });
    if (response.status === 401 || response.status === 403) throw new Error('access');
    if (response.status === 429) throw new Error('limited');
    if (!response.ok) throw new Error('unavailable');
    const report = await response.json();
    if (!this.user?.isAdmin || this.token !== token) return;
    if (!Array.isArray(report.characters) || typeof report.passed !== 'boolean') {
      throw new Error('unavailable');
    }
    this._renderXleChecks(report, results);
    message.textContent = t(report.passed ? 'xle.checks_passed' : 'xle.checks_attention');
  } catch (err) {
    if (this.user?.isAdmin && this.token === token) {
      results.replaceChildren();
      message.textContent = t(err.message === 'access' ? 'xle.access_denied'
        : err.message === 'limited' ? 'xle.rate_limited' : 'xle.checks_unavailable');
    }
  } finally {
    if (!this.user?.isAdmin || this.token !== token) {
      results.replaceChildren();
      message.textContent = '';
    }
    this._xleChecksLoading = false;
    button.disabled = false;
    results.removeAttribute('aria-busy');
  }
},

_renderXleChecks(report, target) {
  const cards = document.createElement('div');
  cards.className = 'xle-characters';
  for (const character of report.characters) {
    const card = document.createElement('article');
    card.className = 'xle-character';
    const heading = document.createElement('h6');
    heading.textContent = character.name;
    const list = document.createElement('ul');
    for (const check of ['lore', 'identity', 'channel', 'active', 'moderation', 'voice']) {
      if (typeof character.checks?.[check] !== 'boolean') throw new Error('unavailable');
      const row = document.createElement('li');
      const optional=character.optional_checks?.includes(check) && character.checks.identity && !character.checks[check];
      row.textContent = t(`xle.check_${check}_${optional?'optional':character.checks[check] ? 'pass' : 'fail'}`);
      list.append(row);
    }
    const states=['awaiting_member','access_disabled','ready','unavailable','muted'];
    if(states.includes(character.companion?.state)){const status=document.createElement('li');status.textContent=t(`xle.companion_${character.companion.state}`);list.append(status);}
    card.append(heading, list);
    cards.append(card);
  }
  if (!report.characters.length) {
    const empty = document.createElement('p');
    empty.textContent = t('xle.no_characters');
    cards.append(empty);
  }
  target.replaceChildren(cards);
},

async _loadXleStatus() {
  const section = document.getElementById('section-xle');
  const message = document.getElementById('xle-message');
  const results = document.getElementById('xle-results');
  const refresh = document.getElementById('xle-refresh');
  if (!section || !message || !results || !refresh) return;
  // A status refresh invalidates earlier check results, which are point-in-time.
  if (!this._xleChecksLoading) {
    document.getElementById('xle-checks-results')?.replaceChildren();
    const checksMessage = document.getElementById('xle-checks-message');
    if (checksMessage) checksMessage.textContent = '';
  }
  // Clear previous data if privileges changed, including during a pending load.
  if (!this.user?.isAdmin) {
    results.replaceChildren();
    message.textContent = '';
    section.hidden = true;
    return;
  }
  section.hidden = false;
  if (this._xleLoading) return;
  this._xleLoading = true;
  refresh.disabled = true;
  section.setAttribute('aria-busy', 'true');
  results.replaceChildren();
  message.textContent = t('xle.loading');
  const token = this.token;
  try {
    const read = async path => {
      const response = await fetch(path, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store', signal: AbortSignal.timeout(10000)
      });
      if (response.status === 401 || response.status === 403) throw new Error('access');
      if (response.status === 429) throw new Error('limited');
      if (!response.ok) throw new Error('unavailable');
      return response.json();
    };
    const [status, roster] = await Promise.all([
      read('/api/xle/status'), read('/api/xle/characters')
    ]);
    if (!this.user?.isAdmin || this.token !== token) return;
    if (typeof status.enabled !== 'boolean' || !status.providers ||
        !Array.isArray(roster.characters)) throw new Error('unavailable');
    this._renderXleStatus(status, roster.characters, results);
    message.textContent = t('xle.updated');
  } catch (err) {
    if (this.user?.isAdmin && this.token === token) {
      const key = err.message === 'access' ? 'access_denied'
        : err.message === 'limited' ? 'rate_limited' : 'unavailable';
      message.textContent = t(`xle.${key}`);
    }
  } finally {
    if (!this.user?.isAdmin || this.token !== token) {
      results.replaceChildren();
      message.textContent = '';
    }
    this._xleLoading = false;
    refresh.disabled = false;
    section.removeAttribute('aria-busy');
  }
},

_renderXleStatus(status, characters, target) {
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = String(text);
    if (className) element.className = className;
    return element;
  };
  const list = (entries, className) => {
    const element = node('dl', undefined, className);
    for (const [label, value] of entries) {
      const row = node('div');
      row.append(node('dt', label), node('dd', value));
      element.append(row);
    }
    return element;
  };
  const fragment = document.createDocumentFragment();
  fragment.append(list([
    [t('xle.engine'), t(status.enabled ? 'xle.enabled' : 'xle.disabled')],
    [t('xle.provisioned'), t('xle.provisioned_count', {
      count: characters.filter(c => c.provisioned).length, total: characters.length
    })]
  ], 'xle-summary'));

  const providers = ['openai', 'xai'].map(id => status.providers[id]);
  const gateway = providers.some(p => p?.transport === 'gateway');
  const direct = providers.some(p => p?.direct_egress_enabled);
  fragment.append(node('p', t(gateway ? 'xle.gateway_configured'
    : direct ? 'xle.direct_enabled' : 'xle.gateway_missing'), 'xle-connection'));
  fragment.append(list(['openai', 'xai'].map(id => {
    const provider = status.providers[id];
    const state = provider?.transport === 'gateway' ? 'via_gateway'
      : !provider?.configured ? 'not_configured'
      : provider.direct_egress_enabled ? 'direct_ready' : 'direct_blocked';
    return [id === 'openai' ? 'OpenAI' : 'xAI', t(`xle.${state}`)];
  }), 'xle-providers'));

  this._setXleMemoryCharacters?.(characters);
  const cards = node('div', undefined, 'xle-characters');
  for (const character of characters) {
    const card = node('article', undefined, 'xle-character');
    card.append(node('h6', character.name));
    card.append(list([
      [t('xle.character_id'), character.id],
      [t('xle.role'), character.role],
      [t('xle.provider'), character.provider === 'openai' ? 'OpenAI' : 'xAI'],
      [t('xle.character_state'), t(character.enabled ? 'xle.enabled' : 'xle.disabled')],
      [t('xle.binding'), t(character.provisioned ? 'xle.provisioned_yes' : 'xle.provisioned_no')],
      [t('xle.channel_id'), character.channel_id ?? t('xle.unassigned')],
      [t('xle.webhook_id'), character.webhook_id ?? t('xle.unassigned')]
    ], 'xle-character-details'));
    cards.append(card);
  }
  if (!characters.length) cards.append(node('p', t('xle.no_characters'), 'muted-text'));
  fragment.append(cards);
  target.replaceChildren(fragment);
}
};
