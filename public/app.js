const bootParams = new URLSearchParams(location.search);
const roomGuestSessionKeysKey = "watchPartyRoomGuestSessionKeys";

function readSessionMap(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "{}");
  } catch {
    return {};
  }
}

const bootHashParams = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : "");
const bootRoomId = location.pathname.match(/^\/room\/([^/]+)/)?.[1]?.toUpperCase() || "";
const guestSessionKey = bootHashParams.get("guest") || (bootRoomId ? readSessionMap(roomGuestSessionKeysKey)[bootRoomId] || "" : "");
const identityStore = guestSessionKey ? sessionStorage : localStorage;
const clientIdKey = guestSessionKey ? `watchPartyGuestClientId:${guestSessionKey}` : "watchPartyClientId";
const viewerNameKey = guestSessionKey ? `watchPartyGuestName:${guestSessionKey}` : "watchPartyName";
const hostTokensKey = "watchPartyHostTokens";
const joinTokensKey = "watchPartyJoinTokens";
const participantTokensKey = guestSessionKey ? `watchPartyGuestParticipantTokens:${guestSessionKey}` : "watchPartyParticipantTokens";
const profileKey = "watchPartyProfile";
const authModeKey = "watchPartyAuthMode";
const historyKey = "watchPartyHistory";
const progressKey = "watchPartyProgress";
const YUMMY_ORIGIN = "https://yummyanime.tv";
const YUMMY_EMBED_TIMEOUT_MS = 4500;
const PROGRESS_SAVE_INTERVAL_MS = 5000;
const CATALOG_LOADER_MIN_MS = 450;
const CONTROL_EVENT_SUPPRESS_MS = 900;
const HOST_PLAYBACK_SYNC_INTERVAL_MS = 1000;
const MEDIA_PROGRESS_STALL_MS = 3000;
const PLAYER_SYNC_DRIFT_THRESHOLD = 0.35;
const PLAYER_FORCE_SYNC_THRESHOLD = 0.08;
const HLS_VOD_BUFFER_CONFIG = {
  lowLatencyMode: false,
  startFragPrefetch: true,
  backBufferLength: 90,
  maxBufferLength: 90,
  maxMaxBufferLength: 180,
  maxBufferSize: 120 * 1000 * 1000,
  maxBufferHole: 0.5,
  manifestLoadingTimeOut: 20000,
  levelLoadingTimeOut: 20000,
  fragLoadingTimeOut: 30000,
  manifestLoadingMaxRetry: 3,
  levelLoadingMaxRetry: 4,
  fragLoadingMaxRetry: 6,
  fragLoadingRetryDelay: 500,
  fragLoadingMaxRetryTimeout: 8000,
};
const savedCatalogSource = localStorage.getItem("watchPartyCatalogSource");
const playableCatalogSources = new Set([
  "uafix",
  "filmix",
  "anilibria",
  "uakino",
  "kinoukr",
]);
const catalogSourceAliases = new Map([["aniliberty", "anilibria"]]);
const CATALOG_DETAIL_HYDRATE_CONCURRENCY = 4;
const savedProfile = readProfile();
const savedAuthMode = localStorage.getItem(authModeKey);
const initialAuthMode = ["login", "guest"].includes(savedAuthMode) ? savedAuthMode : "register";
const sourceFilters = {
  uafix: {
    cardLayout: "wide",
    description: "13 901 тайтл · HLS · UAFIX",
    types: ["all", "film", "series", "cartoon"],
    filterGroups: [
      {
        title: "Розділи UAFIX",
        kind: "navigation",
        filters: [
          { label: "Весь каталог", query: "", note: "13.9k", type: "all" },
          { label: "Фільми", query: "", note: "9.2k", type: "film" },
          { label: "Серіали", query: "", note: "3.8k", type: "series" },
          { label: "Мультики", query: "", note: "888", type: "cartoon" },
        ],
      },
      {
        title: "Жанри UAFIX",
        kind: "genre",
        filters: [
          { label: "Аніме", query: "аніме", note: "меню", type: "all" },
          { label: "Комедії", query: "комедія", note: "жанр", type: "all" },
          { label: "Драми", query: "драма", note: "жанр", type: "all" },
          { label: "Жахи", query: "жахи", note: "жанр", type: "all" },
          { label: "Бойовики", query: "бойовик", note: "екшн", type: "all" },
          { label: "Трилери", query: "трилер", note: "жанр", type: "all" },
          { label: "Детективні", query: "детектив", note: "жанр", type: "all" },
          { label: "Фантастика", query: "фантастика", note: "жанр", type: "all" },
          { label: "Фентезі", query: "фентезі", note: "жанр", type: "all" },
          { label: "Пригоди", query: "пригоди", note: "жанр", type: "all" },
        ],
      },
      {
        title: "Сайтовые подборки",
        kind: "collection",
        filters: [
          { label: "Новинки кіно", query: "2025", note: "свіже", type: "film" },
          { label: "Про кохання", query: "кохання", note: "меню", type: "all" },
          { label: "Про школу", query: "школ", note: "меню", type: "all" },
          { label: "Для підлітків", query: "підліт", note: "меню", type: "all" },
          { label: "Документальні", query: "документ", note: "меню", type: "all" },
        ],
      },
    ],
  },
  filmix: {
    description: "Filmix · MP4 · локальный индекс",
    types: ["all", "film", "series"],
    filterGroups: [
      {
        title: "Разделы Filmix",
        kind: "navigation",
        filters: [
          { label: "Весь каталог", query: "", note: "индекс", type: "all" },
          { label: "Все фильмы", query: "", note: "раздел", type: "film" },
          { label: "Все сериалы", query: "", note: "раздел", type: "series" },
          { label: "Аниме", query: "аниме", note: "поиск", type: "all" },
          { label: "Документальные", query: "документальные", note: "поиск", type: "all" },
          { label: "Семейный", query: "семейный", note: "поиск", type: "all" },
        ],
      },
      {
        title: "Фильмы Filmix",
        kind: "genre",
        filters: [
          { label: "Драмы", query: "драмы", note: "жанр", type: "film" },
          { label: "Комедии", query: "комедия", note: "жанр", type: "film" },
          { label: "Триллеры", query: "триллеры", note: "жанр", type: "film" },
          { label: "Мелодрамы", query: "мелодрама", note: "жанр", type: "film" },
          { label: "Боевики", query: "боевики", note: "жанр", type: "film" },
          { label: "Ужасы", query: "ужасы", note: "жанр", type: "film" },
          { label: "Документальные", query: "документальные", note: "жанр", type: "film" },
          { label: "Криминал", query: "криминал", note: "жанр", type: "film" },
          { label: "Приключения", query: "приключения", note: "жанр", type: "film" },
          { label: "Фантастика", query: "фантастика", note: "жанр", type: "film" },
          { label: "Детектив", query: "детектив", note: "жанр", type: "film" },
          { label: "Семейный", query: "семейный", note: "жанр", type: "film" },
          { label: "Фэнтези", query: "фэнтези", note: "жанр", type: "film" },
          { label: "Исторический", query: "исторический", note: "жанр", type: "film" },
          { label: "Биография", query: "биография", note: "жанр", type: "film" },
          { label: "Военный", query: "военный", note: "жанр", type: "film" },
          { label: "Спорт", query: "спорт", note: "жанр", type: "film" },
          { label: "Вестерн", query: "вестерн", note: "жанр", type: "film" },
        ],
      },
      {
        title: "Сериалы Filmix",
        kind: "genre",
        filters: [
          { label: "Драмы", query: "драмы", note: "жанр", type: "series" },
          { label: "Комедии", query: "комедия", note: "жанр", type: "series" },
          { label: "Мелодрамы", query: "мелодрама", note: "жанр", type: "series" },
          { label: "Документальные", query: "документальные", note: "жанр", type: "series" },
          { label: "Криминал", query: "криминал", note: "жанр", type: "series" },
          { label: "Детектив", query: "детектив", note: "жанр", type: "series" },
          { label: "Триллеры", query: "триллеры", note: "жанр", type: "series" },
          { label: "Боевики", query: "боевики", note: "жанр", type: "series" },
          { label: "Исторический", query: "исторический", note: "жанр", type: "series" },
          { label: "Приключения", query: "приключения", note: "жанр", type: "series" },
          { label: "Фантастика", query: "фантастика", note: "жанр", type: "series" },
          { label: "Фэнтези", query: "фэнтези", note: "жанр", type: "series" },
          { label: "Дорамы", query: "дорамы", note: "жанр", type: "series" },
          { label: "Ужасы", query: "ужасы", note: "жанр", type: "series" },
          { label: "Военный", query: "военный", note: "жанр", type: "series" },
          { label: "Семейный", query: "семейный", note: "жанр", type: "series" },
        ],
      },
      {
        title: "Годы",
        kind: "years",
        filters: [
          { label: "2026", query: "2026", note: "год", type: "all" },
          { label: "2025", query: "2025", note: "год", type: "all" },
          { label: "2024", query: "2024", note: "год", type: "all" },
          { label: "2023", query: "2023", note: "год", type: "all" },
          { label: "2022", query: "2022", note: "год", type: "all" },
        ],
      },
    ],
  },
  anilibria: {
    description: "AniLiberty API · HLS · расширенный каталог релизов",
    types: ["all", "film", "series"],
    filterGroups: [
      {
        title: "Разделы AniLiberty",
        kind: "navigation",
        filters: [
          { label: "Каталог", query: "", note: "API", type: "all" },
          { label: "Сериалы", query: "", note: "TV", type: "series" },
          { label: "Фильмы", query: "", note: "Movie", type: "film" },
          { label: "Онгоинги", query: "онгоинг", note: "сейчас", type: "series" },
        ],
      },
      {
        title: "Жанры AniLiberty",
        kind: "genre",
        filters: [
          { label: "Комедия", query: "комедия", note: "жанр", type: "all" },
          { label: "Приключения", query: "приключения", note: "жанр", type: "all" },
          { label: "Фэнтези", query: "фэнтези", note: "жанр", type: "all" },
          { label: "Романтика", query: "романтика", note: "жанр", type: "all" },
          { label: "Драма", query: "драма", note: "жанр", type: "all" },
          { label: "Сёнен", query: "сёнен", note: "жанр", type: "all" },
        ],
      },
      {
        title: "Быстрый поиск",
        kind: "collection",
        filters: [
          { label: "Naruto", query: "naruto", note: "API", type: "all" },
          { label: "One Piece", query: "one piece", note: "API", type: "all" },
          { label: "Dr. Stone", query: "dr stone", note: "API", type: "all" },
          { label: "2026", query: "2026", note: "год", type: "all" },
          { label: "2025", query: "2025", note: "год", type: "all" },
        ],
      },
    ],
  },
  uakino: {
    description: "UAKino · фильмы, сериалы, мультики и аниме из разделов сайта",
    types: ["all", "film", "series", "cartoon"],
    filterGroups: [
      {
        title: "Розділи UAKino",
        kind: "navigation",
        filters: [
          { label: "Усе", query: "", note: "свіже", type: "all" },
          { label: "Фільми", query: "", note: "розділ", type: "film" },
          { label: "Серіали", query: "", note: "розділ", type: "series" },
          { label: "Мультфільми", query: "", note: "розділ", type: "cartoon" },
        ],
      },
      {
        title: "Жанри UAKino",
        kind: "genre",
        filters: [
          { label: "Комедії", query: "комедія", note: "жанр", type: "all" },
          { label: "Драми", query: "драма", note: "жанр", type: "all" },
          { label: "Трилери", query: "трилер", note: "жанр", type: "all" },
          { label: "Жахи", query: "жахи", note: "жанр", type: "all" },
          { label: "Пригоди", query: "пригоди", note: "жанр", type: "all" },
          { label: "Детективи", query: "детектив", note: "жанр", type: "all" },
          { label: "Бойовики", query: "бойовик", note: "жанр", type: "film" },
          { label: "Документальні", query: "документ", note: "жанр", type: "all" },
          { label: "Фентезі", query: "фентезі", note: "жанр", type: "all" },
          { label: "Аніме", query: "аніме", note: "розділ", type: "all" },
        ],
      },
      {
        title: "Підбірки UAKino",
        kind: "collection",
        filters: [
          { label: "2026", query: "2026", note: "нове", type: "all" },
          { label: "Netflix", query: "netflix", note: "пошук", type: "all" },
          { label: "Marvel", query: "marvel", note: "пошук", type: "film" },
          { label: "IMDb", query: "imdb", note: "топ", type: "all" },
        ],
      },
    ],
  },
  kinoukr: {
    description: "KinoUkr · фильмы, сериалы, дорамы и мультфильмы из разделов сайта",
    types: ["all", "film", "series", "cartoon"],
    filterGroups: [
      {
        title: "Розділи KinoUkr",
        kind: "navigation",
        filters: [
          { label: "Усе", query: "", note: "індекс", type: "all" },
          { label: "Фільми", query: "", note: "розділ", type: "film" },
          { label: "Серіали", query: "", note: "розділ", type: "series" },
          { label: "Мультфільми", query: "", note: "розділ", type: "cartoon" },
        ],
      },
      {
        title: "Жанри KinoUkr",
        kind: "genre",
        filters: [
          { label: "Комедія", query: "комеді", note: "жанр", type: "all" },
          { label: "Драма", query: "драма", note: "жанр", type: "all" },
          { label: "Трилер", query: "трилер", note: "жанр", type: "all" },
          { label: "Бойовик", query: "бойовик", note: "жанр", type: "all" },
          { label: "Детектив", query: "детектив", note: "жанр", type: "all" },
          { label: "Кримінал", query: "кримінал", note: "жанр", type: "all" },
          { label: "Документальні", query: "документ", note: "жанр", type: "all" },
          { label: "Фантастика", query: "фантастика", note: "жанр", type: "all" },
          { label: "Фентезі", query: "фентезі", note: "жанр", type: "all" },
          { label: "Дорами", query: "дорама", note: "розділ", type: "series" },
          { label: "Мінісеріали", query: "міні", note: "розділ", type: "series" },
          { label: "2026", query: "2026", note: "рік", type: "all" },
        ],
      },
    ],
  },
};

function readPositiveInt(value, fallback = 1) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeCatalogSource(value) {
  const source = String(value || "").trim().toLowerCase();
  return catalogSourceAliases.get(source) || source;
}

function readCatalogUrlState(options = {}) {
  const params = new URLSearchParams(location.search);
  const savedSource = playableCatalogSources.has(normalizeCatalogSource(savedCatalogSource))
    ? normalizeCatalogSource(savedCatalogSource)
    : "uafix";
  const sourceCandidate = normalizeCatalogSource(params.get("source"));
  const source = playableCatalogSources.has(sourceCandidate)
    ? sourceCandidate
    : options.useSavedSource
      ? savedSource
      : "uafix";
  const config = sourceFilters[source] || {};
  const typeCandidate = params.get("type") || "all";
  const q = (params.get("q") || "").trim();
  const type = q ? "all" : config.types?.includes(typeCandidate) ? typeCandidate : "all";

  return {
    source,
    q,
    type,
    page: readPositiveInt(params.get("page"), 1),
  };
}

const initialCatalogState = readCatalogUrlState({ useSavedSource: true });

const state = {
  clientId: identityStore.getItem(clientIdKey) || makeId(),
  viewerName:
    identityStore.getItem(viewerNameKey) ||
    savedProfile.name ||
    (guestSessionKey ? `Гость ${Math.floor(Math.random() * 900 + 100)}` : `Viewer ${Math.floor(Math.random() * 900 + 100)}`),
  profile: savedProfile,
  authMode: isProfileRegistered(savedProfile) ? "profile" : initialAuthMode,
  watchHistory: readHistory(savedProfile),
  catalog: {
    source: initialCatalogState.source,
    q: initialCatalogState.q,
    type: initialCatalogState.type,
    page: initialCatalogState.page,
    pageSize: 24,
    pageCount: 1,
    total: 0,
    sourceStats: null,
    loading: false,
    loadingMessage: "",
    items: [],
    selected: null,
    playback: null,
    playbackUrl: "",
    playbackLoadingUrl: "",
    playbackErrorUrl: "",
    playbackErrorMessage: "",
    requestId: 0,
  },
  room: null,
  roomStateReceivedAt: 0,
  recentRooms: [],
  theme: localStorage.getItem("watchPartyTheme") || "dark",
  hostToken: "",
  joinToken: bootHashParams.get("join") || "",
  participantToken: "",
  guestSessionKey,
  events: null,
  hls: null,
  embedWatchdog: null,
  applyingRemote: false,
  suppressControlEvents: false,
  controlEventsSuppressTimer: null,
  playerChromeHideTimer: null,
  driftCorrectionTimer: null,
  lastDriftCorrectionAt: 0,
  hostPlaybackSyncInFlight: false,
  lastHostPlaybackSyncAt: 0,
  mediaPlaybackStalled: false,
  mediaProgressWatchdogTimer: null,
  lastMediaProgressAt: 0,
  lastMediaProgressPosition: -1,
  lastPlaybackReadinessKey: "",
  sourceApplied: "",
  lastProgressSavedAt: 0,
  resumePromptRoomId: "",
  episodePicker: {
    roomId: "",
    episodeId: "",
    voice: "",
    season: "",
    quality: "",
  },
};

