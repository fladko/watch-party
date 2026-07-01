# Watch Party Studio

## Local Dev

```sh
npm install
PORT=8044 USER_STORE=mysql DATA_STORE=mysql MYSQL_SOCKET=/tmp/mysql.sock npm start
```

Open `http://127.0.0.1:8044/`.

`USER_STORE=mysql` enables persistent accounts/history. `DATA_STORE=mysql` enables persistent rooms and MySQL catalog indexes for UAFIX, Filmix, AniLiberty, UAKino, and KinoUkr. When `USER_STORE=mysql` is set and `DATA_STORE` is omitted, `DATA_STORE` also defaults to `mysql`.

Configure MySQL with either `MYSQL_HOST`/`MYSQL_PORT` or an explicit `MYSQL_SOCKET`. The app does not guess `/tmp/mysql.sock`; pass it explicitly when using a socket.

```sh
USER_STORE=mysql DATA_STORE=mysql MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306 MYSQL_DATABASE=watch_party npm start
```

## Production Domain

Planned public domain: `watch-party.online`.

DNS:

```txt
A  watch-party.online  167.233.60.89
```

The frontend builds room links from `location.origin`, so after opening the app on `https://watch-party.online` guest links automatically become `https://watch-party.online/room/...`.

Bootstrap nginx before the TLS certificate exists:

```sh
sudo cp deploy/nginx/watch-party.online.http.conf /etc/nginx/sites-available/watch-party.online
sudo ln -sf /etc/nginx/sites-available/watch-party.online /etc/nginx/sites-enabled/watch-party.online
sudo nginx -t
sudo systemctl reload nginx
```

Issue the certificate after DNS resolves to the server:

```sh
sudo certbot certonly --nginx -d watch-party.online
```

Then switch to the final HTTPS config:

```sh
sudo cp deploy/nginx/watch-party.online.https.conf /etc/nginx/sites-available/watch-party.online
sudo nginx -t
sudo systemctl reload nginx
curl -I https://watch-party.online/api/status
```

For Docker/reverse-proxy deployment set `HOST=0.0.0.0` for the app container/process. If the Node process runs directly on the host behind nginx, binding to `127.0.0.1:8044` is enough.

`data/rooms.json`, `data/filmix_catalog_cards.json`, `../uafix_catalog_urls.json`, and `../uafix_enriched_sample.json` are legacy import sources only. In MySQL mode the server imports missing rows once and then reads/writes rooms and public catalog pages from MySQL.

Canonical catalog reads in `DATA_STORE=mysql` use `catalog_items`. The `filmix_catalog_items` and `filmix_catalog_meta` tables are legacy/internal Filmix index cache used to seed or refresh the canonical catalog, not a second runtime source for `/api/catalog`.

## Catalog Index And Scanners

Import legacy seed data without starting the HTTP server:

```sh
USER_STORE=mysql DATA_STORE=mysql MYSQL_SOCKET=/tmp/mysql.sock node server.mjs --import-catalogs
```

Refresh every supported source manually:

```sh
USER_STORE=mysql DATA_STORE=mysql MYSQL_SOCKET=/tmp/mysql.sock node server.mjs --scan-catalogs
```

Refresh one source:

```sh
USER_STORE=mysql DATA_STORE=mysql MYSQL_SOCKET=/tmp/mysql.sock node server.mjs --scan-source=uakino
USER_STORE=mysql DATA_STORE=mysql MYSQL_SOCKET=/tmp/mysql.sock node server.mjs --scan-source=filmix
```

The server can also schedule background scans without blocking startup:

```sh
CATALOG_SCANNER_ENABLED=1 CATALOG_SCAN_INTERVAL_HOURS=12 PORT=8044 USER_STORE=mysql DATA_STORE=mysql MYSQL_SOCKET=/tmp/mysql.sock npm start
```

`/api/catalog` reads from MySQL only in `DATA_STORE=mysql` mode. Detail and playback resolution use MySQL caches first; stale/missing detail is refreshed in the background, and expired playback sources are refreshed lazily.

For automatic setup, the MySQL user needs permissions on the app database to create/alter tables and read/write rows:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
ON watch_party.* TO 'watch_party_app'@'localhost';
```

After tables exist, runtime-only deployments can use `SELECT`, `INSERT`, `UPDATE`, and `DELETE` on the same database.

Temporary non-persistent mode is still available for isolated checks:

```sh
PORT=8044 USER_STORE=memory DATA_STORE=memory npm start
```

`ROOM_STORE_PATH=/tmp/watch-party-rooms.json` can be used only as a legacy room import source for tests or migration checks.

## Checks

```sh
npm run check
npm run test:security
```
