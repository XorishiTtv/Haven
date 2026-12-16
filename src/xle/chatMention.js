
'use strict';
// Only an explicit leading mention addresses a character. Longest names win.
function matchMention(text, members) {
  if (typeof text !== 'string' || !text.startsWith('@')) return null;
  const candidates = [];
  for (const member of members) {
    for (const name of new Set([member.username, member.loginName].filter(Boolean))) {
      if (text.slice(1, 1 + name.length).toLowerCase() !== name.toLowerCase()) continue;
      const rest = text.slice(1 + name.length);
      if (rest && !/^[\s,:]/.test(rest)) continue;
      candidates.push({ member, name, prompt: rest.replace(/^[,:]?\s*/, '').trim() });
    }
  }
  candidates.sort((a,b) => b.name.length - a.name.length);
  const longest = candidates[0]?.name.length;
  const first = candidates.find(c => c.name.length === longest && c.member.isXleBot);
  if (!first) return null;
  const ambiguous = candidates.some(c => c.name.length === first.name.length && !c.member.isXleBot);
  return { id: first.member.characterId, prompt: first.prompt, ambiguous };
}
module.exports = { matchMention };