identityStore.setItem(clientIdKey, state.clientId);
identityStore.setItem(viewerNameKey, state.viewerName);

const catalogDetailsCache = new Map();
const catalogDetailsInFlight = new Set();

const $ = (selector) => document.querySelector(selector);

const els = {
  sourceStatus: $("#sourceStatus"),
  themeToggle: $("#themeToggle"),
  viewerName: $("#viewerName"),
  profileButton: $("#profileButton"),
  profilePanel: $("#profilePanel"),
  closeProfile: $("#closeProfile"),
  profileTitle: $("#profileTitle"),
  profileStatus: $("#profileStatus"),
  authTabs: $(".auth-tabs"),
  authRegister: $("#authRegister"),
  authLogin: $("#authLogin"),
  authGuest: $("#authGuest"),
  profileName: $("#profileName"),
  profileEmail: $("#profileEmail"),
  profilePasswordLabel: $("#profilePasswordLabel"),
  profilePassword: $("#profilePassword"),
  saveProfile: $("#saveProfile"),
  profileLogout: $("#profileLogout"),
  historyList: $("#historyList"),
  clearHistory: $("#clearHistory"),
  homeView: $("#homeView"),
  roomView: $("#roomView"),
  refreshCatalog: $("#refreshCatalog"),
  searchInput: $("#searchInput"),
  sourceTabs: [...document.querySelectorAll(".source-tab")],
  sourceDescription: $("#sourceDescription"),
  tabs: [...document.querySelectorAll(".tab")],
  quickFilters: $("#quickFilters"),
  catalogMeta: $("#catalogMeta"),
  catalogList: $("#catalogList"),
  prevPage: $("#prevPage"),
  nextPage: $("#nextPage"),
  pageJump: $("#pageJump"),
  pageInput: $("#pageInput"),
  pageLabel: $("#pageLabel"),
  refreshRooms: $("#refreshRooms"),
  recentRooms: $("#recentRooms"),
  catalogHero: $(".catalog-hero"),
  emptySelection: $("#emptySelection"),
  selectionCard: $("#selectionCard"),
  closeDetails: $("#closeDetails"),
  selectionPoster: $("#selectionPoster"),
  selectionType: $("#selectionType"),
  selectionTitle: $("#selectionTitle"),
  selectionMeta: $("#selectionMeta"),
  selectionDescription: $("#selectionDescription"),
  sourceLink: $("#sourceLink"),
  detailStatus: $("#detailStatus"),
  videoSource: $("#videoSource"),
  sourceLabel: $("#sourceLabel"),
  watchNow: $("#watchNow"),
  createRoom: $("#createRoom"),
  watchConfig: $("#watchConfig"),
  loadPlaybackOptions: $("#loadPlaybackOptions"),
  playbackStatus: $("#playbackStatus"),
  watchConfigGrid: $("#watchConfigGrid"),
  watchConfigSummary: $("#watchConfigSummary"),
  preVoiceSelect: $("#preVoiceSelect"),
  preSeasonSelect: $("#preSeasonSelect"),
  preEpisodeSelect: $("#preEpisodeSelect"),
  preQualitySelect: $("#preQualitySelect"),
  backToCatalog: $("#backToCatalog"),
  copyRoomLink: $("#copyRoomLink"),
  openGuestRoom: $("#openGuestRoom"),
  copyHostLink: $("#copyHostLink"),
  roomShare: $("#roomShare"),
  roomShareUrl: $("#roomShareUrl"),
  roomType: $("#roomType"),
  roomTitle: $("#roomTitle"),
  roomVideo: $("#roomVideo"),
  roomEmbed: $("#roomEmbed"),
  videoOverlay: $("#videoOverlay"),
  videoOverlayTitle: $("#videoOverlayTitle"),
  videoOverlayText: $("#videoOverlayText"),
  resumePanel: $("#resumePanel"),
  resumePanelTime: $("#resumePanelTime"),
  resumeContinue: $("#resumeContinue"),
  resumeRestart: $("#resumeRestart"),
  playerChrome: $("#playerChrome"),
  playerCurrentTime: $("#playerCurrentTime"),
  playerDuration: $("#playerDuration"),
  playerSeek: $("#playerSeek"),
  playerToggle: $("#playerToggle"),
  playerBackTen: $("#playerBackTen"),
  playerForwardTen: $("#playerForwardTen"),
  playerMute: $("#playerMute"),
  playerVolume: $("#playerVolume"),
  playerFullscreen: $("#playerFullscreen"),
  resumePlayback: $("#resumePlayback"),
  roomBadge: $("#roomBadge"),
  roomSourceLabel: $("#roomSourceLabel"),
  roomEpisodeLabel: $("#roomEpisodeLabel"),
  streamStatus: $("#streamStatus"),
  playerClock: $("#playerClock"),
  backTen: $("#backTen"),
  togglePlayback: $("#togglePlayback"),
  forwardTen: $("#forwardTen"),
  syncPlayback: $("#syncPlayback"),
  hostStatus: $("#hostStatus"),
  roomSourceBox: $("#roomSourceBox"),
  roomVideoSource: $("#roomVideoSource"),
  roomSourceName: $("#roomSourceName"),
  updateSource: $("#updateSource"),
  episodePanel: $("#episodePanel"),
  episodePanelTitle: $("#episodePanelTitle"),
  voiceSelect: $("#voiceSelect"),
  seasonSelect: $("#seasonSelect"),
  episodeSelect: $("#episodeSelect"),
  qualitySelect: $("#qualitySelect"),
  updateEpisode: $("#updateEpisode"),
  viewerCount: $("#viewerCount"),
  viewerList: $("#viewerList"),
  sidePane: $(".side-pane"),
  connectionState: $("#connectionState"),
  chatMessages: $("#chatMessages"),
  chatForm: $("#chatForm"),
  chatInput: $("#chatInput"),
  toastStack: $("#toastStack"),
};

function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readTokenMap(key, storage = localStorage) {
  try {
    return JSON.parse(storage.getItem(key) || "{}");
  } catch {
    return {};
  }
}

function saveTokenMap(key, tokens, storage = localStorage) {
  storage.setItem(key, JSON.stringify(tokens));
}

function readHostTokens() {
  return readTokenMap(hostTokensKey, localStorage);
}

function getStoredHostToken(roomId) {
  if (guestSessionKey || !roomId) return "";
  return readHostTokens()[roomId] || "";
}

function saveHostToken(roomId, token) {
  if (guestSessionKey || !roomId || !token) return;
  const tokens = readHostTokens();
  tokens[roomId] = token;
  saveTokenMap(hostTokensKey, tokens, localStorage);
}

function getStoredJoinToken(roomId) {
  if (!roomId) return "";
  return readTokenMap(joinTokensKey, localStorage)[roomId] || "";
}

function saveJoinToken(roomId, token) {
  if (!roomId || !token) return;
  const tokens = readTokenMap(joinTokensKey, localStorage);
  tokens[roomId] = token;
  saveTokenMap(joinTokensKey, tokens, localStorage);
}

function getStoredParticipantToken(roomId) {
  if (!roomId) return "";
  return readTokenMap(participantTokensKey, identityStore)[roomId] || "";
}

function saveParticipantToken(roomId, token) {
  if (!roomId || !token) return;
  const tokens = readTokenMap(participantTokensKey, identityStore);
  tokens[roomId] = token;
  saveTokenMap(participantTokensKey, tokens, identityStore);
}

function saveRoomGuestSessionKey(roomId, key) {
  if (!roomId || !key) return;
  const keys = readSessionMap(roomGuestSessionKeysKey);
  keys[roomId] = key;
  sessionStorage.setItem(roomGuestSessionKeysKey, JSON.stringify(keys));
}

function readProfile() {
  try {
    const profile = JSON.parse(localStorage.getItem(profileKey) || "{}");
    const email = normalizeEmail(profile.email);
    return {
      registered: Boolean(profile.registered),
      name: String(profile.name || "").trim(),
      email,
      accountId: normalizeEmail(profile.accountId || email),
      sessionToken: String(profile.sessionToken || "").trim(),
    };
  } catch {
    return { registered: false, name: "", email: "", accountId: "", sessionToken: "" };
  }
}

function saveProfile(profile) {
  const email = normalizeEmail(profile.email);
  state.profile = {
    registered: Boolean(profile.registered),
    name: String(profile.name || "").trim(),
    email,
    accountId: normalizeEmail(profile.accountId || email),
    sessionToken: String(profile.sessionToken || "").trim(),
  };
  localStorage.setItem(profileKey, JSON.stringify(state.profile));
}

function normalizeEmail(value = "") {
  return String(value || "").trim().toLowerCase();
}

function profileHistoryKey(profile = state.profile) {
  const accountId = normalizeEmail(profile?.accountId || profile?.email);
  return accountId ? `${historyKey}:${accountId}` : historyKey;
}

function readHistory(profile = state.profile) {
  try {
    const items = JSON.parse(localStorage.getItem(profileHistoryKey(profile)) || "[]");
    return Array.isArray(items) ? items.slice(0, 40) : [];
  } catch {
    return [];
  }
}

function saveHistory(items) {
  state.watchHistory = items.slice(0, 40);
  localStorage.setItem(profileHistoryKey(), JSON.stringify(state.watchHistory));
  syncHistoryToServer().catch(() => {
    // Keep local cache; the next successful profile action will resync.
  });
}

function authHeaders() {
  if (!isRegisteredUser()) return {};
  return {
    "x-watch-email": state.profile.email,
    "x-watch-account": state.profile.accountId || state.profile.email,
    "x-watch-session": state.profile.sessionToken,
  };
}

function roomAuthHeaders() {
  if (state.participantToken) return { "x-room-participant": state.participantToken };
  if (state.hostToken) return { "x-room-host": state.hostToken };
  return {};
}

async function loadServerHistory() {
  if (!isRegisteredUser()) return;
  const payload = await api("/api/user/history", {
    headers: authHeaders(),
  });
  state.watchHistory = Array.isArray(payload.history) ? payload.history.slice(0, 40) : [];
  localStorage.setItem(profileHistoryKey(), JSON.stringify(state.watchHistory));
  renderProfile();
}

async function syncHistoryToServer() {
  if (!isRegisteredUser()) return;
  const payload = await api("/api/user/history", {
    method: "POST",
    headers: authHeaders(),
    body: { history: state.watchHistory },
  });
  if (Array.isArray(payload.history)) {
    state.watchHistory = payload.history.slice(0, 40);
    localStorage.setItem(profileHistoryKey(), JSON.stringify(state.watchHistory));
  }
}

function readProgressStore() {
  try {
    const payload = JSON.parse(localStorage.getItem(progressKey) || "{}");
    return payload && typeof payload === "object" ? payload : {};
  } catch {
    return {};
  }
}

function writeProgressStore(payload) {
  localStorage.setItem(progressKey, JSON.stringify(payload));
}

function progressId(room = state.room) {
  if (!room?.content?.url) return "";
  return `${room.content.url}::${room.currentEpisodeId || "film"}`;
}

function savedProgressFor(room = state.room) {
  const id = progressId(room);
  if (!id) return null;
  const item = readProgressStore()[id];
  if (!item || !Number.isFinite(item.position) || item.position < 30) return null;
  if (Number.isFinite(item.duration) && item.duration > 0 && item.position > item.duration - 90) return null;
  return item;
}

function saveRoomProgress(force = false) {
  const room = state.room;
  if (!room || isEmbedSource(room.videoSrc) || !Number.isFinite(els.roomVideo.currentTime)) return;
  const now = Date.now();
  if (!force && now - state.lastProgressSavedAt < PROGRESS_SAVE_INTERVAL_MS) return;
  const id = progressId(room);
  if (!id) return;
  state.lastProgressSavedAt = now;
  const store = readProgressStore();
  store[id] = {
    position: Math.max(0, els.roomVideo.currentTime || room.playback?.position || 0),
    duration: Number.isFinite(els.roomVideo.duration) ? els.roomVideo.duration : 0,
    title: room.content?.title || "",
    episode: room.currentEpisodeTitle || "",
    updatedAt: new Date().toISOString(),
  };
  writeProgressStore(store);
}

function clearSavedProgress(room = state.room) {
  const id = progressId(room);
  if (!id) return;
  const store = readProgressStore();
  delete store[id];
  writeProgressStore(store);
}

function hideResumePrompt() {
  els.resumePanel?.classList.add("is-hidden");
}

function maybeShowResumePrompt(room = state.room) {
  if (!room || room.mode !== "solo" || isEmbedSource(room.videoSrc)) return;
  if (state.resumePromptRoomId === room.id) return;
  const saved = savedProgressFor(room);
  if (!saved) return;
  const current = els.roomVideo.currentTime || room.playback?.position || 0;
  if (current > 10) return;
  state.resumePromptRoomId = room.id;
  els.resumePanelTime.textContent = formatTime(saved.position);
  els.resumePanel.classList.remove("is-hidden");
}

async function resumeSavedProgress(restart = false) {
  const room = state.room;
  if (!room?.canControl) return;
  const saved = savedProgressFor(room);
  const position = restart || !saved ? 0 : Math.max(0, saved.position);
  if (restart) clearSavedProgress(room);
  hideResumePrompt();
  await postControl("seek", { position, paused: true });
  await postControl("play", { position, paused: false });
}

function isProfileRegistered(profile) {
  return Boolean(profile?.registered && profile?.name && (profile?.accountId || profile?.email) && profile?.sessionToken);
}

function isRegisteredUser() {
  return isProfileRegistered(state.profile);
}

function formatShortDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRuCount(value, forms) {
  const count = Math.max(0, Number(value) || 0);
  const abs = Math.abs(count);
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  const form = mod10 === 1 && mod100 !== 11 ? forms[0] : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? forms[1] : forms[2];
  return `${count.toLocaleString("ru-RU")} ${form}`;
}

function roomModeLabel(room) {
  return room?.mode === "solo" ? "Самостоятельно" : "Совместно";
}

function recordWatchHistory(room, action = "open") {
  if (!room || !isRegisteredUser()) return;
  const episode = room.currentEpisodeTitle || episodeLabel((room.episodes || []).find((item) => item.id === room.currentEpisodeId)) || "";
  const entry = {
    id: `${room.id}:${room.mode || "party"}:${room.currentEpisodeId || "film"}`,
    roomId: room.id,
    mode: room.mode || "party",
    title: room.content?.title || "Кинозал",
    posterUrl: room.content?.posterUrl || "",
    sourceLabel: publicSourceLabel(room.sourceLabel, ""),
    episode,
    action,
    at: new Date().toISOString(),
  };
  const withoutDuplicate = state.watchHistory.filter((item) => item.id !== entry.id);
  saveHistory([entry, ...withoutDuplicate]);
  renderProfile();
}

function renderHistory() {
  els.historyList.textContent = "";
  if (!isRegisteredUser()) {
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = "В гостевом режиме история не сохраняется.";
    els.historyList.append(empty);
    return;
  }

  if (!state.watchHistory.length) {
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = "История появится после просмотра.";
    els.historyList.append(empty);
    return;
  }

  for (const item of state.watchHistory.slice(0, 8)) {
    const row = document.createElement("button");
    row.className = "history-item";
    row.type = "button";
    row.addEventListener("click", () => {
      history.pushState({}, "", `/room/${item.roomId}`);
      els.profilePanel.classList.add("is-hidden");
      openRoomFromUrl().catch(() => showHome());
    });

    const poster = document.createElement("div");
    setPoster(poster, { title: item.title, posterUrl: item.posterUrl }, "history-poster");

    const copy = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = item.title;
    const meta = document.createElement("span");
    meta.textContent = [roomModeLabel(item), item.sourceLabel, item.episode, formatShortDate(item.at)].filter(Boolean).join(" · ");
    copy.append(title, meta);
    row.append(poster, copy);
    els.historyList.append(row);
  }
}

function setAuthMode(mode) {
  state.authMode = mode;
  localStorage.setItem(authModeKey, mode);
  renderProfile();
}

