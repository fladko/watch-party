# Watch Party QA Testing Mechanism

## Defaults

- Project path: `/Users/fladko/Documents/Codex/2026-06-24/new-chat-2/outputs/watch-party`
- Local URL: `http://127.0.0.1:8044/`
- Default stance: test as a hostile user, not as a happy-path demo.
- Output after every QA pass: findings first, then verification, then copyable developer prompt.
- Do not deploy, push, or mutate production from QA.

## Goal

This mechanism splits QA into modules so every test answers two questions:

1. What user or system risk are we testing?
2. Which exact module proves that risk is covered?

The tester should not run random checks. Pick modules based on the changed area, run the required checks, and report gaps with evidence.

## Test Levels

### L0 Static Sanity

Purpose: catch syntax-level breakage before spending time in browser/API checks.

Run when:
- any JS/MJS file changed
- test files changed
- server startup code changed

Commands:

```bash
npm run check
```

Pass criteria:
- command exits 0
- no syntax errors

Fail severity:
- Blocker if app cannot start or tests cannot load.

### L1 Server/API Contract

Purpose: verify API status codes, payload shape, validation, stale input handling, and backward compatibility.

Run when:
- `server.mjs` API routes changed
- room create/join/control/source endpoints changed
- catalog/detail/stream endpoints changed
- DB serialization changed

Core checks:
- success path
- invalid input
- missing token/session
- stale or expired token
- unknown room/item
- repeated request/double click behavior

Expected evidence:
- exact endpoint
- request payload or query
- status code
- important response fields

### L2 Catalog, Search, Pagination, Loader

Purpose: verify that users can browse, switch sources, search, paginate, and see correct loading states.

Run when:
- catalog source logic changed
- MySQL catalog query changed
- page input/pagination changed
- loader/skeleton UI changed
- source tabs changed

Commands:

```bash
npm run test:loader
```

Manual checks:
- source switch: UAFIX, Filmix, AniLiberty, UAKino, KinoUkr
- search per source, especially non-UAFIX
- page number input: valid page, page 1, last page, too large, zero, letters
- loader visible during source/page/search transition
- stale response does not overwrite current source/page
- empty result state
- API error state

Pass criteria:
- correct items for selected source
- page input reflects actual page
- loader appears and disappears predictably
- no old-source cards after switching

Blockers:
- wrong source content displayed
- pagination sends user to wrong page
- loader stuck forever
- search silently searches another source

### L3 Media Playback, HLS, MP4, Proxy

Purpose: verify that video actually loads, buffers, seeks, and streams through the backend where required.

Run when:
- `/api/stream/proxy` changed
- HLS manifest rewrite changed
- `cleanVideoSrc`, `proxiedStreamUrl`, `manifestStreamUrl` changed
- player source setup changed
- `preload`, hls.js config, Range/static serving changed

Commands:

```bash
npm run test:hls
```

Manual checks:
- open UAFIX HLS item
- DevTools Network filter: `m3u8`, `ts`
- master `.m3u8` goes through `/api/stream/proxy?url=...`
- variant `.m3u8` goes through `/api/stream/proxy?url=...`
- every `.ts` segment goes through `/api/stream/proxy?url=...`
- no direct `video.zetvideo.net/...segment.ts` requests remain in manifest
- segment Range request returns `206`
- segment response has `Content-Range`
- segment response has `Content-Length`
- segment response has `Cache-Control: public, max-age=120, stale-while-revalidate=300`
- direct MP4 Range returns `206`
- direct MP4 uses active preload behavior
- seek forward/backward does not hard-freeze playback
- playback does not stop after every small loaded chunk

Pass criteria:
- `unproxiedCount === 0` for HLS media URLs
- Range works for proxy segments and local static/media
- video can play past multiple chunks without manual waiting

Blockers:
- any HLS media segment bypasses backend proxy
- Range returns `200` full response for media
- video repeatedly stalls after each tiny chunk
- CORS/referer failure prevents segment load

### L4 Room Lifecycle and Shared Viewing

Purpose: verify that rooms work as a multi-user product, not just as a single-player page.

Run when:
- room create/join/control/source/episode logic changed
- SSE logic changed
- playback sync/drift logic changed
- host/guest permissions changed
- room serialization changed

Commands:

```bash
npm run test:sync
```

Manual checks:
- host creates room from catalog item
- guest joins by invite link
- host play/pause/seek propagates to guest
- guest control denied when disabled
- guest control allowed when enabled
- source change propagates
- episode change propagates
- reload host tab
- reload guest tab
- open same room in two tabs with same participant
- close first tab, second tab still receives broadcasts
- viewer list does not duplicate same participant incorrectly

