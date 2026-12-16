'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const net = require('node:net');
const { detectAudioFormat } = require('../botAudio');

// Owner-supplied streamer.bot mixes. No address or credential is bundled.
const VOICES = Object.freeze({
  gnisu: 'af_nova(1.2)+af_heart(0.7)+jf_tebukuro(0.5)',
  da_scribe: 'af_kore(1.0)+jf_nezumi(1.0)+jf_alpha(0.6)',
  gnije: 'af_heart(1.0)',
  zytheris: 'af_nicole(1.0)+jf_nezumi(0.7)+af_heart(0.5)',
  tachiagarithevoid: 'am_fenrir(1.0)+am_puck(1.0)+bm_fable(0.9)',
  noxie: 'am_fenrir(0.9)+bf_lily(0.5)+bm_fable(0.9)'
});

function endpointOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid Kokoro LAN address'); }
  const parts = url.hostname.split('.').map(Number);
  const privateIp = net.isIP(url.hostname) === 4 && (parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168));
  if (!privateIp || !['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash ||
      !['/', '/v1', '/v1/'].includes(url.pathname)) throw new Error('Invalid Kokoro LAN address');
  return url.origin;
}

function defaults(characters) {
  return { version: 1, enabled: false, endpoint: '', characters: Object.fromEntries(characters.map(c =>
    [c.id, { voice: VOICES[c.id] || 'af_heart', speed: 1,
      mode: c.id === 'gnije' ? 'phonemes' : 'speech' }])) };
}

function validateSettings(value, characters) {
  if (!value || typeof value.enabled !== 'boolean' || typeof value.endpoint !== 'string' ||
      (value.version !== undefined && value.version !== 1) ||
      !value.characters || Array.isArray(value.characters) ||
      Object.keys(value).some(key => !['version', 'enabled', 'endpoint', 'characters'].includes(key)) ||
      Object.keys(value.characters).some(id => !characters.some(c => c.id === id))) {
    throw new Error('Invalid Kokoro settings');
  }
  const settings = { version: 1, enabled: value.enabled,
    endpoint: value.endpoint.trim() ? endpointOrigin(value.endpoint.trim()) : '', characters: {} };
  if (settings.enabled && !settings.endpoint) throw new Error('Kokoro LAN address required');
  for (const character of characters) {
    const entry = value.characters[character.id];
    if (!entry || typeof entry.voice !== 'string' || entry.voice.length > 400 ||
        !/^[a-z][a-z0-9_]*(?:\(\d+(?:\.\d+)?\))?(?:\+[a-z][a-z0-9_]*(?:\(\d+(?:\.\d+)?\))?){0,7}$/.test(entry.voice) ||
        typeof entry.speed !== 'number' || entry.speed < 0.5 || entry.speed > 2 || !Number.isFinite(entry.speed) ||
        !['speech', 'phonemes'].includes(entry.mode) ||
        Object.keys(entry).some(key => !['voice', 'speed', 'mode'].includes(key))) {
      throw new Error('Invalid Kokoro character voice');
    }
    if ([...entry.voice.matchAll(/\((\d+(?:\.\d+)?)\)/g)].some(match => Number(match[1]) <= 0 || Number(match[1]) > 10)) {
      throw new Error('Invalid Kokoro voice weight');
    }
    settings.characters[character.id] = { voice: entry.voice, speed: entry.speed, mode: entry.mode };
  }
  return settings;
}

function readSettings(file, characters) {
  if (!file) throw new Error('Kokoro settings unavailable');
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw new Error('Invalid Kokoro settings file');
    const saved=JSON.parse(fs.readFileSync(file,'utf8'));
    // Older saved mixes lack newly registered personal companions. Do not rewrite them.
    if(saved?.characters && typeof saved.characters==='object' && !Array.isArray(saved.characters)) {
      const fallback=defaults(characters);
      for(const character of characters)if(character.voice_optional && !Object.hasOwn(saved.characters,character.id))saved.characters[character.id]=fallback.characters[character.id];
    }
    return validateSettings(saved,characters);
  } catch (err) {
    if (err.code === 'ENOENT') return defaults(characters);
    throw err;
  }
}

function saveSettings(file, value, characters) {
  if (!file) throw new Error('Kokoro settings unavailable');
  const settings = validateSettings(value, characters);
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Error('Invalid Kokoro settings file');
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(settings, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    try { fs.unlinkSync(temp); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  return settings;
}

async function boundedBody(response, max) {
  if (!response.ok) { await response.body?.cancel(); throw new Error('Kokoro request failed'); }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty Kokoro response');
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw new Error('Kokoro response too large');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function createClient(settings, fetchImpl = globalThis.fetch) {
  if (!settings.enabled) throw new Error('Kokoro is disabled');
  const origin = endpointOrigin(settings.endpoint);
  // One deadline covers phonemize, generation and any Kokoro-only fallback.
  const signal = AbortSignal.timeout(60000);
  const request = (route, body, max = 131072) => fetchImpl(origin + route, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal,
    headers: { Accept: route === '/dev/generate_from_phonemes' ? 'audio/wav' : '*/*',
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  }).then(response => boundedBody(response, max));
  const json = async (route, body) => {
    try { return JSON.parse((await request(route, body)).toString('utf8')); }
    catch { throw new Error('Invalid Kokoro response'); }
  };
  const audio = async (route, body) => {
    const bytes = await request(route, body, 10 * 1024 * 1024);
    const format = detectAudioFormat(bytes.subarray(0, 12));
    if (!format || !['.mp3', '.wav'].includes(format.extension)) throw new Error('Invalid Kokoro audio');
    return { bytes, mime: format.mime };
  };
  return {
    async voices() {
      const body = await json('/v1/audio/voices');
      if (!Array.isArray(body.voices) || body.voices.length > 2048) throw new Error('Invalid Kokoro voices');
      return body.voices.map(voice => typeof voice === 'string' ? voice : voice?.id)
        .filter(voice => typeof voice === 'string' && /^[a-z][a-z0-9_]{0,99}$/.test(voice));
    },
    async preview(id, text) {
      const entry = settings.characters[id];
      if (!entry || typeof text !== 'string' || !text.trim() || text.length > 230) throw new Error('Invalid voice preview');
      if (entry.mode === 'phonemes') {
        try {
          const result = await json('/dev/phonemize', { text: text.trim(), language: 'a' });
          if (typeof result.phonemes !== 'string' || !result.phonemes || result.phonemes.length > 16000) throw new Error('Invalid phonemes');
          const primary = await audio('/dev/generate_from_phonemes', {
            phonemes: result.phonemes, voice: entry.voice.replace(/\(1(?:\.0+)?\)$/, '')
          });
          return { ...primary, route: 'phonemes' };
        } catch {
          if (signal.aborted) throw new Error('Kokoro preview timed out');
          // Match the owner's script: fallback stays on the saved Kokoro host.
        }
      }
      return { ...await audio('/v1/audio/speech', { model: 'kokoro', input: text.trim(),
        voice: entry.voice, speed: entry.speed, response_format: 'mp3' }),
        route: entry.mode === 'phonemes' ? 'speech-fallback' : 'speech' };
    }
  };
}

module.exports = { defaults, endpointOrigin, validateSettings, readSettings, saveSettings, createClient };