function renderProfile() {
  const registered = isRegisteredUser();
  const mode = registered ? "profile" : state.authMode;
  const isGuestMode = mode === "guest";
  const isLoginMode = mode === "login";
  const title = registered
    ? state.profile.name
    : isGuestMode
      ? "Гостевой режим"
      : isLoginMode
        ? "Вход"
        : "Регистрация";

  els.profileButton.textContent = registered ? "Профиль" : "Войти";
  els.profileTitle.textContent = title;
  els.profileStatus.textContent = registered
    ? "История просмотра хранится на сервере и доступна после входа в другом браузере."
    : isGuestMode
      ? "Можно смотреть без регистрации. История в гостевом режиме не записывается."
      : isLoginMode
        ? "Войдите в аккаунт, чтобы продолжить историю просмотра."
        : "Создайте аккаунт, чтобы сохранять историю просмотра на сервере.";
  els.authRegister.classList.toggle("is-active", mode === "register");
  els.authLogin.classList.toggle("is-active", mode === "login");
  els.authGuest.classList.toggle("is-active", mode === "guest");
  els.authTabs.hidden = registered;
  els.authRegister.hidden = registered;
  els.authLogin.hidden = registered;
  els.authGuest.hidden = registered;
  if (document.activeElement !== els.profileName) els.profileName.value = state.profile.name || state.viewerName;
  if (document.activeElement !== els.profileEmail) els.profileEmail.value = state.profile.email || "";
  els.profileName.closest("label").hidden = isLoginMode && !registered;
  els.profileEmail.closest("label").hidden = isGuestMode && !registered;
  els.profilePasswordLabel.hidden = registered || isGuestMode;
  if (registered || isGuestMode) els.profilePassword.value = "";
  els.saveProfile.textContent = registered
    ? "Обновить профиль"
    : isGuestMode
      ? "Продолжить гостем"
      : isLoginMode
        ? "Войти"
        : "Зарегистрироваться";
  els.profileLogout.hidden = !registered;
  els.clearHistory.disabled = !registered || !state.watchHistory.length;
  renderHistory();
}

function debounce(fn, ms = 260) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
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

function compactMeta(item) {
  return [item.year, item.country, ...(item.genres || []).slice(0, 3)].filter(Boolean).join(" · ");
}

function displayContentTitle(title = "") {
  return String(title || "Кинозал")
    .replace(/^\s*Фильм\s+/i, "")
    .replace(/\s+\(\d{4}\)\s+онлайн[\s\S]*$/i, "")
    .replace(/\s+онлайн\s+українською[\s\S]*$/i, "")
    .replace(/\s+онлайн\s+украинской[\s\S]*$/i, "")
    .replace(/\s+дивитися\s+онлайн[\s\S]*$/i, "")
    .replace(/\s+смотреть\s+онлайн[\s\S]*$/i, "")
    .replace(/\s+в\s+HD\s*$/i, "")
    .trim();
}

function playbackKindLabel(kind) {
  if (kind === "hls") return "HLS";
  if (kind === "mp4") return "MP4";
  if (kind === "embed") return "Embed";
  if (kind === "metadata") return "Каталог";
  return "Источник";
}

function publicSourceLabel(label, fallback = "Источник подключен") {
  const clean = (label || "").trim();
  if (!clean) return fallback;
  if (/uafix/i.test(clean)) return "UAFIX";
  return clean.replace(/\s*\/?\s*zetvideo\s*/gi, "").replace(/\bHLS\b/gi, "").trim() || fallback;
}

function episodeParts(episode) {
  const groupParts = String(episode?.group || "")
    .split(" · ")
    .map((part) => part.trim())
    .filter(Boolean);
  const seasonIndex = groupParts.findIndex((part) => {
    const normalized = part.toLowerCase();
    return normalized.startsWith("сезон") || normalized.startsWith("season") || /^\d+\s*(сезон|season)/.test(normalized);
  });
  const voice =
    seasonIndex > 0
      ? groupParts.slice(0, seasonIndex).join(" · ")
      : seasonIndex === -1
        ? groupParts.join(" · ")
        : "";
  return {
    voice: voice || "Основная",
    season: seasonIndex >= 0 ? groupParts[seasonIndex] : "Все серии",
    title: episode?.title || "Серия",
  };
}

function episodeLabel(episode) {
  if (!episode) return "";
  const parts = episodeParts(episode);
  return [parts.voice === "Основная" ? "" : parts.voice, parts.season === "Все серии" ? "" : parts.season, parts.title]
    .filter(Boolean)
    .join(" · ");
}

function episodeQualityLabel(episode, fallback = "Авто") {
  const clean = (episode?.sourceLabel || "").trim();
  if (!clean) return fallback;
  return clean.replace(/\s*\/?\s*zetvideo\s*/gi, "").trim() || fallback;
}

function uniqueValues(values) {
  return [...new Set(values.filter(Boolean))];
}

function renderSelectOptions(select, values, selectedValue) {
  select.textContent = "";
  for (const value of values) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    option.selected = value === selectedValue;
    select.append(option);
  }
}

function updateEpisodeButtonState() {
  const room = state.room;
  const selectedEpisodeId = els.episodeSelect.value;
  els.updateEpisode.disabled = !room?.canControl || !selectedEpisodeId || selectedEpisodeId === room.currentEpisodeId;
  els.updateEpisode.textContent = selectedEpisodeId && selectedEpisodeId !== room?.currentEpisodeId ? "Включить" : "Включено";
}

function selectedPrelaunchEpisode() {
  const playback = state.catalog.playback;
  const episodes = playback?.episodes || [];
  if (!episodes.length) return null;
  return episodes.find((episode) => episode.id === els.preEpisodeSelect.value) || episodes[0] || null;
}

function setWatchConfigEnabled(enabled) {
  for (const select of [els.preVoiceSelect, els.preSeasonSelect, els.preEpisodeSelect, els.preQualitySelect]) {
    select.disabled = !enabled;
  }
}

function showWatchConfigSummary(text = "") {
  els.watchConfigSummary.textContent = text;
  els.watchConfigSummary.hidden = !text;
}

function playbackErrorText(error) {
  const message = error?.message || String(error || "");
  if (/No supported video iframe found/i.test(message)) {
    return "Источник не отдал поддерживаемый видеоплеер. Эта карточка пока недоступна для просмотра.";
  }
  if (/AniLiberty did not return supported HLS episodes/i.test(message)) {
    return "AniLiberty не отдал поддерживаемые HLS-серии. Эта карточка пока недоступна для просмотра.";
  }
  if (/No playable video source resolved/i.test(message)) {
    return "Не удалось получить рабочий видеопоток. Попробуйте другую карточку или ручной источник.";
  }
  if (/404/i.test(message)) {
    return "Источник вернул 404. Эта карточка пока недоступна для просмотра.";
  }
  return message || "Источник не отдал варианты просмотра. Можно попробовать еще раз.";
}

function manualVideoSourceEntered() {
  return Boolean(els.videoSource.value.trim());
}

function updatePrelaunchActionState() {
  const selected = state.catalog.selected;
  if (!selected) return;
  const isMetadataOnly = selected.playbackKind === "metadata";
  const hasManualSource = manualVideoSourceEntered();
  const hasPlayback = state.catalog.playbackUrl === selected.url && Boolean(state.catalog.playback);
  const isLoading = state.catalog.playbackLoadingUrl === selected.url;
  const hasError = state.catalog.playbackErrorUrl === selected.url;
  const disabled = isMetadataOnly || (!hasManualSource && (!hasPlayback || isLoading || hasError));

  els.watchNow.disabled = disabled;
  els.createRoom.disabled = disabled;
  if (isMetadataOnly) {
    els.watchNow.textContent = "Нужен media API";
    els.createRoom.textContent = "Нужен media API";
    return;
  }
  if (!hasManualSource && isLoading) {
    els.watchNow.textContent = "Проверяю источник";
    els.createRoom.textContent = "Проверяю источник";
    return;
  }
  if (!hasManualSource && hasError) {
    els.watchNow.textContent = "Источник недоступен";
    els.createRoom.textContent = "Источник недоступен";
    return;
  }
  els.watchNow.textContent = "Смотреть";
  els.createRoom.textContent = "Смотреть вместе";
}

function renderWatchConfig() {
  const selected = state.catalog.selected;
  const playback = state.catalog.playbackUrl === selected?.url ? state.catalog.playback : null;
  const episodes = playback?.episodes || [];
  const hasPlayback = Boolean(playback);
  const hasEpisodes = episodes.length > 0;
  const isLoading = state.catalog.playbackLoadingUrl === selected?.url;
  const errorMessage = state.catalog.playbackErrorUrl === selected?.url ? state.catalog.playbackErrorMessage : "";

  els.watchConfig.hidden = !selected || selected.playbackKind === "metadata";
  if (!selected || selected.playbackKind === "metadata") {
    updatePrelaunchActionState();
    return;
  }

  if (isLoading) {
    els.playbackStatus.textContent = "Получаю варианты";
    els.loadPlaybackOptions.hidden = true;
    els.loadPlaybackOptions.textContent = "Обновить";
    els.watchConfigGrid.hidden = true;
    showWatchConfigSummary("Подключаю источник и собираю доступные варианты просмотра.");
    setWatchConfigEnabled(false);
    updatePrelaunchActionState();
    return;
  }

  if (errorMessage && !hasPlayback) {
    els.playbackStatus.textContent = "Варианты недоступны";
    els.loadPlaybackOptions.hidden = false;
    els.loadPlaybackOptions.textContent = "Повторить";
    els.watchConfigGrid.hidden = true;
    showWatchConfigSummary(errorMessage);
    setWatchConfigEnabled(false);
    updatePrelaunchActionState();
    return;
  }

  if (!hasPlayback) {
    els.playbackStatus.textContent = "Получаю варианты";
    els.loadPlaybackOptions.hidden = true;
    els.loadPlaybackOptions.textContent = "Обновить";
    els.watchConfigGrid.hidden = true;
    showWatchConfigSummary("Варианты подтягиваются автоматически. Для сериалов появятся озвучки, сезоны и серии.");
    setWatchConfigEnabled(false);
    renderSelectOptions(els.preVoiceSelect, ["Авто"], "Авто");
    renderSelectOptions(els.preSeasonSelect, ["Авто"], "Авто");
    renderSelectOptions(els.preEpisodeSelect, ["Авто"], "Авто");
    renderSelectOptions(els.preQualitySelect, ["Авто"], "Авто");
    updatePrelaunchActionState();
    return;
  }

  els.loadPlaybackOptions.hidden = false;
  els.loadPlaybackOptions.textContent = "Обновить";
  if (!hasEpisodes) {
    const label = playback.sourceLabel || playbackKindLabel(selected.playbackKind);
    els.playbackStatus.textContent = `${label} · фильм готов`;
    els.watchConfigGrid.hidden = true;
    showWatchConfigSummary("Это одиночный фильм: серий, сезонов и озвучек для выбора источник не отдал. Можно сразу запускать просмотр.");
    setWatchConfigEnabled(false);
    renderSelectOptions(els.preVoiceSelect, ["Оригинальный источник"], "Оригинальный источник");
    renderSelectOptions(els.preSeasonSelect, ["Фильм"], "Фильм");
    renderSelectOptions(els.preEpisodeSelect, ["Полный метр"], "Полный метр");
    renderSelectOptions(els.preQualitySelect, [playback.sourceLabel || playbackKindLabel(selected.playbackKind)], playback.sourceLabel || playbackKindLabel(selected.playbackKind));
    updatePrelaunchActionState();
    return;
  }

  els.watchConfigGrid.hidden = false;
  showWatchConfigSummary("");
  const decorated = episodes.map((episode) => ({
    episode,
    ...episodeParts(episode),
    quality: episodeQualityLabel(episode, "Авто"),
  }));
  const current = selectedPrelaunchEpisode() || decorated[0]?.episode || null;
  const currentParts = current ? episodeParts(current) : decorated[0];
  const voices = uniqueValues(decorated.map((item) => item.voice));
  const selectedVoice = voices.includes(els.preVoiceSelect.value) ? els.preVoiceSelect.value : currentParts.voice || voices[0];
  const voiceEpisodes = decorated.filter((item) => item.voice === selectedVoice);
  const seasons = uniqueValues(voiceEpisodes.map((item) => item.season));
  const selectedSeason = seasons.includes(els.preSeasonSelect.value) ? els.preSeasonSelect.value : currentParts.season || seasons[0];
  const seasonEpisodes = voiceEpisodes.filter((item) => item.season === selectedSeason);
  const qualities = uniqueValues(seasonEpisodes.map((item) => item.quality));
  const qualityOptions = ["Авто", ...qualities];
  const selectedQuality = qualityOptions.includes(els.preQualitySelect.value) ? els.preQualitySelect.value : "Авто";
  const visibleEpisodes =
    selectedQuality === "Авто" ? seasonEpisodes : seasonEpisodes.filter((item) => item.quality === selectedQuality);
  const selectedEpisode =
    visibleEpisodes.find((item) => item.episode.id === current?.id)?.episode || visibleEpisodes[0]?.episode || current;

  els.playbackStatus.textContent = `${episodes.length} вариантов · ${voices.length} озвучек`;
  setWatchConfigEnabled(true);
  renderSelectOptions(els.preVoiceSelect, voices, selectedVoice);
  renderSelectOptions(els.preSeasonSelect, seasons, selectedSeason);
  renderSelectOptions(els.preQualitySelect, qualityOptions, selectedQuality);
  renderSelectOptions(
    els.preEpisodeSelect,
    visibleEpisodes.map((item) => item.episode.id),
    selectedEpisode?.id || "",
  );
  for (const option of els.preEpisodeSelect.querySelectorAll("option")) {
    const episode = episodes.find((item) => item.id === option.value);
    option.textContent = episode?.title || option.textContent;
  }
  updatePrelaunchActionState();
}

function showPlaybackLoadError(url, error) {
  if (!url || state.catalog.selected?.url !== url) return;
  const message = playbackErrorText(error);
  state.catalog.playback = null;
  state.catalog.playbackUrl = "";
  if (state.catalog.playbackLoadingUrl === url) state.catalog.playbackLoadingUrl = "";
  state.catalog.playbackErrorUrl = url;
  state.catalog.playbackErrorMessage = message;
  els.playbackStatus.textContent = "Варианты недоступны";
  els.loadPlaybackOptions.hidden = false;
  els.loadPlaybackOptions.textContent = "Повторить";
  els.watchConfigGrid.hidden = true;
  showWatchConfigSummary(message);
  setWatchConfigEnabled(false);
  updatePrelaunchActionState();
  return message;
}

function showToast(title, detail = "", kind = "ok") {
  const toast = document.createElement("div");
  toast.className = `toast toast-${kind}`;
  const heading = document.createElement("strong");
  heading.textContent = title;
  toast.append(heading);
  if (detail) {
    const copy = document.createElement("span");
    copy.textContent = detail;
    toast.append(copy);
  }
  els.toastStack.append(toast);
  setTimeout(() => {
    toast.classList.add("is-leaving");
    setTimeout(() => toast.remove(), 220);
  }, kind === "error" ? 5200 : 3200);
}

function posterInitial(title = "") {
  const clean = title.trim();
  return clean ? clean.slice(0, 2).toUpperCase() : "WP";
}

function setPosterFallback(container, item) {
  container.classList.add("poster-empty");
  container.setAttribute("aria-label", `Постер не найден: ${item?.title || "тайтл"}`);
  const label = document.createElement("span");
  label.className = "poster-empty-label";
  label.textContent = "Нет постера";
  container.append(label);
}

function setPoster(container, item, sizeClass = "") {
  container.className = `poster-frame ${sizeClass}`.trim();
  container.textContent = "";
  container.removeAttribute("aria-label");
  container.style.removeProperty("--poster-bg");
  if (item?.posterUrl) {
    const safePosterUrl = String(item.posterUrl).replace(/["\\\n\r]/g, "");
    container.style.setProperty("--poster-bg", `url("${safePosterUrl}")`);
    const img = document.createElement("img");
    const applyPosterOrientation = () => {
      const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0;
      container.classList.toggle("poster-wide", ratio >= 1.35);
      container.classList.toggle("poster-tall", ratio > 0 && ratio < 0.82);
      container.classList.toggle("poster-square", ratio >= 0.82 && ratio < 1.35);
    };
    img.alt = item.title || "poster";
    img.loading = "lazy";
    img.addEventListener("load", applyPosterOrientation);
    img.src = item.posterUrl;
    if (img.complete) applyPosterOrientation();
    img.onerror = () => {
      img.remove();
      setPosterFallback(container, item);
    };
    container.append(img);
    return;
  }
  setPosterFallback(container, item);
}

function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["content-type"]) headers["content-type"] = "application/json";
  return fetch(path, {
    ...options,
    headers,
    body: options.body && typeof options.body !== "string" ? JSON.stringify(options.body) : options.body,
  }).then(async (response) => {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || response.statusText);
    return payload;
  });
}

function applyTheme(theme) {
  state.theme = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = state.theme;
  localStorage.setItem("watchPartyTheme", state.theme);
  els.themeToggle.textContent = state.theme === "dark" ? "Светлая" : "Темная";
}