Pass criteria:
- host/guest stay within acceptable drift
- SSE reconnect does not kill active stream
- viewer state is accurate
- controls respect permissions

Blockers:
- one user/reconnect kills SSE updates
- host and guest desync permanently
- unauthorized guest can control protected room
- closing one tab kills another active tab

### L5 SSE and Realtime Resilience

Purpose: verify the stream infrastructure under reconnects, duplicate clients, slow clients, and broken connections.

Run when:
- `roomStreams`
- `broadcastRoom`
- `writeSse`
- `/api/rooms/:id/events`
- participant/viewer serialization

Required scenarios:
- same `clientId`, two active EventSource connections
- same `clientId`, reconnect old stream closes after new stream opens
- broken stream during broadcast
- slow stream/backpressure
- invalid participant token during open stream
- token expires while stream is open
- chat broadcast while one stream is dead
- playback broadcast while one stream is dead

Pass criteria:
- one bad stream cannot break broadcast to others
- cleanup deletes only the intended connection
- active replacement connection keeps receiving state
- viewer count does not drift because of stale streams

Blockers:
- broadcast loop aborts on one dead client
- active stream disappears from `roomStreams`
- duplicate client corrupts viewer state

### L6 Security, Tokens, Authorization

Purpose: verify that room privacy, user data, tokens, and cached playback data do not leak.

Run when:
- auth/register/login/profile/history changed
- token validation changed
- room access changed
- catalog playback cache changed
- URL allowlist/proxy changed
- DB persistence changed

Commands:

```bash
npm run test:security
```

Manual checks:
- room without token cannot expose private payload
- invalid join token rejected
- participant token cannot impersonate host
- host token not leaked into guest response
- unsafe cached playback URL is rejected
- external stream proxy allowlist rejects unsupported hosts
- chat text is rendered safely

Blockers:
- private room data leaks
- guest receives host-only capability
- arbitrary URL proxy possible
- unsafe cached URL returned to client

### L7 Storage, MySQL, Scanners, Cache

Purpose: verify that stored data is correct, fresh enough, and survives restart without stale/unsafe behavior.

Run when:
- MySQL schema/init changed
- catalog scanner changed
- playback source cache changed
- legacy JSON import changed
- user/history persistence changed

Manual/API checks:
- app starts with `DATA_STORE=mysql`
- catalog source counts are present
- catalog search uses MySQL rows
- `catalog_playback_sources` returns valid cached sources
- expired cache triggers refresh or safe stale fallback
- failed playback resolve is stored as failure, not infinite retry
- scanner schedules next run after success/failure
- restart keeps users/history/catalog

Pass criteria:
- no JSON file is used as source of truth for data that moved to MySQL
- stale rows do not override fresh rows
- failed scans do not wipe existing index

Blockers:
- app cannot boot from MySQL
- catalog empty because one source scan failed
- unsafe cached playback source returned
- user/history data lost after restart

### L8 UI Layout, Responsive, Visual QA

Purpose: verify that the UI is usable and visually coherent across screen sizes and orientations.

Run when:
- CSS changed
- layout markup changed
- modal/card/sidebar/player controls changed
- catalog cards changed
- mobile behavior changed

Manual viewport matrix:
- mobile portrait: 360x740
- mobile landscape: 740x360
- tablet: 768x1024
- desktop: 1280x800
- wide desktop: 1440x900+

Core checks:
- no horizontal overflow
- sidebar content fits and scrolls correctly
- buttons are aligned and have stable size
- no useless buttons visible
- modal opens/closes predictably
- movie card portrait image fits
- movie card landscape image fits
- player controls do not overlap video
- text does not clip inside buttons/cards
- focus state and keyboard operation remain usable

Blockers:
- critical action is offscreen
- modal cannot be closed
- button action does not happen
- content overlaps controls
- player unusable on mobile/landscape

### L9 Performance and Failure Behavior

Purpose: verify that the product remains usable under slow network, external source slowness, and repeated actions.

Run when:
- catalog loading changed
- stream proxy changed
- scanner/cache changed
- SSE or shared playback changed

Manual checks:
- slow catalog response
- slow stream segment response
- failed stream source
- repeated source switch
- repeated page input submit
- repeated play/pause clicks
- one user opens multiple tabs
- one stream disconnects mid-broadcast

Metrics to collect:
- initial catalog render time
- source switch time
- stream resolve time
- first playable video time
- number of segment requests before playback
- SSE reconnect count

