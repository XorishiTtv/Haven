# Xorishi Lore Engine — Phase 2 gateway and local administration

Status: local implementation, opt-in, not deployed or privacy-verified.

This increment adds a standalone authenticated AI gateway and connects the
existing administrator-only manual preview to it. It does not start a gateway
with Haven, reprovision bots, change installed canon/configuration, migrate the
database, record member memories, or enable autonomous chat. The existing five
webhook identities continue to use their existing bindings and tokens.

## Transport behavior

### Optional direct access and protected provider keys

The owner authorized direct provider requests while the separate gateway is
unavailable. Direct access is now enabled in a new encrypted credential-settings
file in the installed private data directory. No provider keys have been added;
both OpenAI and xAI reported no key configured at enablement. Restart Haven to
load this implementation, then open **Settings → Admin → XLE → AI provider
credentials** over HTTPS. Enter each provider's key and exact model ID, then
click **Save private provider settings**. Saving makes no provider call.
The unrelated general **Save Settings** bar is hidden on the XLE page;
provider and Kokoro settings each use their explicitly labeled save button.
Provider inputs remain disabled until their saved status loads, and while
loading or saving, so a delayed response cannot wipe newly typed keys.

The private `xle.credentials.json` file contains a DPAPI-protected payload bound
to the Windows account running Haven. The application sends payloads to Windows
PowerShell through stdin; keys do not appear in process command arguments,
responses, project files, or logs. A saved private setting overrides the
equivalent environment setting for XLE only. Existing environment files are not
rewritten or migrated, and non-XLE consumers of those environment variables are
not changed. Turning direct access off in this page applies immediately.

Key fields are write-only and stay blank on reads. Leaving a key blank preserves
the existing key; an explicit removal also suppresses environment-key fallback.
Haven does not persist keys in browser storage. Key fields clear after saves
(including failed saves) and when Settings closes. The UI refuses key submission
over HTTP. Settings and key updates require a current administrator, including
a repeated check after encryption before committing an update. Invalid or
unreadable credential stores fail closed, and responses use no-store caching.

Windows account/host security still matters: code running as that same account
can decrypt DPAPI data, and an administrator controlling the machine can gain
access. The encrypted file alone is not portable to a new account or computer;
re-enter keys after migrating. GUI key saves require Windows credential
protection; other platforms can continue using their existing private environment
configuration. Use limited/project-specific provider keys where available.

Requests still use fixed provider HTTPS endpoints, refuse redirects, and put
credentials in authorization headers rather than model prompts. Direct access
reveals Haven's outbound public IP to the selected provider. If a gateway is
configured later, it retains priority; failures do not fall back to direct calls.
No automatic character triggers or paid model calls were enabled by this change.

