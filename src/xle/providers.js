'use strict';

// Fixed provider endpoints: no user-controlled URLs, redirects or arbitrary hosts.
// Direct AI egress is OFF by default to protect a hidden Haven origin IP.
const PROVIDERS = Object.freeze({
  openai: { url: 'https://api.openai.com/v1/chat/completions', key: 'OPENAI_API_KEY', model: 'XLE_OPENAI_MODEL' },
  xai: { url: 'https://api.x.ai/v1/chat/completions', key: 'XAI_API_KEY', model: 'XLE_XAI_MODEL' }
});

function providerStatus(env = process.env) {
  const gateway = gatewaySettings(env);
  return Object.fromEntries(Object.entries(PROVIDERS).map(([name, provider]) =>
    [name, { configured: gateway ? true : !!(env[provider.key] && env[provider.model]),
      transport: gateway ? 'gateway' : 'direct',
      direct_egress_enabled: !gateway && env.XLE_ALLOW_DIRECT_AI_EGRESS === 'true' }]
  ));
}

function gatewaySettings(env) {
  if (!env.XLE_GATEWAY_URL && !env.XLE_GATEWAY_TOKEN) return null;
  let url;
  try { url = new URL(env.XLE_GATEWAY_URL); } catch { throw new Error('Invalid XLE gateway configuration'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/' || typeof env.XLE_GATEWAY_TOKEN !== 'string' ||
      !/^[A-Za-z0-9_-]{32,256}$/.test(env.XLE_GATEWAY_TOKEN)) {
    throw new Error('Invalid XLE gateway configuration');
  }
  return { url: new URL('/v1/generate', url).href, token: env.XLE_GATEWAY_TOKEN };
}

function validateInput({ provider, system, prompt }) {
  if (!Object.hasOwn(PROVIDERS, provider)) throw new Error('Unsupported XLE provider');
  if (typeof system !== 'string' || !system.trim() || system.length > 64000 ||
      typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000) {
    throw new Error('Invalid XLE generation input');
  }
}

async function readJsonResponse(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Invalid XLE response');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('Invalid XLE response');
      chunks.push(Buffer.from(value));
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      // JSON syntax errors can include response text; keep it out of logs.
      throw new Error('Invalid XLE response');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function generate({ provider, system, prompt, fetchImpl = globalThis.fetch, env = process.env }) {
  validateInput({ provider, system, prompt });
  const gateway = gatewaySettings(env);
  if (gateway) {
    const response = await fetchImpl(gateway.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${gateway.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, system, prompt })
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`XLE gateway returned HTTP ${response.status}`);
    }
    const json = await readJsonResponse(response, 32768);
    if (typeof json?.response !== 'string' || !json.response.trim() || json.response.length > 4000) {
      throw new Error('Invalid XLE gateway response');
    }
    return json.response;
  }
  const entry = PROVIDERS[provider];
  if (env.XLE_ALLOW_DIRECT_AI_EGRESS !== 'true') {
    throw new Error('Direct AI egress disabled; deploy an isolated AI gateway before enabling model calls');
  }
  if (!env[entry.key] || !env[entry.model]) throw new Error('XLE provider credentials or model not configured');
  const response = await fetchImpl(entry.url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${env[entry.key]}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env[entry.model],
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt }
      ],
      ...(provider === 'openai' ? { max_completion_tokens: 400,
        ...(/^gpt-6-luna(?:-|$)/.test(env[entry.model]) ? { reasoning_effort: 'none' } : {})
      } : { max_tokens: 400 })
    })
  });
  if (!response.ok) {
    let failure;
    try { failure = await readJsonResponse(response, 65536); } catch { /* Never expose upstream text. */ }
    const upstreamCode = failure?.error?.code;
    const param = failure?.error?.param;
    const code = upstreamCode === 'insufficient_quota' ? 'quota'
      : upstreamCode === 'model_not_found' || response.status === 404 ? 'model_access'
      : response.status === 401 || response.status === 403 ? 'authentication'
      : response.status === 429 ? 'rate_limit'
      : ['unsupported_parameter', 'unsupported_value'].includes(upstreamCode) ||
        ['max_tokens', 'max_completion_tokens', 'reasoning_effort'].includes(param) ? 'request_parameters'
      : response.status >= 500 ? 'provider_unavailable' : 'request_rejected';
    const messages = {
      quota: 'Provider quota or billing limit reached.',
      model_access: 'Provider model unavailable. Check the saved model ID and account access.',
      authentication: 'Provider authentication failed. Check the saved API key and account access.',
      rate_limit: 'Provider rate limit reached. Wait before trying again.',
      request_parameters: 'Provider rejected the request parameters for this model.',
      provider_unavailable: 'Provider service temporarily unavailable.',
      request_rejected: 'Provider rejected the AI request.'
    };
    const error = new Error(`XLE provider returned HTTP ${response.status}`);
    error.providerError = { code, status: response.status, message: messages[code] };
    throw error;
  }
  const json = await readJsonResponse(response, 65536);
  const output = json?.choices?.[0]?.message?.content;
  if (typeof output !== 'string' || !output.trim()) throw new Error('Empty XLE provider response');
  return output.slice(0, 4000);
}

module.exports = { PROVIDERS, providerStatus, generate, validateInput, gatewaySettings };
