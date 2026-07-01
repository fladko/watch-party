import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean);

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const listener = createServer();
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const address = listener.address();
      listener.close(() => resolve(address.port));
    });
  });
}

async function executableExists(filePath) {
  try {
    const { access } = await import("node:fs/promises");
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (await executableExists(candidate)) return candidate;
  }
  throw new Error("Chrome executable not found. Set CHROME_BIN to run sync browser smoke.");
}

async function waitForHttp(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
      lastError = new Error(`${url} returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await wait(150);
  }
  throw lastError || new Error(`Timed out waiting for ${url}`);
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    new Promise((resolve) =>
      setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
        resolve();
      }, 2000),
    ),
  ]);
}

async function removeTempDir(dirPath) {
  await rm(dirPath, { recursive: true, force: true }).catch(() => {});
}

async function requestJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response.json();
}

class CdpPage {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.errors = [];
    socket.addEventListener("message", (event) => this.handleMessage(event));
  }

  static async connect(webSocketUrl) {
    const socket = new WebSocket(webSocketUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return new CdpPage(socket);
  }

  handleMessage(event) {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params?.exceptionDetails || {};
      const exception = details.exception || {};
      this.errors.push(exception.description || details.text || "Runtime exception");
    }
    if (message.method === "Log.entryAdded" && message.params?.entry?.level === "error") {
      const text = message.params.entry.text || "";
      if (/Maximum call stack|Uncaught|TypeError|ReferenceError/i.test(text)) this.errors.push(text);
    }
    if (message.id && this.pending.has(message.id)) {
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message || "CDP command failed"));
      else resolve(message.result || {});
      return;
    }
    if (message.method && this.listeners.has(message.method)) {
      const callbacks = [...this.listeners.get(message.method)];
      callbacks.forEach((callback) => callback(message.params || {}));
    }
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  waitForEvent(method, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const callbacks = this.listeners.get(method) || new Set();
      const timer = setTimeout(() => {
        callbacks.delete(callback);
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeoutMs);
      const callback = (params) => {
        clearTimeout(timer);
        callbacks.delete(callback);
        resolve(params);
      };
      callbacks.add(callback);
      this.listeners.set(method, callbacks);
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      awaitPromise: true,
      expression,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || "Runtime.evaluate failed");
    }
    return result.result?.value;
  }

  close() {
    this.socket.close();
  }
}

async function openPage(debugPort, url) {
  const encoded = encodeURIComponent("about:blank");
  let target;
  try {
    target = await requestJson(`http://127.0.0.1:${debugPort}/json/new?${encoded}`, { method: "PUT" });
  } catch {
    target = await requestJson(`http://127.0.0.1:${debugPort}/json/new?${encoded}`);
  }
  const page = await CdpPage.connect(target.webSocketDebuggerUrl);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Log.enable").catch(() => {});
  const loaded = page.waitForEvent("Page.loadEventFired", 20000).catch(() => {});
  await page.send("Page.navigate", { url });
  await loaded;
  return page;
}

async function navigatePage(page, url) {
  const loaded = page.waitForEvent("Page.loadEventFired", 20000).catch(() => {});
  await page.send("Page.navigate", { url });
  await loaded;
}