OpenAI preview compatibility: requests use `max_completion_tokens` (400) instead
of deprecated `max_tokens`. For the owner's selected `gpt-6-luna` model and its
snapshot names, short previews explicitly set `reasoning_effort: none` so the
small completion budget is available for the visible reply. Other OpenAI models
do not receive that model-specific override. The working xAI request keeps its
existing `max_tokens` format. See the [official Chat Completions reference](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
and [GPT-6 Luna model documentation](https://developers.openai.com/api/docs/models/gpt-6-luna).

Direct-provider HTTP failures now return static diagnostic categories for
authentication, model access, quota, rate limits, request parameters, and service
availability. Upstream messages, arbitrary error codes/parameters, credentials,
and request bodies are not returned or logged. The initial live OpenAI failure
was generic, so compatibility remains a likely cause rather than a confirmed
upstream diagnosis until the owner retries. No paid provider calls were made
while implementing this correction.

Credential-increment validation: all 128 focused XLE, credential-store/UI,
Kokoro, voice/audio, settings, accessibility, and translation tests passed.
Coverage includes a real Windows DPAPI round-trip using a fake key, encrypted
file persistence, write-only responses, HTTPS key entry, key removal without
environment fallback, corrupted-store failure, and authorization revocation
before commit. A fresh process decrypted the installed settings and confirmed
direct access enabled with no provider keys configured. Existing lore/config,
environment, and all five bot records retained their original fingerprints.
The full Haven suite was not rerun for this increment. No provider calls,
GitHub pushes, or deployments were performed.

- With neither gateway environment variable set, existing direct-mode behavior
  remains: provider access requires effective `XLE_ALLOW_DIRECT_AI_EGRESS=true`
  (the saved private Admin toggle overrides the environment value for XLE).
- With gateway settings present, Haven sends requests only to the configured
  HTTPS origin at `/v1/generate`. Invalid or partial settings fail closed.
- Gateway errors never fall back to a direct provider call, even if direct
  access was previously enabled. Redirects are refused in both transports.
- Status exposes the transport and local configuration readiness, without
  exposing gateway addresses or credentials. It does not test remote readiness
  or confirm that a provider is enabled at the gateway.
- Existing `xle.config.json` version 1 files require no changes.

## Separate gateway host setup (reference only)

On a separate host, provide private environment variables:

```dotenv
XLE_GATEWAY_TOKEN=<random URL-safe shared token, 32-256 characters>
XLE_GATEWAY_PROVIDERS=openai,xai
OPENAI_API_KEY=<private provider key>
XLE_OPENAI_MODEL=<approved model>
XAI_API_KEY=<private provider key>
XLE_XAI_MODEL=<approved model>
XLE_GATEWAY_PORT=3210
```

List only the providers you intend to allow; each listed provider needs its key
and model. Models are selected by the gateway operator, never by requests.
The launcher uses the process environment; it does not load Haven's `.env` or
read Haven's database or lore files. Run `node tools/xle-gateway.js` only when
ready to operate that separate host. It binds to `127.0.0.1`.

Place it behind an HTTPS reverse proxy on that host. Restrict inbound access to
Haven's authenticated connection, restrict outbound connections to the approved
provider hosts, and retain TLS certificate verification. Firewall, TLS, DNS, and
network isolation are operator responsibilities, not implemented by this app.
Do not put this gateway on the hidden Haven origin. The gateway and its network
operator can observe Haven's connecting address; the providers see the gateway's
outbound address. This is not an anonymity guarantee.

On Haven, set the following in its existing private environment when ready:

```dotenv
XLE_GATEWAY_URL=https://your-gateway.example
XLE_GATEWAY_TOKEN=<the same shared token>
XLE_ALLOW_DIRECT_AI_EGRESS=false
```

The gateway URL must be an HTTPS origin, with no credentials, custom path, query,
or fragment. Provider credentials are unnecessary on Haven in gateway mode.
Changing environments requires a restart by the operator. No environment file is
modified automatically by this work.

## Request contract and limits

`POST /v1/generate` requires `Authorization: Bearer <shared token>` and a JSON
object containing exactly `provider`, `system`, and `prompt`. System text is
limited to 64,000 characters and prompt text to 2,000. The gateway permits only
its configured providers and fixed provider HTTPS destinations, refuses unknown
request fields, limits bodies to 256 KiB, rate limits requests to 30 per minute
per peer, and allows at most four simultaneous provider requests per process.
Behind the loopback reverse proxy, clients share the peer rate limit. It does
not trust forwarded client IP headers.

Provider calls time out after 20 seconds; Haven gateway calls after 25 seconds.
The gateway returns `{ "response": "..." }`, capped at 4,000 characters. Haven
bounds gateway response bodies to 32 KiB; the gateway bounds provider response
bodies to 64 KiB. Errors omit upstream bodies and
credentials. The shared token is compared through constant-time hash comparison.

Canon and the manual preview prompt necessarily reach the gateway and selected
provider. Credentials are sent in transport headers, never inserted into model
messages. This is not content-based secret detection: operators must avoid
putting secrets in canon or prompts and configure proxies to avoid body and
authorization logging. No member history or database context is automatically
collected or transmitted.

## Verification and remaining work

### Explicit character replies in chat

**Settings → Admin → XLE → Ask a character in chat** is an administrator-only
manual trigger. It uses the already tested provider credentials and each
character's existing webhook binding. It does not automatically respond to
mentions. The explicit in-chat command below uses the same action.

After restarting Haven and hard-refreshing the browser, select a character,
review its displayed destination, enter a prompt of 1–1,000 characters, and
click **Ask and post reply**. One paid provider request generates a reply and
posts it as the existing bot in its assigned channel. The prompt and canon are
sent to the provider; channel history, member profiles, and XLE memories are not
read or included. The reply is stored as a normal webhook message in chat
history; this feature does not persist the prompt or write XLE memories.

Only an existing writable, non-DM, non-forum text channel is accepted. The bot
must be active, its channel must match the XLE binding, and its creator must
still have channel access and not be banned. The displayed channel ID is sent
with the prompt, so a changed binding is rejected rather than silently posting
to a different channel. Administrators cannot select an arbitrary destination
through this control.

After generation the server rechecks current administrator authorization,
character configuration, binding, token, channel, canon, and provider settings.
A change prevents posting. Only one chat generation runs per Haven process,
and the existing XLE request limiter still applies. Generated mentions and
leading slash commands are neutralized; model output cannot invoke moderation,
voice, or chat commands. Native webhook identity fields, chat delivery, and push
notifications are used. Notifications failing after commit do not turn a stored
reply into a failed API response that might encourage duplicate posts.

The UI shows the posted reply and message ID. If a connection fails before a
result can be confirmed, it tells the administrator to inspect channel history
before retrying. Closing Settings after clicking Ask does not cancel a request
already in progress. Safe provider-error categories are displayed without
returning upstream messages or credentials. Existing preview and manual voice
controls remain separate; an Ask action does not speak or moderate.

Endpoints: `GET /api/xle/chat/targets` and `POST /api/xle/chat/:id/ask` with
`{ "prompt": "...", "channel_id": 1 }`, both restricted to current admins.
No live provider calls or installed-channel posts were made during development.

Validation for explicit chat: a 148-test focused regression run passed, followed
by passing reruns of all six chat-action checks and all five UI checks after
the final notification and local rate-limit handling changes. The UI suite adds
one new case beyond that regression run. Route tests use isolated servers and
fake admin sessions; model replies are mocked and message tables are temporary.
Installed lore, configuration, private environment, and all five bot records
retained their original fingerprints. Saved provider credentials and Kokoro
settings were not edited. Syntax and whitespace checks passed. The full Haven
suite and live posting/listening were not run for this increment. No push or
deployment was performed.

### Explicit in-chat command

Current administrators can use `/xle character_id prompt` in the character's
assigned non-DM text channel. For example:

```text
/xle gnije Introduce yourself in one sentence.
/xle zytheris What are you watching tonight?
```

Supported stable IDs are `gnisu`, `da_scribe`, `gnije`, `zytheris`, and
`tachiagarithevoid`. The Admin XLE page explains the command, and administrators
see it in command autocomplete. Each command is an explicit paid request;
opening Settings or normal conversation does not invoke a model.

Haven's normal membership, flood, channel, mute, size, and moderation checks run
before dispatch. XLE additionally requires a current DB administrator who is
not banned, a connected human session, current channel membership, and the
matching character/bot binding. Authorization and membership are checked again
by the shared action around asynchronous generation. Bots and guests cannot
use the command, and the model's generated messages cannot re-enter this path.

Only the explicit prompt and installed canon go to the provider. The command
itself is consumed instead of persisted or sent through webhook callbacks;
only the generated bot reply is stored in normal chat history. Progress and
failure status go privately to the requesting socket. Multi-line prompts and
literal slashes are supported. Self-destructing messages, message replies, and
bundled/image attachments, thread replies, and scheduled commands are rejected for this command; DMs and forums are not
supported. Normal encrypted DM text is never decrypted or inspected by XLE.

The Admin posting control and chat command share a process-wide limit of 12
model attempts per rolling minute, in addition to existing HTTP/socket limits,
with at most one generated chat reply in flight. Failed provider attempts also
count. The command does not enable automatic moderation, voice playback, chat
history collection, or member-memory writes.

Command-increment validation: the 155-test focused XLE regression run passed.
After adding thread/scheduling guards, the 12 command/action checks passed again,
including the full isolated-Haven command test. Nine existing thread and
scheduled-message checks also passed. The integration fixture verifies that
only a mocked bot reply is stored, supports multi-line prompts containing a
slash, and rejects non-admin, self-destruct, thread, and scheduled requests.
All provider responses in tests are mocked; no live provider calls or installed
chat posts were made. Installed lore/config/environment and all five bot records
retained their original fingerprints. Saved keys and Kokoro settings were not
edited. Syntax and whitespace checks passed. No push or deployment was made.

### Kokoro LAN voice settings and previews

**Settings → Admin → XLE → Kokoro voice** configures an existing Kokoro-FastAPI
instance on a second computer. Settings and browser previews are separate from
the explicit voice-channel controls described below.
Kokoro TTS is separate from the AI text gateway and does not require that gateway.

The defaults copy the five voice mixes from the owner's supplied streamer.bot
script, mapping its `dascribe` identity to `da_scribe` and `echoofgnije` to
`gnije`. Gnije uses `/dev/phonemize`, then `/dev/generate_from_phonemes` with
`af_heart`, falling back to `/v1/audio/speech` on the same saved Kokoro host.
Its phoneme path runs at normal speed, matching the script and upstream route;
the editable speed applies to direct speech and speech fallback. Other mixes
use the speech endpoint directly. No OpenAI TTS fallback is implemented.

After restarting Haven and hard-refreshing the browser:

1. Open **Settings → Admin → XLE**, then scroll to **Kokoro voice**.
2. Enter the private IPv4 URL and port used by the streamer.bot script. Either
   the host origin or a URL ending in `/v1` is accepted and normalized.
3. Check **Enable Kokoro previews** and review the five voice mixes and methods.
4. Click **Save voice settings**, then **Test connection**. The test retrieves
   available voice names without generating speech.
5. Select a character, enter at most 230 characters, click **Generate voice
   preview**, then use the audio player. Audio is not played automatically.

Settings are written only on Save to `xle.voice.json` inside Haven's private
data directory. No existing lore, `xle.config.json`, environment file, bot token,
permission, or database record is modified by this feature. Loading defaults
does not create a settings file, and the connection starts disabled with no
bundled LAN address. Saving does not contact Kokoro. Unsaved edits disable tests
until saved, and reloading unsaved voice edits asks before discarding them.

The server contacts only the explicitly saved private IPv4 origin (RFC1918);
public, loopback, metadata, credential-bearing and arbitrary-path URLs are
rejected, and redirects are refused. HTTP is supported for the owner's LAN
setup; HTTPS retains normal certificate verification. Browser requests stay
same-origin to Haven, so Kokoro needs no browser CORS or mixed-content exception.
No credentials, canon, member history, or bot tokens are automatically sent to Kokoro. Only
explicit preview text and the chosen voice parameters are sent when generating.
The existing script uses an unauthenticated Kokoro API; authenticated proxy/API
key configurations are not part of this increment.

All voice endpoints require a current Haven administrator. Settings requests
use `GET/PUT /api/xle/voice/settings`; connection and generation are explicit
`POST /api/xle/voice/check` and `POST /api/xle/voice/preview/:id`. Responses use
no-store caching. Generation is serialized per Haven process, with a 60-second
deadline covering the phoneme sequence and fallback, a 230-character text cap,
128 KiB JSON responses and 10 MiB audio responses. Only detected MP3/WAV bytes
are returned as audio; this is format-signature validation, not a full decoder
integrity check. Preview bytes remain in memory and the browser's temporary
audio URL, rather than being published as a permanent file or chat attachment.

A live read-only connection test against the script's Kokoro address succeeded:
67 voices were available and all voices referenced by the five mixes were
present. Live speech generation and listening tests remain for the owner to
perform from the new Admin panel. Browser appearance has not been visually
verified. No changes were made to streamer.bot or the Kokoro host.

Validation for this increment: all 78 focused XLE, Kokoro API/adapter/UI,
settings, accessibility, and translation tests passed. JavaScript syntax and
`git diff --check` passed. Installed lore, configuration, private environment,
and all five bot records retained their original fingerprints. The full suite
has not been rerun for this increment. No deployment or GitHub push was made.

Reference: [Kokoro-FastAPI API examples](https://github.com/remsky/Kokoro-FastAPI#readme)
and [phoneme route implementation](https://github.com/remsky/Kokoro-FastAPI/blob/master/api/src/routers/development.py).

### Manual speech in Haven voice channels

The XLE page now includes **Speak in a Haven voice channel**. Nothing joins or
speaks on startup or when opening Settings. The browser preview still plays
only in its audio player; channel speech is a separate explicit action.

1. Restart Haven after updating the server, then hard-refresh the browser.
2. Join your intended voice channel as a listener using Haven's normal controls.
3. In **Settings → Admin → XLE**, select a character under the channel-speech
   controls and click **Load voice channels**.
4. Select an allowed channel and click **Join channel**. The existing character
   bot identity appears in that channel; no new bot identity is provisioned.
5. Enter up to 230 characters and click **Speak in channel**. Haven generates
   audio using saved Kokoro settings, fully validates the audio file, and adds
   it to Haven's existing bot audio queue. Members in that voice channel hear it.
6. **Stop speech** stops current/queued audio and discards a pending generation
   when it returns. **Leave channel** also disconnects the managed bot session.

Closing Settings does not leave an explicitly joined character. Repeat these
steps per character as needed. Sessions are not persisted or rejoined after
restart. Stop and leave apply only to XLE-managed sessions; the feature refuses
to take over a bot already connected from another client.
Existing channel AFK rules still apply; manual speech refreshes activity, but
idle managed bots do not send a heartbeat to bypass channel inactivity rules.

Each managed connection uses the existing Socket.IO bot authentication and
voice handlers. Bot tokens stay on the server. The Socket.IO client, already
used by development tests, is now a production dependency pinned to its
existing installed version (4.8.3). HTTP connections stay on the local server;
HTTPS connections validate and pin the server's own certificate, without
disabling TLS verification globally. Custom-hostname/self-signed certificates
are covered by an isolated HTTPS test.

Current admin authorization, active bot identity/token, enabled voice permission,
creator channel access, and voice-enabled channels are checked before joining.
The existing gateway enforces voice capacity. Authorization, binding/token,
channel membership, and saved Kokoro settings are rechecked after generation
and asynchronous file inspection before enqueue. Leaving, stopping, permission
revocation, or changed settings prevent a stale generation from playing.

Audio uses Haven's existing temporary bot-audio files and expiring playback
capabilities. Failed/cancelled generation files are removed; the existing audio
manager cleans completed and stopped entries. One channel-speech generation
runs per Haven process. A stopped network generation may finish in the
background before another can start, but its audio will not be queued.

Only administrator-entered text is spoken. No automatic chat listeners, model
responses, microphone recording, speech recognition, or autonomous moderation
are enabled by this increment. End-to-end listening on the owner's live Haven
remains to be tested; automated tests use local test servers and mocked Kokoro.

Validation for the manual channel-speech increment: 117 focused tests passed,
with zero failures, cancellations, or skips. This includes the existing bot
voice/audio unit and API integration suites, XLE diagnostics and gateway tests,
Kokoro adapter/UI tests, new channel controls/routes/session tests, settings
search, accessibility, and translations. Syntax and whitespace checks passed.
The installed lore/configuration/private environment and all five original bot
records retained their fingerprints. The installed Kokoro voice settings were
not edited. The complete Haven suite was not rerun for this increment. No live
bot joined or spoke during development, and nothing was pushed or deployed.

### Admin page and offline checks

Open **Settings → Admin → XLE**. XLE has its own Admin navigation page, separate
from Bots & data. The page displays character identities, existing channel and
webhook bindings, and local provider configuration readiness. Refresh status
uses authenticated reads; it does not contact an AI provider.

**Run local checks** calls the administrator-only `GET /api/xle/diagnostics`.
For each configured character it checks that:

- Installed lore passes the existing file/content validator (this checks whether
  the file can be loaded, not the correctness or approval of its canon).
- The existing character binding points to a bot identity.
- Character and bot bindings share an existing non-DM channel.
- The bot identity is active.
- Moderation and voice access are enabled, as requested by the owner. These are
  reported separately so a disabled capability can be identified precisely.

The endpoint only runs SELECT queries and reads lore files. It does not return
lore text or bot tokens, repair bindings, reprovision identities, change
permissions, or collect memories. Failures give per-character check results.
It works with no gateway and no provider credentials. Passing local checks does
not establish AI connectivity; the connection status is displayed separately.

Restart Haven after adding the diagnostics server route, then hard-refresh the
browser. No environment or configuration change is required. Do not provision
the existing five bots again.

### Test coverage

Run `node --test test/xleFoundation.test.js test/xleGateway.test.js` for isolated
fixtures and mocked-provider gateway tests. The foundation tests no longer assume
the owner's installed lore contains placeholders or their configuration is off.
Run `npm test` with a separate `HAVEN_DATA_DIR` for the broader Haven suite.

Real provider compatibility, deployment TLS/firewall rules, Docker builds, and
live IP-leak tests remain unverified. Presence, explicit chat triggers,
consent and member-memory review/deletion, bot coordination, and voice are future
increments. This gateway foundation does not mark all of Phase 2 complete.

### Local validation — November 1, 2026

- Focused XLE tests: 11 passed, using mocked AI providers and temporary fixtures.
- Owner-provided full serial rerun with a 180-second timeout and separate test
  data: 1,355 tests; 1,326 passed, 29 skipped, zero failures, zero cancellations.
  Runtime: 581,129 ms (about 9 minutes 41 seconds). All 11 XLE tests passed in
  this run as well.
- The owner also independently reran both symbolic-link tests: two passed,
  zero failures. This resolves the earlier Windows `EPERM` setup errors in
  `extensionUpdates.test.js` and `themeCompatibility.test.js` without changing
  either implementation.
- An earlier run's 30-second safeguard interrupted two scheduled-cleanup tests.
  Both passed separately with a longer allowance and in the owner's full rerun.
- `git diff --check` passed. Installed lore, `xle.config.json`, and the private
  environment file retained their original hashes. All five provisioned bot
  records, including their existing bindings and credentials, retained their
  original combined fingerprint. The installed database was not replaced or
  migrated, and the live server was not restarted. Its active SQLite write-ahead
  log can change while that server runs; it is not a static verification file.
- No real AI requests, GitHub pushes, or deployments were performed.

### Local administration increment validation

- The focused XLE, diagnostics, admin UI, settings search, accessibility, and
  translation run passed all 64 tests. The API tests use temporary/in-memory
  data and mocked AI providers, including non-admin rejection and unavailable
  storage handling.
- Diagnostics tests exercise missing/placeholder/oversized lore, missing bot
  bindings, deleted or mismatched channels, DM channels, inactive bots, and
  missing intended moderation or voice access. A database with SQLite query-only mode enabled
  passes inspection, and before/after record comparisons confirm no repairs.
- UI tests cover plain-text rendering, failure messages, duplicate-request
  prevention, and discarding results after a session or privilege change.
- The earlier complete-suite result above predates this administration increment;
  the complete suite has not been rerun for this increment.
- A check against a temporary copy of the installed database found five valid
  lore files, five existing bot identities, matching non-DM channel bindings,
  and five active bots. All five existing bots have both moderation and voice
  permissions enabled. The owner confirmed both capabilities are intended, so
  diagnostics now treat this as a pass and show each capability separately.
  Diagnostics did not change those permissions. The combined bot-record
  fingerprint matched the earlier installation snapshot and was unchanged by
  inspection. Installed lore, XLE configuration, and private environment file
  hashes also remained unchanged.


### Channel member list and direct character mentions

Enabled, active characters with a valid chat binding appear in a separate Lore
characters group in their assigned channel's member sidebar, with BOT labels.
Human presence counts remain separate. Existing bot identities supply the entries;
no accounts or memberships are created. Hidden member lists remain hidden.
Click an entry to insert its stable mention handle, or use mention autocomplete.

A current administrator can start a standalone channel message with `@Gnije Hello`,
`@Da Scribe Hello`, or a stable handle such as `@da_scribe Hello`. This uses the
same authorized, rate-limited reply action as `/xle`. Direct mentions are stored and
broadcast as normal user messages before requesting the reply; `/xle` stays private.
If AI fails or authorization is refused, the posted mention remains in history.
Mentions elsewhere in prose do not invoke AI. Bare mentions require a prompt.
Thread and scheduled mentions remain ordinary text. Replies, temporary messages,
and attachments cannot invoke this action. A member sharing a bot's name requires
`/xle character_id prompt`. No automatic voice or moderation behavior was added.

Validation: 40 checks passed for mention parsing, actions, authorization, isolated
server integration with mocked providers, presence deltas, member defaults, and
localization. No live AI requests, push, or deployment.


### Character profiles, presence and named colors

Characters now share the regular online/offline member rows and profile cards.
XLE chat messages and autocomplete no longer show BOT labels. Generic webhooks
retain their labels. Stable bot bindings identify XLE authors in live chat and
loaded history; matching is by webhook ID, not a spoofable display name.

XLE Admin now offers per-character role color, presence, status text, and bio.
Existing characters receive additive profile records and dedicated level-zero
named roles on restart. New provisioning creates them in its transaction. These
roles carry no new permissions; existing voice/moderation flags remain unchanged.
Profile roles and colors are distinct from the lore engine's behavioral roles.
Default colors: Gnisu teal, Da Scribe gold, Gnije pink, Zytheris amber,
TachiagariTheVoid violet. Defaults are editable; saved profiles persist in the
private database. Presence is an administrator-selected character status.

Profile cards use existing bot avatars when available. Their Mention action
inserts the stable handle. Human-only DM and moderation account controls are
omitted. Profiles are available only to authorized members of the assigned
channel. Reopen the channel after saving to refresh the member list.

Validation for profiles: 55 focused checks passed, including isolated history/profile reads, admin-only editing, named-role updates without permission grants, and unchanged existing bot bindings. No paid model calls or installed database edits were used for validation.


### Character picture sizing

XLE Admin character cards include a local picture picker, a live crop preview,
size/zoom and horizontal/vertical framing controls, and Save picture. The picture
is baked to a 256px PNG and saved through Haven's existing authenticated webhook
avatar upload route, using the existing bot ID. GIF/APNG/animated WebP uploads
keep their original animation and disable crop controls, as regular user avatars
do. Existing local uploaded pictures can be reframed; external pictures require
a local file to avoid cross-origin canvas access. The normal avatar upload size
limit applies. Character shape choices match regular profiles and save with the
profile. The additive shape migration preserves saved profile fields.


### Live character presentation updates

Saving a character profile or uploading its picture now sends a public profile
update to connected, non-banned members who still pass the assigned channel's
role gate. Members in other channels do not have their visible channel replaced.
The current member list, autocomplete data, role colors, picture framing/shape,
and open character profile card update without reopening the channel. Existing
chat presentation is changed in place, preserving newer messages, selection,
scroll position and read state. No AI or voice action is triggered.

Callbacks run after committed saves; delivery failures do not turn a saved change
into a failed request. Generic webhook avatar uploads retain their behavior.
Validation includes authorized-recipient filtering, unknown webhook handling,
frontend channel isolation, and isolated profile/avatar save notifications using
temporary data and mocked AI.


### Stored character memory review and deletion

XLE Admin now includes Stored character memories. Loading is explicit, uses no
AI provider, and shows only the selected character's existing records. Filters
cover conversation, member and lore-event scopes. Results are ordered newest
first, limited to 25 records per page, with an older-record cursor and a filtered
record count. IDs are validated as positive safe integers; invalid filters fail
rather than broadening the query. This increment adds no tables or migrations.

Administrators can delete one selected record after an inline confirmation.
The API requires a current administrator on each request and qualifies deletes by
both character ID and record ID. Deletion does not edit chat history, installed
lore, other characters, or bot bindings. No bulk deletion or creation control is
provided. Responses use the existing no-store admin middleware. Content is
rendered as plain text. Closing Settings or changing the selection clears results
and invalidates pending reads. Browser storage is not used for memory content.

No installed records were deleted during implementation. No automatic memory
collection, model inclusion, or member-consent workflow is enabled by this
increment; those require separate work before collecting member memories.

Validation: 38 focused checks passed across read-only paging/filtering, scoped
single deletion, current admin API authorization, safe UI rendering and explicit
confirmation, stale-response rejection, localization, existing character chat,
and storage foundations. Server tests used temporary data and mocked providers.
No paid model calls, GitHub push, or deployment.


### Explicit two-character coordination

XLE Admin includes Two-character exchange. An administrator explicitly loads
available destinations, selects two distinct characters assigned to the same
writable text channel, enters a topic up to 400 characters, and starts the
exchange. The UI explains the maximum of two paid provider requests. Loading
choices or opening Settings does not call AI.

The first character receives the topic and its installed canon. The second
receives the same topic, its own canon and an excerpt (up to 400 characters) of
the first posted reply. This excerpt may cross providers according to the two
selected characters. No channel history, member profiles or stored memories
are read. The exchange always ends after two replies; no autonomous continuation,
timer, tool action, voice synthesis, memory write or retry is added.

Both destinations and lore are checked before the first model request. Existing
per-request access, credential and binding checks still apply; administrator
access and the selected bot identity/binding are checked between turns. The
exchange reserves the shared generator for both turns and shares the existing
12-attempt-per-minute budget. Failures stop remaining turns. Committed replies
remain visible, and the result reports partial completion without raw provider
errors. A browser timeout advises checking the channel before trying again.

Validation uses mocked providers and temporary storage, including exactly two
ordered posts, invalid selections before spending, concurrent-request exclusion,
revoked access, partial failure, and explicit safe UI rendering. Nothing was
pushed or deployed and no live provider requests were made during implementation.


### Exchange status and stop controls

Two-character exchange now includes Check exchange status and Stop this exchange.
Status is administrator-only, read-only, and explicitly requested (no polling).
It reports the current/last exchange ID, selected character IDs, channel ID,
number of posted turns, and running/stopping/stopped/complete/failed state. It
contains no topic, reply text, credentials or stored memories. Status is held in
memory and resets on server restart; it is not a history or billing ledger.

Stop targets the exact reviewed exchange ID; a stale or completed ID returns a
conflict and cannot stop a different exchange. The starter generates its ID before
sending the request, so Stop is available while that request is pending. Other
administrators can check status to obtain the active ID. Stop is checked before
provider work and after generation, before any message commit. Already committed
replies remain. A request already sent may still be billed: this is cancellation
of posting/remaining turns, not guaranteed cancellation at the external provider.
The generation lock stays held until the pending provider request settles.

Tests cover stopping each in-flight turn, preserving the first reply, discarding
cancelled output, lock retention, stale IDs, revoked administrator access, private
status summaries, UI controls, and server API authorization with mocked models.

Validation for exchange controls: all 50 focused checks passed, including temporary-server API checks. No installed data edits, real model requests, pushes, or deployments were performed.


### Member self-service memory review

User Settings includes Character memories. Registered members can explicitly
load their own stored member-scope records across characters, filter by character,
browse older pages (25 at a time), and confirm deletion of one exact record.
Admin access is not required. This is separate from the broader XLE Admin review.
The signed-in account ID is derived exclusively from the verified token and a
current registered user row; client-supplied account IDs and scopes cannot widen
access. Banned, deleted, guest, and stale-name sessions are refused. Deletion
matches the session's account ID, member scope, and record ID together; other
members' records and conversation/lore-event records are inaccessible here.
Ownership is retained even if the member is no longer in a character's channel.

The self-service route is mounted before the XLE Admin router and uses its own
20-requests-per-minute limiter and no-store headers. It does not modify schema,
collect chat, write new memories, read lore, invoke a provider, or imply consent
to future collection. Consent and retention enforcement remain prerequisites for
any future member-memory collector. Results are rendered as text, not HTML, and
are discarded when Settings closes or the account changes during a pending read.
No installed memory records were deleted during development or validation.

Validation includes cross-account query/deletion attempts, exclusion of other
memory scopes, registered-member access without admin rights, ban/guest/stale
session checks, bounded pagination, read-only review, confirmation UI and stale
response handling, plus existing XLE and Settings regressions. Temporary server
tests mock model responses; no paid AI calls, pushes or deployments occurred.


### Member memory permission and retention

User Settings → Character memories now offers Load my memory preferences,
Allow new member-memory storage, a 7/30/90-day retention choice, and Save my
memory preferences. Defaults are permission off and 30 days. Loading and saving
preferences are explicit and do not collect chat or call a provider. The member
API derives the target solely from the current registered account; another
account cannot be selected in the request body. Controls remain disabled until
preferences load, and pending results are invalidated when Settings closes.

The existing `remember` helper now refuses member-scope writes without current
opt-in from a registered, non-banned account. New member records receive an
expiry date from that account's chosen period. The existing `recall` helper
refuses member recall after opt-out and excludes expired records. Admin/member
review remains available independently of opt-in so members can still inspect
and delete their records. Permission changes do not erase existing records.

Startup adds an isolated preferences table and a nullable expiry column/index.
Existing memory rows retain NULL expiry; no retroactive expiration or purge is
applied. Changing retention does not rewrite existing expiry dates. New expired
member records are deleted at startup and hourly thereafter. Other scopes and
legacy records without expiry are untouched. No automatic memory collector or
model inclusion has been enabled, and existing chat/exchange actions still do
not read stored memories.

Tests cover default denial, opt-in writes with bounded expiry, opt-out recall and
write denial, current-account API ownership, invalid settings, guests/bans,
legacy-preserving repeatable migration, expiry cleanup, future-only retention
changes, and stale UI responses. Validation used temporary/in-memory data and
mocked models, with no installed memories or preferences edited.


### Explicit member-authored character notes

User Settings → Character memories includes Save a note for a character. Loading
available characters is read-only and lists only enabled, active characters with
valid text-channel bindings whose channel the current account can access under
the existing role gate. Submission rechecks availability/access inside the save
transaction and enforces the current account's memory permission and retention.
Only explicitly typed text is saved, as member scope for the signed-in account;
client-supplied account IDs and scope values cannot change ownership.

Notes are limited to 2000 characters. A full 100-record character/member scope
rejects the new save rather than evicting older records. Saved notes immediately
appear in self-service review and existing Admin review. Removing channel access
prevents further saves but does not prevent review/deletion of already-owned
records. Closing Settings clears drafts and invalidates pending destination
loads. Duplicate clicks are blocked; uncertain network results tell the member
to check their records before retrying. Saving makes no provider request and
notes are not yet included in any AI reply or exchange.

All 46 focused checks passed, including consent/access checks, scoped ownership,
expiry, capacity preservation, UI submission and stale responses, and temporary
server tests with mocked AI. No installed notes, permissions, lore or bot
bindings were changed during validation; no push or deployment was performed.


### Per-request own-memory context for explicit Admin replies

Ask a character in chat now has an unchecked Include my saved member notes for
this request option and a separate read-only Review notes that would be sent
button. Only the requesting administrator's own member-scope records for the
selected character are eligible. The server derives ownership from the current
verified account, never from user-supplied IDs. Permission must currently be on;
expired records, other members, other characters, conversation/lore-event scopes,
channel history and profiles are excluded. The five newest eligible records are
limited to a 700-character combined excerpt. The existing provider input bounds
remain respected even with a maximum-length prompt.

Notes are added as labeled user context, not canon/system instructions. The UI
explains that notes go to the selected provider and may appear in the publicly
posted character reply. Preview makes no paid request and renders plain text.
The checkbox resets after each request, on destination refresh/change and when
Settings closes. Pending previews are discarded on session/destination changes.

The request rechecks permission and a fingerprint of selected records before
sending and before posting. Revocation, deletion, expiration or content changes
prevent posting a response based on stale notes. Already-sent provider requests
cannot be undone by later revocation. Ordinary mentions, slash commands,
previews and two-character exchanges still do not load stored memory.

Validation covers own-account derivation even with spoofed IDs, permission off
before spending, expired and other-scope exclusions, bounded excerpts, separation
from canon, consent/deletion changes during generation, safe preview, fresh
per-request selection and temporary-server integration using mocked providers.
No installed notes or permissions were changed during validation, no live paid
calls were made, and nothing was pushed or deployed.

All 61 focused checks passed for optional own-note context, including the mocked temporary-server integration.


### Explicit per-character registered-member chat access

XLE Admin includes Member chat access with an explicit read button and per-character
save controls. Defaults remain admin-only; no installed character is opted in by
startup or by loading the screen. The administrator can allow registered members
of an assigned channel to address one character through leading @mentions or
/xle, with a limit of 1–6 attempts per member/character/minute (default 2). The UI
explains that accepted requests use paid AI. The existing global 12-attempt/minute
budget and single generation lock still apply, including Admin traffic.

A new isolated chat-access table stores only these settings. Existing lore,
configuration, bindings, credentials, named roles and voice/moderation flags are
not rewritten. Guests, banned accounts, absent channel members, mismatched
bindings, DMs and forums remain excluded. Normal message checks still apply.
Member access rechecks the current role gate and active moderation mutes, and
current membership/policy are checked again before posting. Disabling access or
revoking a role during generation prevents a stale authorized reply from posting.
Member attempt counters live in server memory and reset on restart; the shared
budget is also in memory. Settings persist in the private database.

Provider/credential settings, manual Admin previews, exchanges and voice controls
remain administrator-only. Ordinary member requests never include stored memory.
Only the existing explicit Admin own-note option can add note context. The UI
exposes /xle help to registered members without granting authority by itself.

Validation: all 45 focused checks passed, including default-deny policies,
bounded settings, explicit-only UI saves, admin-only settings API, enabled member
requests, per-character/member throttling, shared budget, role gates/mutes,
revocation and mocked temporary-server integration. No installed access policies
were enabled and no real model calls, pushes or deployments were performed.


### Categorized XLE administration

XLE now has six internal categories, with Overview selected initially:
- Overview: engine/provider readiness, installed character summary and local checks.
- Characters: profiles, pictures/cropping, shapes, named colors, status and bios.
- Chat & access: member chat permissions/limits, manual replies, own-note context,
  and two-character exchanges with status/stop controls.
- AI connection: direct access, provider model IDs and protected key entry.
- Voice: Kokoro connection/mappings, browser previews and channel voice controls.
- Memories: administrator stored-memory review, filters and individual deletion.
Member-owned notes, consent and retention stay on the separate User Settings page.

Panels keep their existing DOM elements and handlers, so switching categories
does not submit forms, discard drafts, reset saved data or trigger model/voice
actions. Profiles, chat destinations, providers and voice settings are read only
when their category is first visited, with existing explicit reload controls.
Characters has its own Refresh character profiles button. Overview refresh no
longer reloads profile forms. Memory records still require explicit loading.

The responsive tab list has ARIA tab/panel associations, selected state, roving
keyboard focus and Left/Right/Home/End navigation. Tabs stay available while
scrolling. Settings search reveals inactive categories while searching, so
controls remain discoverable. All existing control IDs were retained; no data
migration or installed data write is involved in this UI increment.

Categorization validation: all 90 focused UI, Settings search, keyboard/accessibility and translation checks passed; the changed XLE markup is balanced. No installed settings, lore, database or bot records were modified. No model/voice calls, pushes or deployments were performed.


### Explicit own-note requests in channel chat

Character profiles now offer Review my notes and Ask with my notes to admins,
and to registered members when that character's member chat access is enabled.
The access setting is included in public character presentation and refreshed
through existing authorized profile updates when changed. Review requests a
private, sender-only preview with no model call or message-history record. The
native dialog renders plain text, checks the receiving account, closes with
standard keyboard behavior, and can prepare a local request without sending it.

Ask with my notes prepends `/xle character_id --my-notes ` to the local composer
without discarding the existing draft. The member sees a notice that notes go to
the provider and may be mentioned in the channel reply, then chooses when to send.
`/xle character_id --review-notes` is the corresponding private preview command.
Malformed preview flags never fall through to a paid request. Normal leading
mentions and unflagged /xle commands still omit all stored memory. Exchanges and
voice behavior remain unchanged.

Note-assisted requests derive memory ownership only from the current socket
account. Existing consent, expiry, fingerprint/revocation, membership, role gate,
mute/ban and per-member/shared request limits still apply. No new memory is
written or automatically collected. The slash request itself remains private,
while the generated character reply is posted to the assigned channel.

Validation: all 53 focused checks passed, including private preview with no
history insert or paid request, own-account derivation, no automatic sends,
safe dialog text, malformed-input handling and mocked temporary-server member
requests. Installed lore, memories, credentials and bot bindings were not edited
for validation. No real AI requests, pushes or deployments occurred.


### Stop an individual pending character reply

Channel requests now show a generating indicator and Stop my reply beside the
composer. XLE Admin → Chat & access → Ask a character also has Stop my reply and
Check my active reply. Status is an explicit, private read containing only the
active request ID, character ID and stopping state; no prompt or notes. The
current registered account can cancel only its own exact active individual
request. Stale IDs, other owners and already-committed replies cannot be stopped.
Exchanges keep their separate existing status/stop controls.

Stop marks the request cancelled. Authorization and cancellation are checked
before provider work and again before committing a message. Pending output is
discarded when cancelled, and the shared generation lock stays held until the
provider request settles. A provider call already sent may still be billed; this
does not promise external-provider cancellation or refund an attempt counter.
Posted human @mention messages remain unchanged, while the cancelled character
reply is not inserted. Requests rejected as busy do not replace another active
request's controls. Stale completion events do not hide a newer request's bar.

Validation covers owner-only stopping, lock retention, output discard, committed
and exchange exclusions, stale events, Admin stop/status identity derivation,
private status summaries, and delayed mocked-provider temporary-server flow.
No installed data, credentials or access settings were changed during validation.
No real provider calls, pushes or deployments were made.

All 59 focused checks passed for individual reply stopping, including the temporary-server test with delayed mocked AI responses.


### Prepare a generated reply for voice

After a successful explicit Admin chat reply, Prepare this reply for voice opens
the Voice category, selects the originating character, reads its accessible
voice destinations, and copies the reply into the editable channel-speech field.
No new model request, Kokoro synthesis, channel join, speech, stop or leave action
runs during preparation. The administrator reviews the text and destination,
joins if needed, then explicitly chooses Speak in channel using existing controls.

Replies longer than 230 UTF-16 units copy a bounded excerpt, without leaving a
split surrogate pair, and show an excerpt notice. The complete posted chat reply
is unchanged. Previously loaded voice settings are not reloaded, so unsaved voice
configuration is preserved. Active voice settings/channel operations block
preparation rather than being interrupted. Session, selected category and source
reply are checked around asynchronous reads to discard stale preparation.

Starting a new Admin ask or changing/reloading its destination invalidates the
old reply shortcut; failed and cancelled replies never enable it. This increment
changes only frontend presentation/preparation, not server permissions, saved
voice configuration, bot bindings or any installed data.

Reply-to-voice preparation validation: all 57 focused UI, category, voice and localization checks passed. No model calls, Kokoro synthesis, channel joins/speech, installed data edits, pushes or deployments were performed during validation.


### Noxie and account-bound personal companions

Noxie is added as a sixth OpenAI character with the full owner-provided context
in xle-lore/noxie.txt. The original five configuration entries and lore files are
preserved. He is a male celestial fox-spirit, Sparkles' non-romantic bonded
companion and playful guardian of the Starlights, with the supplied Tachiagari
history, Xorishi relationship, forms and tones. Character memory/evolution rules
do not enable collection, mutation of canon, server privileges or background
learning. Source discovery and local setup are documented in NOXIE-SETUP.md.

Characters now includes Personal companions: load setup, explicitly create an
unprovisioned companion once in an existing selected text channel, search for a
registered account, and explicitly save the assignment/paid-chat permission.
Ownership uses the immutable account ID; no username, display name or Twitch
handle automatically claims Noxie. Channel access must already exist. Assignment
does not grant roles, voice, moderation or channel membership. Only the assigned
registered member and administrators can request companion replies; broader
member chat enablement cannot bypass this restriction. Ownership changes are
rechecked before posting. Members' own-memory destinations respect ownership too.

No matching Sparklesit account was present in the read-only installed snapshot,
so no account was assigned and no installed Noxie identity was created during
this increment. The administrator can choose the channel and provision once
through Characters, then assign Sparklesit's actual account after she registers.
Responses in a shared channel remain visible to its members. Generic profiles
for unprovisioned characters now direct administrators to companion setup.

The new owner table is additive. Saved five-character Kokoro settings gain an
in-memory entry for a newly registered companion without rewriting the file or
changing existing mixes. Original missing/corrupt entries still fail validation.
Noxie's male am_puck(1.0) entry is only an editable placeholder, not a confirmed
voice from Sparklesit's setup. His voice/moderation flags remain off when first
provisioned; the existing five bots' flags are unchanged.

Validation uses temporary fixtures and mocked APIs for explicit setup actions,
registered-account/channel checks, unassigned denial, ownership changes during
generation, guest/ban exclusion, preserving existing bot rows, and saved-voice
compatibility. No real AI/voice requests, automatic account assignments, pushes
or deployments were performed.

Noxie increment validation: all 89 focused tests passed, including registered-account ownership and saved-voice compatibility. Installed source discovery was read-only; only the new project character/lore and supporting code were changed.


### Confirmed Noxie Kokoro voice

The owner supplied NoxieTheCelestialFox as Noxie's Twitch identity and confirmed
`am_fenrir(0.9)+bf_lily(0.5)+bm_fable(0.9)` as his Kokoro mix. It replaces the
temporary default. Missing Noxie entries in older five-character saved settings
now resolve to this mix in speech mode at speed 1, without rewriting that file.
Existing saved overrides, other character mixes, the LAN address and enablement
are preserved. No audio was generated and no bot/account association was made.


### Personal-companion readiness in local checks

Overview local checks now distinguish personal companions from the original
characters whose intended moderation/voice access was already confirmed. For
owner-bound companions, disabled voice/moderation are optional capability states,
not failed setup checks. No capabilities are granted or repaired. Missing lore,
identity, active status or valid non-DM binding still fails; the original five
characters retain their existing required-access checks.

Companion status is reported separately: awaiting member assignment, assigned
but member replies disabled, ready for the assigned member, temporarily muted,
or an unavailable/guest/banned account or missing channel access. An unassigned
companion is healthy in admin-only mode. Broken assigned-account access is flagged
for attention; deliberate reply disablement and temporary mutes remain explicit
informational states. Reports expose no owner ID, tokens or lore contents and
remain SELECT-only, including under SQLite query-only mode.


### Direct character follow-up replies

In an assigned text channel, use the normal Reply action on an existing XLE
character message and send plain text to request a follow-up. The original
human message remains in chat. Both initial @mention responses and follow-ups
now use Haven's native reply link to that human message. Slash commands and
Admin requests retain their existing behavior.

Only the selected character message (up to 700 characters) is supplied as extra
user context; no surrounding channel history is read into the model request.
Canon remains separate. Explicit own-note context still requires permission and
the existing flag; the combined provider prompt is capped at 1900 characters.
The reply bar explains the paid request before sending. All existing member,
companion-owner, channel, rate-limit and Stop checks still apply.

Source and selected parent are revalidated before spending and before posting.
Edits, deletion, changed bindings, cross-channel messages, temporary messages,
thread messages and imported messages cannot supply stale reply context.
Replies to ordinary users or unbound webhooks do not start XLE requests.
Attachments, temporary settings and thread replies remain unsupported.

Validation: focused action tests cover bounded selected context, native reply
links, ownership and binding rejection, and edits/deletion during generation.
The temporary-server test covers @mention links and a plain-text native reply
through the full socket pipeline, with mocked providers and isolated data.


### Character typing during generation

Explicit character requests now display the character in Haven's normal channel
typing indicator while generation is in progress. This includes Admin asks,
channel commands, direct mentions, follow-ups and each manual exchange turn.
The signal starts only after authorization and request-budget checks, is sent
only to the bound channel, and contains only channel code, character ID and
public name. It never includes prompts, canon, notes or credentials.

The heartbeat ends on success, failure, individual Stop or exchange Stop;
clients remove the character immediately on the stop signal or message arrival.
Ordinary typing expiry remains the fallback for missed signals, and disconnect
clears local indicators. Presence delivery failure cannot change a committed
reply into an error. No extra model requests or stored data are introduced.

Validation covers heartbeat refresh, cancellation cleanup, success/failure,
public-only payloads, channel isolation in the UI, disconnect cleanup and native
socket delivery using a temporary server and mocked providers.

### Read-only chat request capacity

XLE -> Chat & access -> Ask a character now includes Check request capacity.
This explicit GET checks the shared generator's busy state, the remaining
12-attempt rolling 60-second chat budget, and the next slot's approximate wait
when the budget is full. An exchange reservation also reports busy between
turns. Idle capacity does not guarantee provider availability or override
per-member limits, companion assignment, channel access or other checks.

The snapshot is restricted to current administrators, uses no-store responses,
and contains only busy, limit, remaining and retry_after_seconds. No prompt,
request owner, character name, history, key, or provider billing is returned.
Checking does not mutate the budget, call a provider, poll in the background,
or clear the prompt, own-note selection or reviewed notes. Users refresh the
snapshot manually; the shared API rate limiter still applies.

Validation covers rolling-window expiry and exact boundary handling, read-only
behavior, busy/exchange state, admin authorization, no-store responses, draft
preservation, duplicate-click protection and stale-session response suppression.

### Administrator pause for all character chat replies

Chat & access includes Check pause status and an explicit Pause/Resume button.
Status is read-only; merely opening XLE does not pause or resume anything. New
installations default to unpaused. The dedicated xle_chat_control table stores
only a boolean and change revision, preserving existing per-character access,
owner assignments, identities, keys, profiles, memories and messages. The pause
persists across restarts. GET/PUT /api/xle/chat/control are current-admin-only,
no-store, size-limited and covered by the shared administration rate limiter.

Pause blocks new Admin asks, commands, mentions, follow-ups and exchanges before
provider spending. In-flight requests recheck the saved revision before spending
and before committing. Even a pause followed by a rapid resume invalidates old
pending output and stops later exchange turns; previously committed replies stay.
The provider lock stays held until an in-flight call settles. Typing stops on
pause. Requests already sent externally may still be billed. New requests after
resume use all existing authorization, rate and companion-owner checks.

AI previews and manual voice operations retain their own existing controls.
The pause UI preserves drafts and reviewed notes, requires a known status before
changing it, and disables retries after an uncertain save until status is checked
again. It ignores stale-session responses and returns a specific safe pause reason
for rejected requests. No production setting is changed during development.

Validation covers persistence across database reopen, read-only reads, idempotent
saves, strict boolean validation, pause-before-spend, pause/resume during generation,
exchange interruption between turns, retained first replies, held generator lock,
resumed new requests, API authorization and UI draft/error handling.

### Private character reply availability checks

Character profile popups now include Check reply availability. This explicit
read-only socket acknowledgement gives only the requester a current access
snapshot: ready, unavailable, member access disabled, muted, globally paused,
busy, own per-character limit or shared request limit. Limit responses include
an approximate retry time. Ready is an XLE access snapshot, not a provider probe
or a guarantee that ordinary chat checks will accept the later prompt.

The server derives the account from the current registered socket and resolves
the channel from its code. Membership, role gates, bans, character binding and
companion assignment are checked before exposing operational state. Unavailable
companions return a generic result without identifying the assigned account.
Checks are limited to one per second per socket and never post a channel message,
read lore or memories, consume generation budgets, or call providers. Responses
contain only a state and, when needed, retry_after_seconds.

The browser prevents overlapping checks, uses a ten-second acknowledgement
timeout, ignores results from an old session or channel, and preserves the
composer draft. A private notification displays the result. Existing send-time
checks remain authoritative. No stored data or configuration is changed.

Validation includes query-only SQLite reads, account and channel derivation,
companion privacy, disabled/muted/paused/busy/limited states, immutable budgets,
server throttling, disconnected/guest/banned rejection, stale-result handling,
timeout recovery and isolated native socket delivery with mocked providers.

### Literal search for stored character memories

XLE -> Memories now offers Find exact text before Load stored memories. Search
is optional, case-sensitive literal substring matching, bounded to 200 characters.
The selected character and memory type remain mandatory query boundaries; blank
or whitespace-only search retains the existing unfiltered behavior. SQL wildcard
characters such as percent and underscore are treated as ordinary text. Counts
and older-page cursors use the same search conditions, with the existing maximum
25 displayed records per page.

GET /api/xle/memories/:id accepts optional q. Invalid types, repeated parameters
and oversized searches fail with HTTP 400 instead of returning an unrestricted
list. Existing current-admin authorization, no-store headers and API request
limits remain in place. Search reads only stored XLE memory content; it does not
read lore or channel history, write records, or invoke providers.

Editing the search clears old results and invalidates pending responses without
sending another request. Choose Load stored memories explicitly to search. Older
memories retains the current filters, and confirmed deletion still targets only
the chosen record and refreshes the filtered first page.

Validation covers literal special characters, Unicode, case sensitivity, scoped
counts and pagination, malformed searches, query-only SQLite reads, stale-result
suppression and the authenticated isolated API. No installed data was modified.
