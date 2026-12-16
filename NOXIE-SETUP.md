# Noxie for Sparklesit

Noxie is registered as a sixth character in `xle.config.json`; the existing five
entries are preserved. `xle-lore/noxie.txt` contains the owner's supplied context:
a male celestial fox-spirit with a non-romantic soul-companion bond to Sparkles,
blue starlight appearance, playful warmth, Starlights community, Tachiagari/Xorishi
relationships, alternate forms, weekly tones and 200–500-character response target.
Memory/evolution directions are characterization, not authorization for automatic
collection, canon changes, moderation, or server actions.

Discovery first found `C:\Streaming\noxie\bot_profile.json`. Its referenced
`C:\Streaming\Bots\noxie\context\context.txt` was absent. The subsequent
owner-supplied full context is authoritative over that earlier limited profile.
No Twitch credentials, chat logs, viewer records or keys were imported. The old
profile used OpenAI; Noxie uses Haven's existing protected OpenAI configuration
without replacing provider keys or global model selection.

## Local setup

1. Restart Haven and hard-refresh the browser.
2. Open Settings → Admin → XLE → Characters → Personal companions and load setup.
3. Select the desired non-DM writable text channel and create Noxie once. Existing
   bot identities are never reprovisioned. This creates Noxie's own identity,
   named role and editable blue profile. New voice/moderation flags remain off.
4. When Sparklesit has actually registered, find and select her real Haven account.
   The account must already have access to Noxie's assigned channel. Assignment
   does not add channel membership, roles or identity verification.
5. Explicitly enable the assigned member's paid replies and save. Other members
   remain excluded even if general member chat access is enabled for Noxie.
   Admins can test him independently. Existing per-member/shared limits apply.
6. In Voice, Noxie's confirmed Kokoro mix is
   `am_fenrir(0.9)+bf_lily(0.5)+bm_fable(0.9)` (speech mode, speed 1 by default).
   Reload saved voice settings after restarting Haven, then save to persist his
   new entry if desired. Enable his bot's voice capability only if you choose to use voice.

No matching Sparklesit/Sparkles account existed in the read-only installed-database
snapshot during this increment. Names are never used to auto-claim a companion.
Noxie therefore remains unassigned until the administrator selects the real account.
Replies posted in a shared channel are visible to its members; use an appropriately
restricted channel if private conversations are wanted. DMs remain unsupported.

Existing five-character Kokoro settings load with an in-memory fallback for the
new companion; the saved file is not rewritten on read and existing mixes remain
unchanged. Missing/corrupted original character entries still fail validation.

The code/config/lore are prepared locally. No Noxie identity was inserted into the
installed database during implementation, no account was assigned, no AI/voice
calls were made, and nothing was pushed or deployed.

The new character explicitly marks its voice entry optional for compatibility with older five-character files. This compatibility flag is independent of its account-ownership restriction.

Confirmed by the owner: Noxie’s Twitch identity is [NoxieTheCelestialFox](https://www.twitch.tv/noxiethecelestialfox). This identifies the character account, not the Haven member who may claim or control him. No Twitch sign-in, token, or automatic account association was added. The confirmed mix replaces the earlier temporary am_puck default; existing explicit saved voice overrides remain respected.