Blockers:
- app freezes on slow external source
- repeated click creates duplicate room/action
- unbounded memory/socket growth
- playback repeatedly stalls with no recovery path

## Change Impact Matrix

Use this matrix to decide what to run.

| Changed area | Required modules |
| --- | --- |
| `server.mjs` syntax-only or small helper | L0, plus impacted module |
| `/api/catalog`, source tabs, pagination | L0, L1, L2 |
| `/api/catalog/stream`, HLS, MP4, proxy | L0, L1, L3, L6 |
| `roomStreams`, SSE, broadcast | L0, L4, L5, L6 |
| room create/join/control/source | L0, L1, L4, L6 |
| auth/user/history | L0, L1, L6, L7 |
| MySQL/schema/scanner/cache | L0, L1, L6, L7 |
| CSS/layout/modal/card/sidebar/player | L8, plus affected functional module |
| loader/search/page UI | L2, L8 |
| security/allowlist/token code | L0, L6, impacted module |
| release candidate | L0-L9, full checklist |

## Standard Test Routes

### Fast Sanity

Use for small, low-risk changes.

```bash
npm run check
```

Then run one targeted module based on the changed area.

### Media Regression

Use for video, HLS, MP4, proxy, Range, preload.

```bash
npm run check
npm run test:hls
```

Then do live UAFIX HLS Network verification.

### Shared Viewing Regression

Use for rooms, SSE, playback sync, host/guest.

```bash
npm run check
npm run test:sync
```

Then manually test duplicate tab/reconnect.

### Full Regression

Use before release or after risky shared/server changes.

```bash
npm run check
npm run test:hls
npm run test:loader
npm run test:sync
npm run test:security
```

## Manual QA Evidence Standard

Every manual finding must include:

- module id
- exact page or endpoint
- exact source/item/room id if relevant
- viewport if visual
- steps to reproduce
- actual result
- expected result
- severity
- proof: screenshot, response headers, console log, or command output
- minimal developer fix prompt

Do not report "it feels broken" without reproduction.

## Severity Rules

### Blocker

Product cannot be used or a critical data/security path is broken.

Examples:
- app does not start
- room cannot be created/opened
- HLS segments do not load
- one user kills SSE for others
- private token/security leak
- video cannot play at all

### Critical

Major flow works only partially or corrupts shared state.

Examples:
- host/guest desync persists
- wrong catalog source displayed
- Range/proxy broken for one main source
- duplicate viewer state corrupts room UI

### Major

Important UX or functionality issue with workaround.

Examples:
- loader misleading but app recovers
- seek occasionally jumps incorrectly
- modal does not close after secondary action
- mobile layout hides non-critical content

### Minor

Cosmetic or low-risk polish.

Examples:
- small alignment issue
- copy inconsistency
- non-critical spacing mismatch

## Developer Prompt Template

Use this format for every issue that goes to development.

```text
Bug:
[short title]

Severity:
[Blocker/Critical/Major/Minor]

Module:
[L2 Catalog / L3 Media / L5 SSE / etc.]

Files likely involved:
- [file paths]

Reproduction:
1. ...
2. ...
3. ...

Actual:
[what happens]

Expected:
[what should happen]

Evidence:
[headers/log/screenshot/command output]

Root cause hypothesis:
[only if supported by code or test evidence]

Fix requirements:
- ...
- ...
- ...

Regression tests to add/update:
- ...

Checks after fix:
- npm run check
- [targeted tests]
- [manual scenario]
```

## QA Report Template

```text
QA Report

Scope:
[what was tested and why]

Project:
/Users/fladko/Documents/Codex/2026-06-24/new-chat-2/outputs/watch-party
Local URL:
http://127.0.0.1:8044/

Modules tested:
- [L0 ...]
- [L3 ...]

Findings:
1. [Severity] [Title]
   Module:
   Evidence:
   Repro:
   Expected:
   Developer prompt:

Passed checks:
- ...

Failed checks:
- ...

Manual QA:
- ...

Not covered / risks:
- ...

Deploy/push:
Not performed.
```

## Release Exit Criteria

Release is not acceptable if any of these are true:

- L0 static sanity fails
- any Blocker finding is open
- media playback fails for UAFIX HLS
- shared viewing host/guest sync fails
- security regression fails
- loader gets stuck on source switch/page change
- mobile layout blocks primary actions
- deploy status is unclear

Release can proceed only when:

- full regression route passed
- all Blocker/Critical findings are closed or explicitly accepted
- remaining risks are documented
- no production deploy was done without explicit approval

