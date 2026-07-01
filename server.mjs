import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "public");
const dataStoreDir = path.join(__dirname, "data");
const roomStorePath = process.env.ROOM_STORE_PATH
  ? path.resolve(process.env.ROOM_STORE_PATH)
  : path.join(dataStoreDir, "rooms.json");
const filmixCatalogStorePath = path.join(dataStoreDir, "filmix_catalog_cards.json");
const dataDir = path.resolve(__dirname, "..");
const port = Number(process.env.PORT || 8030);
const host = process.env.HOST || "127.0.0.1";

const BASE_URL = "https://uafix.net";
const FILMIX_BASE_URL = "https://filmix.my";
const ANILIBRIA_BASE_URL = "https://www.anilibria.top";
const ANILIBRIA_API_BASE_URL = `${ANILIBRIA_BASE_URL}/api/v1`;
const UAKINO_BASE_URL = "https://uakino.best";
const KINOUKR_BASE_URL = "https://kinoukr.tv";
const ENEYIDA_BASE_URL = "https://eneyida.tv";
const YUMMY_BASE_URL = "https://yummyanime.tv";
const UASERIALS_BASE_URL = "https://uaserials.com";
const AMANOGAWA_BASE_URL = "https://amanogawa.space";
const USER_AGENT = "CodexWatchPartyPrototype/1.0";
const BROWSER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_CHAT_MESSAGES = 120;
const CHAT_RATE_LIMIT_WINDOW_MS = 10 * 1000;
const CHAT_RATE_LIMIT_MAX = 6;
const AUTH_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const AUTH_RATE_LIMIT_MAX = 12;
const PARTICIPANT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const ROOM_EVENT_TOKEN_TTL_MS = 10 * 60 * 1000;
const ROOM_INACTIVITY_MS = Math.max(60 * 1000, Number(process.env.ROOM_INACTIVITY_MS || 2 * 24 * 60 * 60 * 1000));
const ROOM_WATCHER_INTERVAL_MS = Math.max(60 * 1000, Number(process.env.ROOM_WATCHER_INTERVAL_MS || 30 * 60 * 1000));
const FILMIX_MIN_PLAYABLE_BYTES = 50 * 1024 * 1024;
const scryptAsync = promisify(scrypt);
const USER_STORE = (process.env.USER_STORE || "memory").toLowerCase();
const VALID_USER_STORES = new Set(["memory", "mysql", "auto"]);
if (!VALID_USER_STORES.has(USER_STORE)) {
  throw new Error("USER_STORE must be one of: memory, mysql, auto");
}
const DATA_STORE = (process.env.DATA_STORE || (USER_STORE === "memory" ? "memory" : USER_STORE)).toLowerCase();
const VALID_DATA_STORES = new Set(["memory", "mysql", "auto"]);
if (!VALID_DATA_STORES.has(DATA_STORE)) {
  throw new Error("DATA_STORE must be one of: memory, mysql, auto");
}
const MYSQL_DATABASE = (process.env.MYSQL_DATABASE || "watch_party").replace(/[^a-z0-9_]/gi, "_");
const MYSQL_SOCKET = process.env.MYSQL_SOCKET || "";
const MYSQL_HOST = process.env.MYSQL_HOST || "127.0.0.1";
const MYSQL_PORT = Number(process.env.MYSQL_PORT || 3306);
const MYSQL_USER = process.env.MYSQL_USER || process.env.USER || "root";
const MYSQL_PASSWORD = process.env.MYSQL_PASSWORD || "";
const FILMIX_SCRAPE_PAGES = Math.max(1, Number(process.env.FILMIX_SCRAPE_PAGES || 120));
const FILMIX_SCRAPE_CONCURRENCY = Math.max(1, Number(process.env.FILMIX_SCRAPE_CONCURRENCY || 8));
const FILMIX_INDEX_TTL_MS = 45 * 60 * 1000;
const FILMIX_CATALOG_TYPES = ["film", "series"];
const ANILIBRIA_CATALOG_LIMIT = Math.min(50, Math.max(20, Number(process.env.ANILIBRIA_CATALOG_LIMIT || 50)));
const ANILIBRIA_SCRAPE_PAGES = Math.max(1, Number(process.env.ANILIBRIA_SCRAPE_PAGES || 40));
const UAKINO_SCRAPE_PAGES = Math.max(1, Number(process.env.UAKINO_SCRAPE_PAGES || 4));
const KINOUKR_SCRAPE_PAGES = Math.max(1, Number(process.env.KINOUKR_SCRAPE_PAGES || 4));
const UASERIALS_SCRAPE_PAGES = Math.max(1, Number(process.env.UASERIALS_SCRAPE_PAGES || 5));
const ENEYIDA_SCRAPE_PAGES = Math.max(1, Number(process.env.ENEYIDA_SCRAPE_PAGES || 3));
const CATALOG_SCRAPE_CONCURRENCY = Math.max(1, Number(process.env.CATALOG_SCRAPE_CONCURRENCY || 8));

const typeLabels = {
  film: "Фильм",
  series: "Сериал",
  cartoon: "Мультфильм",
};

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

const rooms = new Map();
const roomStreams = new Map();
const roomEventTokens = new Map();
const users = new Map();
const authRateLimits = new Map();
const pendingRegistrations = new Set();
const detailsCache = new Map();
const playbackCache = new Map();
const catalogCache = new Map();
const streamMediaCache = new Map();
let streamMediaCacheBytes = 0;
const CATALOG_CACHE_MS = 5 * 60 * 1000;
const CATALOG_PUBLIC_CACHE = "public, max-age=60, stale-while-revalidate=300";
const STREAM_MANIFEST_CACHE = "public, max-age=5, stale-while-revalidate=30";
const STREAM_MEDIA_CACHE = "public, max-age=120, stale-while-revalidate=300";
const STREAM_MEDIA_CACHE_TTL_MS = Math.max(1000, Number(process.env.STREAM_MEDIA_CACHE_TTL_MS || 120 * 1000));
const STREAM_MEDIA_CACHE_MAX_BYTES = Math.max(0, Number(process.env.STREAM_MEDIA_CACHE_MAX_BYTES || 256 * 1024 * 1024));
const STREAM_MEDIA_CACHE_MAX_ENTRY_BYTES = Math.max(0, Number(process.env.STREAM_MEDIA_CACHE_MAX_ENTRY_BYTES || 24 * 1024 * 1024));
const CATALOG_SCAN_INTERVAL_HOURS = Math.max(1, Number(process.env.CATALOG_SCAN_INTERVAL_HOURS || 12));
const CATALOG_SCAN_INTERVAL_MINUTES = CATALOG_SCAN_INTERVAL_HOURS * 60;
const CATALOG_SCANNER_ENABLED = process.env.CATALOG_SCANNER_ENABLED === "1";
const CATALOG_DETAIL_TTL_MS = Math.max(5 * 60 * 1000, Number(process.env.CATALOG_DETAIL_TTL_MS || 24 * 60 * 60 * 1000));
const CATALOG_PLAYBACK_TTL_MS = Math.max(5 * 60 * 1000, Number(process.env.CATALOG_PLAYBACK_TTL_MS || 6 * 60 * 60 * 1000));
const CATALOG_LEGACY_IMPORT_ENABLED = process.env.CATALOG_LEGACY_IMPORT !== "0";
const CATALOG_LIVE_PLAYBACK_DISABLED = process.env.CATALOG_LIVE_PLAYBACK_DISABLED === "1";
const CATALOG_RESPONSE_DELAY_MS = Math.max(0, Number(process.env.CATALOG_RESPONSE_DELAY_MS || 0));
let filmixCatalogIndex = {
  fetchedAt: null,
  pageLimit: FILMIX_SCRAPE_PAGES,
  pageLimits: Object.fromEntries(FILMIX_CATALOG_TYPES.map((type) => [type, FILMIX_SCRAPE_PAGES])),
  items: [],
  error: "",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
let filmixRefreshPromise = null;
let catalogScannerRunning = false;
let catalogScannerTimer = null;

const catalogSources = {
  uafix: {
    id: "uafix",
    name: "UAFIX",
    url: BASE_URL,
    playbackKind: "hls",
  },
  filmix: {
    id: "filmix",
    name: "Filmix",
    url: FILMIX_BASE_URL,
    playbackKind: "mp4",
  },
  anilibria: {
    id: "anilibria",
    name: "AniLiberty",
    url: ANILIBRIA_BASE_URL,
    playbackKind: "hls",
  },
  uakino: {
    id: "uakino",
    name: "UAKino",
    url: UAKINO_BASE_URL,
    playbackKind: "embed",
  },
  kinoukr: {
    id: "kinoukr",
    name: "KinoUkr",
    url: KINOUKR_BASE_URL,
    playbackKind: "hls",
  },
};

function decodeHtml(value = "") {
  return String(value)
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function stripTags(value = "") {
  return decodeHtml(value)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getMeta(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`, "i"),
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return decodeHtml(match[1]).trim();
  }

  return "";
}

function getLiByLabel(html, label) {
  const pattern = new RegExp(`<li[^>]*>\\s*<span>\\s*${label}:\\s*<\\/span>([\\s\\S]*?)<\\/li>`, "i");
  const match = html.match(pattern);
  return match ? stripTags(match[1]) : "";
}

function normalizeText(value = "") {
  return String(value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const cyrillicToLatin = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  ґ: "g",
  д: "d",
  е: "e",
  є: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  і: "i",
  ї: "i",
  й: "j",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "c",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ы: "y",
  э: "e",
  ю: "ju",
  я: "ja",
  ь: "",
  ъ: "",
};

function transliterateCyrillic(value = "") {
  return String(value)
    .toLowerCase()
    .replace(/[а-яёіїєґьыъ]/giu, (letter) => cyrillicToLatin[letter.toLowerCase()] ?? letter);
}

function makeSearchText(value = "") {
  const normalized = normalizeText(value);
  const transliterated = normalizeText(transliterateCyrillic(value));
  return [normalized, transliterated]
    .filter((part, index, parts) => part && parts.indexOf(part) === index)
    .join(" ");
}

function searchTokenVariants(value = "") {
  return normalizeText(value)
    .split(" ")
    .filter(Boolean)
    .map((token) =>
      [token, normalizeText(transliterateCyrillic(token))].filter(
        (part, index, parts) => part && parts.indexOf(part) === index,
      ),
    );
}

function titleFromSlug(slug = "") {
  return decodeURIComponent(slug)
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
}

function parseContentPage(html, source) {
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = stripTags(h1?.[1] || getMeta(html, "og:title"))
    .replace(/\s+дивитись онлайн.*$/i, "")
    .replace(/\s+дивитися онлайн.*$/i, "")
    .trim();
  const description =
    stripTags(html.match(/<div[^>]+id=["']serial-kratko["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
    getMeta(html, "og:description") ||
    getMeta(html, "description");
  const year =
    stripTags(html.match(/<span[^>]+class=["']year["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "") ||
    getLiByLabel(html, "Рік виходу");
  const genreText =
    stripTags(html.match(/<li[^>]+class=["']genre["'][^>]*>([\s\S]*?)<\/li>/i)?.[1] || "").replace(/^Жанр:\s*/i, "");
  const country =
    stripTags(html.match(/<span[^>]+class=["']country["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "") ||
    getLiByLabel(html, "Країна");
  const actors = [...html.matchAll(/<span[^>]+itemprop=["']actor["'][^>]*>([\s\S]*?)<\/span>/gi)].map((match) =>
    stripTags(match[1]),
  );
  const episodes = [...html.matchAll(/href=["']([^"']*\/season-\d+-episode-\d+\/)["'][^>]*title=["']([^"']+)["']/gi)].map(
    (match) => ({
      url: new URL(match[1], BASE_URL).href,
      title: decodeHtml(match[2]).trim(),
    }),
  );

  return {
    source_type: source.type,
    url: source.url,
    title,
    year,
    original_title:
      getLiByLabel(html, "Ориг. назва") ||
      stripTags(html.match(/<span[^>]+class=["']eng-rus["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "") ||
      getMeta(html, "alternativeHeadline"),
    genres: genreText ? genreText.split(",").map((item) => item.trim()).filter(Boolean) : [],
    country,
    actors,
    description,
    poster_url: getMeta(html, "og:image") || getMeta(html, "twitter:image"),
    episode_count_on_page: episodes.length,
    sample_episodes: episodes.slice(0, 8),
    lastmod: source.lastmod,
  };
}

function safeText(value, maxLength = 220) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function loadJson(fileName, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, fileName), "utf8"));
  } catch (error) {
    console.warn(`Could not load ${fileName}: ${error.message}`);
    return fallback;
  }
}

function emptyUafixCatalogState() {
  return {
    summary: { counts: { catalog_items: 0, films: 0, series: 0, cartoons: 0 } },
    enrichedByUrl: new Map(),
    catalog: [],
  };
}

function buildUafixCatalogStateFromFiles() {
  const rawCatalog = loadJson("uafix_catalog_urls.json", []);
  const rawEnriched = loadJson("uafix_enriched_sample.json", []);
  const summary = loadJson("uafix_catalog_summary.json", {
    counts: { catalog_items: rawCatalog.length, films: 0, series: 0, cartoons: 0 },
  });
  const enrichedByUrl = new Map(
    rawEnriched
      .filter((item) => item.url && !item.error)
      .map((item) => [item.url, item]),
  );
  const rejectedUafixUrls = new Set(rawEnriched.filter((item) => item.url && item.error).map((item) => item.url));
  const catalog = rawCatalog
    .filter((item) => ["film", "series", "cartoon"].includes(item.type) && !rejectedUafixUrls.has(item.url))
    .map((item, index) => {
      const enriched = enrichedByUrl.get(item.url) || {};
      const type = item.type;
      const title = enriched.title || item.title_guess || titleFromSlug(item.slug);
      const normalized = makeSearchText(
        [
          title,
          enriched.original_title,
          item.title_guess,
          item.slug,
          typeLabels[type],
          enriched.year,
          enriched.country,
          ...(enriched.genres || []),
        ].join(" "),
      );

      return {
        id: `${type}-${index}`,
        type,
        typeLabel: typeLabels[type] || type,
        url: item.url,
        slug: item.slug,
        title,
        originalTitle: enriched.original_title || "",
        year: enriched.year || "",
        genres: enriched.genres || [],
        country: enriched.country || "",
        description: enriched.description || "",
        posterUrl: enriched.poster_url || "",
        lastmod: item.lastmod || "",
        sourceId: catalogSources.uafix.id,
        sourceName: catalogSources.uafix.name,
        playbackKind: catalogSources.uafix.playbackKind,
        searchText: normalized,
        enriched: Boolean(enriched.title),
      };
    })
    .sort((a, b) => String(b.lastmod).localeCompare(String(a.lastmod)));

  return { summary, enrichedByUrl, catalog };
}

const legacyUafixState = DATA_STORE === "mysql" ? emptyUafixCatalogState() : buildUafixCatalogStateFromFiles();
const summary = legacyUafixState.summary;
const enrichedByUrl = legacyUafixState.enrichedByUrl;
const catalog = legacyUafixState.catalog;

function getStats() {
  return {
    source: BASE_URL,
    fetchedAt: summary.fetched_at || null,
    catalogItems: catalog.length,
    films: summary.counts?.films || catalog.filter((item) => item.type === "film").length,
    series: summary.counts?.series || catalog.filter((item) => item.type === "series").length,
    cartoons: summary.counts?.cartoons || catalog.filter((item) => item.type === "cartoon").length,
    enrichedItems: enrichedByUrl.size,
  };
}

async function getMysqlStats() {
  const [sourceRows] = await mysqlPool.execute("SELECT * FROM catalog_sources ORDER BY source_id ASC");
  const [totalRows] = await mysqlPool.execute(`
    SELECT
      COUNT(*) AS catalogItems,
      SUM(type = 'film') AS films,
      SUM(type = 'series') AS series,
      SUM(type = 'cartoon') AS cartoons,
      SUM(enriched = 1) AS enrichedItems,
      MAX(updated_at) AS fetchedAt
    FROM catalog_items
    WHERE stale = 0
  `);
  const totalsRow = totalRows[0] || {};
  const sources = sourceRows.map((row) => {
    const counts = parseJson(row.type_counts_json, null) || {};
    const itemCount = Number(row.item_count) || Number(counts.all) || 0;
    return {
      id: row.source_id,
      name: row.name,
      source: row.base_url,
      playbackKind: row.playback_kind,
      catalogItems: itemCount,
      counts: { all: itemCount, film: 0, series: 0, cartoon: 0, ...counts },
      fetchedAt: fromMysqlDateOrEmpty(row.last_scan_at || row.updated_at),
      nextScanAt: fromMysqlDateOrEmpty(row.next_scan_at),
      scanStatus: row.scan_status,
      refreshInProgress: row.scan_status === "running",
    };
  });
  const totals = {
    source: "mysql",
    fetchedAt: fromMysqlDateOrEmpty(totalsRow.fetchedAt),
    catalogItems: Number(totalsRow.catalogItems) || 0,
    films: Number(totalsRow.films) || 0,
    series: Number(totalsRow.series) || 0,
    cartoons: Number(totalsRow.cartoons) || 0,
    enrichedItems: Number(totalsRow.enrichedItems) || 0,
  };
  return { stats: totals, sources };
}

function catalogTypeCounts(items) {
  return {
    all: items.length,
    film: items.filter((item) => item.type === "film").length,
    series: items.filter((item) => item.type === "series").length,
    cartoon: items.filter((item) => item.type === "cartoon").length,
  };
}

function publicCatalogItem(item) {
  const { searchText, ...publicItem } = item;
  return publicItem;
}

function findCatalogItem(url) {
  return catalog.find((item) => item.url === url) || null;
}

function sourceMeta(sourceId) {
  return catalogSources[sourceId] || catalogSources.uafix;
}

function catalogSourceFromParams(searchParams) {
  const source = safeText(searchParams.get("source"), 40);
  if (source === "aniliberty") return "anilibria";
  return catalogSources[source] ? source : "uafix";
}

function catalogSourceFromUrl(rawUrl) {
  if (isAllowedFilmixUrl(rawUrl)) return "filmix";
  if (isAllowedAnilibriaUrl(rawUrl)) return "anilibria";
  if (isAllowedUakinoUrl(rawUrl)) return "uakino";
  if (isAllowedKinoukrUrl(rawUrl)) return "kinoukr";
  if (isAllowedUafixCatalogUrl(rawUrl)) return "uafix";
  return "";
}

function normalizedCatalogItem(sourceId, item) {
  const source = sourceMeta(sourceId);
  const uafixUrlType = sourceId === "uafix" ? uafixTypeFromUrl(item.url) : null;
  const type = uafixUrlType?.type || item.type || "series";
  const typeLabel = uafixUrlType?.typeLabel || item.typeLabel || typeLabels[type] || "Контент";
  const title = safeText(item.title, 180) || "Без названия";
  const genres = Array.isArray(item.genres) ? item.genres.filter(Boolean).slice(0, 8) : [];
  const normalized = makeSearchText(
    [
      title,
      item.originalTitle,
      item.year,
      item.country,
      typeLabel,
      source.name,
      ...genres,
    ].join(" "),
  );

  return {
    id: safeText(item.id, 80) || `${sourceId}-${normalizeText(title).replace(/\s+/g, "-").slice(0, 50)}`,
    type,
    typeLabel,
    url: item.url,
    slug: (sourceId === "uafix" ? uafixSlugFromUrl(item.url) : "") || item.slug || sourceId,
    title,
    originalTitle: safeText(item.originalTitle, 180),
    year: safeText(item.year, 24),
    genres,
    country: safeText(item.country, 80),
    description: safeText(item.description, 1200),
    posterUrl: safeText(item.posterUrl, 1000),
    lastmod: safeText(item.lastmod, 40),
    sourceId: source.id,
    sourceName: source.name,
    playbackKind: item.playbackKind || source.playbackKind,
    searchText: normalized,
    enriched: Boolean(item.enriched),
  };
}

function paginateCatalogItems(items, searchParams, stats = {}, options = {}) {
  const query = searchParams.get("q") || "";
  const type = searchParams.get("type") || "all";
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const pageSize = Math.min(60, Math.max(8, Number(searchParams.get("pageSize") || 24)));
  const tokenVariants = searchTokenVariants(query);

  let filtered = items;
  if (!query && type !== "all") {
    filtered = filtered.filter((item) => item.type === type);
  }

  if (tokenVariants.length && !options.skipQueryFilter) {
    filtered = filtered.filter((item) =>
      tokenVariants.every((variants) => variants.some((token) => item.searchText.includes(token))),
    );
  }

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const paged = filtered.slice(start, start + pageSize).map(publicCatalogItem);

  return {
    page,
    pageSize,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    items: paged,
    stats,
  };
}

function catalogSearchTextForItem(item) {
  return makeSearchText(
    [
      item.title,
      item.originalTitle,
      item.year,
      item.country,
      item.typeLabel,
      item.sourceName,
      item.description,
      ...(Array.isArray(item.genres) ? item.genres : []),
    ].join(" "),
  );
}

function catalogItemDbRow(sourceId, item, indexedAt = new Date().toISOString(), stale = false) {
  const source = sourceMeta(sourceId);
  const publicItem = publicCatalogItem(normalizedCatalogItem(sourceId, item));
  const searchText = catalogSearchTextForItem(publicItem);
  const itemJson = {
    ...publicItem,
    sourceId: source.id,
    sourceName: source.name,
    playbackKind: publicItem.playbackKind || source.playbackKind,
    searchText,
  };
  const now = toMysqlDate(indexedAt);

  return [
    source.id,
    safeText(item.externalId || item.external_id || item.id, 220),
    sha256(publicItem.url),
    publicItem.url,
    safeText(publicItem.slug, 240),
    safeText(publicItem.type || "film", 40),
    safeText(publicItem.typeLabel, 120),
    safeText(publicItem.title, 500),
    safeText(publicItem.originalTitle, 500),
    safeText(publicItem.year, 40),
    safeText(publicItem.country, 160),
    publicItem.description || "",
    publicItem.posterUrl || "",
    safeText(publicItem.lastmod, 80),
    publicItem.playbackKind || source.playbackKind,
    JSON.stringify(publicItem.genres || []),
    JSON.stringify(itemJson),
    publicItem.enriched ? 1 : 0,
    stale ? 1 : 0,
    searchText,
    now,
    now,
    now,
    now,
  ];
}

async function upsertCatalogItems(sourceId, items, options = {}) {
  if (!mysqlPool || dataStoreMode !== "mysql") return 0;
  const uniqueItems = uniqueCatalogItems(
    (items || [])
      .map((item) => normalizedCatalogItem(sourceId, item))
      .filter((item) => item.url && catalogSourceFromUrl(item.url) === sourceId),
  );
  if (!uniqueItems.length) return 0;

  const indexedAt = options.indexedAt || new Date().toISOString();
  const columns = 24;
  const chunkSize = 300;
  for (let index = 0; index < uniqueItems.length; index += chunkSize) {
    const chunk = uniqueItems.slice(index, index + chunkSize);
    const values = chunk.flatMap((item) => catalogItemDbRow(sourceId, item, indexedAt, false));
    const placeholders = chunk.map(() => `(${Array.from({ length: columns }, () => "?").join(", ")})`).join(", ");
    await mysqlPool.execute(
      `
        INSERT INTO catalog_items (
          source_id, external_id, url_hash, url, slug, type, type_label, title,
          original_title, year, country, description, poster_url, lastmod,
          playback_kind, genres_json, item_json, enriched, stale, search_text,
          indexed_at, last_seen_at, updated_at, created_at
        )
        VALUES ${placeholders}
        ON DUPLICATE KEY UPDATE
          external_id = VALUES(external_id),
          url = VALUES(url),
          slug = VALUES(slug),
          type = VALUES(type),
          type_label = VALUES(type_label),
          title = VALUES(title),
          original_title = VALUES(original_title),
          year = VALUES(year),
          country = VALUES(country),
          description = VALUES(description),
          poster_url = VALUES(poster_url),
          lastmod = VALUES(lastmod),
          playback_kind = VALUES(playback_kind),
          genres_json = VALUES(genres_json),
          item_json = VALUES(item_json),
          enriched = VALUES(enriched),
          stale = VALUES(stale),
          search_text = VALUES(search_text),
          indexed_at = VALUES(indexed_at),
          last_seen_at = VALUES(last_seen_at),
          updated_at = VALUES(updated_at)
      `,
      values,
    );
  }

  await refreshCatalogSourceItemCount(sourceId);
  return uniqueItems.length;
}

function itemFromCatalogRow(row) {
  const sourceId = safeText(row.source_id || row.sourceId, 40) || "uafix";
  const parsed = parseJson(row.item_json, null);
  const item = parsed
    ? normalizedCatalogItem(sourceId, parsed)
    : normalizedCatalogItem(sourceId, {
        id: row.external_id,
        url: row.url,
        slug: row.slug,
        type: row.type,
        typeLabel: row.type_label,
        title: row.title,
        originalTitle: row.original_title,
        year: row.year,
        genres: parseJson(row.genres_json, []),
        country: row.country,
        description: row.description,
        posterUrl: row.poster_url,
        lastmod: row.lastmod,
        playbackKind: row.playback_kind,
        enriched: Boolean(row.enriched),
      });
  const rowPosterUrl = safeText(row.poster_url, 1000);
  const rowDescription = safeText(row.description, 1200);
  const rowCountry = safeText(row.country, 80);
  const rowYear = safeText(row.year, 24);
  const mergedItem = {
    ...item,
    posterUrl: item.posterUrl || rowPosterUrl,
    description: item.description || rowDescription,
    country: item.country || rowCountry,
    year: item.year || rowYear,
    enriched: Boolean(item.enriched || row.enriched),
  };
  const playbackStatus = safeText(row.playback_status, 40);
  if (!playbackStatus) return mergedItem;
  return {
    ...mergedItem,
    playbackStatus,
    playbackLastError: safeText(row.playback_last_error, 500),
    playbackCheckedAt: fromMysqlDateOrEmpty(row.playback_checked_at),
  };
}

function catalogSqlFilter(searchParams) {
  const sourceId = catalogSourceFromParams(searchParams);
  const type = safeText(searchParams.get("type") || "all", 40);
  const query = safeText(searchParams.get("q"), 120);
  const where = ["source_id = ?", "stale = 0"];
  const params = [sourceId];
  where.push(`
    NOT EXISTS (
      SELECT 1
      FROM catalog_playback_sources hidden_playback
      WHERE hidden_playback.id = (
        SELECT latest_playback.id
        FROM catalog_playback_sources latest_playback
        WHERE latest_playback.source_id = catalog_items.source_id
          AND latest_playback.source_page_url_hash = catalog_items.url_hash
        ORDER BY latest_playback.updated_at DESC, latest_playback.id DESC
        LIMIT 1
      )
        AND hidden_playback.status = 'failed'
        AND LOWER(COALESCE(hidden_playback.last_error, '')) LIKE '%404%'
    )
  `);

  if (!query && type !== "all") {
    where.push("type = ?");
    params.push(type);
  }

  const tokenVariants = searchTokenVariants(query);
  const fulltextQuery = mysqlBooleanCatalogQuery(tokenVariants);
  if (fulltextQuery) {
    where.push("MATCH(title, original_title, description, search_text) AGAINST (? IN BOOLEAN MODE)");
    params.push(fulltextQuery);
  } else {
    for (const variants of tokenVariants) {
      where.push(`(${variants.map(() => "search_text LIKE ?").join(" OR ")})`);
      params.push(...variants.map((token) => `%${token}%`));
    }
  }

  return { sourceId, whereSql: where.join(" AND "), params };
}

function mysqlBooleanCatalogQuery(tokenVariants = []) {
  if (!tokenVariants.length) return "";
  const groups = tokenVariants.map((variants) =>
    variants
      .map((token) => normalizeText(token).replace(/[^\p{L}\p{N}]+/gu, ""))
      .filter((token, index, list) => token.length >= 3 && list.indexOf(token) === index)
      .map((token) => `${token}*`),
  );
  if (groups.some((group) => !group.length)) return "";
  return groups.map((group) => `+(${group.join(" ")})`).join(" ");
}

async function catalogSourceStatsFromMysql(sourceId) {
  const source = sourceMeta(sourceId);
  const [sourceRows] = await mysqlPool.execute("SELECT * FROM catalog_sources WHERE source_id = ? LIMIT 1", [sourceId]);
  const sourceRow = sourceRows[0] || {};
  const storedCounts = parseJson(sourceRow.type_counts_json, null);
  const counts = storedCounts && typeof storedCounts === "object"
    ? { all: 0, film: 0, series: 0, cartoon: 0, ...storedCounts }
    : { all: Number(sourceRow.item_count) || 0, film: 0, series: 0, cartoon: 0 };

  return {
    source: source.url,
    sourceId: source.id,
    sourceName: source.name,
    catalogItems: counts.all,
    counts,
    playbackKind: source.playbackKind,
    fetchedAt: fromMysqlDateOrEmpty(sourceRow.last_scan_at || sourceRow.updated_at),
    refreshInProgress: sourceRow.scan_status === "running",
    pageLimit: sourceId === "filmix" ? filmixCatalogIndex.pageLimit : undefined,
    pageLimits: sourceId === "filmix" ? filmixCatalogIndex.pageLimits : undefined,
    providers: Object.values(catalogSources).map((item) => ({
      id: item.id,
      name: item.name,
      playbackKind: item.playbackKind,
    })),
  };
}

function catalogDisplayOrderSql(sourceId) {
  if (sourceId === "filmix") return "updated_at DESC, id DESC";
  const freshnessOrder =
    sourceId === "uafix"
      ? "COALESCE(NULLIF(lastmod, ''), updated_at) DESC"
      : "updated_at DESC";
  const yearSql = "CASE WHEN year REGEXP '^[0-9]{4}' THEN CAST(SUBSTRING(year, 1, 4) AS UNSIGNED) ELSE 0 END";
  const displayRankSql = [
    "CASE playback_status WHEN 'valid' THEN 120 WHEN 'stale' THEN 60 WHEN 'failed' THEN -1000 ELSE 80 END",
    "CASE WHEN poster_url IS NULL OR poster_url = '' THEN 0 ELSE 220 END",
    "CASE WHEN enriched THEN 120 ELSE 0 END",
    "CASE WHEN description IS NULL OR description = '' THEN 0 ELSE 60 END",
    `LEAST(GREATEST(${yearSql} - 1990, 0), 40)`,
  ].join(" + ");
  return [
    `(${displayRankSql}) DESC`,
    yearSql + " DESC",
    freshnessOrder,
    "id DESC",
  ].join(", ");
}

async function filterCatalogFromMysql(searchParams) {
  const { sourceId, whereSql, params } = catalogSqlFilter(searchParams);
  const query = safeText(searchParams.get("q"), 120);
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const pageSize = Math.min(60, Math.max(8, Number(searchParams.get("pageSize") || 24)));
  const offset = (page - 1) * pageSize;
  let effectiveWhereSql = whereSql;
  let effectiveParams = params;
  if (sourceId === "uafix" && query) {
    const qualityWhereSql = `${whereSql} AND enriched = 1 AND poster_url IS NOT NULL AND poster_url <> ''`;
    const [qualityRows] = await mysqlPool.execute(`SELECT COUNT(*) AS total FROM catalog_items WHERE ${qualityWhereSql}`, params);
    if (Number(qualityRows[0]?.total) > 0) {
      effectiveWhereSql = qualityWhereSql;
      effectiveParams = params;
    }
  }
  const orderSql = catalogDisplayOrderSql(sourceId);
  const [countRows] = await mysqlPool.execute(`SELECT COUNT(*) AS total FROM catalog_items WHERE ${effectiveWhereSql}`, effectiveParams);
  const total = Number(countRows[0]?.total) || 0;
  const [rows] = await mysqlPool.execute(
    `
      SELECT catalog_items.*,
        (
          SELECT status
          FROM catalog_playback_sources
          WHERE source_id = catalog_items.source_id
            AND source_page_url_hash = catalog_items.url_hash
          ORDER BY updated_at DESC
          LIMIT 1
        ) AS playback_status,
        (
          SELECT last_error
          FROM catalog_playback_sources
          WHERE source_id = catalog_items.source_id
            AND source_page_url_hash = catalog_items.url_hash
          ORDER BY updated_at DESC
          LIMIT 1
        ) AS playback_last_error,
        (
          SELECT updated_at
          FROM catalog_playback_sources
          WHERE source_id = catalog_items.source_id
            AND source_page_url_hash = catalog_items.url_hash
          ORDER BY updated_at DESC
          LIMIT 1
        ) AS playback_checked_at
      FROM catalog_items
      WHERE ${effectiveWhereSql}
      ORDER BY ${orderSql}
      LIMIT ${pageSize} OFFSET ${offset}
    `,
    effectiveParams,
  );

  return {
    page,
    pageSize,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    items: rows.map((row) => publicCatalogItem(itemFromCatalogRow(row))),
    stats: await catalogSourceStatsFromMysql(sourceId),
  };
}

async function refreshCatalogSourceItemCount(sourceId) {
  if (!mysqlPool) return;
  const [rows] = await mysqlPool.execute(
    "SELECT type, COUNT(*) AS count FROM catalog_items WHERE source_id = ? AND stale = 0 GROUP BY type",
    [sourceId],
  );
  const counts = { all: 0, film: 0, series: 0, cartoon: 0 };
  for (const row of rows) {
    const type = safeText(row.type, 40);
    const count = Number(row.count) || 0;
    counts[type] = count;
    counts.all += count;
  }
  await mysqlPool.execute("UPDATE catalog_sources SET item_count = ?, type_counts_json = ?, updated_at = ? WHERE source_id = ?", [
    counts.all,
    JSON.stringify(counts),
    toMysqlDate(new Date().toISOString()),
    sourceId,
  ]);
}

async function findCatalogItemInMysql(rawUrl) {
  if (!mysqlPool || !rawUrl) return null;
  const sourceId = catalogSourceFromUrl(rawUrl);
  if (!sourceId) return null;
  const [rows] = await mysqlPool.execute(
    "SELECT * FROM catalog_items WHERE source_id = ? AND url_hash = ? LIMIT 1",
    [sourceId, sha256(rawUrl)],
  );
  return rows[0] || null;
}

async function markCatalogItemStale(sourceId, rawUrl) {
  if (!mysqlPool || !sourceId || !rawUrl) return;
  await mysqlPool.execute(
    "UPDATE catalog_items SET stale = 1, updated_at = ? WHERE source_id = ? AND url_hash = ?",
    [toMysqlDate(new Date().toISOString()), sourceId, sha256(rawUrl)],
  );
  await refreshCatalogSourceItemCount(sourceId);
}

function filterCatalogItemsByQuery(items, query) {
  const tokenVariants = searchTokenVariants(query);
  if (!tokenVariants.length) return items;
  return items.filter((item) =>
    tokenVariants.every((variants) => variants.some((token) => item.searchText.includes(token))),
  );
}

async function cachedCatalog(key, loader) {
  const cached = catalogCache.get(key);
  if (cached && Date.now() - cached.createdAt < CATALOG_CACHE_MS) return cached.payload;

  const payload = await loader();
  catalogCache.set(key, {
    createdAt: Date.now(),
    payload,
  });
  return payload;
}

async function fetchCatalogPages(pages, cachePrefix, referer) {
  const results = [];
  for (let index = 0; index < pages.length; index += CATALOG_SCRAPE_CONCURRENCY) {
    const batch = pages.slice(index, index + CATALOG_SCRAPE_CONCURRENCY);
    const htmlPages = await Promise.all(
      batch.map((page) => cachedCatalog(`${cachePrefix}:${page.url}`, () => fetchRemoteText(page.url, referer)).catch(() => "")),
    );
    htmlPages.forEach((html, htmlIndex) => {
      results.push({ ...batch[htmlIndex], html });
    });
  }
  return results;
}

function uniqueCatalogItems(items) {
  const byUrl = new Map();
  for (const item of items) {
    if (item?.url && !byUrl.has(item.url)) byUrl.set(item.url, item);
  }
  return [...byUrl.values()];
}

function isAllowedCatalogUrl(rawUrl) {
  return (
    isAllowedUafixCatalogUrl(rawUrl) ||
    isAllowedFilmixUrl(rawUrl) ||
    isAllowedAnilibriaUrl(rawUrl) ||
    isAllowedUakinoUrl(rawUrl) ||
    isAllowedKinoukrUrl(rawUrl) ||
    isAllowedEneyidaUrl(rawUrl) ||
    isAllowedYummyAnimeUrl(rawUrl) ||
    isAllowedUaserialsUrl(rawUrl) ||
    isAllowedAmanogawaUrl(rawUrl)
  );
}

function isAllowedUafixCatalogUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.origin === BASE_URL &&
      (/^\/(films|serials|cartoons)\/[^/]+\/$/.test(parsed.pathname) ||
        /^\/(anime|dorama)\/\d+-[^/]+\.html$/.test(parsed.pathname))
    );
  } catch {
    return false;
  }
}

function isAllowedFilmixUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === FILMIX_BASE_URL && /^\/(?:film|seria)\/.+\.html$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isAllowedAnilibriaUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === ANILIBRIA_BASE_URL && /^\/anime\/releases\/[a-z0-9-]+\/?$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isAllowedUakinoUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === UAKINO_BASE_URL && /\.html$/.test(parsed.pathname) && /\/\d+-[^/]+\.html$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isAllowedKinoukrUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === KINOUKR_BASE_URL && /^\/\d+-[^/]+\.html$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isAllowedEneyidaUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === ENEYIDA_BASE_URL && /^\/\d+-[^/]+\.html$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isAllowedYummyAnimeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === YUMMY_BASE_URL && /^\/\d+-.+\.html$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isAllowedUaserialsUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === UASERIALS_BASE_URL && /^\/\d+-.+\.html$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isAllowedAmanogawaUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === AMANOGAWA_BASE_URL && /^\/anime\/\d+(?:\/[^/]+)?\/?$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

async function getCatalogDetail(rawUrl) {
  if (!isAllowedCatalogUrl(rawUrl)) {
    const error = new Error("Unsupported catalog URL");
    error.statusCode = 400;
    throw error;
  }

  const sourceId = catalogSourceFromUrl(rawUrl);
  if (dataStoreMode === "mysql") {
    const row = await findCatalogItemInMysql(rawUrl);
    if (row) {
      if (sourceId === "uafix") {
        try {
          return await refreshAndStoreCatalogDetail(rawUrl, sourceId);
        } catch (error) {
          console.warn(`Catalog detail refresh failed for ${rawUrl}: ${error.message}`);
        }
      }
      const item = publicCatalogItem(itemFromCatalogRow(row));
      const updatedAt = Date.parse(fromMysqlDateOrEmpty(row.updated_at));
      if (!row.enriched || !Number.isFinite(updatedAt) || Date.now() - updatedAt > CATALOG_DETAIL_TTL_MS) {
        refreshCatalogDetailInBackground(rawUrl);
      }
      return item;
    }

    refreshCatalogDetailInBackground(rawUrl);
    return publicCatalogItem(
      normalizedCatalogItem(sourceId || "uafix", {
        url: rawUrl,
        title: titleFromSlug(new URL(rawUrl).pathname.split("/").pop() || "Контент"),
        playbackKind: sourceMeta(sourceId || "uafix").playbackKind,
      }),
    );
  }

  return getCatalogDetailLive(rawUrl);
}

async function refreshAndStoreCatalogDetail(rawUrl, sourceId = catalogSourceFromUrl(rawUrl)) {
  try {
    const detail = await getCatalogDetailLive(rawUrl);
    if (sourceId) await upsertCatalogItems(sourceId, [{ ...detail, enriched: true }]);
    return detail;
  } catch (error) {
    if (error?.statusCode === 404) {
      await markCatalogItemStale(sourceId, rawUrl);
    }
    throw error;
  }
}

function refreshCatalogDetailInBackground(rawUrl) {
  const sourceId = catalogSourceFromUrl(rawUrl);
  if (!sourceId) return;
  refreshAndStoreCatalogDetail(rawUrl, sourceId)
    .catch((error) => console.warn(`Catalog detail refresh failed for ${rawUrl}: ${error.message}`));
}

async function getCatalogDetailLive(rawUrl) {
  if (!isAllowedCatalogUrl(rawUrl)) {
    const error = new Error("Unsupported catalog URL");
    error.statusCode = 400;
    throw error;
  }

  if (detailsCache.has(rawUrl)) return detailsCache.get(rawUrl);

  if (isAllowedFilmixUrl(rawUrl)) {
    const { html } = await fetchFilmixPage(rawUrl);
    const detail = publicCatalogItem(normalizedCatalogItem("filmix", parseFilmixContentPage(html, rawUrl)));
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  if (isAllowedAnilibriaUrl(rawUrl)) {
    const release = await fetchAnilibriaRelease(anilibriaReleaseIdFromUrl(rawUrl));
    const detail = publicCatalogItem(mapAnilibriaRelease(release));
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  if (isAllowedUakinoUrl(rawUrl)) {
    const html = await fetchRemoteText(rawUrl, UAKINO_BASE_URL);
    const detail = publicCatalogItem(normalizedCatalogItem("uakino", parseUakinoContentPage(html, rawUrl)));
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  if (isAllowedKinoukrUrl(rawUrl)) {
    const html = await fetchRemoteText(rawUrl, KINOUKR_BASE_URL);
    const detail = publicCatalogItem(normalizedCatalogItem("kinoukr", parseKinoukrContentPage(html, rawUrl)));
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  if (isAllowedEneyidaUrl(rawUrl)) {
    const html = await fetchRemoteText(rawUrl, ENEYIDA_BASE_URL);
    const detail = publicCatalogItem(normalizedCatalogItem("eneyida", parseEneyidaContentPage(html, rawUrl)));
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  if (isAllowedYummyAnimeUrl(rawUrl)) {
    const html = await fetchRemoteText(rawUrl, YUMMY_BASE_URL);
    const detail = publicCatalogItem(normalizedCatalogItem("yummyanime", parseYummyContentPage(html, rawUrl)));
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  if (isAllowedUaserialsUrl(rawUrl)) {
    const html = await fetchRemoteText(rawUrl, UASERIALS_BASE_URL);
    const detail = publicCatalogItem(normalizedCatalogItem("uaserials", parseUaserialsContentPage(html, rawUrl)));
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  if (isAllowedAmanogawaUrl(rawUrl)) {
    const titleId = extractAmanogawaTitleId(rawUrl);
    const payload = await fetchRemoteJson(`${AMANOGAWA_BASE_URL}/api/title/${encodeURIComponent(titleId)}`, AMANOGAWA_BASE_URL);
    const detail = publicCatalogItem(
      normalizedCatalogItem("amanogawa", {
        id: `amanogawa-${payload.id || titleId}`,
        type: payload.is_movie ? "film" : "series",
        typeLabel: payload.is_movie ? "Аниме-фильм" : "Аниме",
        url: rawUrl,
        title: payload.name,
        originalTitle: payload.en_jp_name,
        year: payload.year ? String(payload.year) : "",
        genres: [
          ...(Array.isArray(payload.genres_f) ? payload.genres_f.map((item) => item.name || item.title || item).filter(Boolean) : []),
          ...(Array.isArray(payload.voices_f) ? payload.voices_f.map((item) => item.name || item.title || item).filter(Boolean) : []),
        ],
        country: payload.country || "",
        description: payload.description || payload.schedule || "",
        posterUrl: amanogawaPosterUrl(payload.poster || payload.poster_mini || payload.poster_thumb),
        playbackKind: "metadata",
        enriched: true,
      }),
    );
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  if (isAllowedUafixCatalogUrl(rawUrl)) {
    const source = findCatalogItem(rawUrl) || { url: rawUrl, type: uafixTypeFromUrl(rawUrl).type, lastmod: "" };
    const html = await fetchRemoteText(rawUrl, BASE_URL);
    const parsed = parseContentPage(html, source);
    const detail = {
      ...publicCatalogItem(source),
      title: parsed.title || source.title || titleFromSlug(uafixSlugFromUrl(rawUrl)),
      originalTitle: parsed.original_title || source.originalTitle || "",
      year: parsed.year || source.year || "",
      genres: parsed.genres || source.genres || [],
      country: parsed.country || source.country || "",
      actors: parsed.actors || [],
      description: parsed.description || source.description || "",
      posterUrl: parsed.poster_url || source.posterUrl || "",
      episodeCount: parsed.episode_count_on_page || 0,
      sampleEpisodes: parsed.sample_episodes || [],
      detailFetched: true,
    };
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  const source = findCatalogItem(rawUrl) || { url: rawUrl, type: "film", lastmod: "" };
  const cached = enrichedByUrl.get(rawUrl);
  if (cached) {
    const detail = {
      ...publicCatalogItem(source),
      title: cached.title || source.title,
      originalTitle: cached.original_title || source.originalTitle || "",
      year: cached.year || source.year || "",
      genres: cached.genres || source.genres || [],
      country: cached.country || source.country || "",
      actors: cached.actors || [],
      description: cached.description || source.description || "",
      posterUrl: cached.poster_url || source.posterUrl || "",
      episodeCount: cached.episode_count_on_page || 0,
      sampleEpisodes: cached.sample_episodes || [],
      detailFetched: true,
    };
    detailsCache.set(rawUrl, detail);
    return detail;
  }

  const response = await fetch(rawUrl, {
    headers: {
      "user-agent": USER_AGENT,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}`);
    error.statusCode = response.status;
    throw error;
  }

  const html = await response.text();
  const parsed = parseContentPage(html, source);
  const detail = {
    ...publicCatalogItem(source),
    title: parsed.title || source.title,
    originalTitle: parsed.original_title || source.originalTitle || "",
    year: parsed.year || source.year || "",
    genres: parsed.genres || source.genres || [],
    country: parsed.country || source.country || "",
    actors: parsed.actors || [],
    description: parsed.description || source.description || "",
    posterUrl: parsed.poster_url || source.posterUrl || "",
    episodeCount: parsed.episode_count_on_page || 0,
    sampleEpisodes: parsed.sample_episodes || [],
    detailFetched: true,
  };

  detailsCache.set(rawUrl, detail);
  return detail;
}

function makeRoomId() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let id = "";
  do {
    id = [...randomBytes(10)].map((byte) => alphabet[byte % alphabet.length]).join("");
  } while (rooms.has(id));
  return id;
}

