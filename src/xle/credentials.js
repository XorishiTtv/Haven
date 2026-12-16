'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { PROVIDERS } = require('./providers');

// DPAPI binds encrypted data to the Windows account running Haven.
// Payloads travel through stdin, never command arguments, logs or shell expansion.
function dpapi(payload, decrypt = false) {
  if (process.platform !== 'win32') return Promise.reject(new Error('Windows credential protection unavailable'));
  const operation = decrypt ? 'Unprotect' : 'Protect';
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; ` +
    `$b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ` +
    `$r=[Security.Cryptography.ProtectedData]::${operation}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); ` +
    `[Console]::Out.Write([Convert]::ToBase64String($r))`;
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '', finished = false;
    const timer = setTimeout(() => { child.kill(); done(new Error('Credential protection timed out')); }, 15000);
    const done = error => {
      if (finished) return; finished = true; clearTimeout(timer);
      if (error) reject(new Error('Windows credential protection failed'));
      else resolve(Buffer.from(output.trim(), 'base64'));
    };
    child.on('error', () => done(new Error('Credential protection failed')));
    child.stdin.on('error', () => done(new Error('Credential protection failed')));
    child.stdout.on('data', data => {
      output += data.toString('ascii');
      if (output.length > 131072) { child.kill(); done(new Error('Credential protection failed')); }
    });
    child.on('close', code => done(code === 0 ? null : new Error('Credential protection failed')));
    child.stdin.end(Buffer.from(payload).toString('base64'));
  });
}

class CredentialStore {
  constructor(file, { env = process.env, protect = value => dpapi(value), unprotect = value => dpapi(value, true) } = {}) {
    Object.assign(this, { file, env, protect, unprotect });
    this.pending = null;
    this.saving = false;
  }
  async state() {
    if (!this.pending) this.pending = (async () => {
      try {
        const stat = fs.lstatSync(this.file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 131072) throw new Error('Invalid credential file');
        const envelope = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (envelope.version !== 1 || typeof envelope.protected !== 'string') throw new Error('Invalid credential file');
        const value = JSON.parse((await this.unprotect(Buffer.from(envelope.protected, 'base64'))).toString('utf8'));
        if (typeof value.direct_enabled !== 'boolean' || !value.providers) throw new Error('Invalid credentials');
        return value;
      } catch (err) {
        if (err.code === 'ENOENT') return { direct_enabled: this.env.XLE_ALLOW_DIRECT_AI_EGRESS === 'true', providers: {} };
        throw new Error('Private AI credentials unavailable');
      }
    })().catch(error => { this.pending = null; throw error; });
    return this.pending;
  }
  async environment() {
    const state = await this.state();
    const env = { ...this.env, XLE_ALLOW_DIRECT_AI_EGRESS: String(state.direct_enabled) };
    for (const [id, definition] of Object.entries(PROVIDERS)) {
      const saved = state.providers[id];
      if (saved?.key !== undefined) env[definition.key] = saved.key;
      if (saved?.model !== undefined) env[definition.model] = saved.model;
    }
    return env;
  }
  async status() {
    const env = await this.environment();
    return { direct_enabled: env.XLE_ALLOW_DIRECT_AI_EGRESS === 'true',
      gateway_configured: !!(env.XLE_GATEWAY_URL || env.XLE_GATEWAY_TOKEN),
      providers: Object.fromEntries(Object.entries(PROVIDERS).map(([id, definition]) => [id, {
        key_configured: !!env[definition.key], model: env[definition.model] || ''
      }])) };
  }
  async save(input, assertAccess = () => {}) {
    assertAccess();
    if (this.saving) throw new Error('Credential update busy');
    if (!input || typeof input.direct_enabled !== 'boolean' || !input.providers ||
        Object.keys(input).some(key => !['direct_enabled', 'providers'].includes(key)) ||
        Object.keys(input.providers).some(id => !Object.hasOwn(PROVIDERS, id))) throw new Error('Invalid credential settings');
    this.saving = true;
    let temp;
    try {
      const previous = await this.state();
      const next = { direct_enabled: input.direct_enabled, providers: structuredClone(previous.providers) };
      for (const [id, update] of Object.entries(input.providers)) {
        if (!update || Object.keys(update).some(key => !['model', 'key', 'remove_key'].includes(key)) ||
            (update.model !== undefined && (typeof update.model !== 'string' || update.model.length > 120 || !/^[a-zA-Z0-9._:/-]*$/.test(update.model))) ||
            (update.key !== undefined && (typeof update.key !== 'string' || update.key.length < 10 || update.key.length > 2048 || !/^[\x21-\x7e]+$/.test(update.key))) ||
            (update.remove_key !== undefined && typeof update.remove_key !== 'boolean') ||
            (update.remove_key && update.key)) throw new Error('Invalid credential settings');
        const entry = next.providers[id] || {};
        if (update.key !== undefined) entry.key = update.key;
        if (update.remove_key) entry.key = ''; // Also suppress an environment key until replaced.
        if (update.model !== undefined) entry.model = update.model;
        next.providers[id] = entry;
      }
      const encrypted = await this.protect(Buffer.from(JSON.stringify(next)));
      assertAccess();
      temp = `${this.file}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ version: 1, protected: encrypted.toString('base64') }) + '\n', { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, this.file); temp = null;
      this.pending = Promise.resolve(next);
      return this.status();
    } finally {
      this.saving = false;
      if (temp) try { fs.unlinkSync(temp); } catch { /* no secret plaintext was written */ }
    }
  }
}
module.exports = { CredentialStore, dpapi };