function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return "00:00";
  const total = Math.floor(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function updateClock() {
  const current = els.roomVideo.currentTime || state.room?.playback?.position || 0;
  const duration = els.roomVideo.duration || 0;
  els.playerClock.textContent = `${formatTime(current)} / ${formatTime(duration)}`;
  if (els.playerCurrentTime) els.playerCurrentTime.textContent = formatTime(current);
  if (els.playerDuration) els.playerDuration.textContent = formatTime(duration);
  if (els.playerSeek && document.activeElement !== els.playerSeek) {
    const ratio = duration > 0 ? Math.max(0, Math.min(1, current / duration)) : 0;
    setPlayerSeekValue(ratio);
  }
  if (els.playerToggle) {
    els.playerToggle.textContent = state.room?.playback?.paused || els.roomVideo.paused ? "▶" : "❚❚";
    els.playerToggle.setAttribute("aria-label", state.room?.playback?.paused || els.roomVideo.paused ? "Запустить" : "Пауза");
  }
  if (els.playerMute) {
    els.playerMute.textContent = els.roomVideo.muted || els.roomVideo.volume === 0 ? "×" : "♪";
    els.playerMute.setAttribute("aria-label", els.roomVideo.muted || els.roomVideo.volume === 0 ? "Включить звук" : "Выключить звук");
  }
  if (els.playerVolume) {
    const volume = els.roomVideo.muted ? 0 : els.roomVideo.volume;
    els.playerVolume.value = String(volume);
    els.playerVolume.style.setProperty("--progress", `${Math.max(0, Math.min(1, volume)) * 100}%`);
  }
}

function setPlayerSeekValue(ratio) {
  const safeRatio = Math.max(0, Math.min(1, ratio || 0));
  els.playerSeek.value = String(Math.round(safeRatio * 1000));
  els.playerSeek.style.setProperty("--progress", `${safeRatio * 100}%`);
}

function previewPlayerSeek() {
  const duration = els.roomVideo.duration || 0;
  const ratio = Number(els.playerSeek.value || 0) / 1000;
  setPlayerSeekValue(ratio);
  if (duration > 0) els.playerCurrentTime.textContent = formatTime(duration * ratio);
}

function suppressControlEvents(ms = CONTROL_EVENT_SUPPRESS_MS) {
  state.suppressControlEvents = true;
  if (state.controlEventsSuppressTimer) clearTimeout(state.controlEventsSuppressTimer);
  state.controlEventsSuppressTimer = setTimeout(() => {
    state.suppressControlEvents = false;
    state.controlEventsSuppressTimer = null;
  }, ms);
}

function roomClientId() {
  return state.room?.you?.clientId || state.clientId;
}

function roomControlRevision(room = state.room) {
  return Math.max(0, Number(room?.playback?.controlRevision) || 0);
}

function acceptRoomState(room) {
  if (!room) return false;
  if (state.room?.id === room.id && roomControlRevision(room) < roomControlRevision(state.room)) {
    return false;
  }
  state.room = room;
  state.roomStateReceivedAt = Date.now();
  return true;
}

function playbackTarget(room = state.room) {
  const playback = room?.playback;
  if (!playback) return 0;
  const serverNow = Math.max(0, Number(room.serverNow) || Number(playback.updatedAt) || Date.now());
  const updatedAt = Math.max(0, Number(playback.updatedAt) || serverNow);
  const estimatedServerNow = serverNow + Math.max(0, Date.now() - state.roomStateReceivedAt);
  const elapsed = playback.paused || playback.stalled ? 0 : Math.max(0, (estimatedServerNow - updatedAt) / 1000);
  const rate = Math.min(4, Math.max(0.25, Number(playback.rate) || 1));
  return Math.max(0, (Number(playback.position) || 0) + elapsed * rate);
}

async function updatePlaybackReadiness({ ready = false, blocked = false, reason = "" } = {}) {
  const room = state.room;
  if (!room || !state.participantToken) return;
  const key = `${room.id}:${ready ? 1 : 0}:${blocked ? 1 : 0}:${reason}`;
  if (state.lastPlaybackReadinessKey === key) return;
  state.lastPlaybackReadinessKey = key;
  try {
    const payload = await api(`/api/rooms/${room.id}/readiness`, {
      method: "POST",
      body: {
        clientId: roomClientId(),
        participantToken: state.participantToken,
        ready,
        blocked,
        reason,
      },
    });
    if (payload.room && acceptRoomState(payload.room)) renderRoom();
  } catch {
    state.lastPlaybackReadinessKey = "";
  }
}

async function seekTo(position) {
  const room = state.room;
  if (!room?.canControl) return;
  const duration = els.roomVideo.duration || 0;
  const safePosition = Math.max(0, duration > 0 ? Math.min(duration, position) : position);
  state.applyingRemote = true;
  suppressControlEvents();
  els.roomVideo.currentTime = safePosition;
  updateClock();
  setTimeout(() => {
    state.applyingRemote = false;
  }, 120);
  await postControl("seek", { position: safePosition, paused: room.playback.paused });
}

function handleVideoProgress() {
  updateClock();
  saveRoomProgress();
  noteMediaProgress();
  syncHostPlaybackSnapshot({ stalled: state.mediaPlaybackStalled }).catch(() => {});
}

function commitPlayerSeek() {
  const duration = els.roomVideo.duration || 0;
  if (duration <= 0) return;
  const ratio = Number(els.playerSeek.value || 0) / 1000;
  seekTo(duration * ratio).catch(() => {});
}

function togglePlayerMute() {
  els.roomVideo.muted = !els.roomVideo.muted;
  if (!els.roomVideo.muted && els.roomVideo.volume === 0) {
    els.roomVideo.volume = 0.72;
  }
  updateClock();
}

async function togglePlayerFullscreen() {
  const shell = els.roomVideo.closest(".video-shell") || els.roomVideo;
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await shell.requestFullscreen();
  } catch {
    showToast("Fullscreen недоступен", "Браузер не дал открыть плеер на весь экран", "error");
  }
}

function getPlayerShell() {
  return els.roomVideo.closest(".video-shell") || els.roomVideo;
}

function isPlayerFullscreen() {
  return document.fullscreenElement === getPlayerShell();
}

function clearPlayerChromeHideTimer() {
  if (!state.playerChromeHideTimer) return;
  clearTimeout(state.playerChromeHideTimer);
  state.playerChromeHideTimer = null;
}

function setPlayerChromeVisible(visible = true) {
  const shell = getPlayerShell();
  const canIdle = isPlayerFullscreen() && !els.roomVideo.paused && !isEmbedSource(state.room?.videoSrc);
  shell.classList.toggle("is-player-idle", !visible && canIdle);
}

function schedulePlayerChromeHide() {
  clearPlayerChromeHideTimer();
  setPlayerChromeVisible(true);
  if (!isPlayerFullscreen() || els.roomVideo.paused || isEmbedSource(state.room?.videoSrc)) return;
  state.playerChromeHideTimer = setTimeout(() => {
    setPlayerChromeVisible(false);
  }, 1800);
}

function revealPlayerChrome() {
  schedulePlayerChromeHide();
}

function syncPlayerFullscreenState() {
  const shell = getPlayerShell();
  shell.classList.toggle("is-fullscreen", isPlayerFullscreen());
  schedulePlayerChromeHide();
}

function isInteractivePlayerTarget(target) {
  return Boolean(
    target?.closest?.(
      ".player-chrome, .resume-panel, .stream-overlay, .resume-button, button, input, select, textarea, a, summary",
    ),
  );
}

function shouldHandlePlayerShortcut(event) {
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  if (!state.room || els.roomView.classList.contains("is-hidden") || isEmbedSource(state.room.videoSrc)) return false;
  const target = event.target;
  if (target?.isContentEditable) return false;
  const tag = target?.tagName?.toLowerCase();
  return !["input", "textarea", "select", "button", "a"].includes(tag);
}

function handlePlayerShortcut(event) {
  if (!shouldHandlePlayerShortcut(event)) return;
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    seekBy(event.shiftKey ? -30 : -10).catch(() => {});
    revealPlayerChrome();
    return;
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    seekBy(event.shiftKey ? 30 : 10).catch(() => {});
    revealPlayerChrome();
    return;
  }
  if (event.key === " " || event.code === "Space" || event.key.toLowerCase() === "k") {
    event.preventDefault();
    togglePlayback().catch(() => {});
    revealPlayerChrome();
    return;
  }
  if (event.key.toLowerCase() === "m") {
    event.preventDefault();
    togglePlayerMute();
    revealPlayerChrome();
    return;
  }
  if (event.key.toLowerCase() === "f") {
    event.preventDefault();
    togglePlayerFullscreen().catch(() => {});
    revealPlayerChrome();
  }
}

function setStreamStatus(label, kind = "idle", detail = "") {
  els.streamStatus.textContent = label;
  els.streamStatus.dataset.kind = kind;
  els.streamStatus.setAttribute("aria-label", label);
  updateVideoOverlay(label, kind, detail);
}

function shouldRequireLocalPlaybackResume(room = state.room) {
  return Boolean(room && !room.playback?.paused && !isEmbedSource(room.videoSrc) && els.roomVideo.paused);
}

function showPlaybackResumeRequired(reason = "Браузер заблокировал запуск видео") {
  setStreamStatus("Участник не синхронизирован", "error", "Нажмите «Разрешить воспроизведение» в этой вкладке.");
  els.resumePlayback.textContent = "Разрешить воспроизведение";
  els.resumePlayback.classList.remove("is-hidden");
  updatePlaybackReadiness({
    blocked: true,
    reason,
  }).catch(() => {});
}

function noteMediaProgress() {
  const position = Number(els.roomVideo.currentTime);
  if (!Number.isFinite(position)) return false;

  const progressed = state.lastMediaProgressPosition < 0 || Math.abs(position - state.lastMediaProgressPosition) > 0.05;
  if (!progressed) return false;

  state.lastMediaProgressAt = Date.now();
  state.lastMediaProgressPosition = position;
  if (state.mediaPlaybackStalled) {
    state.mediaPlaybackStalled = false;
    updatePlaybackReadiness({ ready: true }).catch(() => {});
    syncHostPlaybackSnapshot({ force: true, stalled: false }).catch(() => {});
  }
  return true;
}

function markMediaPlaybackStalled(reason = "Видео ожидает данные") {
  updatePlaybackReadiness({
    blocked: true,
    reason,
  }).catch(() => {});

  const room = state.room;
  if (!room?.canControl || room.mode === "solo" || isEmbedSource(room.videoSrc)) return;
  if (els.roomView.classList.contains("is-hidden") || els.roomVideo.paused) return;

  state.mediaPlaybackStalled = true;
  syncHostPlaybackSnapshot({ force: true, stalled: true }).catch(() => {});
}

function checkMediaProgressWatchdog() {
  const room = state.room;
  if (!room || room.playback?.paused || isEmbedSource(room.videoSrc)) return;
  if (els.roomView.classList.contains("is-hidden") || els.roomVideo.paused) return;

  const position = Number(els.roomVideo.currentTime);
  if (Number.isFinite(position) && Math.abs(position - state.lastMediaProgressPosition) > 0.05) {
    noteMediaProgress();
    return;
  }

  const lastProgressAt = state.lastMediaProgressAt || Date.now();
  if (Date.now() - lastProgressAt >= MEDIA_PROGRESS_STALL_MS) {
    markMediaPlaybackStalled("Видео перестало отдавать прогресс");
  }
}

function updateVideoOverlay(label, kind, detail = "") {
  const shouldShow = kind === "loading" || kind === "error";
  els.videoOverlay.classList.toggle("is-hidden", !shouldShow);
  els.videoOverlay.dataset.kind = kind;
  els.videoOverlay.setAttribute("aria-live", kind === "error" ? "assertive" : "polite");
  els.videoOverlay.setAttribute("aria-label", label);
  els.videoOverlayTitle.textContent = label;
  els.videoOverlayText.textContent =
    detail ||
    (kind === "error"
      ? "Попробуйте обновить источник или открыть другой тайтл."
      : "Поток готовится для всех участников комнаты.");
}

function setConnectionState(value) {
  const labels = {
    connecting: "подключение",
    online: "в сети",
    reconnecting: "переподключение",
    offline: "нет связи",
  };
  els.connectionState.textContent = labels[value] || value;
  els.connectionState.dataset.state = value;
}

function catalogTypeLabel(type) {
  return (
    {
      all: "Все",
      film: "Фильмы",
      series: "Сериалы",
      cartoon: "Мультфильмы",
    }[type] || type
  );
}

function findActiveCatalogFilter(config = sourceFilters[state.catalog.source] || {}) {
  const query = normalizeText(state.catalog.q);
  for (const group of config.filterGroups || []) {
    for (const filterConfig of group.filters || []) {
      const filter = normalizeFilterConfig(filterConfig);
      const matchesQuery = normalizeText(filter.query) === query;
      const matchesType = !filter.type || filter.type === state.catalog.type;
      if (matchesQuery && matchesType) return filter;
    }
  }
  return null;
}

function syncCatalogUrl(options = {}) {
  if (location.pathname !== "/") return;
  if (options.skipUrlSync) return;

  const params = new URLSearchParams(location.search);
  if (state.catalog.source && state.catalog.source !== "uafix") params.set("source", state.catalog.source);
  else params.delete("source");
  if (!state.catalog.q && state.catalog.type && state.catalog.type !== "all") params.set("type", state.catalog.type);
  else params.delete("type");
  if (state.catalog.q) params.set("q", state.catalog.q);
  else params.delete("q");
  if (state.catalog.page > 1) params.set("page", String(state.catalog.page));
  else params.delete("page");

  const query = params.toString();
  const nextUrl = `${location.pathname}${query ? `?${query}` : ""}${location.hash}`;
  const currentUrl = `${location.pathname}${location.search}${location.hash}`;
  if (nextUrl === currentUrl) return;
  history[options.urlMode === "push" ? "pushState" : "replaceState"]({}, "", nextUrl);
}

function applyCatalogStateFromUrl() {
  const nextState = readCatalogUrlState();
  state.catalog.source = nextState.source;
  state.catalog.q = nextState.q;
  state.catalog.type = nextState.type;
  state.catalog.page = nextState.page;
  localStorage.setItem("watchPartyCatalogSource", state.catalog.source);
  if (els.searchInput) els.searchInput.value = state.catalog.q;
}

function setCatalogControlsDisabled(disabled) {
  els.refreshCatalog.disabled = disabled;
  els.prevPage.disabled = disabled || state.catalog.page <= 1;
  els.nextPage.disabled = disabled || state.catalog.page >= state.catalog.pageCount;
  els.pageInput.disabled = disabled || state.catalog.pageCount <= 1;
}

function renderCatalogChrome(message = "") {
  const config = sourceFilters[state.catalog.source] || {};
  const pageCount = Math.max(1, state.catalog.pageCount || 1);
  renderSourceFilters();
  els.homeView.classList.toggle("is-catalog-loading", state.catalog.loading);
  els.catalogList.setAttribute("aria-busy", state.catalog.loading ? "true" : "false");
  els.pageInput.value = state.catalog.page;
  if (state.catalog.loading) {
    els.pageInput.removeAttribute("max");
    els.pageLabel.textContent = "/ ...";
  } else {
    els.pageInput.max = pageCount;
    els.pageLabel.textContent = `/ ${pageCount}`;
  }
  els.sourceTabs.forEach((tab) => {
    tab.disabled = false;
    tab.classList.toggle("is-active", tab.dataset.source === state.catalog.source);
  });
  renderTypeTabs(config);
  setCatalogControlsDisabled(state.catalog.loading);
  if (message) els.catalogMeta.textContent = message;
}

