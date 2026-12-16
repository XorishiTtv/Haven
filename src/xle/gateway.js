'use strict';

const crypto = require('node:crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { generate, validateInput, PROVIDERS } = require('./providers');

// Standalone service: never imports Haven paths, database, configuration or lore.
function createGateway({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const token = env.XLE_GATEWAY_TOKEN;
  const allowed = (env.XLE_GATEWAY_PROVIDERS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,256}$/.test(token) || !allowed.length ||
      allowed.some(name => !Object.hasOwn(PROVIDERS, name) ||
        !env[PROVIDERS[name].key] || !env[PROVIDERS[name].model])) {
    throw new Error('Invalid XLE gateway configuration');
  }
  // Snapshot only provider secrets/models. Incoming requests cannot choose a URL,
  // model, token, or transport, and a gateway cannot recursively call itself.
  const providerEnv = { XLE_ALLOW_DIRECT_AI_EGRESS: 'true' };
  for (const name of allowed) {
    const entry = PROVIDERS[name];
    providerEnv[entry.key] = env[entry.key];
    providerEnv[entry.model] = env[entry.model];
  }
  const expected = crypto.createHash('sha256').update(`Bearer ${token}`).digest();
  const app = express();
  app.disable('x-powered-by');
  app.use(rateLimit({ windowMs: 60000, max: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const actual = crypto.createHash('sha256').update(req.headers.authorization || '').digest();
    if (!crypto.timingSafeEqual(expected, actual)) return res.status(401).json({ error: 'Unauthorized' });
    next();
  });
  let active = 0;
  app.post('/v1/generate', express.json({ limit: '256kb', strict: true }), async (req, res) => {
    const body = req.body;
    try {
      if (!body || Object.keys(body).some(key => !['provider', 'system', 'prompt'].includes(key))) {
        throw new Error('Invalid request');
      }
      validateInput(body);
      if (!allowed.includes(body.provider)) throw new Error('Provider not allowed');
    } catch {
      return res.status(400).json({ error: 'Invalid generation request' });
    }
    if (active >= 4) return res.status(429).json({ error: 'Gateway busy' });
    active++;
    try {
      const response = await generate({ provider: body.provider, system: body.system,
        prompt: body.prompt, env: providerEnv, fetchImpl });
      res.json({ response });
    } catch {
      // Never return provider error bodies, credentials, URLs or prompts.
      res.status(502).json({ error: 'AI generation unavailable' });
    } finally {
      active--;
    }
  });
  app.use((err, req, res, next) => {
    res.status(err.type === 'entity.too.large' ? 413 : 400).json({ error: 'Invalid request body' });
  });
  return app;
}

module.exports = { createGateway };
