import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

const ROOT_URL = "http://127.0.0.1";
const CATALOG_DELAY_MS = 900;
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
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

async function executableExists(path) {
  try {
    const { access } = await import("node:fs/promises");
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (await executableExists(candidate)) return candidate;
  }
  throw new Error("Chrome executable not found. Set CHROME_BIN to run loader smoke.");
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
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve();
    }, 1500);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function removeTempDir(path) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(path, { force: true, recursive: true });
      return;
    } catch (error) {
      if (error.code === "ENOENT") return;
      await wait(200);
    }
  }
  console.warn(`Could not remove temporary Chrome profile: ${path}`);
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
    target = await requestJson(`${ROOT_URL}:${debugPort}/json/new?${encoded}`, { method: "PUT" });
  } catch {
    target = await requestJson(`${ROOT_URL}:${debugPort}/json/new?${encoded}`);
  }
  const page = await CdpPage.connect(target.webSocketDebuggerUrl);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  const loaded = page.waitForEvent("Page.loadEventFired", 20000).catch(() => {});
  await page.send("Page.navigate", { url });
  await loaded;
  return page;
}

async function waitForCondition(page, expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await page.evaluate(expression)) return;
    await wait(80);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const loaderVisible = `(() => {
  const home = document.querySelector("#homeView");
  const list = document.querySelector("#catalogList");
  return Boolean(
    home &&
    list &&
    home.classList.contains("is-catalog-loading") &&
    list.getAttribute("aria-busy") === "true" &&
    document.querySelectorAll(".catalog-skeleton").length > 0
  );
})()`;

const loaderHidden = `(() => {
  const home = document.querySelector("#homeView");
  const list = document.querySelector("#catalogList");
  return Boolean(
    home &&
    list &&
    !home.classList.contains("is-catalog-loading") &&
    list.getAttribute("aria-busy") === "false" &&
    document.querySelectorAll(".catalog-skeleton").length === 0
  );
})()`;

async function main() {
  if (typeof WebSocket === "undefined") {
    throw new Error("Global WebSocket is unavailable in this Node runtime.");
  }

  const chromePath = await findChrome();
  const appPort = await getFreePort();
  const debugPort = await getFreePort();
  const userDataDir = await mkdtemp(join(tmpdir(), "watch-party-loader-"));
  let app;
  let chrome;
  let page;
  let appOutput = "";

  try {
    app = spawn(process.execPath, ["server.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(appPort),
        USER_STORE: "memory",
        DATA_STORE: "memory",
        CATALOG_SCANNER_ENABLED: "0",
        CATALOG_RESPONSE_DELAY_MS: String(CATALOG_DELAY_MS),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    app.stdout.on("data", (chunk) => {
      appOutput += chunk;
    });
    app.stderr.on("data", (chunk) => {
      appOutput += chunk;
    });

    await waitForHttp(`${ROOT_URL}:${appPort}/api/status`, 45000);

    chrome = spawn(chromePath, [
      "--headless=new",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ], {
      stdio: ["ignore", "ignore", "ignore"],
    });

    await waitForHttp(`${ROOT_URL}:${debugPort}/json/version`, 15000);
    page = await openPage(debugPort, `${ROOT_URL}:${appPort}/`);
    await waitForCondition(page, loaderHidden, "initial catalog render", 60000);

    await page.evaluate(`document.querySelector('[data-source="filmix"]')?.click(); true`);
    await waitForCondition(page, loaderVisible, "source switch loader visible", 3000);
    await waitForCondition(page, loaderHidden, "source switch loader hidden", 60000);

    await page.evaluate(`document.querySelector('[data-source="uafix"]')?.click(); true`);
    await waitForCondition(page, loaderVisible, "return source loader visible", 3000);
    await waitForCondition(page, loaderHidden, "return source loader hidden", 60000);

    const pageCount = await page.evaluate(`Number(document.querySelector("#pageInput")?.max || 1)`);
    if (pageCount < 2) throw new Error(`Expected at least two catalog pages, got ${pageCount}`);

    await page.evaluate(`(() => {
      const input = document.querySelector("#pageInput");
      const form = document.querySelector("#pageJump");
      input.value = "2";
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await waitForCondition(page, loaderVisible, "page jump loader visible", 3000);
    await waitForCondition(page, loaderHidden, "page jump loader hidden", 60000);

    console.log("Loader smoke passed");
  } catch (error) {
    if (appOutput) console.error(appOutput.trim());
    throw error;
  } finally {
    if (page) page.close();
    await stopProcess(chrome);
    await stopProcess(app);
    await removeTempDir(userDataDir);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
