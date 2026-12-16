// Explicit administrator actions only; never joins or speaks on page load.
export default {
_bindXleChannelVoice() {
  const byId = id => document.getElementById('xle-channel-' + id);
  if (!byId('load') || this._xleChannelVoiceBound) return;
  this._xleChannelVoiceBound = true;
  byId('load').addEventListener('click', () => this._loadXleVoiceChannels());
  byId('character').addEventListener('change', () => {
    byId('rooms').replaceChildren();
    byId('message').textContent = t('xle_channel.load_hint');
  });
  for (const action of ['join', 'speak', 'stop', 'leave']) {
    byId(action).addEventListener('click', () => this._actXleChannelVoice(action));
  }
},
_setXleChannelCharacters(characters) {
  const select = document.getElementById('xle-channel-character');
  if (!select) return;
  const previous = select.value;
  select.replaceChildren();
  for (const character of characters) {
    const option = document.createElement('option');
    option.value = character.id; option.textContent = character.name; select.append(option);
  }
  if (characters.some(c => c.id === previous)) select.value = previous;
},
async _loadXleVoiceChannels() {
  if (!this.user?.isAdmin || this._xleChannelLoading) return;
  this._xleChannelLoading = true;
  const byId = id => document.getElementById('xle-channel-' + id);
  const id = byId('character').value, token = this.token;
  byId('load').disabled = true;
  byId('message').textContent = t('xle_channel.loading');
  byId('rooms').replaceChildren();
  try {
    const data = await (await this._xleVoiceRequest('channels/' + encodeURIComponent(id))).json();
    if (!this.user?.isAdmin || this.token !== token || byId('character').value !== id) return;
    for (const channel of data.channels) {
      const option = document.createElement('option');
      option.value = channel.code; option.textContent = channel.name; byId('rooms').append(option);
    }
    if (data.connected) byId('rooms').value = data.channel_code;
    byId('message').textContent = t(data.connected ? 'xle_channel.connected'
      : data.channels.length ? 'xle_channel.ready' : 'xle_channel.empty');
  } catch {
    if (this.user?.isAdmin && this.token === token && byId('character').value === id) byId('message').textContent = t('xle_channel.failed');
  } finally { this._xleChannelLoading = false; byId('load').disabled = false; }
},
async _actXleChannelVoice(action) {
  if (!this.user?.isAdmin || (this._xleChannelBusy && !['stop', 'leave'].includes(action))) return;
  const byId = id => document.getElementById('xle-channel-' + id);
  const id = byId('character').value, token = this.token;
  if (!id || (action === 'join' && !byId('rooms').value)) {
    byId('message').textContent = t('xle_channel.load_hint'); return;
  }
  if (action === 'speak' && (this._xleVoiceDirty || !byId('text').value.trim() || byId('text').value.length > 230)) {
    byId('message').textContent = t('xle_channel.text_hint'); return;
  }
  const body = action === 'join' ? { channel_code: byId('rooms').value }
    : action === 'speak' ? { text: byId('text').value } : {};
  const epoch = this._xleChannelEpoch = (this._xleChannelEpoch || 0) + 1;
  this._xleChannelBusy = true;
  byId('join').disabled = byId('speak').disabled = true;
  byId('message').textContent = t('xle_channel.working');
  try {
    await this._xleVoiceRequest(`session/${encodeURIComponent(id)}/${action}`, {
      method: 'POST', body: JSON.stringify(body)
    });
    if (this.user?.isAdmin && this.token === token && byId('character').value === id && epoch === this._xleChannelEpoch) {
      byId('message').textContent = t(`xle_channel.${action}_done`);
    }
  } catch {
    if (this.user?.isAdmin && this.token === token && byId('character').value === id && epoch === this._xleChannelEpoch) {
      byId('message').textContent = t('xle_channel.failed');
    }
  } finally {
    if (epoch === this._xleChannelEpoch) {
      this._xleChannelBusy = false; byId('join').disabled = byId('speak').disabled = false;
    }
  }
}
};
