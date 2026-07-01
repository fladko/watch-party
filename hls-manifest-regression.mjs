import assert from "node:assert/strict";
import { Writable } from "node:stream";

process.env.DATA_STORE = "mysql";
process.env.USER_STORE = "memory";

const { manifestStreamUrl, proxyStream, rewriteM3u8Manifest, serveStatic, STREAM_MEDIA_CACHE } = await import("./server.mjs");

function nonCommentUrls(manifest) {
  return manifest
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function tagUriUrls(manifest) {
  return [...manifest.matchAll(/URI="([^"]+)"/g)].map((match) => match[1]);
}

const masterUrl = "https://video.zetvideo.net/content/stream/movie/master.m3u8?token=qa";
const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720
720/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=854x480
480/index.m3u8
`;

const rewrittenMaster = rewriteM3u8Manifest(master, masterUrl);
assert.equal(
  nonCommentUrls(rewrittenMaster).every((line) => line.startsWith("/api/stream/proxy?url=")),
  true,
  "master playlist variants must be proxied",
);

const variantUrl = "https://video.zetvideo.net/content/stream/movie/720/index.m3u8?token=qa";
const variant = `#EXTM3U
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.000,
seg-0001.ts
#EXTINF:4.000,
https://video.zetvideo.net/content/stream/movie/720/seg-0002.ts?token=qa
#EXTINF:4.000,
../720/seg-0003.ts
#EXT-X-ENDLIST
`;

const rewrittenVariant = rewriteM3u8Manifest(variant, variantUrl);
const rewrittenUrls = [...nonCommentUrls(rewrittenVariant), ...tagUriUrls(rewrittenVariant)];
const unproxiedCount = rewrittenUrls.filter((line) => !line.startsWith("/api/stream/proxy?url=")).length;

assert.equal(rewrittenUrls.length, 4, "variant playlist should expose all media URLs for assertion");
assert.equal(unproxiedCount, 0, `variant playlist left ${unproxiedCount} unproxied media URL(s)`);
assert.equal(
  manifestStreamUrl("https://video.zetvideo.net/content/stream/movie/720/seg-0004.ts").startsWith(
    "/api/stream/proxy?url=",
  ),
  true,
  "zetvideo .ts segments must be proxied",
);

class CaptureResponse extends Writable {
  constructor() {
    super();
    this.chunks = [];
    this.headers = {};
    this.statusCode = 0;
  }

  _write(chunk, _encoding, callback) {
    this.chunks.push(Buffer.from(chunk));
    callback();
  }

  writeHead(statusCode, headers) {
    this.statusCode = statusCode;
    this.headers = headers;
    return this;
  }
}

const originalFetch = globalThis.fetch;
try {
  let fetchCount = 0;
  globalThis.fetch = async (_url, options = {}) => {
    fetchCount += 1;
    assert.equal(options.headers?.range, "bytes=0-3", "proxy must forward Range to remote segment");
    return new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 206,
      headers: {
        "content-length": "4",
        "content-range": "bytes 0-3/4",
        "content-type": "video/mp2t",
      },
    });
  };

  const proxiedSegment = new URL(
    `/api/stream/proxy?url=${encodeURIComponent("https://video.zetvideo.net/content/stream/movie/720/seg-0005.ts")}`,
    "http://127.0.0.1",
  );
  const response = new CaptureResponse();
  const finished = new Promise((resolve, reject) => {
    response.once("finish", resolve);
    response.once("error", reject);
  });

  await proxyStream({ headers: { range: "bytes=0-3" } }, response, proxiedSegment);
  await finished;

  assert.equal(response.statusCode, 206, "proxied segment range request must return 206");
  assert.equal(response.headers["content-range"], "bytes 0-3/4", "proxied segment must preserve Content-Range");
  assert.equal(response.headers["content-length"], "4", "proxied segment must preserve Content-Length");
  assert.equal(response.headers["accept-ranges"], "bytes", "proxied segment must always include Accept-Ranges: bytes");
  assert.equal(response.headers["cache-control"], STREAM_MEDIA_CACHE, "proxied segment must use STREAM_MEDIA_CACHE");

  const cachedResponse = new CaptureResponse();
  const cachedFinished = new Promise((resolve, reject) => {
    cachedResponse.once("finish", resolve);
    cachedResponse.once("error", reject);
  });
  await proxyStream({ headers: { range: "bytes=0-3" } }, cachedResponse, proxiedSegment);
  await cachedFinished;

  assert.equal(fetchCount, 1, "repeat proxied segment/range request must be served from backend cache");
  assert.equal(cachedResponse.statusCode, 206, "cached proxied segment range request must return 206");
  assert.equal(cachedResponse.headers["content-range"], "bytes 0-3/4", "cached proxied segment must preserve Content-Range");
  assert.equal(cachedResponse.headers["content-length"], "4", "cached proxied segment must preserve Content-Length");
  assert.equal(cachedResponse.headers["accept-ranges"], "bytes", "cached proxied segment must include Accept-Ranges: bytes");
  assert.equal(cachedResponse.headers["cache-control"], STREAM_MEDIA_CACHE, "cached proxied segment must use STREAM_MEDIA_CACHE");
} finally {
  globalThis.fetch = originalFetch;
}

const staticRangeResponse = new CaptureResponse();
const staticRangeFinished = new Promise((resolve, reject) => {
  staticRangeResponse.once("finish", resolve);
  staticRangeResponse.once("error", reject);
});
await serveStatic(
  { headers: { range: "bytes=0-7" } },
  staticRangeResponse,
  new URL("/vendor/hls.min.js", "http://127.0.0.1"),
);
await staticRangeFinished;

assert.equal(staticRangeResponse.statusCode, 206, "static range request must return 206");
assert.equal(staticRangeResponse.headers["content-range"]?.startsWith("bytes 0-7/"), true, "static range must include Content-Range");
assert.equal(staticRangeResponse.headers["content-length"], 8, "static range must include ranged Content-Length");

console.log("HLS manifest regression checks passed");
