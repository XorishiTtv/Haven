'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getAccessibleVoiceChannels, getBotVoiceAccessFailure } = require('../botVoice');
const { inspectAudioFile } = require('../botAudio');
const kokoro = require('./kokoro');

class XleVoiceSessions {
  constructor({ db, connect, getState, getAudioManager, audioDir, voiceConfigFile, readConfig,
    channelsFor = getAccessibleVoiceChannels, accessFailure = getBotVoiceAccessFailure,
    inspect = inspectAudioFile, createClient = kokoro.createClient }) {
    Object.assign(this, { db, connect, getState, getAudioManager, audioDir, voiceConfigFile,
      readConfig, channelsFor, accessFailure, inspect, createClient });
    this.sessions = new Map();
    this.joining = new Set();
    this.generating = false;
  }

  character(id) {
    const config = this.readConfig();
    if (!config.enabled || !config.characters.some(c => c.id === id && c.enabled)) throw new Error('Character unavailable');
    const bot = this.db.prepare(`SELECT w.* FROM xle_characters x JOIN webhooks w ON w.id = x.webhook_id
      WHERE x.character_id = ?`).get(id);
    if (!bot || this.accessFailure(this.db, bot.id, [], bot.token)) throw new Error('Bot voice access unavailable');
    return bot;
  }

  channels(id) {
    const bot = this.character(id);
    const session = this.sessions.get(id);
    return { channels: this.channelsFor(this.db, bot).filter(c => c.voice_enabled !== 0)
      .map(c => ({ code: c.code, name: c.name })),
    connected: !!session?.socket.connected, channel_code: session?.socket.connected ? session.channelCode : null };
  }

  assertSession(id, session, assertAdmin) {
    assertAdmin();
    const bot = this.character(id);
    if (this.sessions.get(id) !== session || !session.socket.connected ||
        session.token !== bot.token || session.webhookId !== bot.id ||
        this.accessFailure(this.db, bot.id, [session.channelCode], session.token) ||
        this.getState()?.voiceUsers?.get(session.channelCode)?.get(-bot.id)?.socketId !== session.socket.id) {
      throw new Error('Bot left or lost voice access');
    }
    return bot;
  }