function renderCatalogLoading(message = "Загружаю каталог") {
  renderCatalogChrome(message);
  els.catalogList.textContent = "";
  const skeletonCount = state.catalog.pageSize > 12 ? 6 : Math.max(3, state.catalog.pageSize);
  for (let index = 0; index < skeletonCount; index += 1) {
    const skeleton = document.createElement("div");
    skeleton.className = "catalog-skeleton";
    skeleton.innerHTML = '<span class="skeleton-poster"></span><span class="skeleton-line"></span><span class="skeleton-line short"></span>';
    els.catalogList.append(skeleton);
  }
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextAnimationFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

async function waitForCatalogLoaderPaint() {
  await nextAnimationFrame();
  await nextAnimationFrame();
}

async function keepCatalogLoaderVisible(startedAt) {
  const remaining = CATALOG_LOADER_MIN_MS - (performance.now() - startedAt);
  if (remaining > 0) await wait(remaining);
}

function renderCatalogError(message) {
  state.catalog.loading = false;
  renderCatalogChrome("Ошибка загрузки");
  els.catalogList.textContent = "";
  const error = document.createElement("div");
  error.className = "catalog-empty catalog-error";
  const title = document.createElement("strong");
  title.textContent = "Каталог не загрузился";
  const description = document.createElement("span");
  description.textContent = message || "Попробуйте обновить источник.";
  error.append(title, description);
  els.catalogList.append(error);
  setCatalogControlsDisabled(false);
}

async function loadStatus() {
  const payload = await api("/api/status");
  const sourceCount = payload.sources?.length || 0;
  els.sourceStatus.textContent = `${formatRuCount(sourceCount, ["источник", "источника", "источников"])} · ${formatRuCount(payload.rooms, ["комната", "комнаты", "комнат"])}`;
}

async function loadRooms() {
  const payload = await api("/api/rooms");
  state.recentRooms = payload.rooms || [];
  renderRooms();
}

async function loadCatalog(options = {}) {
  const config = sourceFilters[state.catalog.source] || {};
  if (config.types?.length && !config.types.includes(state.catalog.type)) {
    state.catalog.type = "all";
  }
  const requestId = ++state.catalog.requestId;
  state.catalog.loading = true;
  state.catalog.loadingMessage = options.loadingMessage || "Загружаю каталог";
  renderCatalogLoading(state.catalog.loadingMessage);
  const loaderStartedAt = performance.now();
  await waitForCatalogLoaderPaint();
  if (requestId !== state.catalog.requestId) return;
  const params = new URLSearchParams({
    source: state.catalog.source,
    q: state.catalog.q,
    type: state.catalog.q ? "all" : state.catalog.type,
    page: state.catalog.page,
    pageSize: state.catalog.pageSize,
  });
  if (options.refresh) {
    params.set("refresh", "1");
    params.set("_", String(Date.now()));
  }
  try {
    const payload = await api(`/api/catalog?${params}`);
    if (requestId !== state.catalog.requestId) return;
    await keepCatalogLoaderVisible(loaderStartedAt);
    if (requestId !== state.catalog.requestId) return;
    state.catalog.items = payload.items;
    state.catalog.total = payload.total;
    state.catalog.page = payload.page;
    state.catalog.pageCount = payload.pageCount;
    state.catalog.sourceStats = payload.stats || null;
    state.catalog.loading = false;
    state.catalog.loadingMessage = "";
    syncCatalogUrl(options);
    const selectedStillVisible = state.catalog.selected && payload.items.some((item) => item.url === state.catalog.selected.url);
    if (!selectedStillVisible) {
      closeDetails({ render: false });
    }
    if (!payload.items.length) {
      renderEmptySelection("Ничего не найдено", "Попробуйте другое название, жанр или год.");
    }
    renderCatalog();
    hydrateVisibleCatalogDetails(requestId);
  } catch (error) {
    if (requestId === state.catalog.requestId) renderCatalogError(error.message);
    throw error;
  }
}

async function getCatalogDetail(url) {
  if (!url) return null;
  if (catalogDetailsCache.has(url)) return catalogDetailsCache.get(url);
  const payload = await api(`/api/catalog/detail?url=${encodeURIComponent(url)}`);
  catalogDetailsCache.set(url, payload.item);
  return payload.item;
}

function mergeCatalogDetail(url, detail) {
  if (!url || !detail) return false;
  let changed = false;
  state.catalog.items = state.catalog.items.map((item) => {
    if (item.url !== url) return item;
    const next = {
      ...item,
      ...detail,
      posterUrl: detail.posterUrl || item.posterUrl,
      description: detail.description || item.description,
      genres: detail.genres?.length ? detail.genres : item.genres,
      country: detail.country || item.country,
      year: detail.year || item.year,
    };
    changed = next.posterUrl !== item.posterUrl || next.description !== item.description || next.title !== item.title;
    return next;
  });
  if (state.catalog.selected?.url === url) {
    state.catalog.selected = {
      ...state.catalog.selected,
      ...detail,
      posterUrl: detail.posterUrl || state.catalog.selected.posterUrl,
    };
    renderSelection(state.catalog.selected, "Метаданные обновлены со страницы источника");
  }
  return changed;
}

async function hydrateVisibleCatalogDetails(requestId) {
  const candidates = state.catalog.items.filter((item) => item.url && !item.posterUrl && !catalogDetailsInFlight.has(item.url));
  if (!candidates.length) return;

  const queue = candidates.slice(0, state.catalog.pageSize);
  let cursor = 0;
  let hasChanges = false;
  const workers = Array.from({ length: Math.min(CATALOG_DETAIL_HYDRATE_CONCURRENCY, queue.length) }, async () => {
    while (cursor < queue.length && requestId === state.catalog.requestId) {
      const item = queue[cursor];
      cursor += 1;
      catalogDetailsInFlight.add(item.url);
      try {
        const detail = await getCatalogDetail(item.url);
        if (requestId === state.catalog.requestId) {
          const changed = mergeCatalogDetail(item.url, detail);
          hasChanges = changed || hasChanges;
          if (changed) renderCatalog();
        }
      } catch {
        catalogDetailsCache.set(item.url, null);
      } finally {
        catalogDetailsInFlight.delete(item.url);
      }
    }
  });

  await Promise.all(workers);
  if (hasChanges && requestId === state.catalog.requestId) renderCatalog();
}

function renderSourceFilters() {
  const config = sourceFilters[state.catalog.source] || {};
  els.homeView.classList.toggle("has-wide-catalog-cards", config.cardLayout === "wide");
  renderTypeTabs(config);
  if (els.sourceDescription) {
    els.sourceDescription.textContent = sourceDescriptionText(config);
  }
  if (!els.quickFilters) return;

  els.quickFilters.textContent = "";
  const activeFilter = findActiveCatalogFilter(config);
  const hasActiveState = Boolean(state.catalog.q || state.catalog.type !== "all");
  if (hasActiveState) {
    const summary = document.createElement("div");
    summary.className = "filter-summary";

    const label = document.createElement("span");
    label.textContent = "Активно";
    summary.append(label);

    const value = document.createElement("strong");
    const activeFilterRepeatsType = activeFilter?.type === state.catalog.type && !activeFilter.query;
    value.textContent = [
      activeFilter?.label || (state.catalog.q ? `Поиск: ${state.catalog.q}` : ""),
      state.catalog.type !== "all" && !activeFilterRepeatsType ? catalogTypeLabel(state.catalog.type) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    summary.append(value);

    const clear = document.createElement("button");
    clear.type = "button";
    clear.textContent = "Сбросить";
    clear.addEventListener("click", () => {
      state.catalog.q = "";
      state.catalog.type = "all";
      state.catalog.page = 1;
      els.searchInput.value = "";
      closeDetails({ render: false });
      loadCatalog({ urlMode: "push", loadingMessage: "Сбрасываю фильтр" }).catch((error) => {
        els.catalogMeta.textContent = error.message;
      });
    });
    summary.append(clear);
    els.quickFilters.append(summary);
  }

  const groups =
    config.filterGroups ||
    (config.filters?.length
      ? [
          {
            title: "Категории",
            filters: config.filters,
          },
        ]
      : []);
  const compactFilterSidebar = window.matchMedia("(max-width: 760px)").matches;

  for (const groupConfig of groups) {
    const filters = groupConfig.filters || [];
    const groupHasActive = filters.some((filterConfig) => {
      const filter = normalizeFilterConfig(filterConfig);
      const matchesQuery = normalizeText(state.catalog.q) === normalizeText(filter.query);
      const matchesType = !filter.type || state.catalog.type === filter.type;
      return matchesQuery && matchesType;
    });
    const group = document.createElement("details");
    group.className = ["filter-group", groupConfig.kind ? `filter-group-${groupConfig.kind}` : ""]
      .filter(Boolean)
      .join(" ");
    group.open =
      (hasActiveState && groupHasActive) || (!compactFilterSidebar && groupConfig.kind === "navigation");

    if (groupConfig.title) {
      const title = document.createElement("summary");
      title.className = "filter-title";
      const titleText = document.createElement("span");
      titleText.textContent = groupConfig.title;
      title.append(titleText);
      const count = document.createElement("em");
      count.textContent = `${filters.length}`;
      title.append(count);
      group.append(title);
    }

    const chips = document.createElement("div");
    chips.className = "filter-chip-list";

    for (const filter of filters) {
      const { label, query, note, type } = normalizeFilterConfig(filter);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "filter-chip";

      const labelNode = document.createElement("strong");
      labelNode.textContent = label;
      button.append(labelNode);

      if (note) {
        const noteNode = document.createElement("span");
        noteNode.textContent = filterNoteText({ query, note, type });
        button.append(noteNode);
      }

      const matchesQuery = normalizeText(state.catalog.q) === normalizeText(query);
      const matchesType = !type || state.catalog.type === type;
      button.classList.toggle("is-active", matchesQuery && matchesType);
      button.addEventListener("click", () => {
        state.catalog.q = query;
        if (type) state.catalog.type = type;
        state.catalog.page = 1;
        els.searchInput.value = query;
        closeDetails({ render: false });
        loadCatalog({ urlMode: "push", loadingMessage: `Загружаю ${label}` }).catch((error) => {
          els.catalogMeta.textContent = error.message;
        });
      });
      chips.append(button);
    }

    group.append(chips);
    els.quickFilters.append(group);
  }
}

function sourceDescriptionText(config) {
  const stats = state.catalog.sourceStats;
  const total = stats?.counts?.all || stats?.catalogItems || 0;
  if (!total) return config.description || "Источник каталога";
  return `${formatRuCount(total, ["позиция", "позиции", "позиций"])} · ${playbackKindLabel(stats.playbackKind)} · ${stats.sourceName || config.name || state.catalog.source}`;
}

function filterNoteText(filter) {
  const stats = state.catalog.sourceStats;
  const counts = stats?.counts || {};
  const isSourceSection = !filter.query && filter.type;
  if (isSourceSection) {
    const count = counts[filter.type === "all" ? "all" : filter.type];
    return count ? count.toLocaleString("ru-RU") : filter.note;
  }
  return filter.note;
}

function normalizeFilterConfig(filter) {
  if (Array.isArray(filter)) {
    return {
      label: filter[0] || "",
      query: filter[1] || "",
      note: filter[2] || "",
      type: filter[3] || "",
    };
  }

  return {
    label: filter.label || "",
    query: filter.query || "",
    note: filter.note || "",
    type: filter.type || "",
  };
}

function renderTypeTabs(config = {}) {
  const allowedTypes = new Set(config.types?.length ? config.types : ["all", "film", "series", "cartoon"]);
  if (!allowedTypes.has(state.catalog.type)) state.catalog.type = "all";

  for (const tab of els.tabs) {
    const isAllowed = allowedTypes.has(tab.dataset.type);
    tab.hidden = !isAllowed;
    tab.disabled = !isAllowed;
    tab.classList.toggle("is-active", isAllowed && tab.dataset.type === state.catalog.type);
  }
}

function renderCatalog() {
  const sourceName = state.catalog.items[0]?.sourceName || state.catalog.source;
  renderCatalogChrome(`${sourceName} · ${state.catalog.total.toLocaleString("ru-RU")} позиций`);

  els.catalogList.textContent = "";
  if (!state.catalog.items.length) {
    const empty = document.createElement("div");
    empty.className = "catalog-empty";
    const title = document.createElement("strong");
    title.textContent = "Ничего не найдено";
    const description = document.createElement("span");
    description.textContent = "Попробуйте другое название, жанр или год.";
    empty.append(title, description);
    els.catalogList.append(empty);
    return;
  }

  for (const item of state.catalog.items) {
    const button = document.createElement("button");
    const isPlaybackUnavailable = item.playbackStatus === "failed";
    button.className = [
      "catalog-item",
      state.catalog.selected?.url === item.url ? "is-active" : "",
      isPlaybackUnavailable ? "is-playback-unavailable" : "",
    ]
      .filter(Boolean)
      .join(" ");
    button.type = "button";
    button.addEventListener("click", () => selectItem(item));

    const poster = document.createElement("div");
    setPoster(poster, item, "poster-small");

    const copy = document.createElement("div");
    copy.className = "catalog-copy";
    const badge = document.createElement("span");
    badge.className = "source-badge";
    badge.textContent = `${item.sourceName || "Источник"} · ${playbackKindLabel(item.playbackKind)}`;
    if (isPlaybackUnavailable) {
      const status = document.createElement("span");
      status.className = "playback-badge playback-badge-unavailable";
      status.textContent = "Недоступно";
      badge.append(" · ", status);
    }
    const title = document.createElement("strong");
    title.textContent = item.title;
    const meta = document.createElement("span");
    meta.textContent = [item.typeLabel, compactMeta(item)].filter(Boolean).join(" · ");
    copy.append(badge, title, meta);

    button.append(poster, copy);
    els.catalogList.append(button);
  }
}

function goToCatalogPage(pageValue, options = {}) {
  const parsedPage = Number.parseInt(pageValue, 10);
  const pageCount = Math.max(1, state.catalog.pageCount || 1);
  if (!Number.isFinite(parsedPage)) {
    els.pageInput.value = state.catalog.page;
    return;
  }

  const nextPage = Math.min(Math.max(parsedPage, 1), pageCount);
  els.pageInput.value = nextPage;
  if (nextPage === state.catalog.page) {
    syncCatalogUrl({ urlMode: options.urlMode || "replace" });
    return;
  }

  state.catalog.page = nextPage;
  loadCatalog({
    urlMode: options.urlMode || "push",
    loadingMessage: options.loadingMessage || `Загружаю страницу ${nextPage}`,
  }).catch((error) => {
    els.catalogMeta.textContent = error.message;
  });
}

function showDetailsPane() {
  document.body.classList.add("is-detail-modal-open");
  els.catalogHero.classList.remove("is-hidden");
  els.emptySelection.classList.add("is-hidden");
  els.selectionCard.classList.remove("is-hidden");
}

function scrollDetailsIntoView() {
  requestAnimationFrame(() => {
    els.closeDetails.focus({ preventScroll: true });
  });
}

function closeDetails(options = {}) {
  state.catalog.selected = null;
  state.catalog.playback = null;
  state.catalog.playbackUrl = "";
  els.selectionCard.classList.add("is-hidden");
  els.emptySelection.classList.remove("is-hidden");
  els.catalogHero.classList.add("is-hidden");
  document.body.classList.remove("is-detail-modal-open");
  els.homeView.classList.remove("is-detail-open");
  if (options.render !== false) renderCatalog();
}

function renderRooms() {
  els.recentRooms.textContent = "";
  if (!state.recentRooms.length) {
    const empty = document.createElement("div");
    empty.className = "recent-room-empty";
    empty.innerHTML = "<strong>Комнат пока нет</strong><span>Создайте совместный просмотр из карточки фильма.</span>";
    els.recentRooms.append(empty);
    return;
  }

  for (const room of state.recentRooms) {
    const card = document.createElement("article");
    card.className = "recent-room";

    const poster = document.createElement("div");
    setPoster(poster, room.content, "recent-room-poster");

    const main = document.createElement("button");
    main.className = "recent-room-main";
    main.type = "button";
    main.addEventListener("click", () => {
      history.pushState({}, "", `/room/${room.id}`);
      openRoomFromUrl().catch(() => showHome());
    });

    const title = document.createElement("strong");
    title.textContent = room.content?.title || `Комната ${room.id}`;

    const meta = document.createElement("span");
    meta.textContent = [publicSourceLabel(room.sourceLabel, ""), room.currentEpisodeTitle, room.content?.typeLabel]
      .filter(Boolean)
      .join(" · ");

    const status = document.createElement("span");
    status.className = "room-status";
    status.textContent = room.playback?.paused ? "Пауза" : "В эфире";

    const footer = document.createElement("span");
    footer.className = "recent-room-footer";
    footer.textContent = [`#${room.id}`, `${room.viewerCount || 0} в комнате`].join(" · ");

    main.append(title, meta, footer);

    const copyButton = document.createElement("button");
    copyButton.className = "secondary-button compact-button recent-room-copy";
    copyButton.type = "button";
    copyButton.textContent = "Ссылка";
    copyButton.addEventListener("click", () => {
      copyLink(`${location.origin}/room/${room.id}`, copyButton, "Ссылка на комнату");
    });

    card.append(poster, main, status, copyButton);
    els.recentRooms.append(card);
  }
}

async function selectItem(item) {
  if (state.catalog.selected?.url !== item.url) {
    els.videoSource.value = "";
    els.sourceLabel.value = "";
    state.catalog.playback = null;
    state.catalog.playbackUrl = "";
    state.catalog.playbackLoadingUrl = "";
    state.catalog.playbackErrorUrl = "";
    state.catalog.playbackErrorMessage = "";
  }
  state.catalog.selected = item;
  els.catalogHero.scrollTop = 0;
  renderSelection(item, item.sourceId === "uafix" ? "Метаданные из локального индекса" : "Метаданные из каталога источника");
  renderCatalog();
  scrollDetailsIntoView();
  loadSelectedPlayback({ force: true }).catch((error) => {
    const message = showPlaybackLoadError(item.url, error);
    if (message) showToast("Просмотр недоступен", message, "error");
  });

  try {
    els.detailStatus.textContent = "Загружаю карточку источника";
    const detail = await getCatalogDetail(item.url);
    if (!detail) throw new Error("Карточка источника не отдала метаданные");
    if (state.catalog.selected?.url === item.url) {
      mergeCatalogDetail(item.url, detail);
      state.catalog.selected = { ...item, ...detail };
      renderSelection(state.catalog.selected, "Метаданные обновлены со страницы источника");
      renderCatalog();
    }
  } catch (error) {
    if (state.catalog.selected?.url === item.url) {
      els.detailStatus.textContent = `Карточка источника недоступна: ${error.message}`;
    }
  }
}

function renderSelection(item, status) {
  showDetailsPane();
  setPoster(els.selectionPoster, item, "poster-large");
  els.selectionType.textContent = [item.sourceName, item.typeLabel, playbackKindLabel(item.playbackKind)].filter(Boolean).join(" · ");
  els.selectionTitle.textContent = item.title;
  els.selectionMeta.textContent = compactMeta(item) || item.originalTitle || "Метаданные уточняются";
  els.selectionDescription.textContent = item.description || "Описание появится после загрузки карточки источника.";
  els.sourceLink.href = item.url;
  els.detailStatus.textContent =
    item.playbackKind === "metadata" ? `${status} · нужен media API для просмотра` : status;
  const disabled = item.playbackKind === "metadata";
  els.watchNow.disabled = disabled;
  els.createRoom.disabled = disabled;
  els.watchNow.textContent = disabled ? "Нужен media API" : "Смотреть";
  els.createRoom.textContent = disabled ? "Нужен media API" : "Смотреть вместе";
  renderWatchConfig();
  updatePrelaunchActionState();
}

function renderEmptySelection(title, description) {
  state.catalog.selected = null;
  state.catalog.playback = null;
  state.catalog.playbackUrl = "";
  state.catalog.playbackLoadingUrl = "";
  state.catalog.playbackErrorUrl = "";
  state.catalog.playbackErrorMessage = "";
  els.selectionCard.classList.add("is-hidden");
  els.emptySelection.classList.remove("is-hidden");
  els.catalogHero.classList.add("is-hidden");
  document.body.classList.remove("is-detail-modal-open");
  els.homeView.classList.remove("is-detail-open");
  const titleNode = els.emptySelection.querySelector("h2");
  const descriptionNode = els.emptySelection.querySelector("p:last-child");
  if (titleNode) titleNode.textContent = title;
  if (descriptionNode) descriptionNode.textContent = description;
}

async function loadSelectedPlayback(options = {}) {
  const selected = state.catalog.selected;
  if (!selected || selected.playbackKind === "metadata") return null;
  if (!options.force && state.catalog.playbackUrl === selected.url && state.catalog.playback) return state.catalog.playback;

  state.catalog.playbackLoadingUrl = selected.url;
  state.catalog.playbackErrorUrl = "";
  state.catalog.playbackErrorMessage = "";
  els.loadPlaybackOptions.disabled = true;
  els.loadPlaybackOptions.hidden = true;
  els.loadPlaybackOptions.textContent = "Загружаю";
  els.playbackStatus.textContent = "Получаю варианты";
  showWatchConfigSummary("Подключаю источник и собираю доступные варианты просмотра.");
  updatePrelaunchActionState();
  try {
    const payload = await api(`/api/catalog/stream?url=${encodeURIComponent(selected.url)}`);
    if (state.catalog.selected?.url !== selected.url) return null;
    state.catalog.playback = payload.stream;
    state.catalog.playbackUrl = selected.url;
    state.catalog.playbackLoadingUrl = "";
    state.catalog.playbackErrorUrl = "";
    state.catalog.playbackErrorMessage = "";
    renderWatchConfig();
    return payload.stream;
  } catch (error) {
    const message = showPlaybackLoadError(selected.url, error);
    throw new Error(message || playbackErrorText(error));
  } finally {
    if (state.catalog.playbackLoadingUrl === selected.url) state.catalog.playbackLoadingUrl = "";
    els.loadPlaybackOptions.disabled = false;
    updatePrelaunchActionState();
  }
}

async function createRoom(options = {}) {
  const selected = state.catalog.selected;
  if (!selected) return;

  const mode = options.mode || "party";
  const activeButton = mode === "solo" ? els.watchNow : els.createRoom;
  els.createRoom.disabled = true;
  els.watchNow.disabled = true;
  const previousCreateLabel = els.createRoom.textContent;
  const previousWatchLabel = els.watchNow.textContent;
  activeButton.textContent = mode === "solo" ? "Открываю" : "Создаю";
  els.detailStatus.textContent = "Получаю реальный поток с источника";
  try {
    showToast(mode === "solo" ? "Открываю просмотр" : "Создаю общий просмотр", "Получаю поток с источника", "loading");
    const manualVideoSrc = els.videoSource.value.trim();
    let playback = state.catalog.playbackUrl === selected.url ? state.catalog.playback : null;
    if (!manualVideoSrc) {
      playback = await loadSelectedPlayback();
      if (!playback) throw new Error("Источник еще не готов к просмотру. Попробуйте повторить загрузку вариантов.");
    }
    const selectedEpisode = selectedPrelaunchEpisode();
    const resolvedVideoSrc = manualVideoSrc || selectedEpisode?.videoSrc || playback?.proxiedUrl || "";
    const resolvedSourceLabel =
      els.sourceLabel.value.trim() ||
      selectedEpisode?.sourceLabel ||
      playback?.sourceLabel ||
      playbackKindLabel(selected.playbackKind);
    const payload = await api("/api/rooms", {
      method: "POST",
      body: {
        clientId: state.clientId,
        viewerName: state.viewerName,
        contentUrl: selected.url,
        title: selected.title,
        videoSrc: resolvedVideoSrc,
        sourceLabel: resolvedSourceLabel,
        episodeId: selectedEpisode?.id || "",
        mode,
        discoverable: mode === "party" && !manualVideoSrc,
      },
    });
    state.hostToken = payload.hostToken;
    state.joinToken = payload.joinToken || "";
    state.participantToken = payload.participantToken || "";
    saveHostToken(payload.room.id, payload.hostToken);
    saveJoinToken(payload.room.id, state.joinToken);
    saveParticipantToken(payload.room.id, state.participantToken);
    history.pushState({}, "", `/room/${payload.room.id}`);
    showRoom(payload.room);
    recordWatchHistory(payload.room, mode === "solo" ? "solo" : "party");
    connectRoomEvents(payload.room.id);
    loadRooms().catch(() => {});
    showToast(mode === "solo" ? "Просмотр готов" : "Комната готова", "Ссылку можно отправить друзьям в любой момент", "ok");
  } finally {
    els.createRoom.textContent = previousCreateLabel;
    els.watchNow.textContent = previousWatchLabel;
    updatePrelaunchActionState();
  }
}

async function openRoomFromUrl() {
  const match = location.pathname.match(/^\/room\/([^/]+)/);
  if (!match) {
    showHome();
    applyCatalogStateFromUrl();
    await loadCatalog({ skipUrlSync: true, loadingMessage: "Загружаю каталог" });
    return;
  }

  const roomId = match[1].toUpperCase();
  const hashParams = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : "");
  const urlJoinToken = hashParams.get("join") || "";
  const openingGuestLink = Boolean(urlJoinToken || hashParams.has("guest"));
  state.hostToken = openingGuestLink ? "" : getStoredHostToken(roomId);
  state.joinToken = urlJoinToken || getStoredJoinToken(roomId);
  state.participantToken = openingGuestLink ? "" : getStoredParticipantToken(roomId);
  if (urlJoinToken) saveJoinToken(roomId, urlJoinToken);
  if (state.guestSessionKey) saveRoomGuestSessionKey(roomId, state.guestSessionKey);
  const roomClientId = state.clientId;

  const payload = await api(`/api/rooms/${roomId}/join`, {
    method: "POST",
    body: {
      clientId: roomClientId,
      viewerName: state.viewerName,
      hostToken: state.hostToken,
      joinToken: state.joinToken,
      participantToken: state.participantToken,
    },
  });
  state.participantToken = payload.participantToken || state.participantToken;
  state.joinToken = payload.joinToken || state.joinToken;
  saveParticipantToken(roomId, state.participantToken);
  saveJoinToken(roomId, state.joinToken);
  if (state.guestSessionKey) saveRoomGuestSessionKey(roomId, state.guestSessionKey);
  history.replaceState({}, "", `/room/${roomId}`);
  showRoom(payload.room);
  connectRoomEvents(roomId);
}

function showHome() {
  saveRoomProgress(true);
  hideResumePrompt();
  disconnectEvents();
  stopDriftCorrection();
  els.roomView.classList.add("is-hidden");
  els.homeView.classList.remove("is-hidden");
  loadRooms().catch(() => {});
}

function showRoom(room) {
  closeDetails({ render: false });
  if (state.room?.id !== room.id) {
    saveRoomProgress(true);
    state.resumePromptRoomId = "";
  }
  acceptRoomState(room);
  els.homeView.classList.add("is-hidden");
  els.roomView.classList.remove("is-hidden");
  window.scrollTo(0, 0);
  els.backToCatalog?.focus({ preventScroll: true });
  renderRoom();
  requestAnimationFrame(() => window.scrollTo(0, 0));
  recordWatchHistory(room, room.mode === "solo" ? "solo" : "party");
  applyVideoState();
  maybeShowResumePrompt(room);
  startDriftCorrection();
}

async function connectRoomEvents(roomId) {
  disconnectEvents();
  setConnectionState("connecting");
  try {
    await api(`/api/rooms/${roomId}/events/session`, {
      method: "POST",
      body: {
        clientId: roomClientId(),
        name: state.viewerName,
        participantToken: state.participantToken,
      },
    });
  } catch (error) {
    setConnectionState("offline");
    showToast("События комнаты недоступны", error.message, "error");
    return;
  }

  const params = new URLSearchParams({
    clientId: roomClientId(),
    name: state.viewerName,
  });
  const events = new EventSource(`/api/rooms/${roomId}/events?${params}`);
  state.events = events;

  events.addEventListener("open", () => {
    setConnectionState("online");
  });

  events.addEventListener("state", (event) => {
    const payload = JSON.parse(event.data);
    if (!acceptRoomState(payload.room)) return;
    renderRoom();
    applyVideoState();
  });

  events.addEventListener("chat", (event) => {
    const payload = JSON.parse(event.data);
    if (!state.room) return;
    if (!state.room.messages.some((message) => message.id === payload.message.id)) {
      state.room.messages = [...state.room.messages, payload.message].slice(-60);
      renderChat();
    }
  });

  events.addEventListener("error", () => {
    setConnectionState("reconnecting");
  });
}

async function refreshRoomState(options = {}) {
  const room = state.room;
  if (!room) return null;
  const params = new URLSearchParams({
    clientId: roomClientId(),
  });
  const payload = await api(`/api/rooms/${room.id}?${params}`, {
    headers: roomAuthHeaders(),
  });
  if (acceptRoomState(payload.room)) {
    renderRoom();
    applyVideoState({ forceSeek: Boolean(options.forceSeek) });
  }
  return state.room;
}

function disconnectEvents() {
  if (state.events) state.events.close();
  state.events = null;
}

function roomJoinUrl(room = state.room) {
  if (!room) return location.origin;
  const base = `${location.origin}/room/${room.id}`;
  return state.joinToken ? `${base}#join=${encodeURIComponent(state.joinToken)}` : base;
}

function renderRoom() {
  const room = state.room;
  if (!room) return;

  const soloMode = room.mode === "solo";
  els.roomView.classList.toggle("is-solo", soloMode);
  els.roomView.classList.toggle("is-party", !soloMode);
  els.sidePane.hidden = soloMode;
  els.roomShare.classList.toggle("is-hidden", soloMode);
  els.roomType.textContent = soloMode
    ? [room.content.typeLabel, room.content.year, "самостоятельно"].filter(Boolean).join(" · ")
    : [room.content.typeLabel, room.content.year, "комната"].filter(Boolean).join(" · ");
  els.roomTitle.textContent = displayContentTitle(room.content.title);
  els.roomBadge.textContent = soloMode ? "Личный просмотр" : `Комната ${room.id}`;
  els.roomSourceLabel.textContent = publicSourceLabel(room.sourceLabel);
  els.roomShareUrl.textContent = roomJoinUrl(room);
  renderEpisodeControls(room);
  const canManageSource = Boolean(room.canManageSource || room.you?.isHost);
  els.hostStatus.textContent = soloMode
    ? "Личный просмотр"
    : room.canControl
      ? canManageSource
        ? "Общее управление · ведущий"
        : "Общее управление"
      : "Только просмотр";
  const embedMode = isEmbedSource(room.videoSrc);
  els.roomVideo.controls = false;
  els.playerChrome?.classList.toggle("is-hidden", embedMode);
  if (embedMode) setPlayerChromeVisible(true);
  if (embedMode) hideResumePrompt();
  const localPlaybackWaiting = !room.playback.paused && !embedMode && els.roomVideo.paused;
  els.togglePlayback.textContent = room.playback.paused ? "Старт" : localPlaybackWaiting && !room.canControl ? "Ждет" : "Пауза";
  els.backTen.disabled = !room.canControl || embedMode;
  els.togglePlayback.disabled = !room.canControl || embedMode;
  els.forwardTen.disabled = !room.canControl || embedMode;
  els.playerBackTen.disabled = !room.canControl || embedMode;
  els.playerToggle.disabled = !room.canControl || embedMode;
  els.playerForwardTen.disabled = !room.canControl || embedMode;
  els.playerSeek.disabled = !room.canControl || embedMode;
  els.copyHostLink.disabled = true;
  els.copyHostLink.hidden = true;
  if (els.openGuestRoom) els.openGuestRoom.hidden = true;
  els.syncPlayback.disabled = !room || embedMode;
  els.updateSource.disabled = !canManageSource;
  els.roomVideoSource.disabled = !canManageSource;
  els.roomSourceName.disabled = !canManageSource;
  els.roomSourceBox.style.opacity = canManageSource ? "1" : "0.62";
  const sourceSettings = els.roomSourceBox.closest("details");
  if (sourceSettings) {
    sourceSettings.hidden = !canManageSource;
    if (!canManageSource) sourceSettings.open = false;
  }

  if (document.activeElement !== els.roomVideoSource) {
    els.roomVideoSource.value = embedMode && room.content?.url ? room.content.url : room.videoSrc;
  }
  if (document.activeElement !== els.roomSourceName) els.roomSourceName.value = room.sourceLabel || "";

  if (!soloMode) {
    renderViewers();
    renderChat();
  }
  updateClock();
}

function renderEpisodeControls(room) {
  const episodes = room.episodes || [];
  const current = episodes.find((episode) => episode.id === room.currentEpisodeId) || episodes[0] || null;
  const label = episodeLabel(current);
  els.roomEpisodeLabel.textContent = label ? `Серия: ${label}` : "";
  els.episodePanel.classList.remove("is-hidden");
  els.episodePanel.classList.toggle("is-static", !episodes.length);
  if (!episodes.length) {
    els.episodePanelTitle.textContent = publicSourceLabel(room.sourceLabel, "Фильм готов");
    renderSelectOptions(els.voiceSelect, ["Оригинальный источник"], "Оригинальный источник");
    renderSelectOptions(els.seasonSelect, ["Фильм"], "Фильм");
    renderSelectOptions(els.episodeSelect, ["Полный метр"], "Полный метр");
    renderSelectOptions(els.qualitySelect, [publicSourceLabel(room.sourceLabel, "Источник")], publicSourceLabel(room.sourceLabel, "Источник"));
    els.voiceSelect.disabled = true;
    els.seasonSelect.disabled = true;
    els.episodeSelect.disabled = true;
    els.qualitySelect.disabled = true;
    els.updateEpisode.hidden = false;
    els.updateEpisode.disabled = true;
    els.updateEpisode.textContent = "Включено";
    return;
  }

  const decorated = episodes.map((episode) => ({
    episode,
    ...episodeParts(episode),
    quality: episodeQualityLabel(episode, publicSourceLabel(room.sourceLabel, "Источник")),
  }));
  const currentParts = current ? episodeParts(current) : decorated[0];
  const currentEpisodeChanged = state.episodePicker.episodeId !== (current?.id || "");
  const roomChanged = state.episodePicker.roomId !== room.id;
  const voices = uniqueValues(decorated.map((item) => item.voice));

  if (roomChanged || currentEpisodeChanged || !voices.includes(state.episodePicker.voice)) {
    state.episodePicker.roomId = room.id;
    state.episodePicker.episodeId = current?.id || "";
    state.episodePicker.voice = currentParts.voice;
    state.episodePicker.season = currentParts.season;
    state.episodePicker.quality = "Авто";
  }

  const selectedVoice = voices.includes(state.episodePicker.voice) ? state.episodePicker.voice : voices[0];
  const voiceEpisodes = decorated.filter((item) => item.voice === selectedVoice);
  const seasons = uniqueValues(voiceEpisodes.map((item) => item.season));
  if (!seasons.includes(state.episodePicker.season)) {
    state.episodePicker.season = seasons.includes(currentParts.season) ? currentParts.season : seasons[0];
  }

  const selectedSeason = state.episodePicker.season;
  const seasonEpisodes = voiceEpisodes.filter((item) => item.season === selectedSeason);
  const qualities = uniqueValues(seasonEpisodes.map((item) => item.quality));
  const qualityOptions = ["Авто", ...qualities];
  if (!qualityOptions.includes(state.episodePicker.quality)) {
    state.episodePicker.quality = "Авто";
  }

  const selectedQuality = state.episodePicker.quality;
  const visibleEpisodes =
    selectedQuality === "Авто" ? seasonEpisodes : seasonEpisodes.filter((item) => item.quality === selectedQuality);
  const selectedEpisode =
    visibleEpisodes.find((item) => item.episode.id === room.currentEpisodeId)?.episode || visibleEpisodes[0]?.episode || null;

  els.episodePanelTitle.textContent = label || "Серия выбрана";
  els.voiceSelect.disabled = !room.canControl || voices.length < 2;
  els.seasonSelect.disabled = !room.canControl || seasons.length < 2;
  els.episodeSelect.disabled = !room.canControl;
  els.qualitySelect.disabled = !room.canControl || qualities.length < 2;
  els.updateEpisode.hidden = !room.canControl;

  renderSelectOptions(els.voiceSelect, voices, selectedVoice);
  renderSelectOptions(els.seasonSelect, seasons, selectedSeason);
  renderSelectOptions(els.qualitySelect, qualityOptions, selectedQuality);
  els.episodeSelect.textContent = "";
  for (const { episode } of visibleEpisodes) {
    const option = document.createElement("option");
    option.value = episode.id;
    option.textContent = episode.title || episodeLabel(episode);
    option.selected = episode.id === selectedEpisode?.id;
    els.episodeSelect.append(option);
  }
  updateEpisodeButtonState();
}

function renderViewers() {
  const room = state.room;
  els.viewerCount.textContent = String(room.viewerCount);
  els.viewerList.textContent = "";
  for (const viewer of room.viewers) {
    const item = document.createElement("div");
    item.className = "viewer";
    const avatar = document.createElement("span");
    avatar.className = "viewer-avatar";
    avatar.textContent = posterInitial(viewer.name);
    const copy = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = viewer.name;
    const role = document.createElement("span");
    const syncState = viewer.playbackBlocked ? "не синхронизирован" : viewer.playbackReady ? "готов" : "";
    role.textContent = [viewer.isHost ? "Ведущий" : "Гость", syncState].filter(Boolean).join(" · ");
    copy.append(name, role);
    item.append(avatar, copy);
    els.viewerList.append(item);
  }
}

function renderChat() {
  const messages = state.room?.messages || [];
  const wasNearBottom =
    els.chatMessages.scrollHeight - els.chatMessages.scrollTop - els.chatMessages.clientHeight < 80;
  els.chatMessages.textContent = "";

  for (const message of messages) {
    const item = document.createElement("div");
    item.className = `chat-message ${message.system ? "is-system" : ""}`;
    const name = document.createElement("strong");
    name.textContent = message.name;
    const body = document.createElement("p");
    body.textContent = message.text;
    item.append(name, body);
    els.chatMessages.append(item);
  }

  if (wasNearBottom) els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

function isHlsSource(src) {
  return /\.m3u8(?:$|[?&])/i.test(src) || src.includes(".m3u8") || src.includes("%2Em3u8");
}

function isEmbedSource(src) {
  try {
    const parsed = new URL(src, location.origin);
    if (isYummyWrapperSource(src)) return true;
    if (parsed.hostname === "ashdi.vip") {
      return parsed.pathname.startsWith("/vod/") || parsed.pathname.startsWith("/serial/") || /^\/video\d+\//.test(parsed.pathname);
    }
    return parsed.hostname === "uaserials.com" && /^\/\d+-.+\.html$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isYummyWrapperSource(src) {
  try {
    const parsed = new URL(src, location.origin);
    return (
      parsed.origin === YUMMY_ORIGIN &&
      parsed.pathname === "/engine/ajax/controller.php" &&
      parsed.searchParams.get("mod") === "xfp"
    );
  } catch {
    return false;
  }
}

function embedParamsFromSource(src) {
  try {
    const parsed = new URL(src, location.origin);
    const params = parsed.hash.match(/params=([^&]+)/)?.[1] || "";
    return params ? decodeURIComponent(params) : "";
  } catch {
    return "";
  }
}

function clearEmbedWatchdog() {
  if (!state.embedWatchdog) return;
  clearTimeout(state.embedWatchdog);
  state.embedWatchdog = null;
}

function startYummyEmbedWatchdog(src) {
  clearEmbedWatchdog();
  state.embedWatchdog = setTimeout(() => {
    if (state.sourceApplied !== src || !isYummyWrapperSource(src)) return;
    setStreamStatus(
      "Embed заблокирован источником",
      "error",
      "YummyAnime возвращает пустой iframe для внешнего домена. Для рабочего просмотра нужен whitelist домена или партнерский media API.",
    );
    showToast("YummyAnime не загрузился", "Источник не разрешил embed для этой комнаты.", "error");
  }, YUMMY_EMBED_TIMEOUT_MS);
}

function setVideoSource(src) {
  if (state.sourceApplied === src) return;
  state.sourceApplied = src;
  setStreamStatus("Готовлю поток", "loading");
  clearEmbedWatchdog();
  hideResumePrompt();

  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }
  els.roomVideo.pause();
  els.roomVideo.removeAttribute("src");
  els.roomVideo.load();
  els.roomVideo.classList.remove("is-hidden");
  els.roomVideo.preload = "auto";
  els.roomEmbed.classList.add("is-hidden");
  els.roomEmbed.removeAttribute("src");

  if (isEmbedSource(src)) {
    els.roomVideo.classList.add("is-hidden");
    els.roomEmbed.classList.remove("is-hidden");
    els.roomEmbed.name = `watch-party-embed-${state.room?.id || "room"}`;
    els.roomEmbed.src = src;
    if (isYummyWrapperSource(src)) {
      setStreamStatus("Жду Yummy embed", "loading", "Плеер должен подтвердить загрузку оболочки.");
      startYummyEmbedWatchdog(src);
      return;
    }
    setStreamStatus("Embed подключен", "ok");
    return;
  }

  if (isHlsSource(src) && window.Hls?.isSupported()) {
    state.hls = new window.Hls(HLS_VOD_BUFFER_CONFIG);
    state.hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      setStreamStatus("Поток готов", "ok");
    });
    state.hls.on(window.Hls.Events.ERROR, (_event, data) => {
      const hlsErrorTypes = window.Hls.ErrorTypes || {};
      const canRecoverMedia = data?.fatal && data.type === hlsErrorTypes.MEDIA_ERROR;
      setStreamStatus(data?.fatal && !canRecoverMedia ? "Поток недоступен" : "Восстанавливаю поток", canRecoverMedia || !data?.fatal ? "loading" : "error");
      if (data?.fatal) {
        if (canRecoverMedia) {
          state.hls.recoverMediaError();
          return;
        }
        showToast("Поток недоступен", "Источник не отдал воспроизведение", "error");
        return;
      }
      state.hls.startLoad();
    });
    state.hls.attachMedia(els.roomVideo);
    state.hls.loadSource(src);
    return;
  }

  if (isHlsSource(src) && els.roomVideo.canPlayType("application/vnd.apple.mpegurl")) {
    els.roomVideo.src = src;
    setStreamStatus("Поток готов", "ok");
    return;
  }

  if (isHlsSource(src)) {
    setStreamStatus("Браузер не поддерживает этот поток", "error");
    showToast("Поток не поддерживается", "Откройте комнату в другом браузере или смените источник", "error");
  }
  els.roomVideo.src = src;
}

function applyVideoState(options = {}) {
  const room = state.room;
  if (!room) return;

  setVideoSource(room.videoSrc);
  if (isEmbedSource(room.videoSrc)) {
    els.playerClock.textContent = "Embed";
    return;
  }

  const playback = room.playback;
  const target = playbackTarget(room);
  const drift = Math.abs((els.roomVideo.currentTime || 0) - target);
  const driftThreshold = options.forceSeek ? PLAYER_FORCE_SYNC_THRESHOLD : PLAYER_SYNC_DRIFT_THRESHOLD;

  state.applyingRemote = true;
  suppressControlEvents();
  try {
    if (Number.isFinite(target) && drift > driftThreshold) {
      els.roomVideo.currentTime = target;
    }

    if (els.roomVideo.playbackRate !== playback.rate) {
      els.roomVideo.playbackRate = playback.rate;
    }

    if (playback.paused && !els.roomVideo.paused) {
      els.roomVideo.pause();
    }

    if (!playback.paused && els.roomVideo.paused) {
      const playPromise = els.roomVideo.play();
      if (playPromise?.then) {
        playPromise
          .then(() => {
            updatePlaybackReadiness({ ready: true }).catch(() => {});
          })
          .catch(() => {
            showPlaybackResumeRequired("Браузер заблокировал удаленный запуск видео");
          });
      }
    }
  } finally {
    setTimeout(() => {
      state.applyingRemote = false;
    }, 180);
  }
}

function correctPlaybackDrift() {
  const room = state.room;
  if (!room || room.playback?.paused || isEmbedSource(room.videoSrc) || state.applyingRemote) return;
  if (els.roomView.classList.contains("is-hidden") || els.roomVideo.readyState < 2) return;
  if (document.activeElement === els.playerSeek) return;
  const now = Date.now();
  if (now - state.lastDriftCorrectionAt < 2500) return;
  const target = playbackTarget(room);
  const drift = Math.abs((els.roomVideo.currentTime || 0) - target);
  if (!Number.isFinite(target) || drift <= PLAYER_SYNC_DRIFT_THRESHOLD) return;
  state.lastDriftCorrectionAt = now;
  state.applyingRemote = true;
  suppressControlEvents();
  els.roomVideo.currentTime = target;
  setTimeout(() => {
    state.applyingRemote = false;
  }, 180);
}

function startDriftCorrection() {
  if (state.driftCorrectionTimer) return;
  state.driftCorrectionTimer = setInterval(correctPlaybackDrift, 1500);
}

function stopDriftCorrection() {
  if (state.driftCorrectionTimer) clearInterval(state.driftCorrectionTimer);
  state.driftCorrectionTimer = null;
  state.lastDriftCorrectionAt = 0;
}

async function syncHostPlaybackSnapshot(options = {}) {
  const config = typeof options === "boolean" ? { force: options } : options;
  const force = Boolean(config.force);
  const stalled = Boolean(config.stalled);
  const room = state.room;
  if (!room?.canControl || room.mode === "solo" || (!stalled && room.playback?.paused) || isEmbedSource(room.videoSrc)) return;
  if (els.roomView.classList.contains("is-hidden") || els.roomVideo.paused || (!stalled && els.roomVideo.readyState < 2)) return;
  if (state.hostPlaybackSyncInFlight && !stalled) return;
  const now = Date.now();
  if (!force && now - state.lastHostPlaybackSyncAt < HOST_PLAYBACK_SYNC_INTERVAL_MS) return;
  const position = Number(els.roomVideo.currentTime);
  if (!Number.isFinite(position)) return;

  state.lastHostPlaybackSyncAt = now;
  state.hostPlaybackSyncInFlight = true;
  try {
    await postControl("sync", {
      paused: false,
      stalled,
      position: Math.max(0, position),
      rate: els.roomVideo.playbackRate || room.playback.rate || 1,
    });
  } finally {
    state.hostPlaybackSyncInFlight = false;
  }
}

async function postControl(action, overrides = {}) {
  const room = state.room;
  if (!room) return;
  if (["play", "pause", "seek"].includes(action)) hideResumePrompt();

  if (!room.canControl) {
    setTimeout(applyVideoState, 250);
    return;
  }

  const payload = await api(`/api/rooms/${room.id}/control`, {
    method: "POST",
    body: {
      clientId: roomClientId(),
      participantToken: state.participantToken,
      hostToken: state.participantToken ? "" : state.hostToken,
      action,
      controlRevision: roomControlRevision(room),
      paused: overrides.paused ?? els.roomVideo.paused,
      stalled: overrides.stalled ?? false,
      position: overrides.position ?? els.roomVideo.currentTime ?? 0,
      rate: overrides.rate ?? els.roomVideo.playbackRate ?? 1,
    },
  });
  if (acceptRoomState(payload.room)) {
    renderRoom();
    applyVideoState();
  }
}

async function togglePlayback() {
  const room = state.room;
  if (!room?.canControl) return;

  if (room.playback.paused) {
    els.resumePlayback.textContent = "Запустить просмотр";
    els.resumePlayback.classList.add("is-hidden");
    suppressControlEvents();
    try {
      await els.roomVideo.play();
      updatePlaybackReadiness({ ready: true }).catch(() => {});
    } catch {
      showPlaybackResumeRequired("Браузер заблокировал запуск видео");
      return;
    }
    await postControl("play", { paused: false, position: els.roomVideo.currentTime || room.playback.position });
    return;
  }

  suppressControlEvents();
  els.roomVideo.pause();
  await postControl("pause", { paused: true, position: els.roomVideo.currentTime || room.playback.position });
}

async function seekBy(seconds) {
  const room = state.room;
  if (!room?.canControl) return;
  const position = (els.roomVideo.currentTime || room.playback.position || 0) + seconds;
  await seekTo(position);
}

async function updateRoomSource() {
  const room = state.room;
  if (!room?.canManageSource && !room?.you?.isHost) return;

  els.updateSource.disabled = true;
  try {
    showToast("Меняю источник", "Комната будет поставлена на паузу", "loading");
    const payload = await api(`/api/rooms/${room.id}/source`, {
      method: "POST",
      body: {
        clientId: state.clientId,
        participantToken: state.participantToken,
        hostToken: state.participantToken ? "" : state.hostToken,
        videoSrc: els.roomVideoSource.value.trim(),
        sourceLabel: els.roomSourceName.value.trim(),
      },
    });
    if (acceptRoomState(payload.room)) {
      renderRoom();
      applyVideoState();
    }
    loadRooms().catch(() => {});
    showToast("Источник обновлен", "Участники получат новый поток", "ok");
  } finally {
    els.updateSource.disabled = false;
  }
}

async function updateEpisode() {
  const room = state.room;
  if (!room?.canControl) return;

  const episodeId = els.episodeSelect.value;
  if (!episodeId || episodeId === room.currentEpisodeId) return;

  els.updateEpisode.disabled = true;
  showToast("Переключаю серию", "Комната будет поставлена на паузу", "loading");
  try {
    const payload = await api(`/api/rooms/${room.id}/episode`, {
      method: "POST",
      body: {
        clientId: state.clientId,
        participantToken: state.participantToken,
        hostToken: state.participantToken ? "" : state.hostToken,
        episodeId,
      },
    });
    if (!acceptRoomState(payload.room)) return;
    state.sourceApplied = "";
    state.resumePromptRoomId = "";
    renderRoom();
    applyVideoState();
    recordWatchHistory(payload.room, "episode");
    loadRooms().catch(() => {});
    showToast("Серия включена", payload.room.currentEpisodeTitle || "Поток обновлен", "ok");
  } finally {
    els.updateEpisode.disabled = false;
  }
}

async function sendChat(event) {
  event.preventDefault();
  const textValue = els.chatInput.value.trim();
  if (!textValue || !state.room) return;
  els.chatInput.value = "";
  await api(`/api/rooms/${state.room.id}/chat`, {
    method: "POST",
    body: {
      clientId: state.clientId,
      participantToken: state.participantToken,
      name: state.viewerName,
      text: textValue,
    },
  }).catch(() => {
    els.chatInput.value = textValue;
  });
}

async function copyLink(url, button, label) {
  const previous = button.textContent;
  const copied = await copyTextToClipboard(url);
  if (copied) {
    button.textContent = "Скопировано";
    showToast("Ссылка скопирована", label, "ok");
  } else {
    button.textContent = "Ссылка готова";
    if (els.roomShareUrl?.textContent === url) selectTextElement(els.roomShareUrl);
    showToast("Скопировать не удалось", "Ссылка выделена в блоке комнаты.", "error");
  }
  setTimeout(() => {
    button.textContent = previous;
  }, 1400);
}

async function copyTextToClipboard(value) {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to the textarea fallback for insecure HTTP/IP access.
    }
  }
  return copyTextWithSelection(value);
}

