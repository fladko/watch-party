import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";

const port = 19000 + Math.floor(Math.random() * 1000);
const tmpDir = await mkdtemp(path.join(os.tmpdir(), "watch-party-security-"));
const roomStorePath = path.join(tmpDir, "rooms.json");
const staleRoomId = "STALEQA01";
const staleAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
await writeFile(
  roomStorePath,
  `${JSON.stringify(
    {
      savedAt: new Date().toISOString(),
      rooms: [
        {
          id: staleRoomId,
          createdAt: staleAt,
          lastActivityAt: staleAt,
          mode: "party",
          hostClientId: "stale-host",
          content: {
            id: "stale",
            type: "film",
            typeLabel: "Фильм",
            url: "https://uafix.net/",
            slug: "stale",
            title: "Stale QA Room",
            originalTitle: "",
            year: "",
            genres: [],
            country: "",
            description: "",
            posterUrl: "",
            lastmod: "",
            enriched: false,
          },
          videoSrc: "/media/stale-qa.mp4",
          sourceLabel: "Local media",
          sourceKind: "video",
          episodes: [],
          allowGuestControl: true,
          playback: {
            paused: true,
            position: 0,
            rate: 1,
            updatedAt: staleAt,
          },
          participants: [],
          messages: [],
        },
      ],
    },
    null,
    2,
  )}\n`,
);
const baseUrl = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["server.mjs"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(port),
    USER_STORE: "memory",
    DATA_STORE: "memory",
    ROOM_STORE_PATH: roomStorePath,
    FILMIX_REFRESH_ON_START: "0",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let serverOutput = "";
server.stdout.on("data", (chunk) => {
  serverOutput += chunk;
});
server.stderr.on("data", (chunk) => {
  serverOutput += chunk;
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function authHeaders(profile) {
  return {
    "x-watch-email": profile.email,
    "x-watch-account": profile.accountId || profile.email,
    "x-watch-session": profile.sessionToken,
  };
}

async function request(route, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method || "GET",
    headers: {
      "content-type": "application/json",
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

async function rawHttpStatus(rawPath) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port }, () => {
      socket.write(`GET ${rawPath} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    });
    let data = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`raw HTTP request timed out for ${rawPath}`));
    }, 2000);
    socket.on("data", (chunk) => {
      data += chunk.toString("utf8");
      const match = data.match(/^HTTP\/1\.[01]\s+(\d+)/);
      if (match) {
        clearTimeout(timer);
        socket.destroy();
        resolve(Number(match[1]));
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on("end", () => {
      clearTimeout(timer);
      const match = data.match(/^HTTP\/1\.[01]\s+(\d+)/);
      resolve(match ? Number(match[1]) : 0);
    });
  });
}

async function openRoomEvents(roomId, { clientId, name, participantToken }) {
  const controller = new AbortController();
  const session = await request(`/api/rooms/${roomId}/events/session`, {
    method: "POST",
    body: { clientId, name, participantToken },
  });
  assert(session.response.status === 201, `room event session failed: ${session.response.status}`);
  const setCookie = session.response.headers.get("set-cookie") || session.response.headers.getSetCookie?.()[0] || "";
  assert(setCookie.includes("HttpOnly"), "room event session cookie must be HttpOnly");
  const cookie = setCookie.split(";")[0];
  const params = new URLSearchParams({ clientId, name });
  const response = await fetch(`${baseUrl}/api/rooms/${roomId}/events?${params}`, {
    headers: { cookie },
    signal: controller.signal,
  });
  assert(response.ok, `room events failed: ${response.status}`);
  const reader = response.body.getReader();
  return {
    reader,
    close: () => {
      controller.abort();
      reader.cancel().catch(() => {});
    },
  };
}

async function readSseEvent(reader, eventName, timeoutMs = 2500, predicate = null) {
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const timeout = new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 100));
    const result = await Promise.race([reader.read(), timeout]);
    if (result.timeout) continue;
    if (result.done) break;
    buffer += decoder.decode(result.value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() || "";
    for (const chunk of chunks) {
      const event = chunk.match(/^event: (.+)$/m)?.[1] || "message";
      if (event !== eventName) continue;
      const data = chunk.match(/^data: (.+)$/m)?.[1] || "{}";
      const payload = JSON.parse(data);
      if (!predicate || predicate(payload)) return payload;
    }
  }
  throw new Error(`Timed out waiting for SSE event ${eventName}`);
}

function assertUniqueViewerCount(room, expected, label) {
  const ids = (room?.viewers || []).map((viewer) => viewer.id);
  assert(room?.viewerCount === expected, `${label}: expected viewerCount ${expected}, got ${room?.viewerCount}`);
  assert(new Set(ids).size === ids.length, `${label}: duplicate viewer ids ${ids.join(",")}`);
  assert(ids.length === expected, `${label}: expected ${expected} viewers, got ${ids.length}`);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) break;
    try {
      const { response } = await request("/api/status");
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`Server did not start on ${baseUrl}\n${serverOutput}`);
}

async function stopServer() {
  if (server.exitCode !== null) return;
  server.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => server.once("exit", resolve)),
    new Promise((resolve) =>
      setTimeout(() => {
        server.kill("SIGKILL");
        resolve();
      }, 2000),
    ),
  ]);
}

try {
  await waitForServer();

  const homePage = await fetch(`${baseUrl}/`);
  assert(homePage.headers.get("x-content-type-options") === "nosniff", "static response missed nosniff header");
  assert(homePage.headers.get("referrer-policy") === "no-referrer", "static response missed Referrer-Policy");
  assert((homePage.headers.get("content-security-policy") || "").includes("frame-src"), "static response missed CSP frame-src");
  assert((await homePage.text()).includes("sandbox=\"allow-scripts"), "room iframe missed sandbox attribute");

  const traversalStatus = await rawHttpStatus("/%2e%2e/publicity/secret.txt");
  assert(traversalStatus === 403, `static traversal expected 403, got ${traversalStatus}`);

  const weakRegister = await request("/api/auth/register", {
    method: "POST",
    body: { name: "Weak", email: "weak@example.test", password: "short" },
  });
  assert(weakRegister.response.status === 422, `weak password expected 422, got ${weakRegister.response.status}`);

  const registered = await request("/api/auth/register", {
    method: "POST",
    body: { name: "Auth One", email: "auth-one@example.test", password: "Password1" },
  });
  assert(registered.response.status === 201, `register failed: ${registered.response.status}`);
  const duplicateRegister = await request("/api/auth/register", {
    method: "POST",
    body: { name: "Overwrite", email: "auth-one@example.test", password: "Password2" },
  });
  assert(duplicateRegister.response.status === 409, `duplicate register expected 409, got ${duplicateRegister.response.status}`);
  const overwrittenLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "auth-one@example.test", password: "Password2" },
  });
  assert(overwrittenLogin.response.status === 401, "duplicate register overwrote original password");
  const validLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "auth-one@example.test", password: "Password1" },
  });
  assert(validLogin.response.status === 200, `valid login failed: ${validLogin.response.status}`);

  const raceEmail = "race-register@example.test";
  const [raceFirst, raceSecond] = await Promise.all([
    request("/api/auth/register", {
      method: "POST",
      body: { name: "Race First", email: raceEmail, password: "Password1" },
    }),
    request("/api/auth/register", {
      method: "POST",
      body: { name: "Race Second", email: raceEmail, password: "Password2" },
    }),
  ]);
  const raceStatuses = [raceFirst.response.status, raceSecond.response.status].sort((a, b) => a - b);
  assert(
    raceStatuses[0] === 201 && raceStatuses[1] === 409,
    `concurrent memory register expected 201/409, got ${raceStatuses.join("/")}`,
  );
  const acceptedRacePassword = raceFirst.response.status === 201 ? "Password1" : "Password2";
  const rejectedRacePassword = raceFirst.response.status === 201 ? "Password2" : "Password1";
  const raceAcceptedLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: raceEmail, password: acceptedRacePassword },
  });
  assert(raceAcceptedLogin.response.status === 200, "concurrent register winner cannot log in");
  const raceRejectedLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: raceEmail, password: rejectedRacePassword },
  });
  assert(raceRejectedLogin.response.status === 401, "concurrent register loser overwrote account password");

  const secondAccount = await request("/api/auth/register", {
    method: "POST",
    body: { name: "Auth Two", email: "auth-two@example.test", password: "Password1" },
  });
  assert(secondAccount.response.status === 201, `second register failed: ${secondAccount.response.status}`);
  const duplicateEmailUpdate = await request("/api/auth/profile", {
    method: "POST",
    headers: authHeaders(validLogin.json.profile),
    body: { name: "Auth One", nextEmail: "auth-two@example.test" },
  });
  assert(duplicateEmailUpdate.response.status === 409, `duplicate email update expected 409, got ${duplicateEmailUpdate.response.status}`);

  const logout = await request("/api/auth/logout", {
    method: "POST",
    headers: authHeaders(validLogin.json.profile),
    body: {},
  });
  assert(logout.response.status === 200, `logout failed: ${logout.response.status}`);
  const oldSessionHistory = await request("/api/user/history", {
    headers: authHeaders(validLogin.json.profile),
  });
  assert(oldSessionHistory.response.status === 401, "logout did not invalidate old session token");

  let rateLimited = null;
  for (let attempt = 0; attempt < 13; attempt += 1) {
    rateLimited = await request("/api/auth/login", {
      method: "POST",
      body: { email: "rate-limit@example.test", password: "WrongPassword1" },
    });
  }
  assert(rateLimited.response.status === 429, `auth rate limit expected 429, got ${rateLimited.response.status}`);

  let spoofedRateLimited = null;
  for (let attempt = 0; attempt < 13; attempt += 1) {
    spoofedRateLimited = await request("/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": `203.0.113.${attempt}` },
      body: { email: "xff-rate-limit@example.test", password: "WrongPassword1" },
    });
  }
  assert(
    spoofedRateLimited.response.status === 429,
    `spoofed X-Forwarded-For auth rate limit expected 429, got ${spoofedRateLimited.response.status}`,
  );

  const staleRoom = await request(`/api/rooms/${staleRoomId}`);
  assert(staleRoom.response.status === 410, `stale room expected 410, got ${staleRoom.response.status}`);

  const created = await request("/api/rooms", {
    method: "POST",
    body: {
      clientId: "security-host",
      viewerName: "Security Host",
      title: "Security Regression",
      videoSrc: "/media/security-regression.mp4",
      sourceLabel: "Local media",
      mode: "party",
    },
  });
  assert(created.response.status === 201, `room create failed: ${created.response.status}`);
  const roomId = created.json?.room?.id;
  const joinToken = created.json?.joinToken;
  const participantToken = created.json?.participantToken;
  assert(roomId, "create response did not include room id");
  assert(joinToken, "create response did not include join token");
  assert(participantToken, "create response did not include participant token");

  const noTokenRoom = await request(`/api/rooms/${roomId}`);
  assert(noTokenRoom.response.status === 403, `no-token GET room expected 403, got ${noTokenRoom.response.status}`);

  const noTokenControl = await request(`/api/rooms/${roomId}/control`, {
    method: "POST",
    body: { clientId: "attacker", action: "play", paused: false, position: 0 },
  });
  assert(
    noTokenControl.response.status === 403,
    `no-token control expected 403, got ${noTokenControl.response.status}`,
  );

  const noTokenChat = await request(`/api/rooms/${roomId}/chat`, {
    method: "POST",
    body: { clientId: "attacker", name: "Attacker", text: "hello" },
  });
  assert(noTokenChat.response.status === 403, `no-token chat expected 403, got ${noTokenChat.response.status}`);

  const legacyEventToken = await fetch(
    `${baseUrl}/api/rooms/${roomId}/events?clientId=legacy&name=Legacy&participantToken=${encodeURIComponent(participantToken)}`,
  );
  assert(
    legacyEventToken.status === 403,
    `SSE participant token in query expected 403, got ${legacyEventToken.status}`,
  );

  const listed = await request("/api/rooms");
  assert(listed.response.ok, `rooms list failed: ${listed.response.status}`);
  const leakedRoom = (listed.json?.rooms || []).find(
    (room) => "playback" in room || "videoSrc" in room || "messages" in room || "episodes" in room || "content" in room,
  );
  assert(!leakedRoom, "/api/rooms leaked private playable room state");

  const joined = await request(`/api/rooms/${roomId}/join`, {
    method: "POST",
    body: { clientId: "security-guest", viewerName: "Guest", joinToken },
  });
  assert(joined.response.ok, `join with token failed: ${joined.response.status}`);
  assert(joined.json?.participantToken, "join response did not include participant token");

  const authedControl = await request(`/api/rooms/${roomId}/control`, {
    method: "POST",
    body: {
      clientId: "security-host",
      participantToken,
      action: "pause",
      paused: true,
      position: 1,
    },
  });
  assert(authedControl.response.ok, `participant control failed: ${authedControl.response.status}`);

  const firstEvents = await openRoomEvents(roomId, {
    clientId: "security-host",
    name: "Security Host",
    participantToken,
  });
  const firstHostState = await readSseEvent(firstEvents.reader, "state");
  assertUniqueViewerCount(firstHostState.room, 1, "first host tab");
  const secondEvents = await openRoomEvents(roomId, {
    clientId: "security-host",
    name: "Security Host",
    participantToken,
  });
  const secondHostState = await readSseEvent(secondEvents.reader, "state");
  assertUniqueViewerCount(secondHostState.room, 1, "second host tab");
  await wait(150);
  const sseChat = await request(`/api/rooms/${roomId}/chat`, {
    method: "POST",
    body: { clientId: "security-host", participantToken, name: "Security Host", text: "sse still alive" },
  });
  assert(sseChat.response.ok, `SSE chat trigger failed: ${sseChat.response.status}`);
  const chatEvent = await readSseEvent(secondEvents.reader, "chat");
  assert(chatEvent?.message?.text === "sse still alive", "reconnected same-client SSE did not receive chat");
  firstEvents.close();
  await wait(150);
  const postHostCloseControl = await request(`/api/rooms/${roomId}/control`, {
    method: "POST",
    body: {
      clientId: "security-host",
      participantToken,
      action: "pause",
      paused: true,
      position: 2,
    },
  });
  assert(postHostCloseControl.response.ok, `post-close host control failed: ${postHostCloseControl.response.status}`);
  await readSseEvent(
    secondEvents.reader,
    "state",
    2500,
    (payload) => Math.floor(Number(payload?.room?.playback?.position || 0)) === 2,
  );

  const guestToken = joined.json.participantToken;
  const firstGuestEvents = await openRoomEvents(roomId, {
    clientId: "security-guest",
    name: "Guest",
    participantToken: guestToken,
  });
  const firstGuestState = await readSseEvent(firstGuestEvents.reader, "state");
  assertUniqueViewerCount(firstGuestState.room, 2, "first guest tab");
  const secondGuestEvents = await openRoomEvents(roomId, {
    clientId: "security-guest",
    name: "Guest",
    participantToken: guestToken,
  });
  const secondGuestState = await readSseEvent(secondGuestEvents.reader, "state");
  assertUniqueViewerCount(secondGuestState.room, 2, "second guest tab");
  firstGuestEvents.close();
  await wait(150);
  const guestBroadcastControl = await request(`/api/rooms/${roomId}/control`, {
    method: "POST",
    body: {
      clientId: "security-host",
      participantToken,
      action: "pause",
      paused: true,
      position: 3,
    },
  });
  assert(guestBroadcastControl.response.ok, `guest broadcast control failed: ${guestBroadcastControl.response.status}`);
  const guestControlState = await readSseEvent(
    secondGuestEvents.reader,
    "state",
    2500,
    (payload) => Math.floor(Number(payload?.room?.playback?.position || 0)) === 3,
  );
  assertUniqueViewerCount(guestControlState.room, 2, "second guest tab after first tab close");
  secondEvents.close();
  secondGuestEvents.close();

  console.log("memory security regression checks passed");
} finally {
  await stopServer();
  await rm(tmpDir, { recursive: true, force: true });
}

function mysqlConfig(database = "") {
  const config = {
    user: process.env.MYSQL_USER || process.env.USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    multipleStatements: false,
  };
  if (database) config.database = database;
  if (process.env.MYSQL_SOCKET || (!process.env.MYSQL_HOST && !process.env.MYSQL_PORT)) {
    config.socketPath = process.env.MYSQL_SOCKET || "/tmp/mysql.sock";
  } else {
    config.host = process.env.MYSQL_HOST || "127.0.0.1";
    config.port = Number(process.env.MYSQL_PORT || 3306);
  }
  return config;
}

function mysqlDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

async function mysqlRequest(base, route, options = {}) {
  const response = await fetch(`${base}${route}`, {
    method: options.method || "GET",
    headers: {
      "content-type": "application/json",
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

async function waitForMysqlServer(base, serverProcess, outputRef) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (serverProcess.exitCode !== null) break;
    try {
      const { response } = await mysqlRequest(base, "/api/status");
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`MySQL-mode server did not start on ${base}\n${outputRef.value}`);
}

async function stopMysqlServer(serverProcess) {
  if (!serverProcess || serverProcess.exitCode !== null) return;
  serverProcess.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => serverProcess.once("exit", resolve)),
    new Promise((resolve) =>
      setTimeout(() => {
        serverProcess.kill("SIGKILL");
        resolve();
      }, 2000),
    ),
  ]);
}

async function seedMysqlCatalog(database) {
  const connection = await mysql.createConnection(mysqlConfig(database));
  const now = mysqlDate();
  const catalogUrl = "https://uafix.net/films/mysql-security-catalog/";
  const item = {
    id: "mysql-security-catalog",
    type: "film",
    typeLabel: "Фильм",
    url: catalogUrl,
    slug: "mysql-security-catalog",
    title: "MySQL Catalog Security Needle",
    originalTitle: "",
    year: "2026",
    genres: ["security"],
    country: "QA",
    description: "mysqlcatalogneedle searchable catalog row",
    posterUrl: "https://uafix.net/uploads/mysql-security.jpg",
    lastmod: "",
    sourceId: "uafix",
    sourceName: "UAFIX",
    playbackKind: "hls",
    enriched: true,
  };
  const searchText = "mysql catalog security needle mysqlcatalogneedle film uafix qa";

  await connection.execute(
    `
      INSERT INTO catalog_items (
        source_id, external_id, url_hash, url, slug, type, type_label, title,
        original_title, year, country, description, poster_url, lastmod,
        playback_kind, genres_json, item_json, enriched, stale, search_text,
        indexed_at, last_seen_at, updated_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        title = VALUES(title),
        description = VALUES(description),
        poster_url = VALUES(poster_url),
        item_json = VALUES(item_json),
        search_text = VALUES(search_text),
        stale = 0,
        updated_at = VALUES(updated_at)
    `,
    [
      "uafix",
      item.id,
      sha256(catalogUrl),
      catalogUrl,
      item.slug,
      item.type,
      item.typeLabel,
      item.title,
      item.originalTitle,
      item.year,
      item.country,
      item.description,
      item.posterUrl,
      item.lastmod,
      item.playbackKind,
      JSON.stringify(item.genres),
      JSON.stringify(item),
      searchText,
      now,
      now,
      now,
      now,
    ],
  );

  const [itemRows] = await connection.execute("SELECT id FROM catalog_items WHERE source_id = ? AND url_hash = ? LIMIT 1", [
    "uafix",
    sha256(catalogUrl),
  ]);
  const itemId = itemRows[0]?.id || null;
  const unsafeSource = {
    streamUrl: "https://evil.example/stream.m3u8",
    proxiedUrl: "https://evil.example/stream.m3u8",
    sourceLabel: "Unsafe cache",
    sourceKind: "video",
    episodes: [],
  };

  await connection.execute(
    `
      INSERT INTO catalog_playback_sources (
        catalog_item_id, source_id, source_page_url_hash, source_page_url, embed_url,
        stream_url, proxied_url, poster_url, source_label, source_kind, episode_id,
        episode_title, episodes_json, source_json, last_resolved_at, expires_at,
        status, fail_count, last_error, created_at, updated_at
      )
      VALUES (?, 'uafix', ?, ?, '', ?, ?, '', 'Unsafe cache', 'video', '', '', '[]', ?, ?, ?, 'valid', 0, NULL, ?, ?)
      ON DUPLICATE KEY UPDATE
        stream_url = VALUES(stream_url),
        proxied_url = VALUES(proxied_url),
        source_json = VALUES(source_json),
        status = 'valid',
        updated_at = VALUES(updated_at)
    `,
    [
      itemId,
      sha256(catalogUrl),
      catalogUrl,
      unsafeSource.streamUrl,
      unsafeSource.proxiedUrl,
      JSON.stringify(unsafeSource),
      now,
      mysqlDate(new Date(Date.now() + 60 * 60 * 1000)),
      now,
      now,
    ],
  );

  await connection.execute(
    `
      UPDATE catalog_sources
      SET item_count = 1,
        type_counts_json = ?,
        last_scan_at = ?,
        next_scan_at = ?,
        scan_status = 'success',
        updated_at = ?
      WHERE source_id = 'uafix'
    `,
    [JSON.stringify({ all: 1, film: 1, series: 0, cartoon: 0 }), now, now, now],
  );

  await connection.end();
  return catalogUrl;
}

const mysqlDatabase = `watch_party_security_${Date.now()}_${randomBytes(3).toString("hex")}`;
const mysqlPort = 20000 + Math.floor(Math.random() * 1000);
const mysqlBaseUrl = `http://127.0.0.1:${mysqlPort}`;
let mysqlServer = null;
let mysqlAdmin = null;
const mysqlOutput = { value: "" };

try {
  const mysqlRuntimeConfig = mysqlConfig();
  mysqlAdmin = await mysql.createConnection(mysqlRuntimeConfig);
  await mysqlAdmin.query(`CREATE DATABASE \`${mysqlDatabase}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await mysqlAdmin.end();
  mysqlAdmin = null;

  mysqlServer = spawn(process.execPath, ["server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(mysqlPort),
      USER_STORE: "mysql",
      DATA_STORE: "mysql",
      MYSQL_DATABASE: mysqlDatabase,
      MYSQL_USER: mysqlRuntimeConfig.user,
      MYSQL_PASSWORD: mysqlRuntimeConfig.password || "",
      MYSQL_SOCKET: mysqlRuntimeConfig.socketPath || "",
      MYSQL_HOST: mysqlRuntimeConfig.host || "",
      MYSQL_PORT: mysqlRuntimeConfig.port ? String(mysqlRuntimeConfig.port) : "",
      CATALOG_LEGACY_IMPORT: "0",
      CATALOG_LIVE_PLAYBACK_DISABLED: "1",
      CATALOG_SCANNER_ENABLED: "0",
      FILMIX_REFRESH_ON_START: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mysqlServer.stdout.on("data", (chunk) => {
    mysqlOutput.value += chunk;
  });
  mysqlServer.stderr.on("data", (chunk) => {
    mysqlOutput.value += chunk;
  });

  await waitForMysqlServer(mysqlBaseUrl, mysqlServer, mysqlOutput);
  const catalogUrl = await seedMysqlCatalog(mysqlDatabase);

  const status = await mysqlRequest(mysqlBaseUrl, "/api/status");
  assert(status.response.ok, `mysql status failed: ${status.response.status}`);
  assert(status.json?.stats?.source === "mysql", "mysql status did not use MySQL catalog stats");
  assert(Number(status.json?.stats?.catalogItems) >= 1, "mysql status did not report catalog item count");
  const uafixSource = (status.json?.sources || []).find((source) => source.id === "uafix");
  assert(uafixSource?.catalogItems >= 1, "mysql status did not include UAFIX item count");

  const catalogSearch = await mysqlRequest(
    mysqlBaseUrl,
    "/api/catalog?source=uafix&q=mysqlcatalogneedle&page=1&pageSize=8",
  );
  assert(catalogSearch.response.ok, `mysql catalog search failed: ${catalogSearch.response.status}`);
  assert(catalogSearch.json?.items?.[0]?.title === "MySQL Catalog Security Needle", "mysql catalog search missed seeded item");

  const unsafeStream = await mysqlRequest(mysqlBaseUrl, `/api/catalog/stream?url=${encodeURIComponent(catalogUrl)}`);
  assert(unsafeStream.response.status !== 200, "unsafe cached playback source was returned successfully");
  assert(!JSON.stringify(unsafeStream.json || {}).includes("evil.example"), "unsafe cached playback URL leaked in response");

  const mysqlRegistered = await mysqlRequest(mysqlBaseUrl, "/api/auth/register", {
    method: "POST",
    body: { name: "MySQL Auth One", email: "mysql-auth-one@example.test", password: "Password1" },
  });
  assert(mysqlRegistered.response.status === 201, `mysql register failed: ${mysqlRegistered.response.status}`);
  const mysqlDuplicateRegister = await mysqlRequest(mysqlBaseUrl, "/api/auth/register", {
    method: "POST",
    body: { name: "Overwrite", email: "mysql-auth-one@example.test", password: "Password2" },
  });
  assert(
    mysqlDuplicateRegister.response.status === 409,
    `mysql duplicate register expected 409, got ${mysqlDuplicateRegister.response.status}`,
  );
  const mysqlOverwrittenLogin = await mysqlRequest(mysqlBaseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "mysql-auth-one@example.test", password: "Password2" },
  });
  assert(mysqlOverwrittenLogin.response.status === 401, "mysql duplicate register overwrote original password");
  const mysqlValidLogin = await mysqlRequest(mysqlBaseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "mysql-auth-one@example.test", password: "Password1" },
  });
  assert(mysqlValidLogin.response.status === 200, `mysql valid login failed: ${mysqlValidLogin.response.status}`);
  const mysqlSecondAccount = await mysqlRequest(mysqlBaseUrl, "/api/auth/register", {
    method: "POST",
    body: { name: "MySQL Auth Two", email: "mysql-auth-two@example.test", password: "Password1" },
  });
  assert(mysqlSecondAccount.response.status === 201, `mysql second register failed: ${mysqlSecondAccount.response.status}`);
  const mysqlDuplicateEmailUpdate = await mysqlRequest(mysqlBaseUrl, "/api/auth/profile", {
    method: "POST",
    headers: authHeaders(mysqlValidLogin.json.profile),
    body: { name: "MySQL Auth One", nextEmail: "mysql-auth-two@example.test" },
  });
  assert(
    mysqlDuplicateEmailUpdate.response.status === 409,
    `mysql duplicate email update expected 409, got ${mysqlDuplicateEmailUpdate.response.status}`,
  );
  const mysqlLogout = await mysqlRequest(mysqlBaseUrl, "/api/auth/logout", {
    method: "POST",
    headers: authHeaders(mysqlValidLogin.json.profile),
    body: {},
  });
  assert(mysqlLogout.response.status === 200, `mysql logout failed: ${mysqlLogout.response.status}`);
  const mysqlOldSessionHistory = await mysqlRequest(mysqlBaseUrl, "/api/user/history", {
    headers: authHeaders(mysqlValidLogin.json.profile),
  });
  assert(mysqlOldSessionHistory.response.status === 401, "mysql logout did not invalidate old session token");

  const created = await mysqlRequest(mysqlBaseUrl, "/api/rooms", {
    method: "POST",
    body: {
      clientId: "mysql-security-host",
      viewerName: "MySQL Security Host",
      title: "MySQL Security Regression",
      videoSrc: "/media/mysql-security-regression.mp4",
      sourceLabel: "Local media",
      mode: "party",
    },
  });
  assert(created.response.status === 201, `mysql room create failed: ${created.response.status}`);
  const roomId = created.json?.room?.id;
  const joinToken = created.json?.joinToken;
  const hostParticipantToken = created.json?.participantToken;
  assert(roomId && joinToken && hostParticipantToken, "mysql room create response missed access tokens");

  const noTokenRoom = await mysqlRequest(mysqlBaseUrl, `/api/rooms/${roomId}`);
  assert(noTokenRoom.response.status === 403, `mysql no-token room expected 403, got ${noTokenRoom.response.status}`);

  const noTokenControl = await mysqlRequest(mysqlBaseUrl, `/api/rooms/${roomId}/control`, {
    method: "POST",
    body: { clientId: "mysql-attacker", action: "play", paused: false, position: 0 },
  });
  assert(noTokenControl.response.status === 403, `mysql no-token control expected 403, got ${noTokenControl.response.status}`);

  const noTokenChat = await mysqlRequest(mysqlBaseUrl, `/api/rooms/${roomId}/chat`, {
    method: "POST",
    body: { clientId: "mysql-attacker", name: "Attacker", text: "hello" },
  });
  assert(noTokenChat.response.status === 403, `mysql no-token chat expected 403, got ${noTokenChat.response.status}`);

  const listed = await mysqlRequest(mysqlBaseUrl, "/api/rooms");
  assert(listed.response.ok, `mysql rooms list failed: ${listed.response.status}`);
  const leakedRoom = (listed.json?.rooms || []).find(
    (room) => "playback" in room || "videoSrc" in room || "messages" in room || "episodes" in room || "content" in room,
  );
  assert(!leakedRoom, "mysql /api/rooms leaked private playable room state");

  const joined = await mysqlRequest(mysqlBaseUrl, `/api/rooms/${roomId}/join`, {
    method: "POST",
    body: { clientId: "mysql-security-guest", viewerName: "Guest", joinToken },
  });
  assert(joined.response.ok, `mysql join with token failed: ${joined.response.status}`);
  const guestParticipantToken = joined.json?.participantToken;
  assert(guestParticipantToken, "mysql join response did not include participant token");

  const authedChat = await mysqlRequest(mysqlBaseUrl, `/api/rooms/${roomId}/chat`, {
    method: "POST",
    body: { clientId: "mysql-security-guest", participantToken: guestParticipantToken, text: "joined" },
  });
  assert(authedChat.response.status === 201, `mysql participant chat failed: ${authedChat.response.status}`);

  const authedControl = await mysqlRequest(mysqlBaseUrl, `/api/rooms/${roomId}/control`, {
    method: "POST",
    body: {
      clientId: "mysql-security-host",
      participantToken: hostParticipantToken,
      action: "pause",
      paused: true,
      position: 2,
    },
  });
  assert(authedControl.response.ok, `mysql participant control failed: ${authedControl.response.status}`);

  console.log("mysql security regression checks passed");
} finally {
  await stopMysqlServer(mysqlServer);
  if (!mysqlAdmin) mysqlAdmin = await mysql.createConnection(mysqlConfig()).catch(() => null);
  if (mysqlAdmin) {
    await mysqlAdmin.query(`DROP DATABASE IF EXISTS \`${mysqlDatabase}\``).finally(() => mysqlAdmin.end());
  }
}

console.log("security regression checks passed");
