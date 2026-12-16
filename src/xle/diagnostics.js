'use strict';

const { readPersonality } = require('./registry');

// SELECT-only checks. Never repair/reprovision identities or return canon/tokens.
function inspectCharacters(db, config, readLore = readPersonality) {
  const lookup = db.prepare(`
    SELECT x.channel_id, w.id AS webhook_id, w.channel_id AS webhook_channel_id,
      w.is_active, w.can_moderate, w.can_use_voice, c.id AS existing_channel_id, c.is_dm
    FROM xle_characters x
    LEFT JOIN webhooks w ON w.id = x.webhook_id
    LEFT JOIN channels c ON c.id = x.channel_id
    WHERE x.character_id = ?
  `);
  const characters = config.characters.map(character => {
    let lore = false;
    try { readLore(character); lore = true; } catch { /* Report validity only. */ }
    const row = lookup.get(character.id);
    const identity = !!row?.webhook_id;
    const checks = {
      lore,
      identity,
      channel: identity && !!row.existing_channel_id && !row.is_dm &&
        row.channel_id === row.webhook_channel_id,
      active: identity && row.is_active === 1,
      moderation: identity && row.can_moderate === 1,
      voice: identity && row.can_use_voice === 1
    };
    const optional=character.owner_required?['moderation','voice']:[];
    const companion=require('./companions').readiness(db,character,row?.channel_id);
    return { id: character.id, name: character.name, enabled: character.enabled,
      passed:Object.entries(checks).every(([key,value])=>optional.includes(key) || value) && !companion?.needs_attention,
      checks,optional_checks:optional,companion };
  });
  return { enabled: config.enabled, characters,
    passed: characters.length > 0 && characters.every(character => character.passed) };
}

module.exports = { inspectCharacters };