function cleanVideoSrc(value, options = {}) {
  const src = safeText(value, 1000);
  if (!src) return "";
  if (src.startsWith("/media/")) return src;
  if (src.startsWith("/api/stream/proxy?")) {
    try {
      const parsed = new URL(src, "http://127.0.0.1");
      return isAllowedVideoHostUrl(parsed.searchParams.get("url") || "") ? src : "";
    } catch {
      return "";
    }
  }
  try {
    const parsed = new URL(src);
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    if (options.trusted || isAllowedVideoHostUrl(parsed.href)) return parsed.href;
  } catch {
    return "";
  }
  return "";
}

async function fetchRemoteText(url, referer = BASE_URL) {
  const response = await fetch(url, {
    headers: {
      "user-agent": BROWSER_AGENT,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      referer,
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}`);
    error.statusCode = response.status;
    throw error;
  }

  return response.text();
}

async function fetchRemoteJson(url, referer = BASE_URL) {
  const response = await fetch(url, {
    headers: {
      "user-agent": BROWSER_AGENT,
      accept: "application/json,text/plain,*/*",
      referer,
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}`);
    error.statusCode = response.status;
    throw error;
  }

  return response.json();
}

async function fetchDecodedText(url, referer = BASE_URL, encoding = "utf-8") {
  const response = await fetch(url, {
    headers: {
      "user-agent": BROWSER_AGENT,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      referer,
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}`);
    error.statusCode = response.status;
    throw error;
  }

  return new TextDecoder(encoding).decode(await response.arrayBuffer());
}

async function fetchFilmixPage(url, referer = FILMIX_BASE_URL) {
  const response = await fetch(url, {
    headers: {
      "user-agent": BROWSER_AGENT,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      referer,
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}`);
    error.statusCode = response.status;
    throw error;
  }

  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  return {
    html: new TextDecoder("windows-1251").decode(await response.arrayBuffer()),
    cookie: cookies.map((item) => item.split(";")[0]).join("; "),
  };
}

function absoluteUrl(value, baseUrl) {
  if (!value) return "";
  try {
    return new URL(decodeHtml(value), baseUrl).href;
  } catch {
    return "";
  }
}

function htmlAttr(html, attr) {
  const escaped = attr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`\\b${escaped}=["']([^"']*)["']`, "i"));
  return match ? decodeHtml(match[1]).trim() : "";
}

function firstImageUrl(block, baseUrl) {
  const image = block.match(/<img\b[\s\S]*?>/i)?.[0] || "";
  const src = htmlAttr(image, "data-src") || htmlAttr(image, "data-lazy-src") || htmlAttr(image, "src");
  if (!src || /default\.png/i.test(src)) return "";
  return absoluteUrl(src, baseUrl);
}

function uafixSearchUrl(query, page = 1) {
  const params = new URLSearchParams({
    do: "search",
    subaction: "search",
    story: query,
  });
  if (page > 1) {
    params.set("search_start", String(page));
    params.set("full_search", "0");
    params.set("result_from", String((page - 1) * 12 + 1));
  }
  return `${BASE_URL}/index.php?${params}`;
}

function uafixTypeFromUrl(rawUrl) {
  try {
    const pathname = new URL(rawUrl).pathname;
    if (pathname.startsWith("/serials/") || pathname.startsWith("/dorama/")) return { type: "series", typeLabel: "Сериал" };
    if (pathname.startsWith("/cartoons/")) return { type: "cartoon", typeLabel: "Мультфильм" };
    if (pathname.startsWith("/anime/")) return { type: "film", typeLabel: "Аниме" };
  } catch {
    // fall through to film
  }
  return { type: "film", typeLabel: "Фильм" };
}

function uafixSlugFromUrl(rawUrl) {
  try {
    const pathPart = new URL(rawUrl).pathname.split("/").filter(Boolean).pop() || "";
    return pathPart.replace(/^\d+-/, "").replace(/\.html$/i, "");
  } catch {
    return "";
  }
}