  async join(id, code, assertAdmin) {
    if (this.joining.has(id)) throw new Error('Voice operation busy');
    assertAdmin();
    const bot = this.character(id);
    if (!this.channelsFor(this.db, bot).some(c => c.code === code && c.voice_enabled !== 0)) throw new Error('Channel unavailable');
    const previous = this.sessions.get(id);
    for (const room of this.getState()?.voiceUsers?.values() || []) {
      const entry = room.get(-bot.id);
      if (entry && entry.socketId !== previous?.socket.id) throw new Error('Bot already connected elsewhere');
    }
    if (previous?.socket.connected && previous.channelCode === code) {
      this.assertSession(id, previous, assertAdmin);
      return { connected: true, channel_code: code };
    }
    // Let Haven's existing join handler check capacity before leaving the old room.
    if (previous?.socket.connected) {
      this.assertSession(id, previous, assertAdmin);
      this.joining.add(id);
      let moved = false;
      try {
        await new Promise((resolve, reject) => previous.socket.timeout(8000).emit('voice-join', { code }, (error, result) => {
          if (error || !result?.success) reject(new Error('Unable to join voice channel'));
          else resolve();
        }));
        moved = true;
        previous.channelCode = code;
        previous.generation++;
        this.assertSession(id, previous, assertAdmin);
        return { connected: true, channel_code: code };
      } catch (err) {
        if (moved && this.sessions.get(id) === previous) this.leave(id);
        throw err;
      } finally { this.joining.delete(id); }
    }
    const socket = this.connect(bot.token);
    this.joining.add(id);
    this.leave(id);
    const session = { socket, webhookId: bot.id, token: bot.token, channelCode: code, generation: 0 };
    this.sessions.set(id, session);
    socket.on('disconnect', () => {
      if (this.sessions.get(id) === session) {
        this.sessions.delete(id);
        session.generation++;
        this.getAudioManager()?.stopWebhook(bot.id);
      }
    });
    socket.on('voice-kicked', () => socket.disconnect());
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('Bot connection timed out')), 8000);
        const finish = error => {
          clearTimeout(timer); socket.off('connect', connected); socket.off('connect_error', failed);
          error ? reject(error) : resolve();
        };
        const connected = () => finish();
        const failed = () => finish(new Error('Bot connection failed'));
        socket.once('connect', connected); socket.once('connect_error', failed); socket.connect();
      });
      assertAdmin();
      if (this.sessions.get(id) !== session) throw new Error('Voice join cancelled');
      await new Promise((resolve, reject) => socket.timeout(8000).emit('voice-join', { code }, (error, result) => {
        if (error || !result?.success) reject(new Error('Unable to join voice channel'));
        else resolve();
      }));
      this.assertSession(id, session, assertAdmin);
      return { connected: true, channel_code: code };
    } catch (err) {
      if (this.sessions.get(id) === session) this.leave(id);
      socket.disconnect();
      throw err;
    } finally { this.joining.delete(id); }
  }

  stop(id) {
    const session = this.sessions.get(id);
    if (!session) return { stopped: false };
    session.generation++;
    this.getAudioManager()?.stopWebhook(session.webhookId);
    return { stopped: true };
  }

  leave(id) {
    this.stop(id);
    const session = this.sessions.get(id);
    if (session) {
      this.sessions.delete(id);
      session.socket.disconnect();
    }
    return { connected: false };
  }

  async speak(id, text, assertAdmin) {
    if (typeof text !== 'string' || !text.trim() || text.length > 230) throw new Error('Invalid speech text');
    if (this.generating || this.joining.has(id)) throw new Error('Voice operation busy');
    const session = this.sessions.get(id);
    if (!session) throw new Error('Join a voice channel first');
    this.assertSession(id, session, assertAdmin);
    const config = this.readConfig();
    const settings = kokoro.readSettings(this.voiceConfigFile, config.characters);
    const settingsSnapshot = JSON.stringify(settings);
    const generation = session.generation;
    session.socket.emit('voice-activity');
    this.generating = true;
    let file;
    try {
      const audio = await this.createClient(settings).preview(id, text);
      this.assertSession(id, session, assertAdmin);
      if (generation !== session.generation) throw new Error('Speech cancelled');
      const playbackId = crypto.randomUUID();
      const accessToken = crypto.randomBytes(24).toString('hex');
      file = path.join(this.audioDir, `${playbackId}${audio.mime === 'audio/wav' ? '.wav' : '.mp3'}`);
      await fs.promises.writeFile(file, audio.bytes, { flag: 'wx', mode: 0o600 });
      const inspected = await this.inspect(file);
      // Recheck after every asynchronous generation/file step, as the upload API does.
      const bot = this.assertSession(id, session, assertAdmin);
      if (generation !== session.generation || JSON.stringify(kokoro.readSettings(this.voiceConfigFile,
        this.readConfig().characters)) !== settingsSnapshot) throw new Error('Speech cancelled or settings changed');
      const manager = this.getAudioManager();
      if (!manager) throw new Error('Audio service unavailable');
      const queued = manager.enqueue({ playbackId, accessToken,
        audioUrl: `/api/bot-audio/${playbackId}/${accessToken}`, webhookId: bot.id, botName: bot.name,
        channelCode: session.channelCode, filePath: file, mime: inspected.mime, durationMs: inspected.durationMs });
      if (queued.error) throw new Error('Audio queue unavailable');
      session.socket.emit('voice-activity');
      file = null;
      return { queued: true, position: queued.position, channel_code: session.channelCode };
    } finally {
      this.generating = false;
      if (file) await fs.promises.unlink(file).catch(() => {});
    }
  }

  shutdown() { for (const id of [...this.sessions.keys()]) this.leave(id); }
}

module.exports = { XleVoiceSessions };
