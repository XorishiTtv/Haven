'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchMention } = require('../src/xle/chatMention');
const bots = [{username:'Da Scribe',loginName:'da_scribe',characterId:'da_scribe',isXleBot:true}];
test('leading display names and stable handles accept multiline prompts and punctuation', () => {
 for (const text of ['@Da Scribe Hello\nthere','@da_scribe: Hello\nthere','@DA SCRIBE, Hello\nthere']) {
  assert.deepEqual(matchMention(text,bots),{id:'da_scribe',prompt:'Hello\nthere',ambiguous:false});
 }
 assert.equal(matchMention('Hello @Da Scribe',bots),null);
 assert.equal(matchMention('@Da Scribex Hello',bots),null);
 assert.equal(matchMention('@unknown Hello',bots),null);
 assert.equal(matchMention('@Da Scribe',bots).prompt,'');
});
test('a human with the same name requires the explicit slash command regardless of order', () => {
 const human={username:'Da Scribe',loginName:'human'};
 for(const members of [[human,...bots],[...bots,human]]) assert.equal(matchMention('@Da Scribe Hello',members).ambiguous,true);
 assert.equal(matchMention('@human Hello',[human,...bots]),null);
});