function parseUafixSearchCards(html) {
  const items = [];
  for (const match of html.matchAll(/<a\b[^>]*class=["'][^"']*\bsres-wrap\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = absoluteUrl(match[1], BASE_URL);
    if (!isAllowedUafixCatalogUrl(url)) continue;

    const block = match[2];
    const { type, typeLabel } = uafixTypeFromUrl(url);
    const title =
      stripTags(block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || "") ||
      htmlAttr(block.match(/<img\b[\s\S]*?>/i)?.[0] || "", "alt") ||
      titleFromSlug(uafixSlugFromUrl(url));
    const description = stripTags(
      block.match(/<div[^>]+class=["'][^"']*\bsres-desc\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "",
    );

    items.push(
      normalizedCatalogItem("uafix", {
        id: `uafix-search-${uafixSlugFromUrl(url) || items.length}`,
        type,
        typeLabel,
        url,
        slug: uafixSlugFromUrl(url),
        title,
        description,
        posterUrl: firstImageUrl(block, BASE_URL),
        playbackKind: "hls",
        enriched: true,
      }),
    );
  }
  return items;
}

function parseUafixSearchTotal(html) {
  const match = stripTags(html).match(/знайдено\s+(\d+)\s+відповід/i);
  return match ? Number(match[1]) : 0;
}

function filmixTypeFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname.startsWith("/seria/")) return "series";
  } catch {
    return "film";
  }
  return "film";
}

function filmixYearFromText(value = "") {
  return value.match(/\b(19\d{2}|20\d{2})\b/)?.[1] || "";
}

function filmixIdFromUrl(rawUrl) {
  try {
    return new URL(rawUrl).pathname.match(/\/(\d+)-/)?.[1] || "";
  } catch {
    return "";
  }
}

function filmixCardUrl(block = "") {
  const match = block.match(/href=["'](https:\/\/filmix\.my\/(?:film|seria)\/[^"']+\.html|\/(?:film|seria)\/[^"']+\.html)["']/i);
  return match ? absoluteUrl(match[1], FILMIX_BASE_URL) : "";
}

function filmixCardGenres(block = "", rawUrl = "") {
  const categoryBlock = block.match(/<div[^>]+class=["'][^"']*\bcategory\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
  const genres = [...categoryBlock.matchAll(/itemprop=["']genre["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map((match) => stripTags(match[1]))
    .filter(Boolean);
  if (genres.length) return genres;

  try {
    return [titleFromSlug(new URL(rawUrl).pathname.split("/")[2] || "")].filter(Boolean);
  } catch {
    return [];
  }
}

function parseFilmixCardBlock(block = "") {
  const url = filmixCardUrl(block);
  if (!isAllowedFilmixUrl(url)) return null;

  const type = filmixTypeFromUrl(url);
  const image = block.match(/<img\b[\s\S]*?>/i)?.[0] || "";
  const alt = htmlAttr(image, "alt");
  const nameHeader = block.match(/<h2[^>]+class=["'][^"']*\bname\b[^"']*["'][\s\S]*?<\/h2>/i)?.[0] || "";
  const nameHeaderTag = nameHeader.match(/<h2\b[^>]*>/i)?.[0] || "";
  const itemLink = block.match(/<a\b[^>]*itemprop=["']url["'][\s\S]*?<\/a>/i)?.[0] || "";
  const filmName = stripTags(block.match(/<div[^>]+class=["'][^"']*\bfilm-name\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "");
  const title =
    htmlAttr(nameHeaderTag, "content") ||
    stripTags(nameHeader) ||
    stripTags(itemLink) ||
    htmlAttr(itemLink, "title").replace(/,\s*\d{4}.*$/, "") ||
    filmName ||
    htmlAttr(image, "title").replace(/,\s*\d{4}.*$/, "") ||
    alt.replace(/,\s*\d{4}.*/, "");
  if (!title) return null;

  const yearBlock = block.match(/<div[^>]+class=["'][^"']*\byear\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
  const description = stripTags(block.match(/<p[^>]+itemprop=["']description["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] || "");
  const timeTag = block.match(/<time\b[\s\S]*?>/i)?.[0] || "";
  const itemId = htmlAttr(block.match(/<article\b[\s\S]*?>/i)?.[0] || "", "data-id") || filmixIdFromUrl(url);

  return normalizedCatalogItem("filmix", {
    id: `filmix-${itemId || normalizeText(title).replace(/\s+/g, "-").slice(0, 48)}`,
    type,
    typeLabel: typeLabels[type],
    url,
    title,
    year: filmixYearFromText(stripTags(yearBlock) || alt || url),
    genres: filmixCardGenres(block, url),
    description,
    posterUrl: firstImageUrl(block, FILMIX_BASE_URL),
    lastmod: htmlAttr(timeTag, "datetime"),
    enriched: true,
  });
}

function parseFilmixCatalogCards(html) {
  const seen = new Set();
  const items = [];
  const blocks = [
    ...[...html.matchAll(/<article\b[\s\S]*?<\/article>/gi)].map((match) => match[0]),
    ...[...html.matchAll(/<li\b[^>]+class=["'][^"']*\bslider-item\b[^"']*["'][\s\S]*?<\/li>/gi)].map((match) => match[0]),
  ];

  for (const block of blocks) {
    const item = parseFilmixCardBlock(block);
    if (!item || seen.has(item.url)) continue;
    seen.add(item.url);
    items.push(item);
  }

  return items;
}

function filmixListUrl(type, page) {
  const pathName = type === "series" ? "seria" : "film";
  return page <= 1 ? `${FILMIX_BASE_URL}/${pathName}/` : `${FILMIX_BASE_URL}/${pathName}/pages/${page}/`;
}

function filmixPagePath(type) {
  return type === "series" ? "seria" : "film";
}

function normalizedFilmixPageLimits(pageLimits = {}, pageLimit = FILMIX_SCRAPE_PAGES) {
  const fallback = Math.max(1, Number(pageLimit) || FILMIX_SCRAPE_PAGES);
  return Object.fromEntries(
    FILMIX_CATALOG_TYPES.map((type) => [type, Math.max(1, Number(pageLimits[type]) || fallback)]),
  );
}

function maxFilmixPageLimit(pageLimits) {
  return Math.max(...Object.values(normalizedFilmixPageLimits(pageLimits)));
}

function parseFilmixLastPage(html = "", type = "film") {
  const pathName = filmixPagePath(type);
  const pages = [...html.matchAll(new RegExp(`/${pathName}/pages/(\\d+)/`, "g"))].map((match) => Number(match[1]));
  return Math.max(1, ...pages.filter(Number.isFinite));
}

async function fetchFilmixPageLimit(type) {
  const html = await fetchDecodedText(filmixListUrl(type, 1), FILMIX_BASE_URL, "windows-1251");
  return parseFilmixLastPage(html, type);
}

async function resolveFilmixPageLimits(config = {}) {
  if (!config.full) {
    return normalizedFilmixPageLimits(config.pageLimits, config.pageLimit || filmixCatalogIndex.pageLimit || FILMIX_SCRAPE_PAGES);
  }

  const entries = await Promise.all(
    FILMIX_CATALOG_TYPES.map(async (type) => [type, await fetchFilmixPageLimit(type)]),
  );
  return normalizedFilmixPageLimits(Object.fromEntries(entries));
}

function loadFilmixIndexFromDisk() {
  try {
    const payload = JSON.parse(fs.readFileSync(filmixCatalogStorePath, "utf8"));
    const items = Array.isArray(payload.items)
      ? payload.items
          .map((item) => normalizedCatalogItem("filmix", item))
          .filter((item) => item.url && isAllowedFilmixUrl(item.url))
      : [];
    filmixCatalogIndex = {
      fetchedAt: payload.fetchedAt || null,
      pageLimit: Number(payload.pageLimit) || FILMIX_SCRAPE_PAGES,
      pageLimits: normalizedFilmixPageLimits(payload.pageLimits, Number(payload.pageLimit) || FILMIX_SCRAPE_PAGES),
      items,
      error: "",
    };
  } catch {
    filmixCatalogIndex = {
      fetchedAt: null,
      pageLimit: FILMIX_SCRAPE_PAGES,
      pageLimits: normalizedFilmixPageLimits(),
      items: [],
      error: "",
    };
  }
}

function filmixCatalogMetaPayload() {
  return {
    source: "filmix",
    fetchedAt: filmixCatalogIndex.fetchedAt,
    pageLimit: filmixCatalogIndex.pageLimit,
    pageLimits: filmixCatalogIndex.pageLimits,
    itemCount: filmixCatalogIndex.items.length,
  };
}

function filmixCatalogItemRow(item, indexedAt = new Date().toISOString()) {
  const publicItem = publicCatalogItem(normalizedCatalogItem("filmix", item));
  const updatedAt = publicItem.lastmod || indexedAt;
  return [
    sha256(publicItem.url),
    publicItem.id || "",
    publicItem.url,
    publicItem.slug || "",
    publicItem.title || "",
    publicItem.originalTitle || "",
    publicItem.type || "",
    publicItem.typeLabel || "",
    publicItem.year || "",
    JSON.stringify(publicItem.genres || []),
    publicItem.country || "",
    publicItem.description || "",
    publicItem.posterUrl || "",
    publicItem.sourceLabel || "Filmix",
    JSON.stringify(publicItem),
    toMysqlDate(indexedAt),
    toMysqlDate(updatedAt),
  ];
}

async function persistFilmixIndexToMysql() {
  if (!mysqlPool) return;
  const indexedAt = filmixCatalogIndex.fetchedAt || new Date().toISOString();
  const connection = await mysqlPool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `
        INSERT INTO filmix_catalog_meta (meta_key, meta_json, updated_at)
        VALUES ('index', ?, ?)
        ON DUPLICATE KEY UPDATE
          meta_json = VALUES(meta_json),
          updated_at = VALUES(updated_at)
      `,
      [JSON.stringify(filmixCatalogMetaPayload()), toMysqlDate(new Date().toISOString())],
    );

    const columns = 17;
    const chunkSize = 400;
    for (let index = 0; index < filmixCatalogIndex.items.length; index += chunkSize) {
      const chunk = filmixCatalogIndex.items.slice(index, index + chunkSize);
      const values = chunk.flatMap((item) => filmixCatalogItemRow(item, indexedAt));
      const placeholders = chunk.map(() => `(${Array.from({ length: columns }, () => "?").join(", ")})`).join(", ");
      await connection.execute(
        `
          INSERT INTO filmix_catalog_items (
            url_hash, item_id, url, slug, title, original_title, type, type_label,
            year, genres_json, country, description, poster_url, source_label,
            item_json, indexed_at, updated_at
          )
          VALUES ${placeholders}
          ON DUPLICATE KEY UPDATE
            item_id = VALUES(item_id),
            url = VALUES(url),
            slug = VALUES(slug),
            title = VALUES(title),
            original_title = VALUES(original_title),
            type = VALUES(type),
            type_label = VALUES(type_label),
            year = VALUES(year),
            genres_json = VALUES(genres_json),
            country = VALUES(country),
            description = VALUES(description),
            poster_url = VALUES(poster_url),
            source_label = VALUES(source_label),
            item_json = VALUES(item_json),
            indexed_at = VALUES(indexed_at),
            updated_at = VALUES(updated_at)
        `,
        values,
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function loadFilmixIndexFromMysql() {
  const [metaRows] = await mysqlPool.execute("SELECT meta_json FROM filmix_catalog_meta WHERE meta_key = 'index' LIMIT 1");
  const meta = parseJson(metaRows[0]?.meta_json, {});
  const [itemRows] = await mysqlPool.query("SELECT item_json FROM filmix_catalog_items ORDER BY updated_at DESC, title ASC");
  const items = itemRows
    .map((row) => normalizedCatalogItem("filmix", parseJson(row.item_json, null)))
    .filter((item) => item.url && isAllowedFilmixUrl(item.url));

  filmixCatalogIndex = {
    fetchedAt: meta.fetchedAt || null,
    pageLimit: Number(meta.pageLimit) || FILMIX_SCRAPE_PAGES,
    pageLimits: normalizedFilmixPageLimits(meta.pageLimits, Number(meta.pageLimit) || FILMIX_SCRAPE_PAGES),
    items,
    error: "",
  };
}

async function importLegacyFilmixIndexToMysql() {
  if (!CATALOG_LEGACY_IMPORT_ENABLED) return;
  const [countRows] = await mysqlPool.query("SELECT COUNT(*) AS count FROM filmix_catalog_items");
  if (Number(countRows[0]?.count) > 0) return;
  loadFilmixIndexFromDisk();
  if (!filmixCatalogIndex.items.length) return;
  await persistFilmixIndexToMysql();
  console.log(`Imported ${filmixCatalogIndex.items.length} legacy Filmix catalog cards into MySQL`);
}

async function loadFilmixIndex() {
  if (dataStoreMode === "mysql") {
    await importLegacyFilmixIndexToMysql();
    await loadFilmixIndexFromMysql();
    return;
  }
  loadFilmixIndexFromDisk();
}

async function persistFilmixIndex() {
  if (dataStoreMode === "mysql") {
    await persistFilmixIndexToMysql();
  }
}

async function scrapeFilmixCatalogIndex(config = {}) {
  const options = typeof config === "number" ? { pageLimit: config } : config;
  const pageLimits = await resolveFilmixPageLimits(options);
  const targets = FILMIX_CATALOG_TYPES.flatMap((type) =>
    Array.from({ length: pageLimits[type] }, (_, index) => ({
      type,
      page: index + 1,
      url: filmixListUrl(type, index + 1),
    })),
  );
  const byUrl = new Map();
  let failedPages = 0;
  let donePages = 0;

  for (let index = 0; index < targets.length; index += FILMIX_SCRAPE_CONCURRENCY) {
    const batch = targets.slice(index, index + FILMIX_SCRAPE_CONCURRENCY);
    const pages = await Promise.all(
      batch.map(async (target) => {
        try {
          const html = await fetchDecodedText(target.url, FILMIX_BASE_URL, "windows-1251");
          return parseFilmixCatalogCards(html);
        } catch (error) {
          failedPages += 1;
          console.warn(`Filmix catalog page failed: ${target.url}: ${error.message}`);
          return [];
        }
      }),
    );

    for (const item of pages.flat()) {
      const current = byUrl.get(item.url);
      if (!current || (!current.lastmod && item.lastmod)) byUrl.set(item.url, item);
    }

    donePages += batch.length;
    if (options.logProgress && (donePages === targets.length || donePages % Math.max(FILMIX_SCRAPE_CONCURRENCY * 25, 1) === 0)) {
      console.log(`Filmix scrape: ${donePages}/${targets.length} pages, ${byUrl.size} cards, ${failedPages} failed`);
    }
  }

  const items = [...byUrl.values()].sort((a, b) => {
    const byDate = String(b.lastmod || "").localeCompare(String(a.lastmod || ""));
    return byDate || String(a.title).localeCompare(String(b.title), "ru");
  });
  if (!items.length) {
    const error = new Error("Filmix scraper returned no cards");
    filmixCatalogIndex.error = error.message;
    throw error;
  }

  filmixCatalogIndex = {
    fetchedAt: new Date().toISOString(),
    pageLimit: maxFilmixPageLimit(pageLimits),
    pageLimits,
    items,
    error: failedPages ? `${failedPages} Filmix pages failed` : "",
  };
  await persistFilmixIndex();
  return filmixCatalogIndex;
}

async function refreshFilmixCatalogIndex(config = {}) {
  if (filmixRefreshPromise) return filmixRefreshPromise;
  const pageLimit = config.pageLimit || filmixCatalogIndex.pageLimit || FILMIX_SCRAPE_PAGES;
  const pageLimits = config.pageLimits || filmixCatalogIndex.pageLimits || normalizedFilmixPageLimits({}, pageLimit);
  filmixRefreshPromise = scrapeFilmixCatalogIndex({ ...config, pageLimit, pageLimits }).finally(() => {
    filmixRefreshPromise = null;
  });
  return filmixRefreshPromise;
}

async function getFilmixCatalogIndex(config = {}) {
  if (!filmixCatalogIndex.items.length) await loadFilmixIndex();
  const fetchedAt = Date.parse(filmixCatalogIndex.fetchedAt || "");
  const isStale = !Number.isFinite(fetchedAt) || Date.now() - fetchedAt > FILMIX_INDEX_TTL_MS;

  if (config.refresh || !filmixCatalogIndex.items.length) {
    await refreshFilmixCatalogIndex({ force: true });
  } else if (isStale && !filmixRefreshPromise) {
    refreshFilmixCatalogIndex().catch((error) => {
      filmixCatalogIndex.error = error.message;
      console.warn(`Filmix catalog refresh failed: ${error.message}`);
    });
  }

  return filmixCatalogIndex;
}

function parseFilmixContentPage(html, rawUrl) {
  const type = filmixTypeFromUrl(rawUrl);
  const title =
    getMeta(html, "og:title") ||
    stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "") ||
    stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "")
      .replace(/\s+смотреть онлайн.*$/i, "")
      .trim();
  const description = getMeta(html, "description") || getMeta(html, "og:description");
  const genre = titleFromSlug(new URL(rawUrl).pathname.split("/")[2] || "");

  return {
    id: `filmix-${filmixIdFromUrl(rawUrl) || "source"}`,
    type,
    typeLabel: typeLabels[type],
    url: rawUrl,
    slug: "filmix",
    title,
    originalTitle: "",
    year: filmixYearFromText(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || rawUrl),
    genres: genre ? [genre] : [],
    country: "",
    description,
    posterUrl: getMeta(html, "og:image"),
    lastmod: "",
    enriched: true,
  };
}

function anilibriaImageUrl(image) {
  const value =
    image?.optimized?.src ||
    image?.optimized?.preview ||
    image?.src ||
    image?.preview ||
    image?.thumbnail ||
    "";
  return absoluteUrl(value, ANILIBRIA_BASE_URL);
}

function anilibriaReleaseIdFromUrl(rawUrl) {
  try {
    return new URL(rawUrl).pathname.match(/^\/anime\/releases\/([^/]+)\/?$/)?.[1] || "";
  } catch {
    return "";
  }
}

function anilibriaReleaseUrl(release) {
  const idOrAlias = release.alias || release.id || "release";
  return `${ANILIBRIA_BASE_URL}/anime/releases/${encodeURIComponent(idOrAlias)}`;
}

function anilibriaType(release) {
  const value = String(release.type?.value || "").toUpperCase();
  if (value === "MOVIE" || value === "SPECIAL") return "film";
  return "series";
}

function mapAnilibriaRelease(release) {
  const type = anilibriaType(release);
  const genres = Array.isArray(release.genres)
    ? release.genres.map((item) => item?.name || item?.description || item).filter(Boolean)
    : [];

  return normalizedCatalogItem("anilibria", {
    id: `anilibria-${release.id || release.alias || normalizeText(release.name?.main || "release")}`,
    type,
    typeLabel: type === "film" ? "Аниме-фильм" : "Аниме",
    url: anilibriaReleaseUrl(release),
    title: release.name?.main || release.name?.english || release.alias,
    originalTitle: release.name?.english || release.name?.alternative || "",
    year: release.year ? String(release.year) : "",
    genres: [
      ...genres,
      release.is_ongoing ? "онгоинг" : "",
      release.episodes_total ? `${release.episodes_total} серий` : "",
    ].filter(Boolean),
    country: "Япония",
    description: release.description || "",
    posterUrl: anilibriaImageUrl(release.poster),
    lastmod: release.fresh_at || release.updated_at || release.created_at || "",
    playbackKind: "hls",
    enriched: true,
  });
}

function anilibriaList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

async function fetchAnilibriaRelease(idOrAlias) {
  if (!idOrAlias) {
    const error = new Error("AniLiberty release id is missing");
    error.statusCode = 400;
    throw error;
  }
  return fetchRemoteJson(`${ANILIBRIA_API_BASE_URL}/anime/releases/${encodeURIComponent(idOrAlias)}`, ANILIBRIA_BASE_URL);
}

async function loadAnilibriaCatalog(query, type) {
  if (query) {
    const url = `${ANILIBRIA_API_BASE_URL}/app/search/releases?query=${encodeURIComponent(query)}&limit=${ANILIBRIA_CATALOG_LIMIT}`;
    const payload = await cachedCatalog(`anilibria:${url}`, () => fetchRemoteJson(url, ANILIBRIA_BASE_URL));
    let items = uniqueCatalogItems(anilibriaList(payload).map(mapAnilibriaRelease));
    if (type !== "all") items = items.filter((item) => item.type === type);
    return items;
  }

  const firstUrl = `${ANILIBRIA_API_BASE_URL}/anime/catalog/releases?limit=${ANILIBRIA_CATALOG_LIMIT}&page=1`;
  const first = await cachedCatalog(`anilibria:${firstUrl}`, () => fetchRemoteJson(firstUrl, ANILIBRIA_BASE_URL));
  const totalPages = Number(first?.meta?.pagination?.total_pages || 1);
  const pageCount = Math.min(Math.max(1, totalPages || 1), ANILIBRIA_SCRAPE_PAGES);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) => {
      const url = `${ANILIBRIA_API_BASE_URL}/anime/catalog/releases?limit=${ANILIBRIA_CATALOG_LIMIT}&page=${index + 2}`;
      return cachedCatalog(`anilibria:${url}`, () => fetchRemoteJson(url, ANILIBRIA_BASE_URL)).catch(() => ({ data: [] }));
    }),
  );
  let items = uniqueCatalogItems([first, ...rest].flatMap(anilibriaList).map(mapAnilibriaRelease));
  if (type !== "all") items = items.filter((item) => item.type === type);
  return items;
}

function anilibriaEpisodeOptions(episode) {
  return [
    ["1080p", episode.hls_1080],
    ["720p", episode.hls_720],
    ["480p", episode.hls_480],
  ]
    .filter(([, url]) => url && isAllowedVideoHostUrl(url))
    .map(([label, url]) => ({ label, url }));
}

function buildAnilibriaEpisodes(release) {
  const sourceEpisodes = Array.isArray(release.episodes) ? release.episodes : [];
  const episodes = [];

  for (const episode of sourceEpisodes) {
    const title = normalizeEpisodeTitle(
      [`Серия ${episode.ordinal || episodes.length + 1}`, episode.name].filter(Boolean).join(" · "),
    );
    const options = anilibriaEpisodeOptions(episode);
    const posterUrl = anilibriaImageUrl(episode.preview);
    for (const option of options) {
      episodes.push({
        id: `${episode.id || episode.ordinal || episodes.length + 1}-${option.label}`,
        title,
        group: "AniLiberty · Сезон 1",
        streamUrl: option.url,
        videoSrc: proxiedStreamUrl(option.url),
        sourceLabel: `AniLiberty · ${option.label}`,
        posterUrl,
      });
    }
  }

  return episodes;
}

function uakinoTypeFromUrl(rawUrl, fallback = "film") {
  try {
    const pathname = new URL(rawUrl).pathname;
    if (pathname.startsWith("/animeukr/")) return fallback || "series";
    if (pathname.startsWith("/seriesss/")) return "series";
    if (pathname.startsWith("/cartoon/")) return "cartoon";
    if (pathname.startsWith("/filmy/")) return "film";
    return "film";
  } catch {
    return fallback;
  }
}

function uakinoSlugFromUrl(rawUrl) {
  try {
    return new URL(rawUrl).pathname.split("/").pop()?.replace(/^\d+-/, "").replace(/\.html$/i, "") || "";
  } catch {
    return "";
  }
}

function parseUakinoDeckValue(block, label) {
  const pattern = new RegExp(
    `<div[^>]+class=["'][^"']*\\bfi-label\\b[^"']*["'][^>]*>\\s*${label}:?\\s*<\\/div>\\s*<div[^>]+class=["'][^"']*\\bdeck-value\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/div>`,
    "i",
  );
  return stripTags(block.match(pattern)?.[1] || "");
}

function parseUakinoCatalogCards(html, fallbackType = "film") {
  const seen = new Set();
  const items = [];
  const blocks = html.split(/<div\b[^>]+class=["'][^"']*\bmovie-item\b[^"']*\bshort-item\b[^"']*["'][^>]*>/i).slice(1);

  for (const block of blocks) {
    const titleLink = block.match(/<a\b[^>]+class=["'][^"']*\bmovie-title\b[^"']*["'][\s\S]*?<\/a>/i)?.[0] || "";
    const url = absoluteUrl(htmlAttr(titleLink, "href") || block.match(/href=["']([^"']+\.html)["']/i)?.[1] || "", UAKINO_BASE_URL);
    if (!isAllowedUakinoUrl(url) || seen.has(url)) continue;
    seen.add(url);

    const image = block.match(/<img\b[\s\S]*?>/i)?.[0] || "";
    const title =
      stripTags(titleLink) ||
      stripTags(block.match(/<div[^>]+class=["'][^"']*\bdeck-title\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
      htmlAttr(image, "alt").replace(/\s+постер$/i, "") ||
      titleFromSlug(uakinoSlugFromUrl(url));
    const type = uakinoTypeFromUrl(url, fallbackType);
    const genreText = parseUakinoDeckValue(block, "Жанр");
    const year = parseUakinoDeckValue(block, "Рік виходу").match(/\b(19\d{2}|20\d{2})\b/)?.[1] || "";
    const quality = stripTags(block.match(/<div[^>]+class=["'][^"']*\bfull-quality\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "");
    const description = stripTags(
      block.match(/<span[^>]+class=["'][^"']*\bdesc-about-text\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "",
    );

    items.push(
      normalizedCatalogItem("uakino", {
        id: `uakino-${url.match(/\/(\d+)-/)?.[1] || items.length}`,
        type,
        typeLabel: typeLabels[type] || "Контент",
        url,
        slug: uakinoSlugFromUrl(url),
        title,
        year,
        genres: [...genreText.split(/[,;]/).map((item) => item.trim()).filter(Boolean), quality].filter(Boolean),
        description,
        posterUrl: firstImageUrl(block, UAKINO_BASE_URL),
        playbackKind: "embed",
        enriched: true,
      }),
    );
  }

  return items;
}

function parseUakinoContentPage(html, rawUrl) {
  const type = uakinoTypeFromUrl(rawUrl);
  const title =
    getMeta(html, "og:title")
      .replace(/\s+дивитися онлайн.*$/i, "")
      .replace(/\s+смотреть онлайн.*$/i, "")
      .trim() ||
    stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "") ||
    titleFromSlug(uakinoSlugFromUrl(rawUrl));
  const description =
    getMeta(html, "og:description") ||
    getMeta(html, "description") ||
    stripTags(html.match(/<div[^>]+itemprop=["']description["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "");
  const text = stripTags(html);
  const year =
    text.match(/(?:Рік виходу|Рік випуску|Год выпуска):?\s*(19\d{2}|20\d{2})/i)?.[1] ||
    text.match(/\b(19\d{2}|20\d{2})\b/)?.[1] ||
    "";
  const genreMatch = text.match(/Жанр:?\s*([^|]{0,120})(?:Рік|Країна|Актори|Режисер|$)/i)?.[1] || "";

  return {
    id: `uakino-${rawUrl.match(/\/(\d+)-/)?.[1] || "source"}`,
    type,
    typeLabel: typeLabels[type] || "Контент",
    url: rawUrl,
    slug: uakinoSlugFromUrl(rawUrl),
    title,
    year,
    genres: genreMatch
      .split(/[,;]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 8),
    description,
    posterUrl: getMeta(html, "og:image") || firstImageUrl(html, UAKINO_BASE_URL),
    playbackKind: "embed",
    enriched: true,
  };
}

function uakinoListUrl(sectionPath, page) {
  return page <= 1 ? `${UAKINO_BASE_URL}${sectionPath}` : `${UAKINO_BASE_URL}${sectionPath}page/${page}/`;
}

const uakinoCatalogSections = [
  { path: "/filmy/", type: "film" },
  { path: "/filmy/genre_thriller/", type: "film" },
  { path: "/filmy/genre_detective/", type: "film" },
  { path: "/filmy/genre_drama/", type: "film" },
  { path: "/filmy/genre_crime/", type: "film" },
  { path: "/filmy/genre_historic/", type: "film" },
  { path: "/filmy/genre_comedy/", type: "film" },
  { path: "/filmy/militaries/", type: "film" },
  { path: "/filmy/biography/", type: "film" },
  { path: "/filmy/genre_melodrama/", type: "film" },
  { path: "/filmy/family/", type: "film" },
  { path: "/filmy/western/", type: "film" },
  { path: "/filmy/genre_fantastic/", type: "film" },
  { path: "/filmy/documentaries/", type: "film" },
  { path: "/filmy/genre-action/", type: "film" },
  { path: "/filmy/genre_science_fictions/", type: "film" },
  { path: "/filmy/genre_horror/", type: "film" },
  { path: "/filmy/genre_adventure/", type: "film" },
  { path: "/filmy/genre_sport/", type: "film" },
  { path: "/filmy/romantic/", type: "film" },
  { path: "/seriesss/", type: "series" },
  { path: "/seriesss/turecki-serialy/", type: "series" },
  { path: "/seriesss/doramy/", type: "series" },
  { path: "/seriesss/horror_series/", type: "series" },
  { path: "/seriesss/drama_series/", type: "series" },
  { path: "/seriesss/comedy_series/", type: "series" },
  { path: "/seriesss/thriller_series/", type: "series" },
  { path: "/seriesss/historical_series/", type: "series" },
  { path: "/seriesss/love_story_series/", type: "series" },
  { path: "/seriesss/criminal_series/", type: "series" },
  { path: "/seriesss/adventure_series/", type: "series" },
  { path: "/seriesss/fantastic_series/", type: "series" },
  { path: "/seriesss/detective_series/", type: "series" },
  { path: "/seriesss/dokymentalni/", type: "series" },
  { path: "/cartoon/", type: "cartoon" },
  { path: "/cartoon/features/", type: "cartoon" },
  { path: "/cartoon/short_cartoons/", type: "cartoon" },
  { path: "/cartoon/cartoonseries/", type: "cartoon" },
  { path: "/animeukr/", type: "series" },
  { path: "/animeukr/anime-solo/", type: "film" },
  { path: "/animeukr/anime-series/", type: "series" },
  { path: "/animeukr/anime-ova/", type: "series" },
  { path: "/animeukr/anime-special/", type: "series" },
];

async function loadUakinoCatalog(query, type) {
  if (query) {
    const url = `${UAKINO_BASE_URL}/index.php?do=search&subaction=search&story=${encodeURIComponent(query)}`;
    const html = await cachedCatalog(`uakino-search:${url}`, () => fetchRemoteText(url, UAKINO_BASE_URL));
    let items = parseUakinoCatalogCards(html, type === "all" ? "film" : type);
    if (type !== "all") items = items.filter((item) => item.type === type);
    return items;
  }

  const sections = uakinoCatalogSections.filter((section) => type === "all" || section.type === type);
  const pages = sections.flatMap((section) =>
    Array.from({ length: UAKINO_SCRAPE_PAGES }, (_, index) => ({
      ...section,
      page: index + 1,
      url: uakinoListUrl(section.path, index + 1),
    })),
  );
  const htmlPages = await fetchCatalogPages(pages, "uakino", UAKINO_BASE_URL);
  if (!htmlPages.some((page) => page.html.trim())) {
    throw new Error("UAKino catalog pages are unavailable or blocked");
  }
  return uniqueCatalogItems(htmlPages.flatMap((page) => parseUakinoCatalogCards(page.html, page.type)));
}

function parseUakinoPlaylistConfig(html) {
  const holder = html.match(/<div\b[^>]+class=["'][^"']*\bplaylists-ajax\b[^"']*["'][^>]*>/i)?.[0] || "";
  if (!holder) return null;
  return {
    newsId: htmlAttr(holder, "data-news_id"),
    xfield: htmlAttr(holder, "data-xfname") || "playlist",
    time:
      html.match(/\bdle_edittime\s*=\s*["']([^"']+)["']/i)?.[1] ||
      html.match(/\bdata-time=["']([^"']+)["']/i)?.[1] ||
      "",
  };
}

async function fetchUakinoPlaylist(config, referer) {
  if (!config?.newsId) return null;
  const params = new URLSearchParams({
    news_id: config.newsId,
    xfield: config.xfield || "playlist",
  });
  if (config.time) params.set("time", config.time);
  const response = await fetch(`${UAKINO_BASE_URL}/engine/ajax/playlists.php?${params}`, {
    headers: {
      "user-agent": BROWSER_AGENT,
      accept: "application/json,text/javascript,*/*;q=0.01",
      "x-requested-with": "XMLHttpRequest",
      referer,
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return null;
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { response: text };
  }
}

function parseUakinoPlaylistEpisodes(payload) {
  const html = decodeHtml(payload?.response || payload?.html || "");
  const episodes = [];
  for (const match of html.matchAll(/<li\b[^>]+\bdata-file=["']([^"']+)["'][\s\S]*?<\/li>/gi)) {
    const block = match[0];
    const iframeUrl = absoluteUrl(match[1], UAKINO_BASE_URL);
    if (!isAllowedVideoHostUrl(iframeUrl)) continue;
    const title = normalizeEpisodeTitle(stripTags(block) || `Серия ${episodes.length + 1}`);
    const id = htmlAttr(block, "data-id") || `${episodes.length + 1}`;
    episodes.push({
      id: `uakino-${id}`,
      title: title || `Серия ${episodes.length + 1}`,
      group: "UAKino · Сезон 1",
      streamUrl: iframeUrl,
      videoSrc: iframeUrl,
      sourceLabel: "UAKino · iframe",
      posterUrl: "",
    });
  }
  return episodes;
}

async function resolveUakinoIframeSource(embedUrl, rawUrl, sourceName = "UAKino", playerHtml = "") {
  try {
    const html = playerHtml || (await fetchRemoteText(embedUrl, rawUrl));
    const fileValue = extractPlayerFileValue(html);
    const streamUrl = /\.m3u8(?:$|\?)/i.test(fileValue) ? fileValue : extractFirstHlsUrl(html);
    if (streamUrl && isAllowedVideoHostUrl(streamUrl)) {
      return {
        embedUrl,
        streamUrl,
        proxiedUrl: proxiedStreamUrl(streamUrl),
        sourceLabel: `${sourceName} · HLS`,
        sourceKind: "video",
      };
    }
  } catch {
    // If the player shell is not readable, fall back to embedding the iframe.
  }

  return {
    embedUrl,
    streamUrl: embedUrl,
    proxiedUrl: embedUrl,
    sourceLabel: `${sourceName} · iframe`,
    sourceKind: "embed",
  };
}

function cleanDleTitle(value = "") {
  return safeText(value, 220)
    .replace(/\s+онлайн(?:\s+в\s+HD)?(?:\s+якості)?\s*$/i, "")
    .replace(/\s+дивитися(?:\s+онлайн)?[\s\S]*$/i, "")
    .replace(/\s+смотреть(?:\s+онлайн)?[\s\S]*$/i, "")
    .replace(/\s+\(\d{4}\)\s*$/i, (match) => match.trim())
    .trim();
}

function kinoukrTypeFromSection(section = "", fallback = "film") {
  if (section.includes("/series/")) return "series";
  if (section.includes("/cartoonss/") || section.includes("/cartoon-seriess/")) return "cartoon";
  return fallback;
}

function parseKinoukrCatalogCards(html, fallbackType = "film") {
  const items = [];
  const seen = new Set();
  for (const match of html.matchAll(/<div\b[^>]+class=["'][^"']*\bshort\b[^"']*["'][\s\S]*?(?=<div\b[^>]+class=["'][^"']*\bshort\b|<\/div><\/div>|$)/gi)) {
    const block = match[0];
    const titleLink = block.match(/<a\b[^>]+class=["'][^"']*\bshort-title\b[^"']*["'][\s\S]*?<\/a>/i)?.[0] || "";
    const url = absoluteUrl(htmlAttr(titleLink, "href") || block.match(/href=["']([^"']+\.html)["']/i)?.[1] || "", KINOUKR_BASE_URL);
    if (!isAllowedKinoukrUrl(url) || seen.has(url)) continue;
    seen.add(url);

    const image = block.match(/<img\b[\s\S]*?>/i)?.[0] || "";
    const title = cleanDleTitle(stripTags(titleLink) || htmlAttr(image, "alt") || titleFromSlug(url.split("/").pop() || ""));
    const rating = stripTags(block.match(/<div[^>]+class=["'][^"']*\bm-imdb\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "");

    items.push(
      normalizedCatalogItem("kinoukr", {
        id: `kinoukr-${url.match(/\/(\d+)-/)?.[1] || items.length}`,
        type: fallbackType,
        typeLabel: typeLabels[fallbackType] || "Контент",
        url,
        title,
        genres: rating ? [`IMDb ${rating}`] : [],
        posterUrl: firstImageUrl(block, KINOUKR_BASE_URL),
        playbackKind: "hls",
        enriched: true,
      }),
    );
  }
  return items;
}

function parseKinoukrContentPage(html, rawUrl) {
  const type = kinoukrTypeFromSection(rawUrl);
  const title = cleanDleTitle(
    getMeta(html, "og:title") ||
      stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "") ||
      titleFromSlug(rawUrl.split("/").pop() || ""),
  );
  const description =
    stripTags(html.match(/<div[^>]+itemprop=["']description["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
    getMeta(html, "og:description") ||
    getMeta(html, "description");
  const text = stripTags(html);
  const year = text.match(/\b(19\d{2}|20\d{2})\b/)?.[1] || "";
  const genreLine = text.match(/Жанр:?\s*([^|]{0,120})(?:В ролях|Режисер|В списках|$)/i)?.[1] || "";

  return {
    id: `kinoukr-${rawUrl.match(/\/(\d+)-/)?.[1] || "source"}`,
    type,
    typeLabel: typeLabels[type] || "Контент",
    url: rawUrl,
    slug: rawUrl.split("/").pop()?.replace(/^\d+-/, "").replace(/\.html$/i, "") || "",
    title,
    year,
    genres: genreLine
      .split(/[,;]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 8),
    description,
    posterUrl: getMeta(html, "og:image") || firstImageUrl(html, KINOUKR_BASE_URL),
    playbackKind: "hls",
    enriched: true,
  };
}

function kinoukrListUrl(sectionPath, page) {
  return page <= 1 ? `${KINOUKR_BASE_URL}${sectionPath}` : `${KINOUKR_BASE_URL}${sectionPath}page/${page}/`;
}

const kinoukrCatalogSections = [
  { path: "/filmss/", type: "film" },
  { path: "/filmss/biography/", type: "film" },
  { path: "/filmss/action/", type: "film" },
  { path: "/filmss/western/", type: "film" },
  { path: "/filmss/military/", type: "film" },
  { path: "/filmss/detective/", type: "film" },
  { path: "/filmss/documentary/", type: "film" },
  { path: "/filmss/drama/", type: "film" },
  { path: "/filmss/history/", type: "film" },
  { path: "/filmss/comedy/", type: "film" },
  { path: "/filmss/crime/", type: "film" },
  { path: "/filmss/melodrama/", type: "film" },
  { path: "/filmss/mystic/", type: "film" },
  { path: "/filmss/adventure/", type: "film" },
  { path: "/filmss/family/", type: "film" },
  { path: "/filmss/sport/", type: "film" },
  { path: "/filmss/thriller/", type: "film" },
  { path: "/filmss/horror/", type: "film" },
  { path: "/filmss/fantastic/", type: "film" },
  { path: "/filmss/fantasy/", type: "film" },
  { path: "/series/", type: "series" },
  { path: "/series/s-biography/", type: "series" },
  { path: "/series/s-action/", type: "series" },
  { path: "/series/s-detective/", type: "series" },
  { path: "/series/s-documentary/", type: "series" },
  { path: "/series/s-drama/", type: "series" },
  { path: "/series/s-history/", type: "series" },
  { path: "/series/s-comedy/", type: "series" },
  { path: "/series/s-crime/", type: "series" },
  { path: "/series/s-melodrama/", type: "series" },
  { path: "/series/s-mystic/", type: "series" },
  { path: "/series/s-adventure/", type: "series" },
  { path: "/series/s-thriller/", type: "series" },
  { path: "/series/s-horror/", type: "series" },
  { path: "/series/s-fantastic/", type: "series" },
  { path: "/series/s-fantasy/", type: "series" },
  { path: "/series/dorama/", type: "series" },
  { path: "/series/mini-series/", type: "series" },
  { path: "/cartoonss/", type: "cartoon" },
  { path: "/cartoon-seriess/", type: "cartoon" },
];

async function loadKinoukrCatalog(query, type) {
  if (query) {
    const url = `${KINOUKR_BASE_URL}/index.php?do=search&subaction=search&story=${encodeURIComponent(query)}`;
    try {
      const html = await cachedCatalog(`kinoukr-search:${url}`, () => fetchRemoteText(url, KINOUKR_BASE_URL));
      let items = parseKinoukrCatalogCards(html, type === "all" ? "film" : type);
      if (type !== "all") items = items.filter((item) => item.type === type);
      return items;
    } catch {
      return filterCatalogItemsByQuery(await loadKinoukrCatalog("", type), query);
    }
  }

  const sections = kinoukrCatalogSections.filter((section) => type === "all" || section.type === type);
  const pages = sections.flatMap((section) =>
    Array.from({ length: KINOUKR_SCRAPE_PAGES }, (_, index) => ({
      ...section,
      page: index + 1,
      url: kinoukrListUrl(section.path, index + 1),
    })),
  );
  const htmlPages = await fetchCatalogPages(pages, "kinoukr", KINOUKR_BASE_URL);
  return uniqueCatalogItems(htmlPages.flatMap((page) => parseKinoukrCatalogCards(page.html, page.type)));
}

function parseEneyidaCatalogCards(html, fallbackType = "film") {
  const items = [];
  const seen = new Set();
  for (const match of html.matchAll(/<a\b[^>]+href=["'](https:\/\/eneyida\.tv\/\d+-[^"']+\.html|\/\d+-[^"']+\.html)["'][\s\S]*?<\/a>/gi)) {
    const block = match[0];
    if (!/<img\b/i.test(block)) continue;
    const url = absoluteUrl(match[1], ENEYIDA_BASE_URL);
    if (!isAllowedEneyidaUrl(url) || seen.has(url)) continue;
    seen.add(url);

    const image = block.match(/<img\b[\s\S]*?>/i)?.[0] || "";
    const title = cleanDleTitle(
      stripTags(block.match(/<div[^>]+class=["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
        htmlAttr(image, "alt").replace(/^Постер до\s+/i, "") ||
        htmlAttr(block, "title"),
    );

    items.push(
      normalizedCatalogItem("eneyida", {
        id: `eneyida-${url.match(/\/(\d+)-/)?.[1] || items.length}`,
        type: fallbackType,
        typeLabel: typeLabels[fallbackType] || "Контент",
        url,
        title,
        posterUrl: firstImageUrl(block, ENEYIDA_BASE_URL),
        playbackKind: "metadata",
        enriched: true,
      }),
    );
  }
  return items;
}

function parseEneyidaContentPage(html, rawUrl) {
  const title = cleanDleTitle(
    getMeta(html, "og:title") ||
      stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "") ||
      titleFromSlug(rawUrl.split("/").pop() || ""),
  );
  const description =
    stripTags(html.match(/<div[^>]+itemprop=["']description["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
    getMeta(html, "og:description") ||
    getMeta(html, "description");
  const text = stripTags(html);
  const year = text.match(/\b(19\d{2}|20\d{2})\b/)?.[1] || "";
  const genreLine = text.match(/Жанр:?\s*([^|]{0,120})(?:Рік|Країна|Актори|$)/i)?.[1] || "";

  return {
    id: `eneyida-${rawUrl.match(/\/(\d+)-/)?.[1] || "source"}`,
    type: "film",
    typeLabel: "Контент",
    url: rawUrl,
    slug: rawUrl.split("/").pop()?.replace(/^\d+-/, "").replace(/\.html$/i, "") || "",
    title,
    year,
    genres: genreLine
      .split(/[,;]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 8),
    description,
    posterUrl: getMeta(html, "og:image") || firstImageUrl(html, ENEYIDA_BASE_URL),
    playbackKind: "metadata",
    enriched: true,
  };
}

function eneyidaListUrl(page) {
  return page <= 1 ? `${ENEYIDA_BASE_URL}/` : `${ENEYIDA_BASE_URL}/page/${page}/`;
}

async function loadEneyidaCatalog() {
  const pages = Array.from({ length: ENEYIDA_SCRAPE_PAGES }, (_, index) => ({
    page: index + 1,
    url: eneyidaListUrl(index + 1),
  }));
  const htmlPages = await Promise.all(
    pages.map((page) => cachedCatalog(`eneyida:${page.url}`, () => fetchRemoteText(page.url, ENEYIDA_BASE_URL)).catch(() => "")),
  );
  const byUrl = new Map();
  for (const html of htmlPages) {
    for (const item of parseEneyidaCatalogCards(html)) {
      if (!byUrl.has(item.url)) byUrl.set(item.url, item);
    }
  }
  return [...byUrl.values()];
}

function typeFromUaserialsSection(sectionTitle = "", fallback = "series") {
  const normalized = normalizeText(sectionTitle);
  if (normalized.includes("мультфильм") || normalized.includes("мультфільм")) return "cartoon";
  if (normalized.includes("фильм") || normalized.includes("фільм")) return "film";
  return fallback;
}

function parseUaserialsSearchCards(html) {
  const items = [];
  for (const match of html.matchAll(/<a\b[^>]*class=["'][^"']*\buas-card\b[^"']*["'][\s\S]*?<\/a>/gi)) {
    const block = match[0];
    const href = htmlAttr(block, "href");
    const url = absoluteUrl(href, UASERIALS_BASE_URL);
    if (!isAllowedUaserialsUrl(url)) continue;

    const title = stripTags(block.match(/<span[^>]+class=["'][^"']*uas-card__title[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "");
    const originalTitle = stripTags(
      block.match(/<span[^>]+class=["'][^"']*uas-card__orig[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "",
    );
    const year = stripTags(
      block.match(/<span[^>]+class=["'][^"']*uas-card__year[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "",
    );

    items.push(
      normalizedCatalogItem("uaserials", {
        id: `uaserials-${htmlAttr(block, "data-uas-id") || url.match(/\/(\d+)-/)?.[1] || items.length}`,
        type: "film",
        typeLabel: "Контент",
        url,
        title,
        originalTitle,
        year,
        posterUrl: firstImageUrl(block, UASERIALS_BASE_URL),
        enriched: true,
      }),
    );
  }
  return uniqueCatalogItems([...items, ...parseUaserialsListingCards(html, "film")]);
}

function parseUaserialsListingCards(html, fallbackType = "series") {
  const items = [];
  const blocks = [
    ...html.matchAll(
      /<div\b[^>]+class=["'][^"']*\bshort-item\b[^"']*["'][\s\S]*?(?=<div\b[^>]+class=["'][^"']*\bshort-item\b|<\/main>|<\/section>|$)/gi,
    ),
  ].map((match) => match[0]);

  for (const block of blocks) {
    const shortLink = block.match(/<a\b[^>]+class=["'][^"']*\bshort-img\b[^"']*["'][^>]+href=["']([^"']+)["']/i)?.[1] || "";
    const url = absoluteUrl(shortLink || block.match(/href=["']([^"']+\.html)["']/i)?.[1] || "", UASERIALS_BASE_URL);
    if (!isAllowedUaserialsUrl(url)) continue;

    const image = block.match(/<img\b[\s\S]*?>/i)?.[0] || "";
    const title =
      stripTags(block.match(/<div[^>]+class=["'][^"']*\bth-title\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
      stripTags(block.match(/<div[^>]+class=["'][^"']*\bshort-title\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
      htmlAttr(image, "alt") ||
      titleFromSlug(url.split("/").pop() || "");
    const originalTitle = stripTags(
      block.match(/<div[^>]+class=["'][^"']*\bth-title-oname\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "",
    );
    const labels = [...block.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/gi)].map((item) => stripTags(item[1])).filter(Boolean);

    items.push(
      normalizedCatalogItem("uaserials", {
        id: `uaserials-${url.match(/\/(\d+)-/)?.[1] || items.length}`,
        type: fallbackType,
        typeLabel: typeLabels[fallbackType] || "Контент",
        url,
        title,
        originalTitle,
        genres: labels.slice(0, 4),
        posterUrl: firstImageUrl(block, UASERIALS_BASE_URL),
        playbackKind: "embed",
        enriched: true,
      }),
    );
  }

  return items;
}

function parseUaserialsSectionCards(html, fallbackType = "series") {
  const items = [];
  const sections = [...html.matchAll(/<div class=["']sect["'][\s\S]*?(?=<div class=["']sect["']|<\/main>|$)/gi)];

  for (const sectionMatch of sections) {
    const section = sectionMatch[0];
    const sectionTitle = stripTags(
      section.match(/<a\b[^>]*class=["'][^"']*section-title[^"']*["'][^>]*>([\s\S]*?)<\/a>/i)?.[1] || "",
    );
    const type = typeFromUaserialsSection(sectionTitle);
    const typeLabel = typeLabels[type] || sectionTitle || "Контент";
    const cardPattern =
      /<a\b[^>]*class=["'][^"']*\bshort-img\b[^"']*["'][^>]*href=["']([^"']+)["'][\s\S]*?<\/a>\s*<div[^>]+class=["'][^"']*\bth-title\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<div[^>]+class=["'][^"']*\bth-title-oname\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;

    for (const cardMatch of section.matchAll(cardPattern)) {
      const block = cardMatch[0];
      const url = absoluteUrl(cardMatch[1], UASERIALS_BASE_URL);
      if (!isAllowedUaserialsUrl(url)) continue;
      const title = stripTags(cardMatch[2]) || htmlAttr(block, "alt");
      const originalTitle = stripTags(cardMatch[3]);
      const labels = [...block.matchAll(/<span>([\s\S]*?)<\/span>/gi)].map((item) => stripTags(item[1])).filter(Boolean);

      items.push(
        normalizedCatalogItem("uaserials", {
          id: `uaserials-${url.match(/\/(\d+)-/)?.[1] || items.length}`,
          type,
          typeLabel,
          url,
          title,
          originalTitle,
          genres: labels.slice(0, 2),
          posterUrl: firstImageUrl(block, UASERIALS_BASE_URL),
          enriched: true,
        }),
      );
    }
  }

  return uniqueCatalogItems([...items, ...parseUaserialsListingCards(html, fallbackType)]);
}

function parseYummyCatalogCards(html) {
  const items = [];
  for (const match of html.matchAll(/<a\b[^>]*class=["'][^"']*\bmovie-item__link\b[^"']*["'][\s\S]*?<\/a>/gi)) {
    const block = match[0];
    const url = absoluteUrl(htmlAttr(block, "href"), YUMMY_BASE_URL);
    if (!isAllowedYummyAnimeUrl(url)) continue;
    const title =
      stripTags(block.match(/<div[^>]+class=["'][^"']*\bmovie-item__title\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
      htmlAttr(block, "title");
    const label = stripTags(
      block.match(/<div[^>]+class=["'][^"']*\bmovie-item__label\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "",
    );
    const rating = stripTags(
      block.match(/<div[^>]+class=["'][^"']*\bmovie-item__rating\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "",
    ).replace(/^\D+/, "");
    const isMovie = /фильм/i.test(title) || /вышел/i.test(label);

    items.push(
      normalizedCatalogItem("yummyanime", {
        id: `yummy-${url.match(/\/(\d+)-/)?.[1] || items.length}`,
        type: isMovie ? "film" : "series",
        typeLabel: isMovie ? "Аниме-фильм" : "Аниме",
        url,
        title,
        genres: [label, rating ? `рейтинг ${rating}` : ""].filter(Boolean),
        posterUrl: firstImageUrl(block, YUMMY_BASE_URL),
        enriched: true,
      }),
    );
  }
  return items;
}

function amanogawaTitleUrl(title) {
  const slug = encodeURIComponent(title.en_jp_name || title.name || `title-${title.id}`).replace(/%20/g, "-");
  return `${AMANOGAWA_BASE_URL}/anime/${title.id}/${slug}`;
}

function amanogawaPosterUrl(pathValue = "") {
  return absoluteUrl(pathValue, AMANOGAWA_BASE_URL);
}

function mapAmanogawaTitle(title) {
  const isMovie = Boolean(title.is_movie);
  return normalizedCatalogItem("amanogawa", {
    id: `amanogawa-${title.id}`,
    type: isMovie ? "film" : "series",
    typeLabel: isMovie ? "Аниме-фильм" : "Аниме",
    url: amanogawaTitleUrl(title),
    title: title.name,
    originalTitle: title.en_jp_name,
    year: title.year ? String(title.year) : "",
    genres: [title.season ? `сезон ${title.season}` : "", title.episode_count ? `${title.episode_count} серий` : ""].filter(Boolean),
    posterUrl: amanogawaPosterUrl(title.poster_mini || title.poster_thumb),
    description: title.schedule || "",
    playbackKind: "metadata",
    enriched: true,
  });
}

function uaserialsListUrl(sectionPath, page) {
  return page <= 1 ? `${UASERIALS_BASE_URL}${sectionPath}` : `${UASERIALS_BASE_URL}${sectionPath}page/${page}/`;
}

const uaserialsCatalogSections = [
  { path: "/", type: "series" },
  { path: "/films/", type: "film" },
  { path: "/anime/", type: "series" },
  { path: "/cartoons/", type: "cartoon" },
  { path: "/fcartoon/", type: "cartoon" },
];

async function loadUaserialsCatalog(query, type) {
  if (query) {
    const cat = type === "film" ? "?cat=film" : type === "series" ? "?cat=serial" : type === "cartoon" ? "?cat=cartoon" : "";
    const url = `${UASERIALS_BASE_URL}/search/${encodeURIComponent(query)}/${cat}`;
    const html = await cachedCatalog(`uaserials:${url}`, () => fetchRemoteText(url, UASERIALS_BASE_URL));
    const items = parseUaserialsSearchCards(html);
    if (type !== "all") {
      return items.map((item) => ({
        ...item,
        type,
        typeLabel: typeLabels[type] || item.typeLabel,
      }));
    }
    return items;
  }

  const sections = uaserialsCatalogSections.filter((section) => type === "all" || section.type === type);
  const pages = sections.flatMap((section) =>
    Array.from({ length: UASERIALS_SCRAPE_PAGES }, (_, index) => ({
      ...section,
      page: index + 1,
      url: uaserialsListUrl(section.path, index + 1),
    })),
  );
  const htmlPages = await fetchCatalogPages(pages, "uaserials", UASERIALS_BASE_URL);
  const items = uniqueCatalogItems(htmlPages.flatMap((page) => parseUaserialsSectionCards(page.html, page.type)));
  return items;
}

async function loadUafixSearchCatalog(query) {
  if (!query) return [];

  const firstUrl = uafixSearchUrl(query);
  const firstHtml = await cachedCatalog(`uafix-search:${firstUrl}`, () => fetchRemoteText(firstUrl, BASE_URL));
  const total = parseUafixSearchTotal(firstHtml);
  const pages = Math.min(Math.max(1, Math.ceil(total / 12)), 3);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, index) => {
      const url = uafixSearchUrl(query, index + 2);
      return cachedCatalog(`uafix-search:${url}`, () => fetchRemoteText(url, BASE_URL)).catch(() => "");
    }),
  );

  return [firstHtml, ...rest].flatMap((html) => parseUafixSearchCards(html));
}

async function loadFilmixCatalog(type, config = {}) {
  const index = await getFilmixCatalogIndex(config);
  if (type !== "all") return index.items.filter((item) => item.type === type);
  return index.items;
}

async function loadYummyCatalog(query) {
  const url = query
    ? `${YUMMY_BASE_URL}/index.php?do=search&subaction=search&story=${encodeURIComponent(query)}`
    : `${YUMMY_BASE_URL}/index-3`;
  const html = await cachedCatalog(`yummy:${url}`, () => fetchRemoteText(url, YUMMY_BASE_URL));
  return parseYummyCatalogCards(html);
}

async function loadAmanogawaCatalog() {
  return cachedCatalog("amanogawa:titles", async () => {
    const first = await fetchRemoteJson(`${AMANOGAWA_BASE_URL}/api/titles?page=1`, AMANOGAWA_BASE_URL);
    const pages = Math.min(Number(first.pages) || 1, 30);
    const rest = await Promise.all(
      Array.from({ length: Math.max(0, pages - 1) }, (_, index) =>
        fetchRemoteJson(`${AMANOGAWA_BASE_URL}/api/titles?page=${index + 2}`, AMANOGAWA_BASE_URL).catch(() => ({ data: [] })),
      ),
    );
    return [first, ...rest].flatMap((page) => page.data || []).map(mapAmanogawaTitle);
  });
}

async function filterCatalog(searchParams) {
  if (dataStoreMode === "mysql") return filterCatalogFromMysql(searchParams);

  const sourceId = catalogSourceFromParams(searchParams);
  const source = sourceMeta(sourceId);
  const query = safeText(searchParams.get("q"), 120);
  const type = searchParams.get("type") || "all";
  const refresh = searchParams.get("refresh") === "1";
  let items = [];

  if (sourceId === "uafix") {
    items = catalog;
    if (query) {
      try {
        const liveItems = await loadUafixSearchCatalog(query);
        items = [...liveItems, ...items].filter((item, index, list) => list.findIndex((candidate) => candidate.url === item.url) === index);
      } catch {
        items = catalog;
      }
    }
  } else if (sourceId === "filmix") {
    items = await loadFilmixCatalog(type, { refresh });
  } else if (sourceId === "anilibria") {
    items = await loadAnilibriaCatalog(query, type);
  } else if (sourceId === "uakino") {
    items = await loadUakinoCatalog(query, type);
  } else if (sourceId === "kinoukr") {
    items = await loadKinoukrCatalog(query, type);
  } else if (sourceId === "eneyida") {
    items = await loadEneyidaCatalog();
  } else if (sourceId === "yummyanime") {
    items = await loadYummyCatalog(query);
  } else if (sourceId === "amanogawa") {
    items = await loadAmanogawaCatalog();
  }

  return paginateCatalogItems(
    items,
    searchParams,
    {
      source: source.url,
      sourceId: source.id,
      sourceName: source.name,
      catalogItems: items.length,
      counts: sourceId === "filmix" ? catalogTypeCounts(filmixCatalogIndex.items) : sourceId === "uafix" ? catalogTypeCounts(catalog) : null,
      playbackKind: source.playbackKind,
      fetchedAt: sourceId === "filmix" ? filmixCatalogIndex.fetchedAt : summary.fetched_at || null,
      refreshInProgress: sourceId === "filmix" ? Boolean(filmixRefreshPromise) : false,
      pageLimit: sourceId === "filmix" ? filmixCatalogIndex.pageLimit : undefined,
      pageLimits: sourceId === "filmix" ? filmixCatalogIndex.pageLimits : undefined,
      providers: Object.values(catalogSources).map((item) => ({
        id: item.id,
        name: item.name,
        playbackKind: item.playbackKind,
      })),
    },
    {
      skipQueryFilter: Boolean(query && ["anilibria", "uakino", "kinoukr"].includes(sourceId)),
    },
  );
}

const SCANNABLE_CATALOG_SOURCES = ["uafix", "filmix", "anilibria", "uakino", "kinoukr"];

function scannerSourceId(value = "") {
  const source = safeText(value, 40);
  if (source === "aniliberty") return "anilibria";
  return SCANNABLE_CATALOG_SOURCES.includes(source) ? source : "";
}

async function loadCatalogScanItems(sourceId, options = {}) {
  if (sourceId === "uafix") return buildUafixCatalogStateFromFiles().catalog;
  if (sourceId === "filmix") {
    const index = await scrapeFilmixCatalogIndex({
      full: Boolean(options.full),
      pageLimit: options.pageLimit || FILMIX_SCRAPE_PAGES,
      logProgress: Boolean(options.logProgress),
    });
    return index.items;
  }
  if (sourceId === "anilibria") return loadAnilibriaCatalog("", "all");
  if (sourceId === "uakino") return loadUakinoCatalog("", "all");
  if (sourceId === "kinoukr") return loadKinoukrCatalog("", "all");
  throw new Error(`Unsupported catalog scanner source: ${sourceId}`);
}

async function scanCatalogSource(sourceId, options = {}) {
  if (dataStoreMode !== "mysql" || !mysqlPool) {
    throw new Error("Catalog scanners require DATA_STORE=mysql");
  }
  if (!SCANNABLE_CATALOG_SOURCES.includes(sourceId)) {
    throw new Error(`Unsupported catalog scanner source: ${sourceId}`);
  }

  const startedAt = new Date().toISOString();
  await markCatalogSourceRunning(sourceId);
  try {
    const items = await loadCatalogScanItems(sourceId, options);
    if (!items.length) {
      throw new Error(`Catalog scan ${sourceId} returned 0 items; keeping existing index`);
    }
    await mysqlPool.execute("UPDATE catalog_items SET stale = 1, updated_at = ? WHERE source_id = ?", [
      toMysqlDate(startedAt),
      sourceId,
    ]);
    const count = await upsertCatalogItems(sourceId, items, { indexedAt: startedAt });
    await markCatalogSourceSuccess(sourceId, count, startedAt);
    if (options.logProgress) console.log(`Catalog scan ${sourceId}: ${count} items`);
    return { sourceId, count };
  } catch (error) {
    await markCatalogSourceFailed(sourceId, error);
    throw error;
  }
}

async function scanCatalogSources(sourceIds = SCANNABLE_CATALOG_SOURCES, options = {}) {
  const results = [];
  for (const sourceId of sourceIds) {
    results.push(await scanCatalogSource(sourceId, options));
  }
  return results;
}

async function runDueCatalogScans() {
  if (catalogScannerRunning || dataStoreMode !== "mysql" || !mysqlPool) return;
  catalogScannerRunning = true;
  try {
    const [rows] = await mysqlPool.execute(
      `
        SELECT source_id
        FROM catalog_sources
        WHERE enabled = 1
          AND scan_status <> 'running'
          AND (last_scan_at IS NULL OR item_count = 0 OR next_scan_at IS NULL OR next_scan_at <= ?)
        ORDER BY next_scan_at ASC, source_id ASC
      `,
      [toMysqlDate(new Date().toISOString())],
    );
    const sourceIds = rows.map((row) => scannerSourceId(row.source_id)).filter(Boolean);
    for (const sourceId of sourceIds) {
      try {
        await scanCatalogSource(sourceId, { logProgress: true });
      } catch (error) {
        console.warn(`Catalog background scan failed for ${sourceId}: ${error.message}`);
      }
    }
  } finally {
    catalogScannerRunning = false;
  }
}

function startCatalogScannerScheduler() {
  if (!CATALOG_SCANNER_ENABLED || dataStoreMode !== "mysql" || catalogScannerTimer) return;
  const intervalMs = Math.max(60 * 1000, CATALOG_SCAN_INTERVAL_MINUTES * 60 * 1000);
  catalogScannerTimer = setInterval(() => {
    runDueCatalogScans().catch((error) => console.warn(`Catalog scanner failed: ${error.message}`));
  }, intervalMs);
  setTimeout(() => {
    runDueCatalogScans().catch((error) => console.warn(`Catalog scanner failed: ${error.message}`));
  }, 1000);
}

function isAllowedVideoHostUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname === "zetvideo.net") {
      return parsed.pathname.startsWith("/vod/") || parsed.pathname.startsWith("/vid/") || parsed.pathname.startsWith("/serial/");
    }
    if (parsed.hostname === "video.zetvideo.net") {
      return parsed.pathname.startsWith("/content/stream/");
    }
    if (parsed.hostname === "ashdi.vip") {
      return parsed.pathname.startsWith("/serial/") || parsed.pathname.startsWith("/vod/") || /^\/video\d+\//.test(parsed.pathname);
    }
    if (parsed.hostname.endsWith(".ashdi.vip")) {
      return parsed.pathname.startsWith("/content/stream/");
    }
    if (parsed.hostname === "cache.libria.fun") {
      return parsed.pathname.startsWith("/videos/");
    }
    if (
      (parsed.hostname === "werkecdn.me" || parsed.hostname.endsWith(".werkecdn.me") || parsed.hostname.endsWith(".cdnsqu.com")) &&
      !/[\u0080-\uFFFF]/.test(rawUrl) &&
      /\.mp4$/i.test(parsed.pathname)
    ) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

function streamReferer(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === "ashdi.vip" || parsed.hostname.endsWith(".ashdi.vip")) return "https://ashdi.vip/";
    if (parsed.hostname === "cache.libria.fun") return ANILIBRIA_BASE_URL;
    if (parsed.hostname === "werkecdn.me" || parsed.hostname.endsWith(".werkecdn.me") || parsed.hostname.endsWith(".cdnsqu.com")) {
      return FILMIX_BASE_URL;
    }
  } catch {
    return "https://zetvideo.net/";
  }
  return "https://zetvideo.net/";
}

function proxiedStreamUrl(rawUrl) {
  return `/api/stream/proxy?url=${encodeURIComponent(rawUrl)}`;
}

function shouldProxyStreamUrl() {
  return true;
}

function manifestStreamUrl(rawUrl) {
  return shouldProxyStreamUrl(rawUrl) ? proxiedStreamUrl(rawUrl) : rawUrl;
}

function extractFirstIframeUrl(html, baseUrl) {
  return extractIframeUrls(html, baseUrl)[0] || "";
}

function extractIframeUrls(html, baseUrl) {
  const decoded = decodeHtml(html);
  const matches = [...decoded.matchAll(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/gi)];
  if (!matches.length) return [];

  return matches
    .map((match) => {
      try {
        return new URL(match[1], baseUrl).href;
      } catch {
        return "";
      }
    })
    .filter(Boolean);
}

function extractUafixEpisodeNumber(rawUrl) {
  try {
    const parsed = new URL(rawUrl, BASE_URL);
    return Number(parsed.pathname.match(/season-(\d+)-episode-(\d+)\//i)?.[2] || 0) || 0;
  } catch {
    return 0;
  }
}

function extractUafixSeasonNumber(rawUrl) {
  try {
    const parsed = new URL(rawUrl, BASE_URL);
    return Number(parsed.pathname.match(/season-(\d+)-episode-\d+\//i)?.[1] || 0) || 0;
  } catch {
    return 0;
  }
}

function extractUafixEpisodeLinks(html, rawUrl) {
  const episodes = [];
  const seen = new Set();
  for (const match of decodeHtml(html).matchAll(/<a\b[^>]+\bhref=["']([^"']*season-\d+-episode-\d+\/)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = absoluteUrl(match[1], rawUrl);
    if (!url || seen.has(url)) continue;
    const season = extractUafixSeasonNumber(url) || 1;
    const episode = extractUafixEpisodeNumber(url) || episodes.length + 1;
    seen.add(url);
    episodes.push({
      id: `uafix-s${season}-e${episode}`,
      title: normalizeEpisodeTitle(stripTags(match[2])) || `Серия ${episode}`,
      group: `UAFIX · Сезон ${season}`,
      url,
      season,
      episode,
      posterUrl: "",
    });
  }

  return episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
}

function uafixEpisodeIframeUrl(embedUrl, episode) {
  if (!embedUrl || !episode?.episode) return "";
  try {
    const parsed = new URL(embedUrl);
    parsed.searchParams.set("season", String(episode.season || 1));
    parsed.searchParams.set("episode", String(episode.episode));
    return parsed.href;
  } catch {
    return "";
  }
}

function extractPlayerValue(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`${escaped}\\s*:\\s*["']([^"']+)["']`, "i"),
    new RegExp(`["']${escaped}["']\\s*:\\s*["']([^"']+)["']`, "i"),
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return decodeHtml(match[1]).trim();
  }

  return "";
}

function extractPlayerFileValue(html) {
  const decoded = decodeHtml(html);
  const singleQuoted = decoded.match(/\bfile\s*:\s*'([\s\S]*?)'\s*,/i);
  if (singleQuoted) return singleQuoted[1].trim();
  return extractPlayerValue(decoded, "file");
}

function extractFirstHlsUrl(html) {
  const decoded = decodeHtml(html);
  const match = decoded.match(/https?:\/\/[^"'<>\s)]+\.m3u8(?:[^"'<>\s)]*)?/i);
  return match ? match[0].trim() : "";
}

function extractYummyId(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const match = parsed.pathname.match(/^\/(\d+)-/);
    return match?.[1] || "";
  } catch {
    return "";
  }
}

function extractYummyPlayerParams(html, fallbackId = "") {
  return extractYummyPlayerParamCandidates(html, fallbackId)[0] || "";
}

function extractYummyPlayerParamCandidates(html, fallbackId = "") {
  const decoded = decodeHtml(html);
  const params = [...decoded.matchAll(/data-params=["']([^"']+)["']/gi)]
    .map((match) => decodeHtml(match[1]).trim())
    .filter(Boolean);
  const ordered = [
    ...params.filter((value) => /mod=alloha-player/i.test(value)),
    ...params.filter((value) => /mod=kodik-player/i.test(value)),
    ...params.filter((value) => !/mod=(?:alloha|kodik)-player/i.test(value)),
  ];
  if (fallbackId) ordered.push(`mod=kodik-player&url=1&action=iframe&id=${encodeURIComponent(fallbackId)}`);
  return [...new Set(ordered)];
}

function yummyPlayerLabel(playerParams = "") {
  if (/mod=alloha-player/i.test(playerParams)) return "YummyAnime / Alloha embed";
  if (/mod=kodik-player/i.test(playerParams)) return "YummyAnime / Kodik embed";
  return "YummyAnime embed";
}

function isYummyKodikWrapper(rawUrl = "") {
  try {
    return decodeURIComponent(rawUrl).includes("mod=kodik-player");
  } catch {
    return String(rawUrl).includes("mod=kodik-player");
  }
}

function parseYummyContentPage(html, rawUrl) {
  const title =
    stripTags(html.match(/<h1[^>]*itemprop=["']name["'][^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "") ||
    stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || getMeta(html, "og:title")) ||
    "YummyAnime";
  const description =
    stripTags(html.match(/<div[^>]+class=["'][^"']*inner-page__text[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
    getMeta(html, "og:description") ||
    getMeta(html, "description");
  const genreText = getLiByLabel(html, "Жанр");
  const year = getLiByLabel(html, "Год выхода");

  return {
    id: `yummy-${extractYummyId(rawUrl) || "source"}`,
    type: /фильм/i.test(title) ? "film" : "series",
    typeLabel: /фильм/i.test(title) ? "Фильм" : "Сериал",
    url: rawUrl,
    slug: "yummyanime",
    title,
    originalTitle:
      stripTags(html.match(/<div[^>]+class=["'][^"']*inner-page__subtitle[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") ||
      "",
    year,
    genres: genreText ? genreText.split(",").map((item) => item.trim()).filter(Boolean) : [],
    country: "",
    description,
    posterUrl: getMeta(html, "og:image") || getMeta(html, "twitter:image"),
    lastmod: "",
    enriched: true,
  };
}

function parseUaserialsContentPage(html, rawUrl) {
  const title =
    stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || getMeta(html, "og:title")) || "UASerials";
  const description = getMeta(html, "og:description") || getMeta(html, "description");
  const year = getLiByLabel(html, "Рік");
  const genreText = getLiByLabel(html, "Жанр");
  const country = getLiByLabel(html, "Країна");
  const watchTitle = stripTags(html.match(/<h2[^>]*>([\s\S]*?дивит[\s\S]*?)<\/h2>/i)?.[1] || "");
  const isFilm = /фільм|фильм/i.test(watchTitle || getMeta(html, "og:title"));

  return {
    id: `uaserials-${rawUrl.match(/\/(\d+)-/)?.[1] || "source"}`,
    type: isFilm ? "film" : "series",
    typeLabel: isFilm ? "Фильм" : "Сериал",
    url: rawUrl,
    slug: "uaserials",
    title,
    originalTitle: getMeta(html, "og:title").replace(title, "").trim(),
    year,
    genres: genreText ? genreText.split(",").map((item) => item.trim()).filter(Boolean) : [],
    country,
    description,
    posterUrl: getMeta(html, "og:image") || getMeta(html, "twitter:image"),
    lastmod: "",
    enriched: true,
  };
}

function extractAmanogawaTitleId(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.pathname.match(/^\/anime\/(\d+)/)?.[1] || "";
  } catch {
    return "";
  }
}

function normalizeEpisodeTitle(value = "") {
  return safeText(value, 120)
    .replace(/Серія/gi, "Серия")
    .replace(/серія/gi, "серия")
    .replace(/\s+/g, " ")
    .trim();
}

function episodeSourceKind(episode = {}) {
  const explicit = safeText(episode.sourceKind, 20);
  if (explicit === "embed" || explicit === "video") return explicit;
  const src = safeText(episode.videoSrc || episode.streamUrl, 1200);
  if (!src) return "video";
  if (src.startsWith("/api/stream/proxy?") || /\.(?:m3u8|mp4)(?:$|\?)/i.test(src)) return "video";
  return "embed";
}

function publicEpisode(episode) {
  return {
    id: episode.id,
    title: episode.title,
    group: episode.group,
    videoSrc: episode.videoSrc,
    sourceLabel: episode.sourceLabel,
    sourceKind: episodeSourceKind(episode),
    posterUrl: episode.posterUrl,
  };
}

function extractPlayerEpisodes(fileValue, sourceLabel = "UAFIX") {
  if (!fileValue || !fileValue.trim().startsWith("[")) return [];

  let parsed = null;
  try {
    parsed = JSON.parse(fileValue);
  } catch {
    return [];
  }

  const episodes = [];
  const walk = (nodes, parents = []) => {
    for (const node of Array.isArray(nodes) ? nodes : [nodes]) {
      if (!node || typeof node !== "object") continue;

      const title = normalizeEpisodeTitle(node.title || "");
      const nextParents = title ? [...parents, title] : parents;
      const file = safeText(node.file, 1200);
      if (file && /\.m3u8(?:$|\?)/i.test(file) && isAllowedVideoHostUrl(file)) {
        const group = parents.map(normalizeEpisodeTitle).filter(Boolean).join(" · ");
        const displayTitle = title || `Серия ${episodes.length + 1}`;
        const id = safeText(node.id || node.vid || `${episodes.length + 1}`, 80) || `${episodes.length + 1}`;
        const poster = safeText(node.poster, 1000);
        episodes.push({
          id,
          title: displayTitle,
          group,
          streamUrl: file,
          videoSrc: proxiedStreamUrl(file),
          sourceLabel,
          posterUrl: poster && isAllowedVideoHostUrl(poster) ? proxiedStreamUrl(poster) : "",
        });
      }

      if (Array.isArray(node.folder)) walk(node.folder, nextParents);
    }
  };

  walk(parsed);
  return episodes;
}

function decodeFilmixPlayerValue(value = "") {
  const clean = String(value).trim();
  if (!clean.startsWith("#2")) return clean;

  const parts = clean.slice(2).split("<:");
  const stripChoices = [0, 20, 24, 28, 32, 36];
  const noiseTokens = [...new Set(
    parts
      .slice(1)
      .flatMap((part) =>
        [24, 28, 32, 36].map((length) =>
          Buffer.from(part.slice(0, Math.min(length, part.length)).replace(/[^A-Za-z0-9+/=]/g, ""), "base64").toString("utf8"),
        ),
      )
      .filter((token) => /^[A-Za-z0-9]{16,24}$/.test(token)),
  )].sort((a, b) => b.length - a.length);
  const partChoices = parts.map((part, index) => (index === 0 ? [0] : stripChoices.filter((length) => length <= part.length)));
  let best = { score: -Infinity, decoded: "" };

  const stripNoise = (decoded) => {
    let cleaned = decoded;
    for (const token of noiseTokens) cleaned = cleaned.split(token).join("");
    return cleaned;
  };

  const scoreDecoded = (decoded) => {
    const cleaned = stripNoise(decoded);
    const urls = cleaned.match(/https?:\/\/[^,\]\s"]+/g)?.length || 0;
    const cleanUrls = cleaned.match(/https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+\.mp4/g)?.length || 0;
    const media = cleaned.match(/\.(?:mp4|m3u8|txt)(?:[,\]\s"]|$)/gi)?.length || 0;
    const labels = cleaned.match(/\[[^\]]+\]/g)?.length || 0;
    const jsonish = cleaned.match(/"(?:file|folder|title|id)"/g)?.length || 0;
    let validJson = 0;
    try {
      JSON.parse(cleaned);
      validJson = 500;
    } catch {}
    const badChars = (cleaned.match(/�/g)?.length || 0) + (cleaned.match(/[\x00-\x08\x0e-\x1f]/g)?.length || 0) * 5;
    return cleanUrls * 200 + urls * 40 + media * 50 + labels * 10 + jsonish * 30 + validJson - badChars * 100;
  };

  const walk = (index, selected) => {
    if (index === parts.length) {
      const encoded = parts
        .map((part, partIndex) => part.slice(selected[partIndex] || 0))
        .join("")
        .replace(/[^A-Za-z0-9+/=]/g, "");
      const decoded = Buffer.from(encoded, "base64").toString("utf8");
      const score = scoreDecoded(decoded);
      if (score > best.score) best = { score, decoded };
      return;
    }

    for (const length of partChoices[index]) {
      walk(index + 1, [...selected, length]);
    }
  };

  if (parts.length <= 8) {
    walk(0, []);
    return stripNoise(best.decoded || clean);
  }

  const encoded = parts.map((part, index) => part.slice(index === 0 ? 0 : 24)).join("");
  return stripNoise(Buffer.from(encoded.replace(/[^A-Za-z0-9+/=]/g, ""), "base64").toString("utf8") || clean);
}

function parseFilmixFileOptions(fileValue = "") {
  const decoded = decodeFilmixPlayerValue(fileValue);
  const options = [];
  const pattern = /\[([^\]]+)\](https?:\/\/[^,\]\s"]+)/g;

  for (const match of decoded.matchAll(pattern)) {
    const label = safeText(match[1], 80);
    const url = safeText(match[2], 1200);
    if (!isAllowedVideoHostUrl(url)) continue;
    options.push({
      label,
      url,
      quality: /(?:4k|uhd)/i.test(label) ? 2160 : Number(label.match(/(\d{3,4})/)?.[1]) || 0,
    });
  }

  if (!options.length && /^https?:\/\//i.test(decoded) && isAllowedVideoHostUrl(decoded)) {
    options.push({ label: "MP4", url: decoded, quality: 0 });
  }

  return options;
}

function selectFilmixOption(fileValue = "", config = {}) {
  const fileOptions = parseFilmixFileOptions(fileValue);
  if (!fileOptions.length) return null;
  const stable = fileOptions.filter((option) => option.quality <= 1080);
  return [...(stable.length ? stable : fileOptions)].sort((a, b) =>
    config.preferLowest ? a.quality - b.quality : b.quality - a.quality,
  )[0];
}

function filmixResponseSize(headers) {
  const contentRange = headers.get("content-range") || "";
  const rangeSize = Number(contentRange.match(/\/(\d+)$/)?.[1]);
  if (Number.isFinite(rangeSize) && rangeSize > 0) return rangeSize;

  const contentLength = Number(headers.get("content-length") || 0);
  return Number.isFinite(contentLength) ? contentLength : 0;
}

async function probeFilmixOption(option, rawUrl) {
  const response = await fetch(option.url, {
    headers: {
      "user-agent": BROWSER_AGENT,
      referer: rawUrl || FILMIX_BASE_URL,
      range: "bytes=0-255",
      accept: "video/mp4,*/*",
    },
    signal: AbortSignal.timeout(12000),
  });

  const contentType = response.headers.get("content-type") || "";
  const size = filmixResponseSize(response.headers);
  if (response.body) await response.body.cancel().catch(() => {});

  return {
    playable:
      (response.ok || response.status === 206) &&
      contentType.includes("video/mp4") &&
      size >= FILMIX_MIN_PLAYABLE_BYTES,
    size,
  };
}

async function selectPlayableFilmixOption(fileValue = "", rawUrl = "") {
  const options = parseFilmixFileOptions(fileValue);
  if (!options.length) return null;

  const stable = options.filter((option) => option.quality > 0 && option.quality <= 1080);
  const candidates = [...(stable.length ? stable : options)].sort((a, b) => b.quality - a.quality);
  for (const option of candidates) {
    const probe = await probeFilmixOption(option, rawUrl).catch(() => null);
    if (probe?.playable) return { ...option, size: probe.size };
  }

  return null;
}

async function fetchFilmixPlayerData(postId, rawUrl, cookie) {
  const response = await fetch(`${FILMIX_BASE_URL}/api/movies/player-data?t=${Date.now()}`, {
    method: "POST",
    headers: {
      "user-agent": BROWSER_AGENT,
      accept: "application/json,text/javascript,*/*;q=0.01",
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      "x-requested-with": "XMLHttpRequest",
      origin: FILMIX_BASE_URL,
      referer: rawUrl,
      cookie,
    },
    body: new URLSearchParams({ post_id: postId, showfull: "true" }),
    signal: AbortSignal.timeout(20000),
  });

  const text = await response.text();
  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}`);
    error.statusCode = response.status;
    throw error;
  }

  try {
    return JSON.parse(text);
  } catch {
    const error = new Error("Filmix player-data did not return JSON");
    error.statusCode = 502;
    throw error;
  }
}

async function fetchFilmixPlaylist(fileValue, rawUrl) {
  const playlistUrl = decodeFilmixPlayerValue(fileValue);
  if (!playlistUrl.startsWith(`${FILMIX_BASE_URL}/pl/`)) return null;

  const response = await fetch(playlistUrl, {
    headers: {
      "user-agent": BROWSER_AGENT,
      accept: "application/json,text/plain,*/*",
      referer: rawUrl,
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return null;

  const decoded = decodeFilmixPlayerValue(await response.text());
  try {
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function extractFilmixPlaylistEpisodes(nodes, voice) {
  const episodes = [];
  const walk = (items, parents = []) => {
    for (const node of Array.isArray(items) ? items : [items]) {
      if (!node || typeof node !== "object") continue;
      const title = normalizeEpisodeTitle(node.title || "");
      const nextParents = title ? [...parents, title] : parents;
      const option = selectFilmixOption(node.file || "", { preferLowest: true });
      if (option) {
        const id = safeText(node.id || `${episodes.length + 1}`, 80) || `${episodes.length + 1}`;
        episodes.push({
          id: `${normalizeText(voice).slice(0, 24) || "voice"}-${id}`,
          title: title || `Серия ${episodes.length + 1}`,
          group: [voice, ...parents].map(normalizeEpisodeTitle).filter(Boolean).join(" · "),
          streamUrl: option.url,
          videoSrc: proxiedStreamUrl(option.url),
          sourceLabel: `Filmix · ${option.label}`,
          posterUrl: "",
        });
      }
      if (Array.isArray(node.folder)) walk(node.folder, nextParents);
    }
  };

  walk(nodes);
  return episodes;
}

function isAllowedCachedPlaybackUrl(rawUrl) {
  if (!rawUrl) return false;
  if (String(rawUrl).startsWith("/api/stream/proxy?")) {
    try {
      const parsed = new URL(rawUrl, "http://127.0.0.1");
      return isAllowedVideoHostUrl(parsed.searchParams.get("url") || "");
    } catch {
      return false;
    }
  }
  return isAllowedVideoHostUrl(rawUrl);
}

function isSafeCachedPlaybackSource(source = {}) {
  if (!source || typeof source !== "object") return false;
  if (!isAllowedCachedPlaybackUrl(source.proxiedUrl)) return false;
  if (source.streamUrl && !isAllowedCachedPlaybackUrl(source.streamUrl) && source.streamUrl !== source.embedUrl) return false;
  if (source.embedUrl && !isAllowedVideoHostUrl(source.embedUrl) && !isAllowedCatalogUrl(source.embedUrl)) return false;
  return true;
}

function isIncompletePlaybackCache(sourceId, source = {}) {
  if (sourceId !== "kinoukr" || (source.episodes || []).length) return false;
  const urls = [source.embedUrl, source.streamUrl, source.proxiedUrl].filter(Boolean).join(" ");
  let decoded = urls;
  try {
    decoded = decodeURIComponent(urls);
  } catch {
    decoded = urls;
  }
  return /\/serials?\//i.test(decoded);
}

async function loadCachedPlaybackSourceFromMysql(rawUrl) {
  if (!mysqlPool) return null;
  const sourceId = catalogSourceFromUrl(rawUrl);
  if (!sourceId) return null;
  const [rows] = await mysqlPool.execute(
    `
      SELECT *
      FROM catalog_playback_sources
      WHERE source_id = ? AND source_page_url_hash = ?
      ORDER BY expires_at DESC, updated_at DESC
      LIMIT 1
    `,
    [sourceId, sha256(rawUrl)],
  );
  const row = rows[0];
  if (!row) return null;
  const source = parseJson(row.source_json, null);
  if (!isSafeCachedPlaybackSource(source)) return null;
  if (Array.isArray(source.episodes)) {
    source.episodes = source.episodes.map((episode) => ({
      ...episode,
      sourceKind: episodeSourceKind(episode),
    }));
  }
  const expiresAt = Date.parse(fromMysqlDateOrEmpty(row.expires_at));
  return {
    row,
    source,
    expired: !Number.isFinite(expiresAt) || expiresAt <= Date.now() || row.status !== "valid" || isIncompletePlaybackCache(sourceId, source),
  };
}

async function savePlaybackSourceToMysql(rawUrl, source) {
  if (!mysqlPool || dataStoreMode !== "mysql" || !isSafeCachedPlaybackSource(source)) return;
  const sourceId = catalogSourceFromUrl(rawUrl);
  if (!sourceId) return;
  const itemRow = await findCatalogItemInMysql(rawUrl);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CATALOG_PLAYBACK_TTL_MS);
  await mysqlPool.execute(
    `
      INSERT INTO catalog_playback_sources (
        catalog_item_id, source_id, source_page_url_hash, source_page_url, embed_url,
        stream_url, proxied_url, poster_url, source_label, source_kind, episode_id,
        episode_title, episodes_json, source_json, last_resolved_at, expires_at,
        status, fail_count, last_error, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'valid', 0, NULL, ?, ?)
      ON DUPLICATE KEY UPDATE
        catalog_item_id = VALUES(catalog_item_id),
        embed_url = VALUES(embed_url),
        stream_url = VALUES(stream_url),
        proxied_url = VALUES(proxied_url),
        poster_url = VALUES(poster_url),
        source_label = VALUES(source_label),
        source_kind = VALUES(source_kind),
        episode_title = VALUES(episode_title),
        episodes_json = VALUES(episodes_json),
        source_json = VALUES(source_json),
        last_resolved_at = VALUES(last_resolved_at),
        expires_at = VALUES(expires_at),
        status = VALUES(status),
        fail_count = 0,
        last_error = NULL,
        updated_at = VALUES(updated_at)
    `,
    [
      itemRow?.id || null,
      sourceId,
      sha256(rawUrl),
      rawUrl,
      source.embedUrl || "",
      source.streamUrl || "",
      source.proxiedUrl || "",
      source.posterUrl || "",
      safeText(source.sourceLabel, 160),
      safeText(source.sourceKind || "video", 40),
      safeText(source.episodeId, 120),
      safeText(source.episodeTitle, 200),
      JSON.stringify(source.episodes || []),
      JSON.stringify(source),
      toMysqlDate(now.toISOString()),
      toMysqlDate(expiresAt.toISOString()),
      toMysqlDate(now.toISOString()),
      toMysqlDate(now.toISOString()),
    ],
  );
}

async function markPlaybackCacheFailure(row, error) {
  if (!mysqlPool || !row?.id) return;
  await mysqlPool.execute(
    `
      UPDATE catalog_playback_sources
      SET status = 'failed',
        fail_count = fail_count + 1,
        last_error = ?,
        updated_at = ?
      WHERE id = ?
    `,
    [safeText(error?.message || error, 1000), toMysqlDate(new Date().toISOString()), row.id],
  );
}

async function savePlaybackFailureToMysql(rawUrl, error) {
  if (!mysqlPool || dataStoreMode !== "mysql") return;
  const sourceId = catalogSourceFromUrl(rawUrl);
  if (!sourceId) return;
  const itemRow = await findCatalogItemInMysql(rawUrl);
  const now = new Date();
  await mysqlPool.execute(
    `
      INSERT INTO catalog_playback_sources (
        catalog_item_id, source_id, source_page_url_hash, source_page_url, embed_url,
        stream_url, proxied_url, poster_url, source_label, source_kind, episode_id,
        episode_title, episodes_json, source_json, last_resolved_at, expires_at,
        status, fail_count, last_error, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, '', '', '', '', '', 'metadata', '', '', '[]', '{}', NULL, NULL, 'failed', 1, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        catalog_item_id = VALUES(catalog_item_id),
        status = 'failed',
        fail_count = fail_count + 1,
        last_error = VALUES(last_error),
        updated_at = VALUES(updated_at)
    `,
    [
      itemRow?.id || null,
      sourceId,
      sha256(rawUrl),
      rawUrl,
      safeText(error?.message || error, 1000),
      toMysqlDate(now.toISOString()),
      toMysqlDate(now.toISOString()),
    ],
  );
}

async function resolvePlaybackSource(rawUrl) {
  if (!isAllowedCatalogUrl(rawUrl)) {
    const error = new Error("Catalog URL is not supported for playback resolve");
    error.statusCode = 400;
    throw error;
  }

  if (dataStoreMode === "mysql") {
    const cached = await loadCachedPlaybackSourceFromMysql(rawUrl);
    if (cached && !cached.expired) return cached.source;
    if (CATALOG_LIVE_PLAYBACK_DISABLED) {
      const error = new Error("Live playback resolve is disabled");
      error.statusCode = 404;
      throw error;
    }
    try {
      const source = await resolvePlaybackSourceLive(rawUrl);
      await savePlaybackSourceToMysql(rawUrl, source);
      return source;
    } catch (error) {
      if (cached?.source) {
        await markPlaybackCacheFailure(cached.row, error);
        return { ...cached.source, cacheStatus: "stale", warning: "stale-cache" };
      }
      await savePlaybackFailureToMysql(rawUrl, error);
      throw error;
    }
  }

  return resolvePlaybackSourceLive(rawUrl);
}

async function resolvePlaybackSourceLive(rawUrl) {
  if (!isAllowedCatalogUrl(rawUrl)) {
    const error = new Error("Catalog URL is not supported for playback resolve");
    error.statusCode = 400;
    throw error;
  }

  if (playbackCache.has(rawUrl)) return playbackCache.get(rawUrl);
  if (isAllowedFilmixUrl(rawUrl)) return resolveFilmixPlaybackSource(rawUrl);
  if (isAllowedAnilibriaUrl(rawUrl)) return resolveAnilibriaPlaybackSource(rawUrl);
  if (isAllowedUakinoUrl(rawUrl)) return resolveUakinoPlaybackSource(rawUrl);
  if (isAllowedKinoukrUrl(rawUrl)) return resolveKinoukrPlaybackSource(rawUrl);
  if (isAllowedUafixCatalogUrl(rawUrl)) return resolveUafixPlaybackSource(rawUrl);
  if (isAllowedYummyAnimeUrl(rawUrl)) return resolveYummyPlaybackSource(rawUrl);
  if (isAllowedUaserialsUrl(rawUrl)) return resolveUaserialsPlaybackSource(rawUrl);
  if (isAllowedAmanogawaUrl(rawUrl)) return resolveAmanogawaPlaybackSource(rawUrl);

  const pageHtml = await fetchRemoteText(rawUrl, BASE_URL);
  const iframeUrls = extractIframeUrls(pageHtml, rawUrl);
  const embedUrl = iframeUrls.find(isAllowedVideoHostUrl) || "";
  if (!embedUrl) {
    const error = new Error("No supported video iframe found on source page");
    error.statusCode = 404;
    throw error;
  }

  const playerHtml = await fetchRemoteText(embedUrl, rawUrl);
  const fileValue = extractPlayerFileValue(playerHtml);
  const episodes = extractPlayerEpisodes(fileValue);
  const firstEpisode = episodes[0] || null;
  const streamUrl = firstEpisode?.streamUrl || (/\.m3u8(?:$|\?)/i.test(fileValue) ? fileValue : extractFirstHlsUrl(playerHtml));
  if (!streamUrl || !isAllowedVideoHostUrl(streamUrl) || !/\.m3u8(?:$|\?)/i.test(streamUrl)) {
    const error = new Error("No supported HLS stream found in source player");
    error.statusCode = 404;
    throw error;
  }

  const posterUrl = extractPlayerValue(playerHtml, "poster");
  const source = {
    embedUrl,
    streamUrl,
    proxiedUrl: proxiedStreamUrl(streamUrl),
    posterUrl: posterUrl && isAllowedVideoHostUrl(posterUrl) ? proxiedStreamUrl(posterUrl) : "",
    sourceLabel: "UAFIX",
    episodes: episodes.map(publicEpisode),
    episodeId: firstEpisode?.id || "",
    episodeTitle: firstEpisode?.title || "",
  };

  playbackCache.set(rawUrl, source);
  return source;
}

async function resolveUafixPlaybackSource(rawUrl) {
  const pageHtml = await fetchRemoteText(rawUrl, BASE_URL);
  const pageEpisodes = extractUafixEpisodeLinks(pageHtml, rawUrl);
  let embedUrl = extractIframeUrls(pageHtml, rawUrl).find(isAllowedVideoHostUrl) || "";
  let episodeHtml = pageHtml;
  let selectedEpisode = pageEpisodes[0] || null;

  if (!embedUrl && selectedEpisode?.url) {
    episodeHtml = await fetchRemoteText(selectedEpisode.url, rawUrl);
    embedUrl = extractIframeUrls(episodeHtml, selectedEpisode.url).find(isAllowedVideoHostUrl) || "";
  }

  if (!embedUrl) {
    const error = new Error("No supported UAFIX player iframe found on source page");
    error.statusCode = 404;
    throw error;
  }

  if (!selectedEpisode) {
    selectedEpisode = {
      id: "uafix-episode-1",
      title: normalizeEpisodeTitle(getMeta(episodeHtml, "og:title")) || "Серия 1",
      group: "UAFIX",
      url: rawUrl,
      season: extractUafixSeasonNumber(rawUrl) || 1,
      episode: extractUafixEpisodeNumber(rawUrl) || 1,
      posterUrl: getMeta(episodeHtml, "og:image") || "",
    };
  }

  const resolved = await resolveUakinoIframeSource(embedUrl, selectedEpisode.url || rawUrl, "UAFIX");
  const episodes = pageEpisodes.map((episode) => {
    const iframeUrl = uafixEpisodeIframeUrl(embedUrl, episode);
    const isSelected = episode.url === selectedEpisode?.url;
    return {
      ...episode,
      streamUrl: isSelected && resolved.sourceKind === "video" ? resolved.streamUrl : iframeUrl,
      videoSrc: isSelected && resolved.sourceKind === "video" ? resolved.proxiedUrl : iframeUrl,
      sourceLabel: isSelected ? resolved.sourceLabel : "UAFIX · iframe",
      sourceKind: isSelected ? resolved.sourceKind : "embed",
      posterUrl: episode.posterUrl,
    };
  });
  const publicEpisodes = episodes.length ? episodes : [{
    ...selectedEpisode,
    streamUrl: resolved.streamUrl,
    videoSrc: resolved.proxiedUrl,
    sourceLabel: resolved.sourceLabel,
    sourceKind: resolved.sourceKind,
    posterUrl: selectedEpisode.posterUrl,
  }];
  const firstEpisode = publicEpisodes[0] || null;
  const source = {
    ...resolved,
    posterUrl: getMeta(episodeHtml, "og:image") || getMeta(pageHtml, "og:image") || "",
    episodes: publicEpisodes.map(publicEpisode),
    episodeId: firstEpisode?.id || "",
    episodeTitle: firstEpisode?.title || "",
  };

  playbackCache.set(rawUrl, source);
  return source;
}

async function resolveKinoukrPlaybackSource(rawUrl) {
  const pageHtml = await fetchRemoteText(rawUrl, KINOUKR_BASE_URL);
  const content = parseKinoukrContentPage(pageHtml, rawUrl);
  const iframeUrls = extractIframeUrls(pageHtml, rawUrl).filter((url) => isAllowedVideoHostUrl(url) && !/youtube\.com/i.test(url));
  const embedUrl = iframeUrls[0] || "";
  if (!embedUrl) {
    const error = new Error("No supported KinoUkr player iframe found on source page");
    error.statusCode = 404;
    throw error;
  }

  let playerHtml = "";
  try {
    playerHtml = await fetchRemoteText(embedUrl, rawUrl);
  } catch {
    playerHtml = "";
  }
  const episodes = extractPlayerEpisodes(extractPlayerFileValue(playerHtml), "KinoUkr · HLS");
  const firstEpisode = episodes[0] || null;
  const resolved = await resolveUakinoIframeSource(embedUrl, rawUrl, "KinoUkr", playerHtml);
  const source = {
    ...resolved,
    posterUrl: content.posterUrl,
    episodes: episodes.map(publicEpisode),
    episodeId: firstEpisode?.id || "",
    episodeTitle: firstEpisode?.title || "",
    content,
  };

  playbackCache.set(rawUrl, source);
  return source;
}

async function resolveAnilibriaPlaybackSource(rawUrl) {
  const release = await fetchAnilibriaRelease(anilibriaReleaseIdFromUrl(rawUrl));
  const episodes = buildAnilibriaEpisodes(release);
  const firstEpisode = episodes[0] || null;
  if (!firstEpisode?.streamUrl) {
    const error = new Error("AniLiberty did not return supported HLS episodes");
    error.statusCode = 404;
    throw error;
  }

  const source = {
    embedUrl: rawUrl,
    streamUrl: firstEpisode.streamUrl,
    proxiedUrl: firstEpisode.videoSrc,
    posterUrl: anilibriaImageUrl(release.poster),
    sourceLabel: firstEpisode.sourceLabel || "AniLiberty · HLS",
    sourceKind: "video",
    episodes: episodes.map(publicEpisode),
    episodeId: firstEpisode.id,
    episodeTitle: firstEpisode.title,
    content: mapAnilibriaRelease(release),
  };

  playbackCache.set(rawUrl, source);
  return source;
}

async function resolveUakinoPlaybackSource(rawUrl) {
  const pageHtml = await fetchRemoteText(rawUrl, UAKINO_BASE_URL);
  const content = parseUakinoContentPage(pageHtml, rawUrl);
  const playlistConfig = parseUakinoPlaylistConfig(pageHtml);
  const playlist = playlistConfig ? await fetchUakinoPlaylist(playlistConfig, rawUrl).catch(() => null) : null;
  const episodes = parseUakinoPlaylistEpisodes(playlist);
  const firstEpisode = episodes[0] || null;

  if (firstEpisode) {
    const source = {
      embedUrl: firstEpisode.streamUrl,
      streamUrl: firstEpisode.streamUrl,
      proxiedUrl: firstEpisode.videoSrc,
      posterUrl: content.posterUrl,
      sourceLabel: firstEpisode.sourceLabel,
      sourceKind: "embed",
      episodes: episodes.map(publicEpisode),
      episodeId: firstEpisode.id,
      episodeTitle: firstEpisode.title,
      content,
    };
    playbackCache.set(rawUrl, source);
    return source;
  }

  const iframeUrls = extractIframeUrls(pageHtml, rawUrl).filter(isAllowedVideoHostUrl);
  const embedUrl = iframeUrls[0] || "";
  if (!embedUrl) {
    const error = new Error("No supported UAKino player iframe found on source page");
    error.statusCode = 404;
    throw error;
  }

  const resolved = await resolveUakinoIframeSource(embedUrl, rawUrl);
  const source = {
    ...resolved,
    posterUrl: content.posterUrl,
    episodes: [],
    episodeId: "",
    episodeTitle: "",
    content,
  };

  playbackCache.set(rawUrl, source);
  return source;
}

async function resolveFilmixPlaybackSource(rawUrl) {
  const { html, cookie } = await fetchFilmixPage(rawUrl);
  const postId = html.match(/\bdata-player=["'](\d+)["']/i)?.[1] || filmixIdFromUrl(rawUrl);
  if (!postId) {
    const error = new Error("No Filmix player id found on source page");
    error.statusCode = 404;
    throw error;
  }

  const payload = await fetchFilmixPlayerData(postId, rawUrl, cookie);
  const videos = payload?.message?.translations?.video || {};
  const entries = Object.entries(videos).filter(([, value]) => typeof value === "string" && value);
  if (!entries.length) {
    const error = new Error("Filmix player-data did not return playable translations");
    error.statusCode = 404;
    throw error;
  }

  const episodes = [];
  let selected = null;
  let selectedVoice = "";

  for (const [voice, fileValue] of entries) {
    const playlist = await fetchFilmixPlaylist(fileValue, rawUrl).catch(() => null);
    if (playlist) {
      episodes.push(...extractFilmixPlaylistEpisodes(playlist, voice));
      continue;
    }

    const option = await selectPlayableFilmixOption(fileValue, rawUrl);
    if (option && !selected) {
      selected = option;
      selectedVoice = voice;
    }
  }

  const firstEpisode = episodes[0] || null;
  const streamUrl = firstEpisode?.streamUrl || selected?.url || "";
  if (!streamUrl || !isAllowedVideoHostUrl(streamUrl)) {
    const error = new Error("No supported Filmix MP4 source found");
    error.statusCode = 404;
    throw error;
  }

  const source = {
    embedUrl: rawUrl,
    streamUrl,
    proxiedUrl: firstEpisode?.videoSrc || proxiedStreamUrl(streamUrl),
    posterUrl: getMeta(html, "og:image"),
    sourceLabel: firstEpisode?.sourceLabel || `Filmix · ${selected?.label || selectedVoice || "MP4"}`,
    sourceKind: "video",
    episodes: episodes.map(publicEpisode),
    episodeId: firstEpisode?.id || "",
    episodeTitle: firstEpisode?.title || "",
    content: parseFilmixContentPage(html, rawUrl),
  };

  playbackCache.set(rawUrl, source);
  return source;
}

async function resolveUaserialsPlaybackSource(rawUrl) {
  const pageHtml = await fetchRemoteText(rawUrl, UASERIALS_BASE_URL);
  if (!/<player-control\b/i.test(pageHtml)) {
    const error = new Error("No UASerials player component found on source page");
    error.statusCode = 404;
    throw error;
  }

  const source = {
    embedUrl: rawUrl,
    streamUrl: rawUrl,
    proxiedUrl: rawUrl,
    posterUrl: "",
    sourceLabel: "UASerials embed",
    sourceKind: "embed",
    episodes: [],
    episodeId: "",
    episodeTitle: "",
    content: parseUaserialsContentPage(pageHtml, rawUrl),
  };

  playbackCache.set(rawUrl, source);
  return source;
}

async function resolveAmanogawaPlaybackSource(rawUrl) {
  const titleId = extractAmanogawaTitleId(rawUrl);
  let title = "Amanogawa";
  if (titleId) {
    try {
      const payload = await fetchRemoteJson(`${AMANOGAWA_BASE_URL}/api/title/${encodeURIComponent(titleId)}`, rawUrl);
      title = safeText(payload?.name || payload?.title || payload?.en_jp_name || title, 120);
    } catch {
      title = `Amanogawa title ${titleId}`;
    }
  }

  const error = new Error(
    `${title}: каталог и эпизоды доступны, но публичный браузерный плеер не найден. Нужен партнерский media API или прямой поток.`,
  );
  error.statusCode = 422;
  throw error;
}

async function resolveYummyPlaybackSource() {
  const blockedError = new Error(
    "YummyAnime blocks player iframe outside yummyanime.tv. Need domain whitelist or partner media API for watch-party playback.",
  );
  blockedError.statusCode = 422;
  throw blockedError;
}

function rewriteM3u8Manifest(manifest, remoteUrl) {
  return manifest
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri) => {
          const resolved = new URL(uri, remoteUrl).href;
          return `URI="${manifestStreamUrl(resolved)}"`;
        });
      }

      const resolved = new URL(trimmed, remoteUrl).href;
      return manifestStreamUrl(resolved);
    })
    .join("\n");
}

function streamMediaCacheKey(remoteUrl, rangeHeader) {
  return createHash("sha256").update(`${remoteUrl}\n${rangeHeader || ""}`).digest("hex");
}

function removeStreamMediaCacheEntry(key) {
  const entry = streamMediaCache.get(key);
  if (!entry) return;
  streamMediaCache.delete(key);
  streamMediaCacheBytes = Math.max(0, streamMediaCacheBytes - entry.size);
}

function cleanupStreamMediaCache(now = Date.now()) {
  for (const [key, entry] of streamMediaCache.entries()) {
    if (entry.expiresAt <= now) removeStreamMediaCacheEntry(key);
  }

  while (streamMediaCacheBytes > STREAM_MEDIA_CACHE_MAX_BYTES && streamMediaCache.size) {
    removeStreamMediaCacheEntry(streamMediaCache.keys().next().value);
  }
}

function getStreamMediaCacheEntry(key) {
  cleanupStreamMediaCache();
  const entry = streamMediaCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    removeStreamMediaCacheEntry(key);
    return null;
  }
  streamMediaCache.delete(key);
  streamMediaCache.set(key, entry);
  return entry;
}

function setStreamMediaCacheEntry(key, statusCode, headers, body) {
  if (!STREAM_MEDIA_CACHE_MAX_BYTES || !STREAM_MEDIA_CACHE_MAX_ENTRY_BYTES || !Buffer.isBuffer(body)) return;
  if (body.length > STREAM_MEDIA_CACHE_MAX_ENTRY_BYTES) return;

  removeStreamMediaCacheEntry(key);
  const entry = {
    statusCode,
    headers: { ...headers },
    body,
    size: body.length,
    expiresAt: Date.now() + STREAM_MEDIA_CACHE_TTL_MS,
  };
  streamMediaCache.set(key, entry);
  streamMediaCacheBytes += entry.size;
  cleanupStreamMediaCache();
}

function sendStreamMediaCacheEntry(res, entry) {
  res.writeHead(entry.statusCode, { ...entry.headers });
  res.end(entry.body);
}

async function proxyStream(req, res, url) {
  const remoteUrl = url.searchParams.get("url") || "";
  if (!isAllowedVideoHostUrl(remoteUrl)) return sendError(res, 403, "Stream URL is not allowed");
  const rangeHeader = Array.isArray(req.headers.range) ? req.headers.range[0] : req.headers.range || "";
  const remotePath = new URL(remoteUrl).pathname;
  const looksLikeManifest = /\.m3u8(?:$|\?)/i.test(remotePath);
  const cacheKey = !looksLikeManifest ? streamMediaCacheKey(remoteUrl, rangeHeader) : "";
  const cachedMedia = cacheKey ? getStreamMediaCacheEntry(cacheKey) : null;
  if (cachedMedia) {
    sendStreamMediaCacheEntry(res, cachedMedia);
    return;
  }

  const headers = {
    "user-agent": BROWSER_AGENT,
    referer: streamReferer(remoteUrl),
    accept: "*/*",
  };
  if (rangeHeader) headers.range = rangeHeader;

  const response = await fetch(remoteUrl, {
    headers,
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok && response.status !== 206) {
    return sendError(res, response.status, `${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get("content-type") || "";
  const isManifest = looksLikeManifest || contentType.includes("mpegurl");

  if (isManifest) {
    const text = await response.text();
    res.writeHead(response.status, {
      "content-type": "application/vnd.apple.mpegurl; charset=utf-8",
      "cache-control": STREAM_MANIFEST_CACHE,
    });
    res.end(rewriteM3u8Manifest(text, remoteUrl));
    return;
  }

  const responseHeaders = {
    "content-type": contentType || "application/octet-stream",
    "cache-control": STREAM_MEDIA_CACHE,
    "accept-ranges": "bytes",
  };
  for (const header of ["content-length", "content-range"]) {
    const value = response.headers.get(header);
    if (value) responseHeaders[header] = value;
  }

  const contentLength = Number(responseHeaders["content-length"]);
  const canCacheMedia =
    cacheKey &&
    (response.status === 200 || response.status === 206) &&
    Number.isFinite(contentLength) &&
    contentLength >= 0 &&
    contentLength <= STREAM_MEDIA_CACHE_MAX_ENTRY_BYTES;

  if (canCacheMedia) {
    const body = Buffer.from(await response.arrayBuffer());
    if (!responseHeaders["content-length"]) responseHeaders["content-length"] = String(body.length);
    res.writeHead(response.status, responseHeaders);
    res.end(body);
    setStreamMediaCacheEntry(cacheKey, response.status, responseHeaders, body);
    return;
  }

  res.writeHead(response.status, responseHeaders);
  if (!response.body) {
    res.end();
    return;
  }

  const bodyStream = Readable.fromWeb(response.body);
  bodyStream.on("error", (error) => {
    console.warn(`Stream proxy error: ${error.message}`);
    if (!res.destroyed) res.destroy(error);
  });
  res.on("close", () => {
    bodyStream.destroy();
  });
  bodyStream.pipe(res);
}

function currentPlayback(room, now = Date.now()) {
  const playback = room.playback || {};
  const updatedAt = Math.max(0, Number(playback.updatedAt) || now);
  const rate = Math.min(4, Math.max(0.25, Number(playback.rate) || 1));
  const stalled = Boolean(playback.stalled);
  let position = Math.max(0, Number(playback.position) || 0);
  if (!playback.paused && !stalled) {
    position += ((now - updatedAt) / 1000) * rate;
  }

  return {
    paused: playback.paused !== false,
    stalled,
    position: Math.max(0, Number(position.toFixed(3))),
    rate,
    updatedAt: now,
    updatedBy: safeText(playback.updatedBy, 80),
    controlRevision: Math.max(0, Number(playback.controlRevision) || 0),
  };
}

function roomGuestControlAllowed(room) {
  return Boolean(room?.allowGuestControl && room?.guestControlMode === "shared");
}

function roomPlaybackRevision(room) {
  return Math.max(0, Number(room?.playback?.controlRevision) || 0);
}

function randomAccessToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

function isDuplicateKeyError(error) {
  return error?.code === "ER_DUP_ENTRY" || /duplicate/i.test(error?.message || "");
}

function normalizedRemoteIp(value = "") {
  const clean = safeText(String(value || "").trim(), 120);
  return clean.startsWith("::ffff:") ? clean.slice(7) : clean;
}

function isLoopbackIp(value = "") {
  const clean = normalizedRemoteIp(value);
  return clean === "127.0.0.1" || clean === "::1" || clean === "0:0:0:0:0:0:0:1";
}

function requestIp(req) {
  const socketIp = normalizedRemoteIp(req.socket?.remoteAddress || "");
  const realIp = normalizedRemoteIp(req.headers["x-real-ip"] || "");
  return safeText(isLoopbackIp(socketIp) && realIp ? realIp : socketIp || "unknown", 120);
}

function checkAuthRateLimit(req, action, email = "") {
  const key = `${action}:${requestIp(req)}:${normalizeAccountEmail(email) || "unknown"}`;
  const now = Date.now();
  const item = authRateLimits.get(key) || { count: 0, resetAt: now + AUTH_RATE_LIMIT_WINDOW_MS };
  if (item.resetAt <= now) {
    item.count = 0;
    item.resetAt = now + AUTH_RATE_LIMIT_WINDOW_MS;
  }
  item.count += 1;
  authRateLimits.set(key, item);
  if (item.count > AUTH_RATE_LIMIT_MAX) {
    const error = new Error("Too many auth attempts");
    error.statusCode = 429;
    throw error;
  }
}

function passwordValidationError(password = "") {
  const value = String(password || "");
  if (value.length < 8) return "Password must be at least 8 characters";
  if (!/[A-Za-zА-Яа-я]/.test(value) || !/\d/.test(value)) return "Password must include letters and numbers";
  return "";
}

function scopedTokenHash(scope, token = "") {
  return token ? sha256(`${scope}:${token}`) : "";
}

function tokenHashMatches(storedHash = "", scope = "", token = "") {
  const cleanToken = safeText(token, 240);
  const cleanHash = safeText(storedHash, 80);
  if (!cleanToken || !cleanHash) return false;
  const actualHash = scopedTokenHash(scope, cleanToken);
  const stored = Buffer.from(cleanHash);
  const actual = Buffer.from(actualHash);
  return stored.length === actual.length && timingSafeEqual(stored, actual);
}

function hostTokenHash(token = "") {
  return scopedTokenHash("host", token);
}

function joinTokenHash(token = "") {
  return scopedTokenHash("join", token);
}

function participantTokenHash(token = "") {
  return scopedTokenHash("participant", token);
}

function roomEventTokenHash(token = "") {
  return scopedTokenHash("room-event", token);
}

function hasHostToken(room, token = "") {
  return tokenHashMatches(room.hostTokenHash, "host", token);
}

function hasJoinToken(room, token = "") {
  return tokenHashMatches(room.joinTokenHash, "join", token);
}

function sanitizeParticipant(participant = {}, fallbackClientId = "") {
  const clientId = safeText(participant.clientId || fallbackClientId, 80);
  const tokenHash = safeText(participant.tokenHash, 80);
  if (!clientId || !tokenHash) return null;
  return {
    clientId,
    tokenHash,
    name: safeText(participant.name, 40) || "Гость",
    joinedAt: safeText(participant.joinedAt, 40) || new Date().toISOString(),
    lastSeen: Math.max(0, Number(participant.lastSeen) || Date.now()),
    expiresAt:
      safeText(participant.expiresAt, 40) ||
      new Date(Date.now() + PARTICIPANT_TOKEN_TTL_MS).toISOString(),
    isHost: Boolean(participant.isHost),
    canControl: participant.canControl !== false,
    playbackReady: Boolean(participant.playbackReady),
    playbackBlocked: Boolean(participant.playbackBlocked),
    playbackBlockedReason: safeText(participant.playbackBlockedReason, 160),
    playbackUpdatedAt: Math.max(0, Number(participant.playbackUpdatedAt) || 0),
    chatTimestamps: Array.isArray(participant.chatTimestamps)
      ? participant.chatTimestamps.map((item) => Number(item)).filter((item) => Number.isFinite(item))
      : [],
  };
}

function storedParticipants(room) {
  return [...(room.participants || new Map()).entries()]
    .map(([clientId, participant]) => sanitizeParticipant({ ...participant, clientId }, clientId))
    .filter(Boolean);
}

function findParticipantByToken(room, token = "") {
  const cleanToken = safeText(token, 240);
  if (!cleanToken || !(room.participants instanceof Map)) return null;
  const hash = participantTokenHash(cleanToken);
  for (const [clientId, participant] of room.participants.entries()) {
    if (participant.expiresAt && Date.parse(participant.expiresAt) <= Date.now()) {
      room.participants.delete(clientId);
      continue;
    }
    const stored = Buffer.from(safeText(participant.tokenHash, 80));
    const actual = Buffer.from(hash);
    if (stored.length === actual.length && timingSafeEqual(stored, actual)) {
      return { clientId, participant };
    }
  }
  return null;
}

function cleanupRoomEventTokens(now = Date.now()) {
  for (const [hash, session] of roomEventTokens.entries()) {
    if (!session?.expiresAt || session.expiresAt <= now) roomEventTokens.delete(hash);
  }
}

function createRoomEventToken(room, access) {
  cleanupRoomEventTokens();
  const token = randomAccessToken(24);
  const hash = roomEventTokenHash(token);
  roomEventTokens.set(hash, {
    roomId: room.id,
    clientId: access.clientId,
    participantHash: safeText(access.participant?.tokenHash, 80),
    expiresAt: Date.now() + ROOM_EVENT_TOKEN_TTL_MS,
  });
  return token;
}

function cookieValue(req, name) {
  const cookieHeader = String(req.headers.cookie || "");
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName === name) return decodeURIComponent(rawValue.join("=") || "");
  }
  return "";
}

function roomEventCookieName(roomId) {
  return `wp_room_event_${safeText(roomId, 40)}`;
}

function isSecureRequest(req) {
  return req.socket?.encrypted || String(req.headers["x-forwarded-proto"] || "").split(",")[0] === "https";
}

function roomEventCookie(roomId, token, req) {
  const attributes = [
    `${roomEventCookieName(roomId)}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Lax",
    `Path=/api/rooms/${safeText(roomId, 40)}/events`,
    `Max-Age=${Math.floor(ROOM_EVENT_TOKEN_TTL_MS / 1000)}`,
  ];
  if (isSecureRequest(req)) attributes.push("Secure");
  return attributes.join("; ");
}

function roomAccessFromParticipantHash(room, clientId, participantHash) {
  const safeClientId = safeText(clientId, 80);
  const safeHash = safeText(participantHash, 80);
  const participant = room.participants?.get(safeClientId) || null;
  if (!safeClientId || !safeHash || !participant || participant.tokenHash !== safeHash) return { valid: false };
  const isHost = Boolean(participant.isHost || safeClientId === room.hostClientId);
  return {
    valid: true,
    clientId: safeClientId,
    participant,
    isHost,
    canManageSource: isHost,
    canControl: Boolean(isHost || (roomGuestControlAllowed(room) && participant.canControl !== false)),
  };
}

function roomAccessFromEventCookie(room, req) {
  cleanupRoomEventTokens();
  const token = cookieValue(req, roomEventCookieName(room.id));
  const session = roomEventTokens.get(roomEventTokenHash(token));
  if (!token || !session || session.roomId !== room.id || session.expiresAt <= Date.now()) {
    const error = new Error("Valid room event session is required");
    error.statusCode = 403;
    throw error;
  }
  const access = roomAccessFromParticipantHash(room, session.clientId, session.participantHash);
  if (!access.valid) {
    roomEventTokens.delete(roomEventTokenHash(token));
    const error = new Error("Room event session expired");
    error.statusCode = 403;
    throw error;
  }
  return access;
}

function createParticipantSession(room, options = {}) {
  const clientId = safeText(options.clientId, 80) || randomUUID();
  const now = new Date().toISOString();
  const participantToken = randomAccessToken(24);
  const current = room.participants?.get(clientId) || {};
  const participant = sanitizeParticipant(
    {
      ...current,
      clientId,
      tokenHash: participantTokenHash(participantToken),
      name: safeText(options.name, 40) || current.name || "Гость",
      joinedAt: current.joinedAt || now,
      lastSeen: Date.now(),
      expiresAt: new Date(Date.now() + PARTICIPANT_TOKEN_TTL_MS).toISOString(),
      isHost: Boolean(options.isHost || current.isHost),
      canControl: options.canControl !== false,
      playbackReady: Boolean(current.playbackReady),
      playbackBlocked: Boolean(current.playbackBlocked),
      playbackBlockedReason: safeText(current.playbackBlockedReason, 160),
      playbackUpdatedAt: Math.max(0, Number(current.playbackUpdatedAt) || 0),
      chatTimestamps: current.chatTimestamps || [],
    },
    clientId,
  );
  if (!room.participants) room.participants = new Map();
  room.participants.set(clientId, participant);
  return { clientId, participantToken, participant };
}

function touchParticipant(room, access, name = "") {
  if (!access?.participant || !room.participants?.has(access.clientId)) return;
  access.participant.lastSeen = Date.now();
  access.participant.expiresAt = new Date(Date.now() + PARTICIPANT_TOKEN_TTL_MS).toISOString();
  if (name) access.participant.name = safeText(name, 40) || access.participant.name;
  room.participants.set(access.clientId, access.participant);
}

function resetParticipantPlaybackReadiness(room) {
  if (!(room?.participants instanceof Map)) return;
  const now = Date.now();
  for (const [clientId, participant] of room.participants.entries()) {
    room.participants.set(clientId, {
      ...participant,
      playbackReady: false,
      playbackBlocked: false,
      playbackBlockedReason: "",
      playbackUpdatedAt: now,
    });
  }
}

function getRoomAccess(room, credentials = {}) {
  const hostToken = safeText(credentials.hostToken, 240);
  const participantToken = safeText(credentials.participantToken, 240);
  const hostAccess = hasHostToken(room, hostToken);
  const participantMatch = findParticipantByToken(room, participantToken);
  const participant = participantMatch?.participant || null;
  const clientId =
    participantMatch?.clientId || safeText(credentials.clientId, 80) || (hostAccess ? room.hostClientId : "");
  const isHost = Boolean(hostAccess || participant?.isHost);
  const isParticipant = Boolean(participantMatch);
  const valid = Boolean(hostAccess || isParticipant);

  return {
    valid,
    clientId,
    participant,
    isHost,
    canManageSource: isHost,
    canControl: Boolean(isHost || (roomGuestControlAllowed(room) && isParticipant && participant?.canControl !== false)),
  };
}

function requireRoomAccess(room, credentials = {}) {
  const access = getRoomAccess(room, credentials);
  if (!access.valid) {
    const error = new Error("Room access token is required");
    error.statusCode = 403;
    throw error;
  }
  return access;
}

function normalizeIsoTime(value = "", fallback = new Date().toISOString()) {
  const text = safeText(value, 40);
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : fallback;
}

function latestStoredRoomActivity(record = {}, fallback = new Date().toISOString()) {
  const timestamps = [record.lastActivityAt, record.createdAt, record.playback?.updatedAt];
  if (Array.isArray(record.messages)) {
    for (const message of record.messages) timestamps.push(message?.createdAt);
  }
  const latest = timestamps
    .map((value) => Date.parse(safeText(value, 40)))
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => b - a)[0];
  return Number.isFinite(latest) ? new Date(latest).toISOString() : fallback;
}

function roomActivityTime(room) {
  return Date.parse(room.lastActivityAt || room.createdAt || "") || 0;
}

function markRoomActivity(room, now = Date.now()) {
  room.lastActivityAt = new Date(now).toISOString();
}

function isRoomDeactivated(room) {
  return Boolean(room.deactivatedAt);
}

function closeRoomStreams(room, payload = {}) {
  const streams = roomStreams.get(room.id);
  if (!streams) return;
  for (const stream of streams.values()) {
    try {
      writeSse(stream.response, "room-deactivated", payload);
      stream.response.end();
    } catch {
      if (!stream.response.destroyed) stream.response.destroy();
    }
  }
  roomStreams.delete(room.id);
}

function deactivateRoom(room, reason = "inactive") {
  if (!room || isRoomDeactivated(room)) return false;
  room.deactivatedAt = new Date().toISOString();
  room.deactivationReason = safeText(reason, 80) || "inactive";
  room.viewers?.clear();
  closeRoomStreams(room, {
    id: room.id,
    deactivatedAt: room.deactivatedAt,
    reason: room.deactivationReason,
  });
  return true;
}

function maybeDeactivateInactiveRoom(room, now = Date.now()) {
  if (!room || isRoomDeactivated(room)) return false;
  const lastActivity = roomActivityTime(room);
  if (!lastActivity || now - lastActivity <= ROOM_INACTIVITY_MS) return false;
  return deactivateRoom(room, "inactive");
}

function deactivateInactiveRooms(now = Date.now()) {
  let count = 0;
  for (const room of rooms.values()) {
    if (maybeDeactivateInactiveRoom(room, now)) count += 1;
  }
  if (count) {
    persistRoomsSoon();
    console.log(`Deactivated ${count} inactive room${count === 1 ? "" : "s"}`);
  }
  return count;
}

function storedRoom(room) {
  return {
    id: room.id,
    createdAt: room.createdAt,
    lastActivityAt: room.lastActivityAt || room.createdAt,
    deactivatedAt: room.deactivatedAt || "",
    deactivationReason: room.deactivationReason || "",
    mode: room.mode || "party",
    hostTokenHash: room.hostTokenHash || "",
    joinTokenHash: room.joinTokenHash || "",
    hostClientId: room.hostClientId,
    discoverable: Boolean(room.discoverable),
    content: room.content,
    videoSrc: room.videoSrc,
    sourceLabel: room.sourceLabel,
    sourceKind: room.sourceKind || "video",
    episodes: room.episodes || [],
    currentEpisodeId: room.currentEpisodeId || "",
    currentEpisodeTitle: room.currentEpisodeTitle || "",
    allowGuestControl: room.allowGuestControl,
    guestControlMode: room.guestControlMode || "",
    playback: currentPlayback(room),
    participants: storedParticipants(room),
    messages: room.messages.slice(-MAX_CHAT_MESSAGES),
  };
}

function hydrateRoom(record) {
  const playback = record.playback || {};
  const fallbackHostToken = record.hostToken || randomUUID();
  const createdAt = normalizeIsoTime(record.createdAt, new Date().toISOString());
  const lastActivityAt = latestStoredRoomActivity(record, createdAt);
  const participants = new Map();
  if (Array.isArray(record.participants)) {
    for (const item of record.participants) {
      const participant = sanitizeParticipant(item, item?.clientId);
      if (participant) participants.set(participant.clientId, participant);
    }
  }
  return {
    id: safeText(record.id, 40),
    createdAt,
    lastActivityAt,
    deactivatedAt: normalizeIsoTime(record.deactivatedAt, ""),
    deactivationReason: safeText(record.deactivationReason, 80),
    mode: safeText(record.mode, 20) === "solo" ? "solo" : "party",
    hostTokenHash: record.hostTokenHash || hostTokenHash(fallbackHostToken),
    joinTokenHash: safeText(record.joinTokenHash, 80),
    hostClientId: record.hostClientId || "",
    discoverable: Boolean(record.discoverable),
    content: record.content || {
      id: "stored",
      type: "film",
      typeLabel: "Фильм",
      url: BASE_URL,
      slug: "stored",
      title: "Кинозал",
      originalTitle: "",
      year: "",
      genres: [],
      country: "",
      description: "",
      posterUrl: "",
      lastmod: "",
      enriched: false,
    },
    videoSrc: cleanVideoSrc(record.videoSrc, { trusted: true }),
    sourceLabel: safeText(record.sourceLabel, 80) || "Ручной источник",
    sourceKind: safeText(record.sourceKind, 20) || "video",
    episodes: Array.isArray(record.episodes) ? record.episodes.map(publicEpisode) : [],
    currentEpisodeId: safeText(record.currentEpisodeId, 80),
    currentEpisodeTitle: safeText(record.currentEpisodeTitle, 120),
    allowGuestControl: record.allowGuestControl === true,
    guestControlMode: safeText(record.guestControlMode, 40),
    playback: {
      paused: playback.paused !== false,
      stalled: Boolean(playback.stalled),
      position: Math.max(0, Number(playback.position) || 0),
      rate: Number(playback.rate) || 1,
      updatedAt: Math.max(0, Number(playback.updatedAt) || Date.now()),
      updatedBy: safeText(playback.updatedBy, 80),
      controlRevision: Math.max(0, Number(playback.controlRevision) || 0),
    },
    viewers: new Map(),
    participants,
    messages: Array.isArray(record.messages) ? record.messages.slice(-MAX_CHAT_MESSAGES) : [],
  };
}

function mysqlRoomRecord(row, participants = [], messages = []) {
  return {
    id: row.id,
    createdAt: fromMysqlDate(row.created_at),
    lastActivityAt: fromMysqlDate(row.last_activity_at),
    deactivatedAt: fromMysqlDateOrEmpty(row.deactivated_at),
    deactivationReason: row.deactivation_reason || "",
    mode: row.mode,
    hostTokenHash: row.host_token_hash || "",
    joinTokenHash: row.join_token_hash || "",
    hostClientId: row.host_client_id || "",
    discoverable: Boolean(row.discoverable),
    content: parseJson(row.content_json, null),
    videoSrc: row.video_src || "",
    sourceLabel: row.source_label || "",
    sourceKind: row.source_kind || "video",
    episodes: parseJson(row.episodes_json, []),
    currentEpisodeId: row.current_episode_id || "",
    currentEpisodeTitle: row.current_episode_title || "",
    allowGuestControl: Boolean(row.allow_guest_control),
    guestControlMode: row.guest_control_mode || "",
    playback: parseJson(row.playback_json, {}),
    participants,
    messages,
  };
}

function loadLegacyRoomsFromJson() {
  try {
    const payload = JSON.parse(fs.readFileSync(roomStorePath, "utf8"));
    let count = 0;
    for (const record of payload.rooms || []) {
      const room = hydrateRoom(record);
      if (room.id && room.videoSrc) {
        rooms.set(room.id, room);
        count += 1;
      }
    }
    if (count) console.log(`Imported ${count} legacy room${count === 1 ? "" : "s"} from ${path.basename(roomStorePath)}`);
  } catch (error) {
    if (error.code !== "ENOENT") console.warn(`Could not load rooms: ${error.message}`);
  }
}

async function loadRoomsFromMysql() {
  rooms.clear();
  const [roomRows] = await mysqlPool.query("SELECT * FROM watch_rooms ORDER BY created_at DESC");
  const [participantRows] = await mysqlPool.query("SELECT * FROM watch_room_participants ORDER BY joined_at ASC");
  const [messageRows] = await mysqlPool.query("SELECT * FROM watch_room_messages ORDER BY created_at ASC");

  const participantsByRoom = new Map();
  for (const row of participantRows) {
    if (!participantsByRoom.has(row.room_id)) participantsByRoom.set(row.room_id, []);
    participantsByRoom.get(row.room_id).push({
      clientId: row.client_id,
      tokenHash: row.token_hash,
      name: row.name,
      joinedAt: fromMysqlDate(row.joined_at),
      lastSeen: Number(row.last_seen) || 0,
      expiresAt: fromMysqlDateOrEmpty(row.expires_at),
      isHost: Boolean(row.is_host),
      canControl: Boolean(row.can_control),
      playbackReady: Boolean(row.playback_ready),
      playbackBlocked: Boolean(row.playback_blocked),
      playbackBlockedReason: row.playback_blocked_reason || "",
      playbackUpdatedAt: Number(row.playback_updated_at) || 0,
      chatTimestamps: parseJson(row.chat_timestamps_json, []),
    });
  }

  const messagesByRoom = new Map();
  for (const row of messageRows) {
    if (!messagesByRoom.has(row.room_id)) messagesByRoom.set(row.room_id, []);
    const payload = parseJson(row.payload_json, null);
    messagesByRoom.get(row.room_id).push(
      payload || {
        id: row.message_id,
        clientId: row.client_id,
        name: row.name,
        text: row.text,
        createdAt: fromMysqlDate(row.created_at),
        system: Boolean(row.system),
      },
    );
  }

  for (const row of roomRows) {
    const room = hydrateRoom(mysqlRoomRecord(row, participantsByRoom.get(row.id) || [], messagesByRoom.get(row.id) || []));
    if (room.id && room.videoSrc) rooms.set(room.id, room);
  }
}

async function importLegacyRoomsToMysql() {
  let payload = null;
  try {
    payload = JSON.parse(fs.readFileSync(roomStorePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn(`Could not import legacy rooms: ${error.message}`);
    return;
  }

  let imported = 0;
  for (const record of payload.rooms || []) {
    const room = hydrateRoom(record);
    if (!room.id || !room.videoSrc) continue;
    const [existing] = await mysqlPool.execute("SELECT id FROM watch_rooms WHERE id = ? LIMIT 1", [room.id]);
    if (existing.length) continue;
    await persistRoomToMysql(room);
    imported += 1;
  }
  if (imported) console.log(`Imported ${imported} legacy room${imported === 1 ? "" : "s"} into MySQL`);
}

async function loadStoredRooms() {
  if (dataStoreMode === "mysql") {
    await importLegacyRoomsToMysql();
    await loadRoomsFromMysql();
    return;
  }

  rooms.clear();
  if (process.env.ROOM_STORE_PATH) loadLegacyRoomsFromJson();
}

let persistRoomsTimer = null;
let roomWatcherTimer = null;

function persistRoomsSoon() {
  clearTimeout(persistRoomsTimer);
  persistRoomsTimer = setTimeout(() => {
    persistRooms().catch((error) => console.warn(`Could not save rooms: ${error.message}`));
  }, 150);
}

async function persistRoomToMysql(room, connection = mysqlPool) {
  const record = storedRoom(room);
  await connection.execute(
    `
      INSERT INTO watch_rooms (
        id, created_at, last_activity_at, deactivated_at, deactivation_reason, mode,
        host_token_hash, join_token_hash, host_client_id, discoverable, content_json,
        video_src, source_label, source_kind, episodes_json, current_episode_id,
        current_episode_title, allow_guest_control, guest_control_mode, playback_json, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        last_activity_at = VALUES(last_activity_at),
        deactivated_at = VALUES(deactivated_at),
        deactivation_reason = VALUES(deactivation_reason),
        mode = VALUES(mode),
        host_token_hash = VALUES(host_token_hash),
        join_token_hash = VALUES(join_token_hash),
        host_client_id = VALUES(host_client_id),
        discoverable = VALUES(discoverable),
        content_json = VALUES(content_json),
        video_src = VALUES(video_src),
        source_label = VALUES(source_label),
        source_kind = VALUES(source_kind),
        episodes_json = VALUES(episodes_json),
        current_episode_id = VALUES(current_episode_id),
        current_episode_title = VALUES(current_episode_title),
        allow_guest_control = VALUES(allow_guest_control),
        guest_control_mode = VALUES(guest_control_mode),
        playback_json = VALUES(playback_json),
        updated_at = VALUES(updated_at)
    `,
    [
      record.id,
      toMysqlDate(record.createdAt),
      toMysqlDate(record.lastActivityAt || record.createdAt),
      toMysqlDateOrNull(record.deactivatedAt),
      record.deactivationReason || "",
      record.mode || "party",
      record.hostTokenHash || "",
      record.joinTokenHash || "",
      record.hostClientId || "",
      record.discoverable ? 1 : 0,
      JSON.stringify(record.content || {}),
      record.videoSrc || "",
      record.sourceLabel || "",
      record.sourceKind || "video",
      JSON.stringify(record.episodes || []),
      record.currentEpisodeId || "",
      record.currentEpisodeTitle || "",
      record.allowGuestControl === false ? 0 : 1,
      record.guestControlMode || "",
      JSON.stringify(record.playback || {}),
      toMysqlDate(new Date().toISOString()),
    ],
  );

  await connection.execute("DELETE FROM watch_room_participants WHERE room_id = ?", [record.id]);
  for (const participant of record.participants || []) {
    await connection.execute(
      `
        INSERT INTO watch_room_participants (
          room_id, client_id, token_hash, name, joined_at, last_seen, expires_at,
          is_host, can_control, playback_ready, playback_blocked, playback_blocked_reason,
          playback_updated_at, chat_timestamps_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        record.id,
        participant.clientId,
        participant.tokenHash,
        participant.name,
        toMysqlDate(participant.joinedAt),
        Math.max(0, Number(participant.lastSeen) || 0),
        toMysqlDateOrNull(participant.expiresAt),
        participant.isHost ? 1 : 0,
        participant.canControl === false ? 0 : 1,
        participant.playbackReady ? 1 : 0,
        participant.playbackBlocked ? 1 : 0,
        participant.playbackBlockedReason || "",
        Math.max(0, Number(participant.playbackUpdatedAt) || 0),
        JSON.stringify(participant.chatTimestamps || []),
      ],
    );
  }

  await connection.execute("DELETE FROM watch_room_messages WHERE room_id = ?", [record.id]);
  for (const message of record.messages || []) {
    await connection.execute(
      `
        INSERT INTO watch_room_messages (
          room_id, message_id, client_id, name, text, created_at, \`system\`, payload_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        record.id,
        safeText(message.id, 80) || randomUUID(),
        safeText(message.clientId, 120),
        safeText(message.name, 80),
        safeText(message.text, 4000),
        toMysqlDate(message.createdAt),
        message.system ? 1 : 0,
        JSON.stringify(message),
      ],
    );
  }
}

async function persistRoomsToMysql() {
  if (!mysqlPool) return;
  const connection = await mysqlPool.getConnection();
  try {
    await connection.beginTransaction();
    for (const room of rooms.values()) {
      await persistRoomToMysql(room, connection);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function persistRooms() {
  if (dataStoreMode !== "mysql") return;
  await persistRoomsToMysql();
}

function startRoomWatcher() {
  deactivateInactiveRooms();
  if (roomWatcherTimer) return;
  roomWatcherTimer = setInterval(() => {
    deactivateInactiveRooms();
  }, ROOM_WATCHER_INTERVAL_MS);
  roomWatcherTimer.unref?.();
}

let mysqlPool = null;
let userStoreMode = "memory";
let dataStoreMode = "memory";

function mysqlConnectionConfig(useDatabase = true) {
  const config = {
    charset: "utf8mb4",
    dateStrings: true,
    waitForConnections: true,
    connectionLimit: 10,
    user: MYSQL_USER,
  };
  if (MYSQL_PASSWORD) config.password = MYSQL_PASSWORD;
  if (MYSQL_SOCKET) {
    config.socketPath = MYSQL_SOCKET;
  } else {
    config.host = MYSQL_HOST;
    config.port = MYSQL_PORT;
  }
  if (useDatabase) config.database = MYSQL_DATABASE;
  return config;
}

async function ensureMysqlPool() {
  if (mysqlPool) return mysqlPool;
  const serverConnection = await mysql.createConnection(mysqlConnectionConfig(false));
  await serverConnection.execute(
    `CREATE DATABASE IF NOT EXISTS \`${MYSQL_DATABASE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  );
  await serverConnection.end();
  mysqlPool = mysql.createPool(mysqlConnectionConfig(true));
  return mysqlPool;
}

function toMysqlDate(value = "") {
  const date = new Date(value);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return safeDate.toISOString().slice(0, 19).replace("T", " ");
}

function toMysqlDateOrNull(value = "") {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 19).replace("T", " ");
}

function fromMysqlDate(value = "") {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  const normalized = String(value).includes("T") ? String(value) : String(value).replace(" ", "T");
  const date = new Date(normalized.endsWith("Z") ? normalized : `${normalized}Z`);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function fromMysqlDateOrEmpty(value = "") {
  if (!value) return "";
  return fromMysqlDate(value);
}

function parseJson(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeAccountEmail(value = "") {
  return safeText(value, 120).toLowerCase();
}

function sha256(value = "") {
  return createHash("sha256").update(String(value)).digest("hex");
}

function legacyPasswordHash(password, salt) {
  return sha256(`${salt}:${password}`);
}

async function createPasswordRecord(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = await scryptAsync(String(password), salt, 64, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return {
    salt,
    passwordHash: `scrypt$32768$8$1$${salt}$${hash.toString("hex")}`,
  };
}

async function verifyPassword(user, password) {
  const stored = String(user?.passwordHash || "");
  if (stored.startsWith("scrypt$")) {
    const [, n, r, p, salt, expectedHex] = stored.split("$");
    const expected = Buffer.from(expectedHex || "", "hex");
    if (!salt || !expected.length) return false;
    const actual = await scryptAsync(String(password), salt, expected.length, {
      N: Number(n) || 32768,
      r: Number(r) || 8,
      p: Number(p) || 1,
      maxmem: 64 * 1024 * 1024,
    });
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  return stored === legacyPasswordHash(password, user.salt);
}

function publicUser(user) {
  return {
    registered: true,
    name: user.name,
    email: user.email,
    accountId: user.email,
  };
}

async function initUserStore() {
  if (USER_STORE === "memory") {
    userStoreMode = "memory";
    console.warn("User store: memory (set USER_STORE=mysql and MySQL_* env vars for persistent accounts)");
    return;
  }

  try {
    await ensureMysqlPool();
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS watch_users (
        email VARCHAR(160) PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        salt VARCHAR(120) NOT NULL,
        password_hash VARCHAR(220) NOT NULL,
        session_hashes LONGTEXT NOT NULL,
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS watch_history (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_email VARCHAR(160) NOT NULL,
        entry_id VARCHAR(220) NOT NULL,
        room_id VARCHAR(40) NOT NULL DEFAULT '',
        mode VARCHAR(20) NOT NULL DEFAULT 'party',
        title VARCHAR(240) NOT NULL,
        poster_url TEXT NULL,
        source_label VARCHAR(160) NOT NULL DEFAULT '',
        episode VARCHAR(200) NOT NULL DEFAULT '',
        action VARCHAR(40) NOT NULL DEFAULT '',
        position_seconds DOUBLE NOT NULL DEFAULT 0,
        duration_seconds DOUBLE NOT NULL DEFAULT 0,
        watched_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        UNIQUE KEY uniq_user_entry (user_email, entry_id),
        KEY idx_user_watched (user_email, watched_at),
        CONSTRAINT fk_watch_history_user FOREIGN KEY (user_email) REFERENCES watch_users(email) ON DELETE CASCADE
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    await mysqlPool.query("ALTER TABLE watch_users MODIFY password_hash VARCHAR(220) NOT NULL");
    await loadStoredUsers();
    userStoreMode = "mysql";
  } catch (error) {
    mysqlPool = null;
    if (USER_STORE === "auto") {
      userStoreMode = "memory";
      console.warn(`MySQL unavailable (${error.message}); falling back to USER_STORE=memory`);
      return;
    }
    throw new Error(
      `MySQL user store unavailable: ${error.message}. Set USER_STORE=memory for local dev, or configure MYSQL_HOST/MYSQL_PORT or MYSQL_SOCKET explicitly.`,
    );
  }
}

async function initDataStore() {
  if (DATA_STORE === "memory") {
    dataStoreMode = "memory";
    console.warn("Data store: memory (set DATA_STORE=mysql for persistent rooms and Filmix cache)");
    return;
  }

  try {
    await ensureMysqlPool();
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS watch_rooms (
        id VARCHAR(40) PRIMARY KEY,
        created_at DATETIME NOT NULL,
        last_activity_at DATETIME NOT NULL,
        deactivated_at DATETIME NULL,
        deactivation_reason VARCHAR(80) NOT NULL DEFAULT '',
        mode VARCHAR(20) NOT NULL DEFAULT 'party',
        host_token_hash CHAR(64) NOT NULL DEFAULT '',
        join_token_hash CHAR(64) NOT NULL DEFAULT '',
        host_client_id VARCHAR(120) NOT NULL DEFAULT '',
        discoverable TINYINT(1) NOT NULL DEFAULT 0,
        content_json LONGTEXT NOT NULL,
        video_src TEXT NOT NULL,
        source_label VARCHAR(160) NOT NULL DEFAULT '',
        source_kind VARCHAR(40) NOT NULL DEFAULT 'video',
        episodes_json LONGTEXT NOT NULL,
        current_episode_id VARCHAR(120) NOT NULL DEFAULT '',
        current_episode_title VARCHAR(200) NOT NULL DEFAULT '',
        allow_guest_control TINYINT(1) NOT NULL DEFAULT 0,
        guest_control_mode VARCHAR(40) NOT NULL DEFAULT '',
        playback_json LONGTEXT NOT NULL,
        updated_at DATETIME NOT NULL,
        KEY idx_rooms_last_activity (last_activity_at),
        KEY idx_rooms_deactivated (deactivated_at),
        KEY idx_rooms_public (discoverable, mode, source_kind)
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS watch_room_participants (
        room_id VARCHAR(40) NOT NULL,
        client_id VARCHAR(120) NOT NULL,
        token_hash CHAR(64) NOT NULL,
        name VARCHAR(80) NOT NULL DEFAULT 'Гость',
        joined_at DATETIME NOT NULL,
        last_seen BIGINT UNSIGNED NOT NULL DEFAULT 0,
        expires_at DATETIME NULL,
        is_host TINYINT(1) NOT NULL DEFAULT 0,
        can_control TINYINT(1) NOT NULL DEFAULT 1,
        playback_ready TINYINT(1) NOT NULL DEFAULT 0,
        playback_blocked TINYINT(1) NOT NULL DEFAULT 0,
        playback_blocked_reason VARCHAR(160) NOT NULL DEFAULT '',
        playback_updated_at BIGINT UNSIGNED NOT NULL DEFAULT 0,
        chat_timestamps_json TEXT NOT NULL,
        PRIMARY KEY (room_id, client_id),
        UNIQUE KEY uniq_room_participant_token (token_hash),
        KEY idx_room_participants_expires (expires_at),
        CONSTRAINT fk_room_participants_room FOREIGN KEY (room_id) REFERENCES watch_rooms(id) ON DELETE CASCADE
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    try {
      await mysqlPool.query("ALTER TABLE watch_rooms MODIFY allow_guest_control TINYINT(1) NOT NULL DEFAULT 0");
    } catch (error) {
      if (!/check that column\/key exists|unknown column/i.test(error.message)) throw error;
    }
    try {
      await mysqlPool.query("ALTER TABLE watch_rooms ADD COLUMN guest_control_mode VARCHAR(40) NOT NULL DEFAULT '' AFTER allow_guest_control");
    } catch (error) {
      if (!/Duplicate column/i.test(error.message)) throw error;
    }
    for (const statement of [
      "ALTER TABLE watch_room_participants ADD COLUMN playback_ready TINYINT(1) NOT NULL DEFAULT 0 AFTER can_control",
      "ALTER TABLE watch_room_participants ADD COLUMN playback_blocked TINYINT(1) NOT NULL DEFAULT 0 AFTER playback_ready",
      "ALTER TABLE watch_room_participants ADD COLUMN playback_blocked_reason VARCHAR(160) NOT NULL DEFAULT '' AFTER playback_blocked",
      "ALTER TABLE watch_room_participants ADD COLUMN playback_updated_at BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER playback_blocked_reason",
    ]) {
      try {
        await mysqlPool.query(statement);
      } catch (error) {
        if (!/Duplicate column/i.test(error.message)) throw error;
      }
    }
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS watch_room_messages (
        room_id VARCHAR(40) NOT NULL,
        message_id VARCHAR(80) NOT NULL,
        client_id VARCHAR(120) NOT NULL DEFAULT '',
        name VARCHAR(80) NOT NULL DEFAULT '',
        text TEXT NOT NULL,
        created_at DATETIME NOT NULL,
        \`system\` TINYINT(1) NOT NULL DEFAULT 0,
        payload_json LONGTEXT NOT NULL,
        PRIMARY KEY (room_id, message_id),
        KEY idx_room_messages_created (room_id, created_at),
        CONSTRAINT fk_room_messages_room FOREIGN KEY (room_id) REFERENCES watch_rooms(id) ON DELETE CASCADE
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS filmix_catalog_items (
        url_hash CHAR(64) PRIMARY KEY,
        item_id VARCHAR(220) NOT NULL DEFAULT '',
        url TEXT NOT NULL,
        slug VARCHAR(240) NOT NULL DEFAULT '',
        title VARCHAR(500) NOT NULL DEFAULT '',
        original_title VARCHAR(500) NOT NULL DEFAULT '',
        type VARCHAR(40) NOT NULL DEFAULT '',
        type_label VARCHAR(120) NOT NULL DEFAULT '',
        year VARCHAR(40) NOT NULL DEFAULT '',
        genres_json TEXT NOT NULL,
        country VARCHAR(160) NOT NULL DEFAULT '',
        description MEDIUMTEXT NOT NULL,
        poster_url TEXT NULL,
        source_label VARCHAR(120) NOT NULL DEFAULT 'Filmix',
        item_json LONGTEXT NOT NULL,
        indexed_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        KEY idx_filmix_catalog_type (type),
        KEY idx_filmix_catalog_slug (slug),
        KEY idx_filmix_catalog_title (title(191)),
        KEY idx_filmix_catalog_updated (updated_at)
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS filmix_catalog_meta (
        meta_key VARCHAR(80) PRIMARY KEY,
        meta_json LONGTEXT NOT NULL,
        updated_at DATETIME NOT NULL
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS catalog_sources (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        source_id VARCHAR(40) NOT NULL,
        name VARCHAR(120) NOT NULL,
        base_url VARCHAR(500) NOT NULL,
        playback_kind VARCHAR(40) NOT NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        scan_interval_minutes INT NOT NULL DEFAULT ${CATALOG_SCAN_INTERVAL_MINUTES},
        last_scan_at DATETIME NULL,
        next_scan_at DATETIME NULL,
        scan_status VARCHAR(20) NOT NULL DEFAULT 'idle',
        scan_error TEXT NULL,
        item_count INT UNSIGNED NOT NULL DEFAULT 0,
        type_counts_json LONGTEXT NULL,
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        UNIQUE KEY uniq_catalog_source (source_id),
        KEY idx_catalog_sources_next_scan (enabled, next_scan_at),
        KEY idx_catalog_sources_status (scan_status)
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS catalog_items (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        source_id VARCHAR(40) NOT NULL,
        external_id VARCHAR(220) NOT NULL DEFAULT '',
        url_hash CHAR(64) NOT NULL,
        url TEXT NOT NULL,
        slug VARCHAR(240) NOT NULL DEFAULT '',
        type VARCHAR(40) NOT NULL DEFAULT 'film',
        type_label VARCHAR(120) NOT NULL DEFAULT '',
        title VARCHAR(500) NOT NULL DEFAULT '',
        original_title VARCHAR(500) NOT NULL DEFAULT '',
        year VARCHAR(40) NOT NULL DEFAULT '',
        country VARCHAR(160) NOT NULL DEFAULT '',
        description MEDIUMTEXT NOT NULL,
        poster_url TEXT NULL,
        lastmod VARCHAR(80) NOT NULL DEFAULT '',
        playback_kind VARCHAR(40) NOT NULL DEFAULT '',
        genres_json TEXT NOT NULL,
        item_json LONGTEXT NOT NULL,
        enriched TINYINT(1) NOT NULL DEFAULT 0,
        stale TINYINT(1) NOT NULL DEFAULT 0,
        search_text MEDIUMTEXT NOT NULL,
        indexed_at DATETIME NOT NULL,
        last_seen_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        created_at DATETIME NOT NULL,
        UNIQUE KEY uniq_catalog_source_url (source_id, url_hash),
        KEY idx_catalog_source_type (source_id, type),
        KEY idx_catalog_source_type_stale (source_id, type, stale),
        KEY idx_catalog_source_updated (source_id, updated_at),
        KEY idx_catalog_source_stale (source_id, stale),
        KEY idx_catalog_title (title(191)),
        FULLTEXT KEY ft_catalog_search (title, original_title, description, search_text)
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    try {
      await mysqlPool.query("ALTER TABLE catalog_sources ADD COLUMN type_counts_json LONGTEXT NULL AFTER item_count");
    } catch (error) {
      if (!/Duplicate column/i.test(error.message)) throw error;
    }
    try {
      await mysqlPool.query("ALTER TABLE catalog_items ADD KEY idx_catalog_source_type_stale (source_id, type, stale)");
    } catch (error) {
      if (!/Duplicate key name/i.test(error.message)) throw error;
    }
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS catalog_playback_sources (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        catalog_item_id BIGINT UNSIGNED NULL,
        source_id VARCHAR(40) NOT NULL,
        source_page_url_hash CHAR(64) NOT NULL,
        source_page_url TEXT NOT NULL,
        embed_url TEXT NULL,
        stream_url TEXT NULL,
        proxied_url TEXT NULL,
        poster_url TEXT NULL,
        source_label VARCHAR(160) NOT NULL DEFAULT '',
        source_kind VARCHAR(40) NOT NULL DEFAULT 'video',
        episode_id VARCHAR(120) NOT NULL DEFAULT '',
        episode_title VARCHAR(200) NOT NULL DEFAULT '',
        episodes_json LONGTEXT NOT NULL,
        source_json LONGTEXT NOT NULL,
        last_resolved_at DATETIME NULL,
        expires_at DATETIME NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'valid',
        fail_count INT UNSIGNED NOT NULL DEFAULT 0,
        last_error TEXT NULL,
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        UNIQUE KEY uniq_catalog_playback (source_id, source_page_url_hash, episode_id),
        KEY idx_catalog_playback_status (source_id, status, expires_at),
        KEY idx_catalog_playback_item (catalog_item_id)
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    await ensureCatalogSourceRows();
    await backfillCatalogSourceCounts();
    dataStoreMode = "mysql";
  } catch (error) {
    if (DATA_STORE === "auto") {
      dataStoreMode = "memory";
      console.warn(`MySQL data store unavailable (${error.message}); falling back to DATA_STORE=memory`);
      return;
    }
    throw new Error(
      `MySQL data store unavailable: ${error.message}. Set DATA_STORE=memory for temporary local dev, or configure MYSQL_HOST/MYSQL_PORT or MYSQL_SOCKET explicitly.`,
    );
  }
}

function catalogNextScanDate(from = new Date()) {
  const date = from instanceof Date ? from : new Date(from);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return new Date(safeDate.getTime() + CATALOG_SCAN_INTERVAL_MINUTES * 60 * 1000);
}

async function ensureCatalogSourceRows() {
  if (!mysqlPool) return;
  const now = new Date();
  for (const source of Object.values(catalogSources)) {
    await mysqlPool.execute(
      `
        INSERT INTO catalog_sources (
          source_id, name, base_url, playback_kind, enabled, scan_interval_minutes,
          next_scan_at, scan_status, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, 1, ?, ?, 'idle', ?, ?)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          base_url = VALUES(base_url),
          playback_kind = VALUES(playback_kind),
          scan_interval_minutes = VALUES(scan_interval_minutes),
          next_scan_at = IF(last_scan_at IS NULL OR item_count = 0 OR next_scan_at IS NULL, VALUES(next_scan_at), next_scan_at),
          updated_at = VALUES(updated_at)
      `,
      [
        source.id,
        source.name,
        source.url,
        source.playbackKind,
        CATALOG_SCAN_INTERVAL_MINUTES,
        toMysqlDate(now.toISOString()),
        toMysqlDate(now.toISOString()),
        toMysqlDate(now.toISOString()),
      ],
    );
  }
}

async function backfillCatalogSourceCounts() {
  if (!mysqlPool) return;
  const [rows] = await mysqlPool.execute(
    "SELECT source_id FROM catalog_sources WHERE type_counts_json IS NULL OR type_counts_json = ''",
  );
  for (const row of rows) {
    const sourceId = scannerSourceId(row.source_id);
    if (sourceId) await refreshCatalogSourceItemCount(sourceId);
  }
}

async function markCatalogSourceRunning(sourceId) {
  if (!mysqlPool) return;
  await mysqlPool.execute(
    "UPDATE catalog_sources SET scan_status = 'running', scan_error = NULL, updated_at = ? WHERE source_id = ?",
    [toMysqlDate(new Date().toISOString()), sourceId],
  );
}

async function markCatalogSourceSuccess(sourceId, itemCount, scannedAt = new Date().toISOString()) {
  if (!mysqlPool) return;
  const scanDate = new Date(scannedAt);
  const safeScanDate = Number.isNaN(scanDate.getTime()) ? new Date() : scanDate;
  await mysqlPool.execute(
    `
      UPDATE catalog_sources
      SET scan_status = 'success',
        scan_error = NULL,
        item_count = ?,
        last_scan_at = ?,
        next_scan_at = ?,
        updated_at = ?
      WHERE source_id = ?
    `,
    [
      Number(itemCount) || 0,
      toMysqlDate(safeScanDate.toISOString()),
      toMysqlDate(catalogNextScanDate(safeScanDate).toISOString()),
      toMysqlDate(new Date().toISOString()),
      sourceId,
    ],
  );
}

async function markCatalogSourceFailed(sourceId, error) {
  if (!mysqlPool) return;
  const now = new Date().toISOString();
  await mysqlPool.execute(
    `
      UPDATE catalog_sources
      SET scan_status = 'failed',
        scan_error = ?,
        next_scan_at = ?,
        updated_at = ?
      WHERE source_id = ?
    `,
    [
      safeText(error?.message || error, 1000),
      toMysqlDate(catalogNextScanDate(now).toISOString()),
      toMysqlDate(now),
      sourceId,
    ],
  );
}

async function importLegacyUafixCatalogToMysql() {
  if (!mysqlPool || dataStoreMode !== "mysql") return 0;
  const [rows] = await mysqlPool.execute("SELECT COUNT(*) AS count FROM catalog_items WHERE source_id = 'uafix'");
  if (Number(rows[0]?.count) > 0) return 0;
  const legacy = buildUafixCatalogStateFromFiles();
  const imported = await upsertCatalogItems("uafix", legacy.catalog, {
    indexedAt: legacy.summary?.fetched_at || new Date().toISOString(),
  });
  if (imported) {
    await markCatalogSourceSuccess("uafix", imported, legacy.summary?.fetched_at || new Date().toISOString());
    console.log(`Imported ${imported} legacy UAFIX catalog items into MySQL`);
  }
  return imported;
}

async function repairUafixCatalogTypesInMysql() {
  if (!mysqlPool || dataStoreMode !== "mysql") return;
  await mysqlPool.execute(`
    UPDATE catalog_items
    SET
      type = CASE
        WHEN url LIKE 'https://uafix.net/serials/%' THEN 'series'
        WHEN url LIKE 'https://uafix.net/cartoons/%' THEN 'cartoon'
        ELSE 'film'
      END,
      type_label = CASE
        WHEN url LIKE 'https://uafix.net/serials/%' THEN 'Сериал'
        WHEN url LIKE 'https://uafix.net/cartoons/%' THEN 'Мультфильм'
        ELSE 'Фильм'
      END,
      slug = SUBSTRING_INDEX(TRIM(TRAILING '/' FROM url), '/', -1)
    WHERE source_id = 'uafix'
      AND (
        slug = 'uafix'
        OR (url LIKE 'https://uafix.net/serials/%' AND type <> 'series')
        OR (url LIKE 'https://uafix.net/cartoons/%' AND type <> 'cartoon')
        OR (url LIKE 'https://uafix.net/films/%' AND type <> 'film')
        OR (url LIKE 'https://uafix.net/anime/%' AND type <> 'film')
      )
  `);
  await refreshCatalogSourceItemCount("uafix");
}

async function importLegacyFilmixCatalogToMysql() {
  if (!mysqlPool || dataStoreMode !== "mysql") return 0;
  const [rows] = await mysqlPool.execute("SELECT COUNT(*) AS count FROM catalog_items WHERE source_id = 'filmix'");
  if (Number(rows[0]?.count) > 0) return 0;
  await loadFilmixIndex();
  const imported = await upsertCatalogItems("filmix", filmixCatalogIndex.items, {
    indexedAt: filmixCatalogIndex.fetchedAt || new Date().toISOString(),
  });
  if (imported) {
    await markCatalogSourceSuccess("filmix", imported, filmixCatalogIndex.fetchedAt || new Date().toISOString());
    console.log(`Imported ${imported} legacy Filmix catalog cards into MySQL catalog index`);
  }
  return imported;
}

async function importLegacyCatalogsToMysql() {
  if (!mysqlPool || dataStoreMode !== "mysql" || !CATALOG_LEGACY_IMPORT_ENABLED) return;
  await importLegacyUafixCatalogToMysql();
  await repairUafixCatalogTypesInMysql();
  await importLegacyFilmixCatalogToMysql();
}

async function loadStoredUsers() {
  users.clear();
  const [userRows] = await mysqlPool.query(
    "SELECT email, name, salt, password_hash AS passwordHash, session_hashes AS sessionHashes, created_at AS createdAt, updated_at AS updatedAt FROM watch_users",
  );

  for (const row of userRows) {
    const email = normalizeAccountEmail(row.email);
    if (!email || !row.passwordHash || !row.salt) continue;
    let sessionHashes = [];
    try {
      sessionHashes = JSON.parse(row.sessionHashes || "[]");
    } catch {
      sessionHashes = [];
    }
    users.set(email, {
      email,
      name: safeText(row.name, 60) || email.split("@")[0],
      salt: safeText(row.salt, 120),
      passwordHash: safeText(row.passwordHash, 220),
      sessionHashes: Array.isArray(sessionHashes) ? sessionHashes.map((item) => safeText(item, 120)).filter(Boolean) : [],
      history: [],
      createdAt: fromMysqlDate(row.createdAt),
      updatedAt: fromMysqlDate(row.updatedAt),
    });
  }

  const [historyRows] = await mysqlPool.query(
    "SELECT user_email AS userEmail, entry_id AS id, room_id AS roomId, mode, title, IFNULL(poster_url,'') AS posterUrl, source_label AS sourceLabel, episode, action, position_seconds AS position, duration_seconds AS duration, watched_at AS at FROM watch_history ORDER BY watched_at DESC",
  );
  for (const row of historyRows) {
    const user = users.get(normalizeAccountEmail(row.userEmail));
    if (!user) continue;
    const entry = sanitizeHistoryEntry({
      id: row.id,
      roomId: row.roomId,
      mode: row.mode,
      title: row.title,
      posterUrl: row.posterUrl,
      sourceLabel: row.sourceLabel,
      episode: row.episode,
      action: row.action,
      position: Number(row.position),
      duration: Number(row.duration),
      at: fromMysqlDate(row.at),
    });
    if (entry) user.history.push(entry);
  }
}

async function persistUser(user, connection = mysqlPool) {
  if (!connection || userStoreMode !== "mysql") return;
  const params = [
    user.email,
    user.name,
    user.salt,
    user.passwordHash,
    JSON.stringify((user.sessionHashes || []).slice(-8)),
    toMysqlDate(user.createdAt),
    toMysqlDate(user.updatedAt),
  ];
  await connection.execute(
    `
      INSERT INTO watch_users (email, name, salt, password_hash, session_hashes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        salt = VALUES(salt),
        password_hash = VALUES(password_hash),
        session_hashes = VALUES(session_hashes),
        updated_at = VALUES(updated_at)
    `,
    params,
  );
}

async function insertStoredUser(user, connection = mysqlPool) {
  if (!connection || userStoreMode !== "mysql") return;
  try {
    await connection.execute(
      `
        INSERT INTO watch_users (email, name, salt, password_hash, session_hashes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      [
        user.email,
        user.name,
        user.salt,
        user.passwordHash,
        JSON.stringify((user.sessionHashes || []).slice(-8)),
        toMysqlDate(user.createdAt),
        toMysqlDate(user.updatedAt),
      ],
    );
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      error.statusCode = 409;
      error.message = "Account already exists";
    }
    throw error;
  }
}

async function createStoredUser(user) {
  if (!mysqlPool || userStoreMode !== "mysql") return;
  await insertStoredUser(user, mysqlPool);
}

async function updateStoredUserEmail(oldEmail, user) {
  if (!mysqlPool || userStoreMode !== "mysql") return;
  const connection = await mysqlPool.getConnection();
  try {
    await connection.beginTransaction();
    if (oldEmail !== user.email) {
      await insertStoredUser(user, connection);
      await connection.execute("UPDATE watch_history SET user_email = ? WHERE user_email = ?", [user.email, oldEmail]);
      await connection.execute("DELETE FROM watch_users WHERE email = ?", [oldEmail]);
    } else {
      await persistUser(user, connection);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    if (isDuplicateKeyError(error)) {
      error.statusCode = 409;
      error.message = "Email already exists";
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function removeUserSession(user, sessionToken) {
  const hash = sha256(sessionToken);
  user.sessionHashes = (user.sessionHashes || []).filter((item) => item !== hash);
  user.updatedAt = new Date().toISOString();
  await persistUser(user);
}

async function renameStoredUser(oldEmail, user) {
  await updateStoredUserEmail(oldEmail, user);
}

async function clearStoredHistory(user) {
  await persistUser(user);
  if (!mysqlPool || userStoreMode !== "mysql") return;
  await mysqlPool.execute("DELETE FROM watch_history WHERE user_email = ?", [user.email]);
}

async function persistHistoryEntries(user, entries = user.history || [], connection = mysqlPool) {
  if (!connection || userStoreMode !== "mysql") return;
  const cleanEntries = entries.slice(0, 80).map(sanitizeHistoryEntry).filter(Boolean);
  for (const entry of cleanEntries) {
    await connection.execute(
      `
        INSERT INTO watch_history (user_email, entry_id, room_id, mode, title, poster_url, source_label, episode, action, position_seconds, duration_seconds, watched_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          room_id = VALUES(room_id),
          mode = VALUES(mode),
          title = VALUES(title),
          poster_url = VALUES(poster_url),
          source_label = VALUES(source_label),
          episode = VALUES(episode),
          action = VALUES(action),
          position_seconds = VALUES(position_seconds),
          duration_seconds = VALUES(duration_seconds),
          watched_at = VALUES(watched_at),
          updated_at = VALUES(updated_at)
      `,
      [
        user.email,
        entry.id,
        entry.roomId,
        entry.mode,
        entry.title,
        entry.posterUrl,
        entry.sourceLabel,
        entry.episode,
        entry.action,
        entry.position,
        entry.duration,
        toMysqlDate(entry.at),
        toMysqlDate(new Date().toISOString()),
      ],
    );
  }
}

async function persistUserWithHistory(user) {
  if (!mysqlPool || userStoreMode !== "mysql") return;
  const connection = await mysqlPool.getConnection();
  try {
    await connection.beginTransaction();
    await persistUser(user, connection);
    await persistHistoryEntries(user, user.history || [], connection);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

function createUserSession(user) {
  const token = randomUUID();
  user.sessionHashes = [...(user.sessionHashes || []).slice(-7), sha256(token)];
  user.updatedAt = new Date().toISOString();
  return token;
}

function authenticateUser(body = {}) {
  const email = normalizeAccountEmail(body.email || body.accountId);
  const sessionToken = safeText(body.sessionToken || body.session || body.token, 120);
  const user = users.get(email);
  if (!user || !sessionToken) return null;
  return (user.sessionHashes || []).includes(sha256(sessionToken)) ? user : null;
}

function authenticateRequest(req, body = {}) {
  return authenticateUser({
    ...body,
    email: req.headers["x-watch-email"] || body.email,
    accountId: req.headers["x-watch-account"] || body.accountId,
    sessionToken: req.headers["x-watch-session"] || body.sessionToken,
  });
}

function sanitizeHistoryEntry(entry = {}) {
  const id = safeText(entry.id, 180);
  if (!id) return null;
  return {
    id,
    roomId: safeText(entry.roomId, 40),
    mode: safeText(entry.mode, 20) === "solo" ? "solo" : "party",
    title: safeText(entry.title, 220) || "Кинозал",
    posterUrl: safeText(entry.posterUrl, 1000),
    sourceLabel: safeText(entry.sourceLabel, 120),
    episode: safeText(entry.episode, 180),
    action: safeText(entry.action, 30),
    position: Math.max(0, Number(entry.position) || 0),
    duration: Math.max(0, Number(entry.duration) || 0),
    at: safeText(entry.at, 40) || new Date().toISOString(),
  };
}

function mergeHistory(user, history = []) {
  const byId = new Map();
  for (const item of [...history, ...(user.history || [])]) {
    const clean = sanitizeHistoryEntry(item);
    if (clean && !byId.has(clean.id)) byId.set(clean.id, clean);
  }
  user.history = [...byId.values()]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 80);
  user.updatedAt = new Date().toISOString();
}

async function registerUser(req, res) {
  const body = await readBody(req);
  const email = normalizeAccountEmail(body.email);
  const name = safeText(body.name, 60) || email.split("@")[0] || "Пользователь";
  const password = safeText(body.password, 160);
  if (!email || !email.includes("@")) return sendError(res, 422, "Email is required");
  checkAuthRateLimit(req, "register", email);
  const passwordError = passwordValidationError(password);
  if (passwordError) return sendError(res, 422, passwordError);
  if (users.has(email) || pendingRegistrations.has(email)) return sendError(res, 409, "Account already exists");

  pendingRegistrations.add(email);
  try {
    const passwordRecord = await createPasswordRecord(password);
    const user = {
      email,
      name,
      salt: passwordRecord.salt,
      passwordHash: passwordRecord.passwordHash,
      sessionHashes: [],
      history: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const sessionToken = createUserSession(user);
    await createStoredUser(user);
    users.set(email, user);
    return sendJson(res, 201, { profile: { ...publicUser(user), sessionToken }, history: user.history });
  } catch (error) {
    if (error.statusCode === 409 || isDuplicateKeyError(error)) return sendError(res, 409, "Account already exists");
    throw error;
  } finally {
    pendingRegistrations.delete(email);
  }
}

async function loginUser(req, res) {
  const body = await readBody(req);
  const email = normalizeAccountEmail(body.email);
  const password = safeText(body.password, 160);
  checkAuthRateLimit(req, "login", email);
  const user = users.get(email);
  if (!user || !password || !(await verifyPassword(user, password))) {
    return sendError(res, 401, "Invalid email or password");
  }
  if (!user.passwordHash.startsWith("scrypt$")) {
    const passwordRecord = await createPasswordRecord(password);
    user.salt = passwordRecord.salt;
    user.passwordHash = passwordRecord.passwordHash;
  }
  const sessionToken = createUserSession(user);
  await persistUser(user);
  sendJson(res, 200, { profile: { ...publicUser(user), sessionToken }, history: user.history || [] });
}

async function updateUserProfile(req, res) {
  const body = await readBody(req);
  const user = authenticateRequest(req, body);
  if (!user) return sendError(res, 401, "Unauthorized");
  const oldEmail = user.email;
  const name = safeText(body.name, 60);
  const nextEmail = normalizeAccountEmail(body.nextEmail || body.email);
  const updatedUser = {
    ...user,
    name: name || user.name,
    email: nextEmail || user.email,
    updatedAt: new Date().toISOString(),
  };
  if (nextEmail && nextEmail !== oldEmail) {
    if (users.has(nextEmail)) return sendError(res, 409, "Email already exists");
  }
  try {
    await renameStoredUser(oldEmail, updatedUser);
  } catch (error) {
    if (error.statusCode === 409) return sendError(res, 409, "Email already exists");
    throw error;
  }
  if (oldEmail !== updatedUser.email) users.delete(oldEmail);
  users.set(updatedUser.email, updatedUser);
  const sessionToken = safeText(req.headers["x-watch-session"] || body.sessionToken, 120);
  sendJson(res, 200, { profile: { ...publicUser(updatedUser), sessionToken }, history: updatedUser.history || [] });
}

async function logoutUser(req, res) {
  const body = await readBody(req);
  const user = authenticateRequest(req, body);
  if (!user) return sendError(res, 401, "Unauthorized");
  const sessionToken = safeText(req.headers["x-watch-session"] || body.sessionToken, 120);
  await removeUserSession(user, sessionToken);
  sendJson(res, 200, { ok: true });
}

async function getUserHistory(req, res, url) {
  const user = authenticateRequest(req, Object.fromEntries(url.searchParams.entries()));
  if (!user) return sendError(res, 401, "Unauthorized");
  sendJson(res, 200, { history: user.history || [] });
}

async function saveUserHistory(req, res) {
  const body = await readBody(req);
  const user = authenticateRequest(req, body);
  if (!user) return sendError(res, 401, "Unauthorized");
  mergeHistory(user, Array.isArray(body.history) ? body.history : [body.entry]);
  await persistUserWithHistory(user);
  sendJson(res, 200, { history: user.history || [] });
}

async function clearUserHistory(req, res) {
  const body = await readBody(req);
  const user = authenticateRequest(req, body);
  if (!user) return sendError(res, 401, "Unauthorized");
  user.history = [];
  user.updatedAt = new Date().toISOString();
  await clearStoredHistory(user);
  sendJson(res, 200, { history: [] });
}

async function hydrateRoomContent(room) {
  if (!room?.content?.url || room.content.posterUrl || !isAllowedCatalogUrl(room.content.url)) return false;
  let detail = null;

  if (mysqlPool && dataStoreMode === "mysql") {
    try {
      const row = await findCatalogItemInMysql(room.content.url);
      if (row) detail = publicCatalogItem(itemFromCatalogRow(row));
    } catch (error) {
      console.warn(`Room catalog poster lookup failed for ${room.id}: ${error.message}`);
    }
  }

  if (!detail?.posterUrl && isAllowedUafixCatalogUrl(room.content.url)) {
    try {
      detail = await getCatalogDetail(room.content.url);
    } catch (error) {
      console.warn(`Room poster hydrate failed for ${room.id}: ${error.message}`);
    }
  }

  if (!detail?.posterUrl) return false;
  room.content = {
    ...room.content,
    title: room.content.title || detail.title,
    typeLabel: room.content.typeLabel || detail.typeLabel,
    posterUrl: detail.posterUrl,
    year: room.content.year || detail.year,
    genres: room.content.genres?.length ? room.content.genres : detail.genres || [],
    country: room.content.country || detail.country,
    description: room.content.description || detail.description,
  };
  persistRoomsSoon();
  return true;
}

async function publicRoomSummary(room) {
  await hydrateRoomContent(room);
  const viewers = roomUniqueViewers(room);
  return {
    id: room.id,
    createdAt: room.createdAt,
    mode: room.mode || "party",
    content: {
      title: room.content?.title || "Кинозал",
      typeLabel: room.content?.typeLabel || "",
      posterUrl: room.content?.posterUrl || "",
    },
    sourceLabel: room.sourceLabel,
    sourceKind: room.sourceKind || "video",
    currentEpisodeId: room.currentEpisodeId || "",
    currentEpisodeTitle: room.currentEpisodeTitle || "",
    viewerCount: viewers.length,
  };
}

function isPublicPlayableRoom(room) {
  return !isRoomDeactivated(room) && Boolean(room.discoverable) && room.mode !== "solo" && (room.sourceKind || "video") !== "embed";
}

function roomUniqueViewers(room) {
  const byClientId = new Map();
  for (const [id, viewer] of (room.viewers || new Map()).entries()) {
    const clientId = safeText(viewer.clientId, 80) || id;
    if (!clientId) continue;
    const joinedAt = safeText(viewer.joinedAt, 40) || new Date().toISOString();
    const lastSeen = Math.max(0, Number(viewer.lastSeen) || 0);
    const existing = byClientId.get(clientId);
    if (!existing) {
      byClientId.set(clientId, {
        clientId,
        name: safeText(viewer.name, 40) || "Гость",
        joinedAt,
        lastSeen,
      });
      continue;
    }
    const existingJoinedAt = Date.parse(existing.joinedAt) || 0;
    const joinedAtTime = Date.parse(joinedAt) || 0;
    byClientId.set(clientId, {
      clientId,
      name: lastSeen >= existing.lastSeen ? safeText(viewer.name, 40) || existing.name : existing.name,
      joinedAt: joinedAtTime && (!existingJoinedAt || joinedAtTime < existingJoinedAt) ? joinedAt : existing.joinedAt,
      lastSeen: Math.max(existing.lastSeen, lastSeen),
    });
  }
  return [...byClientId.values()].sort((a, b) => {
    const joinedDelta = (Date.parse(a.joinedAt) || 0) - (Date.parse(b.joinedAt) || 0);
    return joinedDelta || a.clientId.localeCompare(b.clientId);
  });
}

function serializeRoom(room, access = {}) {
  const resolvedAccess =
    access && typeof access === "object"
      ? access
      : getRoomAccess(room, {
          clientId: safeText(access, 80),
        });
  const clientId = safeText(resolvedAccess.clientId, 80);
  const now = Date.now();
  const viewers = roomUniqueViewers(room);
  return {
    id: room.id,
    createdAt: room.createdAt,
    mode: room.mode || "party",
    content: room.content,
    videoSrc: room.videoSrc,
    sourceLabel: room.sourceLabel,
    sourceKind: room.sourceKind || "video",
    episodes: (room.episodes || []).map(publicEpisode),
    currentEpisodeId: room.currentEpisodeId || "",
    currentEpisodeTitle: room.currentEpisodeTitle || "",
    allowGuestControl: roomGuestControlAllowed(room),
    playback: currentPlayback(room, now),
    serverNow: now,
    viewerCount: viewers.length,
    viewers: viewers.map((viewer) => {
      const viewerClientId = viewer.clientId;
      const participant = room.participants?.get(viewerClientId) || null;
      const isHost = Boolean(participant?.isHost || viewerClientId === room.hostClientId);
      return {
        id: viewerClientId,
        name: viewer.name,
        isHost,
        canControl: Boolean(isHost || (roomGuestControlAllowed(room) && participant?.canControl !== false)),
        playbackReady: Boolean(participant?.playbackReady),
        playbackBlocked: Boolean(participant?.playbackBlocked),
        playbackBlockedReason: participant?.playbackBlockedReason || "",
        playbackUpdatedAt: Math.max(0, Number(participant?.playbackUpdatedAt) || 0),
        joinedAt: viewer.joinedAt,
      };
    }),
    messages: room.messages.slice(-60),
    canControl: Boolean(resolvedAccess.canControl),
    canManageSource: Boolean(resolvedAccess.canManageSource),
    you: {
      clientId,
      isHost: Boolean(resolvedAccess.isHost),
    },
  };
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    ...securityHeaders(),
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(`${JSON.stringify(payload)}\n`);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function securityHeaders() {
  return {
    "content-security-policy": [
      "default-src 'self'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "media-src 'self' blob:",
      "frame-src 'self' https:",
      "object-src 'none'",
      "form-action 'self'",
    ].join("; "),
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
  };
}

function isPathInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function readBody(req) {
  let size = 0;
  let body = "";
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large");
      error.statusCode = 413;
      throw error;
    }
    body += chunk;
  }

  if (!body.trim()) return {};

  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("Invalid JSON body");
    error.statusCode = 400;
    throw error;
  }
}

function writeSse(res, event, payload) {
  if (res.destroyed || res.writableEnded) return false;
  try {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function roomStreamSet(roomId) {
  if (!roomStreams.has(roomId)) roomStreams.set(roomId, new Map());
  return roomStreams.get(roomId);
}

function broadcastRoom(room, event = "state", payload = null) {
  const streams = roomStreams.get(room.id);
  if (!streams) return;

  for (const [connectionId, stream] of streams.entries()) {
    const access = roomAccessFromParticipantHash(room, stream.clientId, stream.participantHash);
    if (!access.valid) {
      stream.response.end();
      streams.delete(connectionId);
      room.viewers.delete(connectionId);
      continue;
    }
    const state = event === "state" ? { room: serializeRoom(room, access) } : payload;
    if (!writeSse(stream.response, event, state)) {
      streams.delete(connectionId);
      room.viewers.delete(connectionId);
      if (!stream.response.destroyed) stream.response.destroy();
    }
  }
  if (!streams.size) roomStreams.delete(room.id);
}

function requireRoom(roomId) {
  const room = rooms.get(roomId.toUpperCase());
  if (!room) {
    const error = new Error("Room not found");
    error.statusCode = 404;
    throw error;
  }
  if (maybeDeactivateInactiveRoom(room)) {
    persistRoomsSoon();
  }
  if (isRoomDeactivated(room)) {
    const error = new Error("Room is inactive");
    error.statusCode = 410;
    throw error;
  }
  return room;
}

async function ensureRoomEpisodes(room) {
  const contentUrl = room.content?.url || "";
  if (!isAllowedCatalogUrl(contentUrl)) return;

  const shouldRefreshYummyEmbed =
    room.sourceKind === "embed" && isAllowedYummyAnimeUrl(contentUrl) && isYummyKodikWrapper(room.videoSrc);
  if ((room.episodes || []).length && !shouldRefreshYummyEmbed) return;

  try {
    const playback = await resolvePlaybackSource(contentUrl);
    if (shouldRefreshYummyEmbed && playback.proxiedUrl && playback.proxiedUrl !== room.videoSrc) {
      room.videoSrc = cleanVideoSrc(playback.proxiedUrl, { trusted: true });
      room.sourceLabel = playback.sourceLabel || room.sourceLabel;
      room.sourceKind = playback.sourceKind || room.sourceKind;
      room.content = playback.content ? publicCatalogItem(playback.content) : room.content;
    }
    room.episodes = playback.episodes || room.episodes || [];
    room.currentEpisodeId = room.currentEpisodeId || playback.episodeId || room.episodes[0]?.id || "";
    room.currentEpisodeTitle = room.currentEpisodeTitle || playback.episodeTitle || room.episodes[0]?.title || "";
    persistRoomsSoon();
  } catch (error) {
    console.warn(`Could not load room episodes: ${error.message}`);
  }
}

function canManageSource(room, body) {
  return Boolean(getRoomAccess(room, body).canManageSource);
}

function canControl(room, body) {
  return Boolean(getRoomAccess(room, body).canControl);
}

async function createRoom(req, res) {
  const body = await readBody(req);
  const contentUrl = safeText(body.contentUrl, 1000);
  const requestedTitle = safeText(body.title, 120);
  let content = findCatalogItem(contentUrl) || {
    id: "custom",
    type: "film",
    typeLabel: "Фильм",
    url: contentUrl || BASE_URL,
    slug: "custom",
    title: requestedTitle || "Кинозал",
    originalTitle: "",
    year: "",
    genres: [],
    country: "",
    description: "",
    posterUrl: "",
    lastmod: "",
    enriched: false,
  };
  if (requestedTitle) content = { ...content, title: requestedTitle };
  let videoSrc = safeText(body.videoSrc, 1000);
  let sourceLabel = safeText(body.sourceLabel, 80);
  const requestedEpisodeId = safeText(body.episodeId, 80);
  let playback = null;

  const sourceUrl = videoSrc || content.url;
  if (sourceUrl && isAllowedCatalogUrl(sourceUrl)) {
    playback = await resolvePlaybackSource(sourceUrl);
    const requestedEpisode = requestedEpisodeId
      ? (playback.episodes || []).find((episode) => episode.id === requestedEpisodeId)
      : null;
    videoSrc = requestedEpisode?.videoSrc || playback.proxiedUrl;
    sourceLabel = requestedEpisode?.sourceLabel || playback.sourceLabel;
    if (requestedEpisode) {
      playback = {
        ...playback,
        sourceKind: episodeSourceKind(requestedEpisode) || playback.sourceKind,
        episodeId: requestedEpisode.id,
        episodeTitle: requestedEpisode.title,
      };
    }
    content = playback.content || content;
  }
  if (playback?.posterUrl && !content.posterUrl) {
    content = { ...content, posterUrl: playback.posterUrl };
  }

  videoSrc = cleanVideoSrc(videoSrc, { trusted: Boolean(playback) });
  if (!videoSrc) {
    const error = new Error("No playable video source resolved");
    error.statusCode = 422;
    throw error;
  }

  const id = makeRoomId();
  const hostToken = randomAccessToken(32);
  const joinToken = randomAccessToken(24);
  const clientId = safeText(body.clientId, 80) || randomUUID();
  const viewerName = safeText(body.viewerName, 40) || "Host";
  const mode = safeText(body.mode, 20) === "solo" ? "solo" : "party";
  const discoverable = Boolean(body.discoverable) && mode !== "solo" && (playback?.sourceKind || "video") !== "embed";
  const nowIso = new Date().toISOString();
  const room = {
    id,
    createdAt: nowIso,
    lastActivityAt: nowIso,
    mode,
    hostTokenHash: hostTokenHash(hostToken),
    joinTokenHash: joinTokenHash(joinToken),
    hostClientId: clientId,
    discoverable,
    content: publicCatalogItem(content),
    videoSrc,
    sourceLabel: sourceLabel || "Ручной источник",
    sourceKind: playback?.sourceKind || "video",
    episodes: playback?.episodes || [],
    currentEpisodeId: playback?.episodeId || "",
    currentEpisodeTitle: playback?.episodeTitle || "",
    allowGuestControl: false,
    guestControlMode: "",
    playback: {
      paused: true,
      stalled: false,
      position: 0,
      rate: 1,
      updatedAt: Date.now(),
      updatedBy: clientId,
      controlRevision: 0,
    },
    participants: new Map(),
    viewers: new Map([
      [
        clientId,
        {
          name: viewerName,
          joinedAt: nowIso,
          lastSeen: Date.now(),
        },
      ],
    ]),
    messages: [
      {
        id: randomUUID(),
        clientId: "system",
        name: "Система",
        text:
          mode === "solo"
            ? "Личный просмотр открыт. Чат и список участников скрыты."
            : "Комната создана. Ведущий управляет просмотром, участники синхронизируются после разрешения воспроизведения.",
        createdAt: nowIso,
        system: true,
      },
    ],
  };

  const hostSession = createParticipantSession(room, {
    clientId,
    name: viewerName,
    isHost: true,
    canControl: true,
  });
  const access = getRoomAccess(room, { participantToken: hostSession.participantToken });
  rooms.set(id, room);
  persistRoomsSoon();
  sendJson(res, 201, {
    room: serializeRoom(room, access),
    clientId,
    hostToken,
    joinToken,
    participantToken: hostSession.participantToken,
  });
}

async function joinRoom(req, res, roomId) {
  const room = requireRoom(roomId);
  const body = await readBody(req);
  const clientId = safeText(body.clientId, 80) || randomUUID();
  const viewerName = safeText(body.viewerName || body.name, 40) || "Гость";
  const currentAccess = getRoomAccess(room, body);
  let participantToken = safeText(body.participantToken, 240);
  let access = currentAccess;
  let joinToken = "";

  if (currentAccess.valid) {
    if (currentAccess.isHost) room.hostClientId = currentAccess.clientId || clientId;
    if (currentAccess.participant) {
      touchParticipant(room, currentAccess, viewerName);
    } else {
      const session = createParticipantSession(room, {
        clientId,
        name: viewerName,
        isHost: currentAccess.isHost,
        canControl: currentAccess.isHost || roomGuestControlAllowed(room),
      });
      participantToken = session.participantToken;
      access = getRoomAccess(room, { participantToken });
    }
  } else {
    joinToken = safeText(body.joinToken, 240);
    if (!room.discoverable && !hasJoinToken(room, joinToken)) return sendError(res, 403, "Valid room join token is required");
    const session = createParticipantSession(room, {
      clientId,
      name: viewerName,
      isHost: false,
      canControl: roomGuestControlAllowed(room),
    });
    participantToken = session.participantToken;
    access = getRoomAccess(room, { participantToken });
  }

  await ensureRoomEpisodes(room);
  await hydrateRoomContent(room);
  markRoomActivity(room);
  persistRoomsSoon();
  sendJson(res, 200, {
    room: serializeRoom(room, access),
    clientId: access.clientId || clientId,
    participantToken,
    joinToken,
  });
}

async function updateControl(req, res, roomId) {
  const room = requireRoom(roomId);
  const body = await readBody(req);
  const access = requireRoomAccess(room, body);
  if (!access.canControl) return sendError(res, 403, "Playback control is disabled for guests");
  touchParticipant(room, access);
  markRoomActivity(room);

  const action = safeText(body.action, 20);
  const currentRevision = roomPlaybackRevision(room);
  const clientRevision = Number(body.controlRevision);
  const staleStalledSnapshot =
    action === "sync" && body.stalled === true && safeText(room.playback?.updatedBy, 80) === access.clientId;
  if (Number.isFinite(clientRevision) && clientRevision < currentRevision) {
    if (staleStalledSnapshot) {
      const position = Number.isFinite(Number(body.position))
        ? Math.max(0, Number(body.position))
        : currentPlayback(room).position;
      const rate = Number.isFinite(Number(body.rate))
        ? Math.min(4, Math.max(0.25, Number(body.rate)))
        : currentPlayback(room).rate;
      room.playback = {
        paused: false,
        stalled: true,
        position,
        rate,
        updatedAt: Date.now(),
        updatedBy: access.clientId,
        controlRevision: currentRevision,
      };
      persistRoomsSoon();
      broadcastRoom(room);
      return sendJson(res, 200, { room: serializeRoom(room, access) });
    }
    return sendJson(res, 200, {
      ignored: true,
      reason: "stale-control",
      room: serializeRoom(room, access),
    });
  }
  const nowPlayback = currentPlayback(room);
  const position = Number.isFinite(Number(body.position)) ? Math.max(0, Number(body.position)) : nowPlayback.position;
  const rate = Number.isFinite(Number(body.rate)) ? Math.min(4, Math.max(0.25, Number(body.rate))) : nowPlayback.rate;
  const snapshotOnly = action === "sync";
  const paused = snapshotOnly ? Boolean(body.paused) : action === "play" ? false : action === "pause" ? true : Boolean(body.paused);
  const stalled = snapshotOnly ? Boolean(body.stalled) && !paused : false;

  room.playback = {
    paused,
    stalled,
    position,
    rate,
    updatedAt: Date.now(),
    updatedBy: access.clientId,
    controlRevision: snapshotOnly ? currentRevision : currentRevision + 1,
  };

  const state = { room: serializeRoom(room, access) };
  persistRoomsSoon();
  broadcastRoom(room);
  sendJson(res, 200, state);
}

async function updatePlaybackReadiness(req, res, roomId) {
  const room = requireRoom(roomId);
  const body = await readBody(req);
  const access = requireRoomAccess(room, body);
  if (!access.participant) return sendError(res, 403, "Join the room before updating playback readiness");

  const blocked = body.blocked === true;
  const ready = body.ready === true && !blocked;
  access.participant.playbackReady = ready;
  access.participant.playbackBlocked = blocked;
  access.participant.playbackBlockedReason = blocked ? safeText(body.reason, 160) : "";
  access.participant.playbackUpdatedAt = Date.now();
  touchParticipant(room, access);
  room.participants.set(access.clientId, access.participant);
  markRoomActivity(room);

  const state = { room: serializeRoom(room, access) };
  persistRoomsSoon();
  broadcastRoom(room);
  sendJson(res, 200, state);
}

async function updateSource(req, res, roomId) {
  const room = requireRoom(roomId);
  const body = await readBody(req);
  const access = requireRoomAccess(room, body);
  if (!access.canManageSource) return sendError(res, 403, "Only the host can change the source");
  touchParticipant(room, access);
  markRoomActivity(room);

  let videoSrc = safeText(body.videoSrc, 1000);
  let sourceLabel = safeText(body.sourceLabel, 80);
  let playback = null;
  if (!videoSrc && room.content?.url && isAllowedCatalogUrl(room.content.url)) {
    videoSrc = room.content.url;
  }

  if (isAllowedCatalogUrl(videoSrc)) {
    playback = await resolvePlaybackSource(videoSrc);
    videoSrc = playback.proxiedUrl;
    sourceLabel = playback.sourceLabel;
  }

  videoSrc = cleanVideoSrc(videoSrc, { trusted: Boolean(playback) });
  if (!videoSrc) return sendError(res, 422, "No playable video source resolved");

  room.videoSrc = videoSrc;
  room.sourceLabel = sourceLabel || "Ручной источник";
  room.sourceKind = playback?.sourceKind || "video";
  room.episodes = playback?.episodes || room.episodes || [];
  room.currentEpisodeId = playback?.episodeId || "";
  room.currentEpisodeTitle = playback?.episodeTitle || "";
  room.playback = {
    paused: true,
    stalled: false,
    position: 0,
    rate: 1,
    updatedAt: Date.now(),
    updatedBy: access.clientId,
    controlRevision: roomPlaybackRevision(room) + 1,
  };
  resetParticipantPlaybackReadiness(room);
  room.messages.push({
    id: randomUUID(),
    clientId: "system",
    name: "Система",
    text: `Источник изменен: ${room.sourceLabel}`,
    createdAt: new Date().toISOString(),
    system: true,
  });
  room.messages = room.messages.slice(-MAX_CHAT_MESSAGES);

  const state = { room: serializeRoom(room, access) };
  persistRoomsSoon();
  broadcastRoom(room);
  sendJson(res, 200, state);
}

async function updateEpisode(req, res, roomId) {
  const room = requireRoom(roomId);
  const body = await readBody(req);
  const access = requireRoomAccess(room, body);
  if (!access.canControl) return sendError(res, 403, "Episode control is disabled for guests");
  touchParticipant(room, access);
  markRoomActivity(room);

  await ensureRoomEpisodes(room);
  const episodeId = safeText(body.episodeId, 80);
  const episode = (room.episodes || []).find((item) => item.id === episodeId);
  if (!episode) return sendError(res, 404, "Episode not found");

  room.videoSrc = cleanVideoSrc(episode.videoSrc, { trusted: true });
  room.sourceLabel = episode.sourceLabel || "UAFIX";
  room.sourceKind = episodeSourceKind(episode);
  room.currentEpisodeId = episode.id;
  room.currentEpisodeTitle = episode.title;
  room.playback = {
    paused: true,
    stalled: false,
    position: 0,
    rate: 1,
    updatedAt: Date.now(),
    updatedBy: access.clientId,
    controlRevision: roomPlaybackRevision(room) + 1,
  };
  resetParticipantPlaybackReadiness(room);
  room.messages.push({
    id: randomUUID(),
    clientId: "system",
    name: "Система",
    text: `Серия изменена: ${episode.group ? `${episode.group} · ` : ""}${episode.title}`,
    createdAt: new Date().toISOString(),
    system: true,
  });
  room.messages = room.messages.slice(-MAX_CHAT_MESSAGES);

  const state = { room: serializeRoom(room, access) };
  persistRoomsSoon();
  broadcastRoom(room);
  sendJson(res, 200, state);
}

async function postChat(req, res, roomId) {
  const room = requireRoom(roomId);
  const body = await readBody(req);
  const access = requireRoomAccess(room, body);
  if (!access.participant) return sendError(res, 403, "Join the room before posting chat");
  const text = safeText(body.text, 600);
  if (!text) return sendError(res, 400, "Message is empty");
  const now = Date.now();
  access.participant.chatTimestamps = (access.participant.chatTimestamps || []).filter(
    (timestamp) => now - timestamp < CHAT_RATE_LIMIT_WINDOW_MS,
  );
  if (access.participant.chatTimestamps.length >= CHAT_RATE_LIMIT_MAX) {
    return sendError(res, 429, "Too many chat messages");
  }
  access.participant.chatTimestamps.push(now);
  touchParticipant(room, access, body.name);
  markRoomActivity(room, now);

  const message = {
    id: randomUUID(),
    clientId: access.clientId,
    name: access.participant.name,
    text,
    createdAt: new Date().toISOString(),
    system: false,
  };
  room.messages.push(message);
  room.messages = room.messages.slice(-MAX_CHAT_MESSAGES);

  persistRoomsSoon();
  broadcastRoom(room, "chat", { message });
  sendJson(res, 201, { message });
}

async function createRoomEventSession(req, res, roomId) {
  const room = requireRoom(roomId);
  const body = await readBody(req);
  const access = requireRoomAccess(room, body);
  touchParticipant(room, access, body.name);
  markRoomActivity(room);
  const eventToken = createRoomEventToken(room, access);
  sendJson(
    res,
    201,
    {
      ok: true,
      expiresIn: Math.floor(ROOM_EVENT_TOKEN_TTL_MS / 1000),
    },
    {
      "set-cookie": roomEventCookie(room.id, eventToken, req),
    },
  );
}

async function subscribeRoom(req, res, url, roomId) {
  const room = requireRoom(roomId);
  const access = roomAccessFromEventCookie(room, req);
  await ensureRoomEpisodes(room);
  const clientId = access.clientId || safeText(url.searchParams.get("clientId"), 80) || randomUUID();
  const name = safeText(url.searchParams.get("name"), 40) || "Гость";

  if (access.isHost) {
    room.hostClientId = clientId;
  }
  touchParticipant(room, access, name);
  markRoomActivity(room);
  await hydrateRoomContent(room);
  persistRoomsSoon();

  const connectionId = randomUUID();
  const joinedAt = roomUniqueViewers(room).find((viewer) => viewer.clientId === clientId)?.joinedAt || new Date().toISOString();
  room.viewers.delete(clientId);
  room.viewers.set(connectionId, {
    clientId,
    name: access.participant?.name || name,
    joinedAt,
    lastSeen: Date.now(),
  });

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });

  const streams = roomStreamSet(room.id);
  streams.set(connectionId, { response: res, participantHash: safeText(access.participant?.tokenHash, 80), clientId });

  let keepAlive = null;
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (keepAlive) clearInterval(keepAlive);
    const currentStreams = roomStreams.get(room.id);
    if (currentStreams?.get(connectionId)?.response === res) {
      currentStreams.delete(connectionId);
      room.viewers.delete(connectionId);
    }
    if (!currentStreams?.size) roomStreams.delete(room.id);
    broadcastRoom(room);
  };

  writeSse(res, "state", { room: serializeRoom(room, access) });
  broadcastRoom(room);

  keepAlive = setInterval(() => {
    if (!writeSse(res, "ping", { now: Date.now() })) cleanup();
  }, 25000);

  req.once("close", cleanup);
  res.once("error", cleanup);
}

async function handleApi(req, res, url) {
  const pathName = url.pathname;

  if (req.method === "GET" && pathName === "/api/status") {
    const mysqlStatus = dataStoreMode === "mysql" && mysqlPool ? await getMysqlStats() : null;
    const stats = mysqlStatus?.stats || getStats();
    const sources = mysqlStatus?.sources || Object.values(catalogSources).map((item) => ({
      id: item.id,
      name: item.name,
      playbackKind: item.playbackKind,
    }));
    return sendJson(res, 200, {
      stats: {
        ...stats,
      },
      rooms: [...rooms.values()].filter(isPublicPlayableRoom).length,
      sources,
    });
  }

  if (req.method === "GET" && pathName === "/api/rooms") {
    const recentRoomItems = [...rooms.values()]
      .filter(isPublicPlayableRoom)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 12);
    const recentRooms = await Promise.all(recentRoomItems.map(publicRoomSummary));
    return sendJson(res, 200, { rooms: recentRooms });
  }

  if (req.method === "POST" && pathName === "/api/auth/register") return registerUser(req, res);
  if (req.method === "POST" && pathName === "/api/auth/login") return loginUser(req, res);
  if (req.method === "POST" && pathName === "/api/auth/logout") return logoutUser(req, res);
  if (req.method === "POST" && pathName === "/api/auth/profile") return updateUserProfile(req, res);
  if (req.method === "GET" && pathName === "/api/user/history") return getUserHistory(req, res, url);
  if (req.method === "POST" && pathName === "/api/user/history") return saveUserHistory(req, res);
  if (req.method === "DELETE" && pathName === "/api/user/history") return clearUserHistory(req, res);

  if (req.method === "GET" && pathName === "/api/catalog") {
    try {
      if (CATALOG_RESPONSE_DELAY_MS > 0) await sleep(CATALOG_RESPONSE_DELAY_MS);
      return sendJson(res, 200, await filterCatalog(url.searchParams), { "cache-control": CATALOG_PUBLIC_CACHE });
    } catch (error) {
      return sendError(res, error.statusCode || 502, error.message || "Could not load catalog");
    }
  }

  if (req.method === "GET" && pathName === "/api/catalog/detail") {
    try {
      const detail = await getCatalogDetail(url.searchParams.get("url") || "");
      return sendJson(res, 200, { item: detail }, { "cache-control": CATALOG_PUBLIC_CACHE });
    } catch (error) {
      return sendError(res, error.statusCode || 502, error.message || "Could not fetch catalog detail");
    }
  }

  if (req.method === "GET" && pathName === "/api/catalog/stream") {
    try {
      const stream = await resolvePlaybackSource(url.searchParams.get("url") || "");
      return sendJson(res, 200, { stream });
    } catch (error) {
      return sendError(res, error.statusCode || 502, error.message || "Could not resolve playback stream");
    }
  }

  if (req.method === "GET" && pathName === "/api/stream/proxy") {
    try {
      return await proxyStream(req, res, url);
    } catch (error) {
      console.warn(`Stream proxy request failed: ${error.message}`);
      if (!res.headersSent) return sendError(res, error.statusCode || 502, error.message || "Stream proxy failed");
      if (!res.destroyed) res.destroy();
      return;
    }
  }

  if (req.method === "POST" && pathName === "/api/rooms") {
    return createRoom(req, res);
  }

  const roomMatch = pathName.match(/^\/api\/rooms\/([^/]+)(?:\/(.+))?$/);
  if (roomMatch) {
    const [, roomId, action] = roomMatch;

    try {
      if (req.method === "GET" && !action) {
        const room = requireRoom(roomId);
        const access = requireRoomAccess(room, {
          clientId: url.searchParams.get("clientId"),
          participantToken: req.headers["x-room-participant"],
          hostToken: req.headers["x-room-host"],
        });
        await ensureRoomEpisodes(room);
        await hydrateRoomContent(room);
        return sendJson(res, 200, { room: serializeRoom(room, access) });
      }

      if (req.method === "GET" && action === "events") {
        return subscribeRoom(req, res, url, roomId);
      }

      if (req.method === "POST" && action === "events/session") return createRoomEventSession(req, res, roomId);
      if (req.method === "POST" && action === "join") return joinRoom(req, res, roomId);
      if (req.method === "POST" && action === "control") return updateControl(req, res, roomId);
      if (req.method === "POST" && action === "readiness") return updatePlaybackReadiness(req, res, roomId);
      if (req.method === "POST" && action === "source") return updateSource(req, res, roomId);
      if (req.method === "POST" && action === "episode") return updateEpisode(req, res, roomId);
      if (req.method === "POST" && action === "chat") return postChat(req, res, roomId);
    } catch (error) {
      return sendError(res, error.statusCode || 500, error.message || "Room request failed");
    }
  }

  sendError(res, 404, "API route not found");
}

async function serveStatic(req, res, url) {
  const rawUrl = String(req.url || "");
  if (/(?:^|[/?#])(?:\.|%2e){2}(?:[/?#]|$)/i.test(rawUrl) || /(?:^|\/)(?:\.|%2e){2}(?:\/|$)/i.test(rawUrl)) {
    return sendError(res, 403, "Forbidden");
  }
  let pathname = "";
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return sendError(res, 400, "Bad path");
  }
  if (pathname === "/" || pathname.startsWith("/room/")) pathname = "/index.html";

  const filePath = path.normalize(path.join(publicDir, pathname));
  if (!isPathInside(publicDir, filePath)) return sendError(res, 403, "Forbidden");

  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) return sendError(res, 404, "Not found");

    const ext = path.extname(filePath).toLowerCase();
    const range = req.headers.range || "";
    if (range) {
      const match = String(range).match(/^bytes=(\d*)-(\d*)$/);
      const startValue = match?.[1] || "";
      const endValue = match?.[2] || "";
      let start = startValue ? Number(startValue) : 0;
      let end = endValue ? Number(endValue) : stat.size - 1;

      if (!startValue && endValue) {
        const suffixLength = Number(endValue);
        start = Math.max(0, stat.size - suffixLength);
        end = stat.size - 1;
      }

      if (
        !match ||
        !stat.size ||
        (!startValue && !endValue) ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end < 0 ||
        start > end ||
        start >= stat.size
      ) {
        res.writeHead(416, {
          "content-range": `bytes */${stat.size}`,
          "accept-ranges": "bytes",
        });
        res.end();
        return;
      }

      end = Math.min(stat.size - 1, end);

      res.writeHead(206, {
        "content-type": mimeTypes[ext] || "application/octet-stream",
        "cache-control": "no-store",
        "accept-ranges": "bytes",
        "content-range": `bytes ${start}-${end}/${stat.size}`,
        "content-length": end - start + 1,
        ...securityHeaders(),
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      "content-type": mimeTypes[ext] || "application/octet-stream",
      "cache-control": "no-store",
      "accept-ranges": "bytes",
      "content-length": stat.size,
      ...securityHeaders(),
    });
    fs.createReadStream(filePath).pipe(res);
  } catch {
    sendError(res, 404, "Not found");
  }
}

async function runFilmixScrapeCli() {
  await initDataStore();
  await loadFilmixIndex();
  const full = process.argv.includes("--filmix-full") || process.argv.includes("--filmix-all");
  const pageLimitArg = process.argv.find((arg) => arg.startsWith("--filmix-pages="));
  const pageLimit = pageLimitArg ? Math.max(1, Number(pageLimitArg.split("=")[1]) || FILMIX_SCRAPE_PAGES) : FILMIX_SCRAPE_PAGES;
  const index = await scrapeFilmixCatalogIndex({
    full,
    pageLimit,
    logProgress: true,
  });

  console.log(
    `Filmix scrape complete: ${index.items.length} cards, pages ${JSON.stringify(index.pageLimits)}, failed: ${index.error || "0"}`,
  );
}

async function runCatalogScanCli() {
  try {
    await initDataStore();
    await importLegacyCatalogsToMysql();

    if (!process.argv.includes("--import-catalogs")) {
      const sourceArg = process.argv.find((arg) => arg.startsWith("--scan-source="));
      const sourceId = sourceArg ? scannerSourceId(sourceArg.split("=")[1]) : "";
      const full = process.argv.includes("--full") || process.argv.includes("--filmix-full");
      const pageLimitArg = process.argv.find((arg) => arg.startsWith("--pages=") || arg.startsWith("--filmix-pages="));
      const pageLimit = pageLimitArg ? Math.max(1, Number(pageLimitArg.split("=")[1]) || FILMIX_SCRAPE_PAGES) : FILMIX_SCRAPE_PAGES;
      if (sourceArg && !sourceId) throw new Error(`Unsupported catalog source: ${sourceArg.split("=")[1]}`);
      await scanCatalogSources(sourceId ? [sourceId] : SCANNABLE_CATALOG_SOURCES, {
        full,
        pageLimit,
        logProgress: true,
      });
    }
  } finally {
    if (mysqlPool) {
      await mysqlPool.end();
      mysqlPool = null;
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    await serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) sendError(res, error.statusCode || 500, error.message || "Server error");
    else res.end();
  }
});

const isMainModule = process.argv[1] ? path.resolve(process.argv[1]) === __filename : false;

if (isMainModule) {
  if (
    process.argv.includes("--scan-catalogs") ||
    process.argv.some((arg) => arg.startsWith("--scan-source=")) ||
    process.argv.includes("--import-catalogs")
  ) {
    runCatalogScanCli().catch((error) => {
      console.error(`Catalog scan failed: ${error.message}`);
      process.exitCode = 1;
    });
  } else if (process.argv.includes("--filmix-scrape") || process.argv.includes("--filmix-full") || process.argv.includes("--filmix-all")) {
    runFilmixScrapeCli().catch((error) => {
      console.error(`Filmix scrape failed: ${error.message}`);
      process.exitCode = 1;
    });
  } else {
    startServer().catch((error) => {
      console.error(`Could not start Watch Party Studio: ${error.message}`);
      process.exitCode = 1;
    });
  }
}

async function startServer() {
  await initUserStore();
  await initDataStore();
  await loadStoredRooms();
  startRoomWatcher();
  await loadFilmixIndex();
  await importLegacyCatalogsToMysql();
  startCatalogScannerScheduler();
  if ((dataStoreMode !== "mysql" && !filmixCatalogIndex.items.length) || process.env.FILMIX_REFRESH_ON_START === "1") {
    refreshFilmixCatalogIndex().catch((error) => console.warn(`Filmix catalog refresh failed: ${error.message}`));
  }

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      console.log(`Watch Party Studio running at http://${host}:${port}`);
      console.log(
        dataStoreMode === "mysql"
          ? `Catalog source: MySQL index (${MYSQL_DATABASE})`
          : `Catalog loaded: ${catalog.length} items from ${BASE_URL}`,
      );
      console.log(`Filmix index loaded: ${filmixCatalogIndex.items.length} cards`);
      console.log(`User store: ${userStoreMode}${userStoreMode === "mysql" ? ` (${MYSQL_DATABASE}, ${users.size} users)` : ""}`);
      console.log(`Data store: ${dataStoreMode}${dataStoreMode === "mysql" ? ` (${MYSQL_DATABASE})` : ""}`);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

export { manifestStreamUrl, proxyStream, rewriteM3u8Manifest, serveStatic, shouldProxyStreamUrl, STREAM_MEDIA_CACHE };