async function waitForCondition(page, expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (page.errors.length) {
      throw new Error(`${label} failed with browser error: ${page.errors.join("\n")}`);
    }
    if (await page.evaluate(expression)) return;
    await wait(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tmpDir = await mkdtemp(path.join(os.tmpdir(), "watch-party-sync-"));
const roomStorePath = path.join(tmpDir, "rooms.json");
await writeFile(roomStorePath, `${JSON.stringify({ savedAt: new Date().toISOString(), rooms: [] })}\n`);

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

async function openRoomStream(roomId, clientId, participantToken) {
  const controller = new AbortController();
  const session = await request(`/api/rooms/${roomId}/events/session`, {
    method: "POST",
    body: { clientId, name: clientId, participantToken },
  });
  assert(session.response.status === 201, `event session for ${clientId} failed: ${session.response.status}`);
  const setCookie = session.response.headers.get("set-cookie") || session.response.headers.getSetCookie?.()[0] || "";
  assert(setCookie.includes("HttpOnly"), `event session for ${clientId} did not set HttpOnly cookie`);
  const cookie = setCookie.split(";")[0];
  const params = new URLSearchParams({
    clientId,
    name: clientId,
  });
  const response = await fetch(`${baseUrl}/api/rooms/${roomId}/events?${params}`, {
    headers: { cookie },
    signal: controller.signal,
  });
  assert(response.ok, `event stream for ${clientId} failed: ${response.status}`);
  return controller;
}

async function waitForRoom(participantToken, roomId, predicate, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const { response, json } = await request(
      `/api/rooms/${roomId}?${new URLSearchParams({ clientId: "sync-host" })}`,
      { headers: { "x-room-participant": participantToken } },
    );
    assert(response.ok, `GET room failed while waiting for ${label}: ${response.status}`);
    if (predicate(json.room)) return json.room;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function waitForHostRoom(hostToken, roomId, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const { response, json } = await request(
      `/api/rooms/${roomId}?${new URLSearchParams({ clientId: "sync-browser-api-host" })}`,
      { headers: { "x-room-host": hostToken } },
    );
    assert(response.ok, `GET host room failed while waiting for ${label}: ${response.status}`);
    if (predicate(json.room)) return json.room;
    await wait(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const roomViewVisible = `(() => {
  const room = document.querySelector("#roomView");
  return Boolean(room && !room.classList.contains("is-hidden"));
})()`;

const noStackOverflowText = `(() => !document.body.innerText.includes("Maximum call stack size exceeded"))()`;

const viewerCountTwo = `(() => document.querySelector("#viewerCount")?.textContent?.trim() === "2")()`;

const hasHostAndGuestRoles = `(() => {
  const rows = Array.from(document.querySelectorAll("#viewerList .viewer"));
  const roles = rows.map((row) => row.innerText);
  return roles.some((text) => text.includes("Ведущий")) && roles.some((text) => text.includes("Гость"));
})()`;

async function createSmokeRoom(clientId, title) {
  const created = await request("/api/rooms", {
    method: "POST",
    body: {
      clientId,
      viewerName: title,
      title,
      videoSrc: "/media/sync-smoke.mp4",
      sourceLabel: "Sync Source",
      mode: "party",
      discoverable: true,
    },
  });
  assert(created.response.status === 201, `room create failed: ${created.response.status}`);
  return created.json;
}

const installFakeMediaScript = `(() => {
  const proto = HTMLMediaElement.prototype;
  if (!window.__syncSmokeMediaPatched) {
    window.__syncSmokeMediaPatched = true;
    window.__syncSmokePlayCalls = 0;
    window.__syncSmokeRejectNextPlay = false;
    window.__syncSmokeStalled = false;
    const clearTick = (video) => {
      if (video.__syncSmokeTimeupdateTimer) {
        clearInterval(video.__syncSmokeTimeupdateTimer);
        video.__syncSmokeTimeupdateTimer = null;
      }
    };
    Object.defineProperty(proto, "paused", {
      configurable: true,
      get() {
        return this.__syncSmokePaused !== false;
      },
    });
    Object.defineProperty(proto, "readyState", {
      configurable: true,
      get() {
        return 4;
      },
    });
    Object.defineProperty(proto, "duration", {
      configurable: true,
      get() {
        return 120;
      },
    });
    Object.defineProperty(proto, "currentTime", {
      configurable: true,
      get() {
        const base = Math.max(0, Number(this.__syncSmokeBaseTime) || 0);
        if (this.__syncSmokePaused === false && window.__syncSmokeStalled !== true && this.__syncSmokeStalled !== true) {
          const startedAt = Math.max(0, Number(this.__syncSmokeStartedAt) || Date.now());
          return base + Math.max(0, (Date.now() - startedAt) / 1000);
        }
        return base;
      },
      set(value) {
        this.__syncSmokeBaseTime = Math.max(0, Number(value) || 0);
        this.__syncSmokeStartedAt = Date.now();
        this.dispatchEvent(new Event("timeupdate"));
      },
    });
    proto.play = function play() {
      window.__syncSmokePlayCalls += 1;
      if (window.__syncSmokeRejectNextPlay) {
        window.__syncSmokeRejectNextPlay = false;
        this.currentTime = this.currentTime;
        this.__syncSmokePaused = true;
        clearTick(this);
        return Promise.reject(new DOMException("Autoplay blocked", "NotAllowedError"));
      }
      this.currentTime = this.currentTime;
      this.__syncSmokePaused = false;
      clearTick(this);
      this.__syncSmokeTimeupdateTimer = setInterval(() => {
        if (this.__syncSmokePaused === false && window.__syncSmokeStalled !== true && this.__syncSmokeStalled !== true) {
          this.dispatchEvent(new Event("timeupdate"));
        }
      }, 250);
      this.dispatchEvent(new Event("play"));
      this.dispatchEvent(new Event("playing"));
      this.dispatchEvent(new Event("timeupdate"));
      return Promise.resolve();
    };
    proto.pause = function pause() {
      this.currentTime = this.currentTime;
      this.__syncSmokePaused = true;
      clearTick(this);
      this.dispatchEvent(new Event("pause"));
      this.dispatchEvent(new Event("timeupdate"));
    };
  }
  const video = document.querySelector("#roomVideo");
  if (video) {
    if (video.__syncSmokeBaseTime == null) video.currentTime = Number(video.currentTime) || 0;
    if (typeof video.__syncSmokePaused !== "boolean") video.__syncSmokePaused = true;
    if (typeof video.__syncSmokeStalled !== "boolean") video.__syncSmokeStalled = false;
  }
  return true;
})()`;

async function runBrowserRoomSmoke() {
  if (typeof WebSocket === "undefined") {
    throw new Error("Global WebSocket is unavailable in this Node runtime.");
  }

  const created = await createSmokeRoom("sync-browser-api-host", "Sync Browser Smoke");
  const roomId = created?.room?.id;
  const hostToken = created?.hostToken;
  const joinToken = created?.joinToken;
  assert(roomId, "browser smoke create response did not include room id");
  assert(hostToken, "browser smoke create response did not include host token");
  assert(joinToken, "browser smoke create response did not include join token");

  const chromePath = await findChrome();
  const hostDebugPort = await getFreePort();
  const guestDebugPort = await getFreePort();
  const hostProfile = await mkdtemp(path.join(os.tmpdir(), "watch-party-sync-host-"));
  const guestProfile = await mkdtemp(path.join(os.tmpdir(), "watch-party-sync-guest-"));
  let hostChrome = null;
  let guestChrome = null;
  let hostPage = null;
  let guestPage = null;

  try {
    const chromeArgs = (debugPort, profile) => [
      "--headless=new",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ];
    hostChrome = spawn(chromePath, chromeArgs(hostDebugPort, hostProfile), {
      stdio: ["ignore", "ignore", "ignore"],
    });
    guestChrome = spawn(chromePath, chromeArgs(guestDebugPort, guestProfile), {
      stdio: ["ignore", "ignore", "ignore"],
    });

    await waitForHttp(`http://127.0.0.1:${hostDebugPort}/json/version`, 15000);
    await waitForHttp(`http://127.0.0.1:${guestDebugPort}/json/version`, 15000);

    const hostUrl = `${baseUrl}/room/${roomId}`;
    const guestUrl = `${baseUrl}/room/${roomId}#join=${encodeURIComponent(joinToken)}&guest=sync-browser-guest`;
    hostPage = await openPage(hostDebugPort, `${baseUrl}/`);
    await hostPage.evaluate(`(() => {
      localStorage.setItem("watchPartyClientId", "sync-browser-api-host");
      localStorage.setItem("watchPartyName", "Sync Browser Host");
      localStorage.setItem("watchPartyHostTokens", ${JSON.stringify(JSON.stringify({}))});
      const tokens = JSON.parse(localStorage.getItem("watchPartyHostTokens") || "{}");
      tokens[${JSON.stringify(roomId)}] = ${JSON.stringify(hostToken)};
      localStorage.setItem("watchPartyHostTokens", JSON.stringify(tokens));
      return true;
    })()`);
    await navigatePage(hostPage, hostUrl);
    guestPage = await openPage(guestDebugPort, guestUrl);

    await waitForCondition(hostPage, roomViewVisible, "host room view visible", 20000);
    await waitForCondition(guestPage, roomViewVisible, "guest room view visible", 20000);
    await waitForCondition(hostPage, noStackOverflowText, "host has no stack overflow text", 20000);
    await waitForCondition(guestPage, noStackOverflowText, "guest has no stack overflow text", 20000);
    await waitForCondition(hostPage, viewerCountTwo, "host viewer count is 2", 20000);
    await waitForCondition(guestPage, viewerCountTwo, "guest viewer count is 2", 20000);
    await waitForCondition(hostPage, hasHostAndGuestRoles, "host sees host and guest roles", 20000);
    await waitForCondition(guestPage, hasHostAndGuestRoles, "guest sees host and guest roles", 20000);
    await waitForCondition(
      guestPage,
      `(() => location.pathname === ${JSON.stringify(`/room/${roomId}`)} && !location.search && !location.hash)()`,
      "guest invite URL cleaned",
      20000,
    );
    const browserRoomBeforeReload = await waitForHostRoom(
      hostToken,
      roomId,
      (room) => room.viewerCount === 2 && room.viewers.some((viewer) => !viewer.isHost),
      "guest joined before reload",
    );
    const browserGuestBeforeReload = browserRoomBeforeReload.viewers.find((viewer) => !viewer.isHost);
    assert(browserGuestBeforeReload?.id, "guest viewer id missing before reload");
    await navigatePage(guestPage, `${baseUrl}/room/${roomId}`);
    await waitForCondition(guestPage, roomViewVisible, "guest room view visible after reload", 20000);
    await waitForCondition(guestPage, viewerCountTwo, "guest viewer count is 2 after reload", 20000);
    const browserRoomAfterReload = await waitForHostRoom(
      hostToken,
      roomId,
      (room) =>
        room.viewerCount === 2 &&
        room.viewers.some((viewer) => !viewer.isHost && viewer.id === browserGuestBeforeReload.id),
      "guest keeps identity after hash cleanup reload",
    );
    assert(
      browserRoomAfterReload.viewers.filter((viewer) => !viewer.isHost).length === 1,
      "guest reload created duplicate viewer identity",
    );

    const hostControls = await hostPage.evaluate(`(() => ({
      sourceSettingsHidden: document.querySelector("#roomSourceBox")?.closest("details")?.hidden ?? null,
      playerToggleDisabled: document.querySelector("#playerToggle")?.disabled ?? null,
      body: document.body.innerText,
    }))()`);
    const guestControls = await guestPage.evaluate(`(() => ({
      sourceSettingsHidden: document.querySelector("#roomSourceBox")?.closest("details")?.hidden ?? null,
      playerToggleDisabled: document.querySelector("#playerToggle")?.disabled ?? null,
      body: document.body.innerText,
    }))()`);
    assert(hostControls.sourceSettingsHidden === false, "host browser should be able to manage source");
    assert(hostControls.playerToggleDisabled === false, "host browser should be able to control playback");
    assert(guestControls.sourceSettingsHidden === true, "guest browser should not be able to manage source");
    assert(guestControls.playerToggleDisabled === true, "guest browser should not be able to control playback");
    assert(!String(hostControls.body || "").includes("Maximum call stack size exceeded"), "host browser showed stack overflow text");
    assert(!String(guestControls.body || "").includes("Maximum call stack size exceeded"), "guest browser showed stack overflow text");
    assert(!hostPage.errors.some((error) => error.includes("Maximum call stack size exceeded")), "host page hit stack overflow");
    assert(!guestPage.errors.some((error) => error.includes("Maximum call stack size exceeded")), "guest page hit stack overflow");

    await hostPage.evaluate(installFakeMediaScript);

    await hostPage.evaluate(`document.querySelector("#playerToggle")?.click(); true`);
    const playingRoom = await waitForHostRoom(
      hostToken,
      roomId,
      (room) => room.playback?.paused === false && room.playback?.controlRevision >= 1,
      "host play updates server playback",
    );
    const blockedRoom = await waitForHostRoom(
      hostToken,
      roomId,
      (room) => room.viewers.some((viewer) => !viewer.isHost && viewer.playbackBlocked),
      "guest autoplay blocked readiness",
    );
    await waitForCondition(
      guestPage,
      `(() => {
        const video = document.querySelector("#roomVideo");
        const resume = document.querySelector("#resumePlayback");
        return Boolean(
          video?.paused === true &&
            document.querySelector("#streamStatus")?.textContent?.trim() === "Участник не синхронизирован" &&
            resume &&
            !resume.classList.contains("is-hidden") &&
            document.querySelector("#togglePlayback")?.textContent?.trim() === "Ждет"
        );
      })()`,
      "guest blocked autoplay shows honest local playback state",
      5000,
    );
    const revisionBeforeGuestSeek = blockedRoom.playback.controlRevision;
    const positionBeforeGuestSeek = blockedRoom.playback.position;
    await guestPage.evaluate(`document.querySelector("#playerForwardTen")?.click(); true`);
    await wait(350);
    const afterGuestSeek = await waitForHostRoom(hostToken, roomId, () => true, "room after guest seek attempt");
    assert(
      afterGuestSeek.playback.controlRevision === revisionBeforeGuestSeek,
      "guest seek should not increment controlRevision",
    );
    assert(
      Math.abs(afterGuestSeek.playback.position - positionBeforeGuestSeek) < 2,
      "guest seek should not overwrite playback position",
    );

    await hostPage.evaluate(`document.querySelector("#playerForwardTen")?.click(); true`);
    const afterHostSeek = await waitForHostRoom(
      hostToken,
      roomId,
      (room) => room.playback?.controlRevision > revisionBeforeGuestSeek && room.playback?.position >= 8,
      "host seek updates server playback",
    );
    await hostPage.evaluate(`document.querySelector("#playerToggle")?.click(); true`);
    const pausedRoom = await waitForHostRoom(
      hostToken,
      roomId,
      (room) => room.playback?.paused === true && room.playback?.controlRevision > afterHostSeek.playback.controlRevision,
      "host pause updates server playback",
    );
    await waitForCondition(
      hostPage,
      `(() => document.querySelector("#togglePlayback")?.textContent?.trim() === "Старт")()`,
      "host browser received paused state",
      5000,
    );

    await hostPage.evaluate(`(() => {
      window.__syncSmokeRejectNextPlay = true;
      document.querySelector("#playerToggle")?.click();
      return true;
    })()`);
    await waitForCondition(
      hostPage,
      `(() => {
        const button = document.querySelector("#resumePlayback");
        if (!button || button.classList.contains("is-hidden")) return false;
        button.scrollIntoView({ block: "center", inline: "center" });
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return hit?.id === "resumePlayback";
      })()`,
      "resumePlayback is visible and clickable after blocked host play",
      5000,
    );
    const afterRejectedHostPlay = await waitForHostRoom(hostToken, roomId, () => true, "room after rejected host play");
    assert(
      afterRejectedHostPlay.playback.paused === true &&
        afterRejectedHostPlay.playback.controlRevision === pausedRoom.playback.controlRevision,
      "rejected host play should not set server playback to playing",
    );

    const recoveryPlayCallsBefore = await hostPage.evaluate(`window.__syncSmokePlayCalls || 0`);
    await hostPage.evaluate(`document.querySelector("#resumePlayback")?.click(); true`);
    await waitForCondition(
      hostPage,
      `(() => {
        const video = document.querySelector("#roomVideo");
        return Boolean(video && video.paused === false && document.querySelector("#resumePlayback")?.classList.contains("is-hidden"));
      })()`,
      "resumePlayback click starts local video",
      5000,
    );
    const recoveryPlayCallsAfter = await hostPage.evaluate(`window.__syncSmokePlayCalls || 0`);
    assert(recoveryPlayCallsAfter > recoveryPlayCallsBefore, "resumePlayback click should call video.play()");
    await waitForHostRoom(
      hostToken,
      roomId,
      (room) => room.playback?.paused === false && room.playback?.controlRevision > pausedRoom.playback.controlRevision,
      "resumePlayback host recovery updates server playback",
    );

    await guestPage.evaluate(installFakeMediaScript);
    await guestPage.evaluate(`document.querySelector("#resumePlayback")?.click(); true`);
    await waitForCondition(
      guestPage,
      `(() => {
        const video = document.querySelector("#roomVideo");
        return Boolean(video && video.paused === false && document.querySelector("#resumePlayback")?.classList.contains("is-hidden"));
      })()`,
      "guest recovery starts local video",
      5000,
    );

    await wait(12000);
    const driftAfterLivePlayback = await Promise.all([
      hostPage.evaluate(`document.querySelector("#roomVideo")?.currentTime || 0`),
      guestPage.evaluate(`document.querySelector("#roomVideo")?.currentTime || 0`),
    ]);
    const liveDrift = Math.abs(driftAfterLivePlayback[0] - driftAfterLivePlayback[1]);
    assert(liveDrift < 0.5, `host/guest live playback drift should stay under 0.5s, got ${liveDrift.toFixed(3)}s`);

    await guestPage.evaluate(`(() => {
      const video = document.querySelector("#roomVideo");
      if (video) video.currentTime = Math.max(0, video.currentTime - 2);
      return true;
    })()`);
    await guestPage.evaluate(`document.querySelector("#syncPlayback")?.click(); true`);
    await wait(1000);
    const driftAfterManualSync = await Promise.all([
      hostPage.evaluate(`document.querySelector("#roomVideo")?.currentTime || 0`),
      guestPage.evaluate(`document.querySelector("#roomVideo")?.currentTime || 0`),
    ]);
    const manualSyncDrift = Math.abs(driftAfterManualSync[0] - driftAfterManualSync[1]);
    assert(
      manualSyncDrift < 0.5,
      `manual guest sync should reduce host/guest drift under 0.5s, got ${manualSyncDrift.toFixed(3)}s`,
    );

    const stalledHostTime = await hostPage.evaluate(`(() => {
      const video = document.querySelector("#roomVideo");
      if (!video) return 0;
      const frozenTime = video.currentTime;
      video.__syncSmokeBaseTime = frozenTime;
      video.__syncSmokeStartedAt = Date.now();
      window.__syncSmokeStalled = true;
      video.__syncSmokeStalled = true;
      video.dispatchEvent(new Event("waiting"));
      return frozenTime;
    })()`);
    await waitForCondition(
      hostPage,
      `(() => document.querySelector("#streamStatus")?.textContent?.trim() === "Загрузка видео")()`,
      "host UI enters loading state after stalled media",
      3000,
    );
    await waitForHostRoom(
      hostToken,
      roomId,
      (room) => room.playback?.stalled === true,
      "host stalled snapshot freezes server playback clock",
    );
    await wait(3500);
    const stalledRoom = await waitForHostRoom(hostToken, roomId, () => true, "room after stalled playback");
    const frozenHostTime = await hostPage.evaluate(`document.querySelector("#roomVideo")?.currentTime || 0`);
    const stalledDrift = Math.abs(stalledRoom.playback.position - frozenHostTime);
    assert(Math.abs(frozenHostTime - stalledHostTime) < 0.2, "fake stalled media should keep host currentTime frozen");
    assert(
      stalledDrift < 0.5,
      `server playback position should not drift from stalled host currentTime by more than 0.5s, got ${stalledDrift.toFixed(3)}s`,
    );

    await hostPage.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await wait(150);
    const fullscreenBounds = await hostPage.evaluate(`(() => {
      const rect = document.querySelector("#playerFullscreen")?.getBoundingClientRect();
      return rect ? { right: rect.right, width: window.innerWidth } : null;
    })()`);
    assert(fullscreenBounds && fullscreenBounds.right <= fullscreenBounds.width, "playerFullscreen overflows 390px viewport");
  } finally {
    hostPage?.close();
    guestPage?.close();
    await stopProcess(hostChrome);
    await stopProcess(guestChrome);
    await removeTempDir(hostProfile);
    await removeTempDir(guestProfile);
  }
}

const streamControllers = [];

try {
  await waitForServer();

  const created = await request("/api/rooms", {
    method: "POST",
    body: {
      clientId: "sync-host",
      viewerName: "Sync Host",
      title: "Sync Smoke",
      videoSrc: "/media/sync-smoke.mp4",
      sourceLabel: "Sync Source",
      mode: "party",
      discoverable: true,
    },
  });
  assert(created.response.status === 201, `room create failed: ${created.response.status}`);
  const roomId = created.json?.room?.id;
  const joinToken = created.json?.joinToken;
  const hostParticipantToken = created.json?.participantToken;
  assert(roomId, "create response did not include room id");
  assert(joinToken, "create response did not include join token");
  assert(hostParticipantToken, "create response did not include host participant token");
  assert(created.json.room.canControl === true, "host should be able to control playback");
  assert(created.json.room.canManageSource === true, "host should be able to manage source");
  assert(created.json.room.allowGuestControl === false, "party room should be host-authoritative by default");

  streamControllers.push(await openRoomStream(roomId, "sync-host", hostParticipantToken));

  const joined = await request(`/api/rooms/${roomId}/join`, {
    method: "POST",
    body: {
      clientId: "sync-guest",
      viewerName: "Sync Guest",
      joinToken,
    },
  });
  assert(joined.response.ok, `guest join failed: ${joined.response.status}`);
  const guestParticipantToken = joined.json?.participantToken;
  assert(guestParticipantToken, "join response did not include guest participant token");
  assert(joined.json.room.canControl === false, "guest should not be able to control playback by default");
  assert(joined.json.room.canManageSource === false, "guest should not be able to manage source");

  streamControllers.push(await openRoomStream(roomId, "sync-guest", guestParticipantToken));
  const twoViewerRoom = await waitForRoom(
    hostParticipantToken,
    roomId,
    (room) => room.viewerCount === 2,
    "two active viewers",
  );
  const hostViewer = twoViewerRoom.viewers.find((viewer) => viewer.id === "sync-host");
  const guestViewer = twoViewerRoom.viewers.find((viewer) => viewer.id === "sync-guest");
  assert(hostViewer?.isHost === true, "host role was not preserved after guest join");
  assert(hostViewer?.canControl === true, "host viewer should be controlling viewer");
  assert(guestViewer?.isHost === false, "guest should not be promoted to host");
  assert(guestViewer?.canControl === false, "guest viewer should be read-only by default");

  const guestSeek = await request(`/api/rooms/${roomId}/control`, {
    method: "POST",
    body: {
      clientId: "sync-guest",
      participantToken: guestParticipantToken,
      action: "seek",
      paused: false,
      position: 10,
      controlRevision: 0,
    },
  });
  assert(guestSeek.response.status === 403, `guest seek should be forbidden, got ${guestSeek.response.status}`);

  const hostPlay = await request(`/api/rooms/${roomId}/control`, {
    method: "POST",
    body: {
      clientId: "sync-host",
      participantToken: hostParticipantToken,
      action: "play",
      paused: false,
      position: 0,
      controlRevision: 0,
    },
  });
  assert(hostPlay.response.ok, `host play failed: ${hostPlay.response.status}`);
  assert(hostPlay.json.room.playback.paused === false, "host play should unpause room playback");
  assert(hostPlay.json.room.playback.controlRevision === 1, "host play should increment controlRevision");
  assert(hostPlay.json.room.playback.updatedBy === "sync-host", "host play should record updatedBy");

  const blocked = await request(`/api/rooms/${roomId}/readiness`, {
    method: "POST",
    body: {
      clientId: "sync-guest",
      participantToken: guestParticipantToken,
      blocked: true,
      reason: "autoplay blocked",
    },
  });
  assert(blocked.response.ok, `guest readiness failed: ${blocked.response.status}`);
  const blockedGuest = blocked.json.room.viewers.find((viewer) => viewer.id === "sync-guest");
  assert(blockedGuest?.playbackBlocked === true, "guest autoplay blocked state was not recorded");

  const staleHostSeek = await request(`/api/rooms/${roomId}/control`, {
    method: "POST",
    body: {
      clientId: "sync-host",
      participantToken: hostParticipantToken,
      action: "seek",
      paused: false,
      position: 99,
      controlRevision: 0,
    },
  });
  assert(staleHostSeek.response.ok, `stale host control failed: ${staleHostSeek.response.status}`);
  assert(staleHostSeek.json.ignored === true, "stale host control should be ignored");
  assert(staleHostSeek.json.room.playback.controlRevision === 1, "stale control should not increment revision");
  assert(staleHostSeek.json.room.playback.position < 5, "stale control should not overwrite playback position");

  for (const controller of streamControllers.splice(0)) controller.abort();
  await wait(150);
  await runBrowserRoomSmoke();

  console.log("sync architecture regression checks passed");
} finally {
  for (const controller of streamControllers) controller.abort();
  await stopServer();
  await rm(tmpDir, { recursive: true, force: true });
}