function copyTextWithSelection(value) {
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
  document.body.append(textarea);
  textarea.focus({ preventScroll: true });
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  textarea.remove();
  return copied;
}

function selectTextElement(element) {
  const selection = window.getSelection?.();
  if (!selection || !element) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

async function copyRoomLink() {
  if (!state.room) return;
  const url = roomJoinUrl(state.room);
  await copyLink(url, els.copyRoomLink, "Гостевая ссылка");
}

async function copyHostLink() {
  return;
}

async function openGuestRoom() {
  if (!state.room) return;
  const base = roomJoinUrl(state.room);
  const separator = base.includes("#") ? "&" : "#";
  const url = `${base}${separator}guest=${encodeURIComponent(makeId())}`;
  await copyLink(url, els.openGuestRoom, "Ссылка для второй вкладки");
}

function activateProfile(profile, toastTitle, toastText) {
  saveProfile(profile);
  state.authMode = "profile";
  localStorage.setItem(authModeKey, "profile");
  state.watchHistory = readHistory(state.profile);
  loadServerHistory().catch(() => {
    showToast("История недоступна", "Не удалось получить историю с сервера", "error");
  });
  state.viewerName = state.profile.name || state.viewerName;
  els.viewerName.value = state.viewerName;
  identityStore.setItem(viewerNameKey, state.viewerName);
  els.profilePassword.value = "";
  if (state.room) {
    recordWatchHistory(state.room, state.room.mode === "solo" ? "solo" : "party");
    connectRoomEvents(state.room.id);
  }
  renderProfile();
  showToast(toastTitle, toastText, "ok");
}

function bindEvents() {
  applyTheme(state.theme);
  els.viewerName.value = state.viewerName;
  renderProfile();
  els.themeToggle.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  els.viewerName.addEventListener("input", () => {
    state.viewerName = els.viewerName.value.trim() || "Гость";
    identityStore.setItem(viewerNameKey, state.viewerName);
    if (state.profile.registered) {
      saveProfile({ ...state.profile, name: state.viewerName });
      renderProfile();
    }
  });

  els.profileButton.addEventListener("click", () => {
    els.profilePanel.classList.toggle("is-hidden");
    renderProfile();
  });

  els.closeProfile.addEventListener("click", () => {
    els.profilePanel.classList.add("is-hidden");
  });

  els.authRegister.addEventListener("click", () => setAuthMode("register"));
  els.authLogin.addEventListener("click", () => setAuthMode("login"));
  els.authGuest.addEventListener("click", () => setAuthMode("guest"));

  els.saveProfile.addEventListener("click", async () => {
    const registered = isRegisteredUser();
    const mode = registered ? "profile" : state.authMode;
    const name = els.profileName.value.trim() || state.viewerName || "Гость";
    const email = normalizeEmail(els.profileEmail.value);
    const password = els.profilePassword.value;

    if (mode === "guest") {
      saveProfile({ registered: false, name: "", email: "", accountId: "", sessionToken: "" });
      state.watchHistory = [];
      renderProfile();
      showToast("Гостевой режим", "Можно смотреть без сохранения истории", "ok");
      return;
    }

    if (!email) {
      showToast("Укажите email", "Он нужен для входа и истории просмотра", "error");
      return;
    }

    try {
      if (mode === "login") {
        if (!password) {
          showToast("Введите пароль", "Он нужен для входа в аккаунт", "error");
          return;
        }
        const payload = await api("/api/auth/login", {
          method: "POST",
          body: { email, password },
        });
        state.watchHistory = Array.isArray(payload.history) ? payload.history.slice(0, 40) : [];
        activateProfile(payload.profile, "Вы вошли", "История загружена с сервера");
        return;
      }

      if (registered) {
        const payload = await api("/api/auth/profile", {
          method: "POST",
          headers: authHeaders(),
          body: { name, nextEmail: email },
        });
        state.watchHistory = Array.isArray(payload.history) ? payload.history.slice(0, 40) : state.watchHistory;
        activateProfile(payload.profile, "Профиль обновлен", "Данные сохранены на сервере");
        return;
      }

      if (!password) {
        showToast("Введите пароль", "Он нужен для входа в аккаунт", "error");
        return;
      }

      const payload = await api("/api/auth/register", {
        method: "POST",
        body: { name, email, password },
      });
      state.watchHistory = Array.isArray(payload.history) ? payload.history.slice(0, 40) : [];
      activateProfile(payload.profile, "Аккаунт создан", "История теперь сохраняется на сервере");
    } catch (error) {
      const message = /already exists/i.test(error.message)
        ? "Аккаунт уже есть, переключаю на вход"
        : /invalid email or password/i.test(error.message)
          ? "Неверный email или пароль"
          : error.message;
      if (/already exists/i.test(error.message)) setAuthMode("login");
      const title = mode === "login" ? "Не удалось войти" : registered ? "Не удалось обновить профиль" : "Не удалось создать аккаунт";
      showToast(title, message, "error");
    }
  });

  els.profileLogout.addEventListener("click", async () => {
    if (isRegisteredUser()) {
      await api("/api/auth/logout", {
        method: "POST",
        headers: authHeaders(),
        body: {},
      }).catch(() => {});
    }
    saveProfile({ registered: false, name: "", email: "", accountId: "", sessionToken: "" });
    state.authMode = "register";
    localStorage.setItem(authModeKey, "register");
    state.watchHistory = [];
    renderProfile();
    showToast("Гостевой режим", "История больше не записывается", "ok");
  });

  els.clearHistory.addEventListener("click", async () => {
    state.watchHistory = [];
    localStorage.setItem(profileHistoryKey(), "[]");
    if (isRegisteredUser()) {
      try {
        await api("/api/user/history", {
          method: "DELETE",
          headers: authHeaders(),
        });
      } catch {
        showToast("История очищена локально", "Сервер временно не ответил", "error");
      }
    }
    renderProfile();
    showToast("История очищена", "", "ok");
  });

  els.closeDetails.addEventListener("click", () => closeDetails());
  els.catalogHero.addEventListener("click", (event) => {
    if (event.target === els.catalogHero) closeDetails();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.catalogHero.classList.contains("is-hidden")) {
      closeDetails();
    }
  });

  els.videoSource.addEventListener("input", updatePrelaunchActionState);

  els.searchInput.addEventListener(
    "input",
    debounce(() => {
      state.catalog.q = els.searchInput.value.trim();
      state.catalog.type = "all";
      state.catalog.page = 1;
      closeDetails({ render: false });
      loadCatalog({ urlMode: "replace", loadingMessage: state.catalog.q ? "Ищу в каталоге" : "Обновляю каталог" }).catch((error) => {
        els.catalogMeta.textContent = error.message;
      });
    }),
  );

  els.sourceTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      state.catalog.source = tab.dataset.source || "uafix";
      localStorage.setItem("watchPartyCatalogSource", state.catalog.source);
      state.catalog.q = "";
      state.catalog.type = "all";
      state.catalog.page = 1;
      els.searchInput.value = "";
      closeDetails({ render: false });
      els.sourceTabs.forEach((item) => item.classList.toggle("is-active", item === tab));
      loadCatalog({ urlMode: "push", loadingMessage: `Загружаю ${tab.textContent.trim()}` }).catch((error) => {
        els.catalogMeta.textContent = error.message;
        renderEmptySelection("Источник недоступен", "Попробуйте обновить каталог или выбрать другой источник.");
      });
    });
  });

  els.tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      els.tabs.forEach((item) => item.classList.remove("is-active"));
      tab.classList.add("is-active");
      state.catalog.type = tab.dataset.type;
      state.catalog.q = "";
      state.catalog.page = 1;
      els.searchInput.value = "";
      closeDetails({ render: false });
      loadCatalog({ urlMode: "push", loadingMessage: `Загружаю ${tab.textContent.trim()}` }).catch((error) => {
        els.catalogMeta.textContent = error.message;
      });
    });
  });

  els.prevPage.addEventListener("click", () => {
    goToCatalogPage(Math.max(1, state.catalog.page - 1));
  });

  els.nextPage.addEventListener("click", () => {
    goToCatalogPage(Math.min(state.catalog.pageCount, state.catalog.page + 1));
  });
  const commitPageInput = () => {
    const rawValue = els.pageInput.value;
    const parsedPage = Number.parseInt(rawValue, 10);
    if (!Number.isFinite(parsedPage)) {
      els.pageInput.value = state.catalog.page;
      return;
    }
    const pageCount = Math.max(1, state.catalog.pageCount || 1);
    const nextPage = Math.min(Math.max(parsedPage, 1), pageCount);
    goToCatalogPage(nextPage, { loadingMessage: `Перехожу на страницу ${nextPage}` });
  };
  els.pageJump.addEventListener("submit", (event) => {
    event.preventDefault();
    commitPageInput();
  });
  els.pageInput.addEventListener("change", () => {
    commitPageInput();
  });
  els.pageInput.addEventListener("blur", () => {
    if (els.pageInput.value !== String(state.catalog.page)) commitPageInput();
  });
  els.pageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitPageInput();
      return;
    }
    if (event.key === "Tab" && els.pageInput.value !== String(state.catalog.page)) {
      commitPageInput();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      els.pageInput.value = state.catalog.page;
      els.pageInput.blur();
    }
  });

  els.refreshCatalog.addEventListener("click", () => {
    loadStatus();
    loadCatalog({ refresh: true, urlMode: "replace", loadingMessage: "Обновляю каталог" });
  });
  els.refreshRooms.addEventListener("click", () => {
    loadRooms().catch(() => {});
  });

  els.loadPlaybackOptions.addEventListener("click", () => {
    loadSelectedPlayback({ force: true }).catch((error) => {
      showPlaybackLoadError(state.catalog.selected?.url, error);
      showToast("Варианты недоступны", error.message, "error");
    });
  });

  for (const select of [els.preVoiceSelect, els.preSeasonSelect, els.preQualitySelect]) {
    select.addEventListener("change", renderWatchConfig);
  }

  els.watchNow.addEventListener("click", () => {
    createRoom({ mode: "solo" }).catch((error) => {
      const message = playbackErrorText(error);
      els.detailStatus.textContent = message;
      showToast("Просмотр не удалось открыть", message, "error");
    });
  });

  els.createRoom.addEventListener("click", () => {
    createRoom({ mode: "party" }).catch((error) => {
      const message = playbackErrorText(error);
      els.detailStatus.textContent = message;
      showToast("Комнату не удалось создать", message, "error");
    });
  });

  els.backToCatalog.addEventListener("click", () => {
    history.pushState({}, "", "/");
    showHome();
    applyCatalogStateFromUrl();
    loadCatalog({ skipUrlSync: true, loadingMessage: "Загружаю каталог" });
  });

  els.copyRoomLink.addEventListener("click", copyRoomLink);
  els.openGuestRoom?.addEventListener("click", openGuestRoom);
  els.copyHostLink.addEventListener("click", copyHostLink);
  els.backTen.addEventListener("click", () => seekBy(-10).catch(() => {}));
  els.togglePlayback.addEventListener("click", () => togglePlayback().catch(() => {}));
  els.forwardTen.addEventListener("click", () => seekBy(10).catch(() => {}));
  els.playerBackTen.addEventListener("click", () => seekBy(-10).catch(() => {}));
  els.playerToggle.addEventListener("click", () => togglePlayback().catch(() => {}));
  els.playerForwardTen.addEventListener("click", () => seekBy(10).catch(() => {}));
  els.playerSeek.addEventListener("input", previewPlayerSeek);
  els.playerSeek.addEventListener("change", commitPlayerSeek);
  els.playerMute.addEventListener("click", togglePlayerMute);
  els.playerVolume.addEventListener("input", () => {
    els.roomVideo.volume = Number(els.playerVolume.value || 0);
    els.roomVideo.muted = els.roomVideo.volume === 0;
    updateClock();
  });
  els.playerFullscreen.addEventListener("click", () => {
    togglePlayerFullscreen().catch(() => {});
  });
  const playerShell = getPlayerShell();
  playerShell.addEventListener("click", (event) => {
    if (!state.room || isEmbedSource(state.room.videoSrc) || isInteractivePlayerTarget(event.target)) return;
    togglePlayback().catch(() => {});
    revealPlayerChrome();
  });
  playerShell.addEventListener("mousemove", revealPlayerChrome);
  playerShell.addEventListener("touchstart", revealPlayerChrome, { passive: true });
  document.addEventListener("fullscreenchange", syncPlayerFullscreenState);
  document.addEventListener("keydown", handlePlayerShortcut);
  els.resumeContinue.addEventListener("click", () => {
    resumeSavedProgress(false).catch((error) => showToast("Не удалось продолжить", error.message, "error"));
  });
  els.resumeRestart.addEventListener("click", () => {
    resumeSavedProgress(true).catch((error) => showToast("Не удалось начать сначала", error.message, "error"));
  });
  els.syncPlayback.addEventListener("click", async () => {
    els.syncPlayback.disabled = true;
    try {
      await refreshRoomState({ forceSeek: true });
      showToast("Синхронизировано", "Позиция подтянута с сервера", "ok");
    } catch (error) {
      showToast("Не удалось синхронизировать", error.message, "error");
    } finally {
      els.syncPlayback.disabled = !state.room || isEmbedSource(state.room.videoSrc);
    }
  });
  els.updateEpisode.addEventListener("click", () =>
    updateEpisode().catch((error) => {
      showToast("Серию не удалось включить", error.message, "error");
    }),
  );
  els.voiceSelect.addEventListener("change", () => {
    if (!state.room) return;
    state.episodePicker.voice = els.voiceSelect.value;
    state.episodePicker.season = "";
    state.episodePicker.quality = "";
    renderEpisodeControls(state.room);
  });
  els.seasonSelect.addEventListener("change", () => {
    if (!state.room) return;
    state.episodePicker.season = els.seasonSelect.value;
    state.episodePicker.quality = "";
    renderEpisodeControls(state.room);
  });
  els.qualitySelect.addEventListener("change", () => {
    if (!state.room) return;
    state.episodePicker.quality = els.qualitySelect.value;
    renderEpisodeControls(state.room);
  });
  els.episodeSelect.addEventListener("change", updateEpisodeButtonState);
  els.updateSource.addEventListener("click", () =>
    updateRoomSource().catch((error) => {
      showToast("Источник не обновлен", error.message, "error");
    }),
  );
  els.chatForm.addEventListener("submit", sendChat);
  els.resumePlayback.addEventListener("click", () => {
    suppressControlEvents();
    els.roomVideo
      .play()
      .then(async () => {
        els.resumePlayback.textContent = "Запустить просмотр";
        els.resumePlayback.classList.add("is-hidden");
        updatePlaybackReadiness({ ready: true }).catch(() => {});
        if (state.room?.canControl && state.room.playback?.paused) {
          await postControl("play", {
            paused: false,
            position: els.roomVideo.currentTime || state.room.playback.position,
          });
        }
      })
      .catch(() => {
        showPlaybackResumeRequired("Браузер заблокировал запуск видео");
      });
  });

  els.roomVideo.addEventListener("play", () => {
    els.resumePlayback.classList.add("is-hidden");
    schedulePlayerChromeHide();
  });
  els.roomVideo.addEventListener("playing", () => {
    state.mediaPlaybackStalled = false;
    noteMediaProgress();
    setStreamStatus("Воспроизведение", "ok");
    els.resumePlayback.classList.add("is-hidden");
    schedulePlayerChromeHide();
    updatePlaybackReadiness({ ready: true }).catch(() => {});
    syncHostPlaybackSnapshot({ force: true, stalled: false }).catch(() => {});
  });
  els.roomVideo.addEventListener("loadedmetadata", () => {
    if (shouldRequireLocalPlaybackResume()) {
      showPlaybackResumeRequired("Браузер заблокировал удаленный запуск видео");
    } else {
      setStreamStatus("Поток готов", "ok");
    }
    updateClock();
    maybeShowResumePrompt();
  });
  els.roomVideo.addEventListener("waiting", () => {
    setStreamStatus("Загрузка видео", "loading");
    setPlayerChromeVisible(true);
    markMediaPlaybackStalled("Видео ожидает данные");
  });
  els.roomVideo.addEventListener("stalled", () => {
    setStreamStatus("Загрузка видео", "loading");
    setPlayerChromeVisible(true);
    markMediaPlaybackStalled("Поток остановился");
  });
  els.roomVideo.addEventListener("timeupdate", handleVideoProgress);
  els.roomVideo.addEventListener("durationchange", updateClock);
  els.roomVideo.addEventListener("error", () => {
    setStreamStatus("Ошибка воспроизведения", "error");
    setPlayerChromeVisible(true);
    markMediaPlaybackStalled("Ошибка воспроизведения");
  });
  els.roomVideo.addEventListener("pause", () => {
    setPlayerChromeVisible(true);
    saveRoomProgress(true);
  });
  els.roomVideo.addEventListener("ended", () => {
    setPlayerChromeVisible(true);
    saveRoomProgress(true);
  });

  window.addEventListener("beforeunload", () => saveRoomProgress(true));
  state.mediaProgressWatchdogTimer = state.mediaProgressWatchdogTimer || setInterval(checkMediaProgressWatchdog, 1000);

  window.addEventListener("popstate", () => {
    openRoomFromUrl().catch(() => showHome());
  });

  window.addEventListener("message", (event) => {
    if (event.origin !== YUMMY_ORIGIN || event.source !== els.roomEmbed.contentWindow) return;

    if (event.data?.action === "init") {
      const params = embedParamsFromSource(state.room?.videoSrc || "");
      if (!params) {
        clearEmbedWatchdog();
        setStreamStatus("Embed не запущен", "error", "Комната не получила параметры Yummy-плеера.");
        return;
      }
      setStreamStatus("Запускаю Yummy embed", "loading", "Оболочка загружена, передаю параметры плеера.");
      event.source.postMessage(
        {
          action: "start",
          params,
        },
        event.origin,
      );
      return;
    }

    if (event.data?.action === "end") {
      clearEmbedWatchdog();
      setStreamStatus("Embed подключен", "ok");
    }
  });
}

async function init() {
  bindEvents();
  await loadStatus().catch(() => {
    els.sourceStatus.textContent = "Сервер недоступен";
  });
  await loadRooms().catch(() => {});
  await openRoomFromUrl().catch((error) => {
    els.sourceStatus.textContent = error.message;
    showHome();
    loadCatalog().catch(() => {});
  });
}

init();
