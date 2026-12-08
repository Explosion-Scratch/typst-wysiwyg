# Local HTTP API

The binary starts an authenticated server on loopback by default. It prints the browser URL at startup; the random token travels inside that URL and is never printed on its own.

```text
Open: http://127.0.0.1:54321/?token=<random-token>
```

The tokenized URL exchanges the query token for an HttpOnly, SameSite=Strict cookie and redirects to `/`. API clients can instead send:

```http
Authorization: Bearer <random-token>
```

All file paths are POSIX-style paths relative to the selected workspace root. Absolute paths, `..`, NUL bytes, backslashes, and symlink escapes are rejected.

## Workspace metadata

```http
GET /api/workspace
```

```json
{
  "root": "/absolute/workspace",
  "name": "workspace",
  "revision": 3,
  "activeFile": "main.typ",
  "directories": ["chapters"],
  "files": [
    {
      "path": "main.typ",
      "kind": "text",
      "mime": "text/plain; charset=utf-8",
      "size": 42,
      "mtimeMs": 1760000000000,
      "hash": "<sha256>"
    }
  ]
}
```

## Read a file

```http
GET /api/file?path=main.typ
```

The response body contains the raw file bytes. `ETag` and `X-File-Hash` contain the quoted/unquoted SHA-256 hash.

## Create or overwrite a file

```http
PUT /api/file?path=main.typ
Content-Type: text/plain; charset=utf-8
If-Match: "<current-sha256>"

= Hello
```

Successful response:

```json
{
  "revision": 4,
  "file": {
    "path": "main.typ",
    "kind": "text",
    "mime": "text/plain; charset=utf-8",
    "size": 7,
    "mtimeMs": 1760000001000,
    "hash": "<new-sha256>"
  }
}
```

Create-only request:

```http
PUT /api/file?path=chapters/new.typ
If-None-Match: *

= New chapter
```

Overwrite with a stale `If-Match`, or create-only when the file already exists, returns `409 Conflict`.

The browser sends `X-Client-ID` on mutations so its own live events can be distinguished from external changes.

## Directories, renames, and deletes

```http
POST /api/directory
Content-Type: application/json

{"path":"chapters/01"}
```

```http
POST /api/rename
Content-Type: application/json

{"from":"chapters/01/intro.typ","to":"chapters/01/overview.typ"}
```

```http
DELETE /api/file?path=chapters/01/overview.typ
If-Match: "<current-sha256>"
```

Mutation responses include the new workspace `revision`.

## Live events

```http
GET /api/events
Accept: text/event-stream
```

The server emits an initial `revision` event, periodic heartbeat comments, and `workspace` events:

```text
id: 5
event: workspace
data: {"revision":5,"origin":"","changes":[{"path":"main.typ","type":"changed","kind":"text","mime":"text/plain; charset=utf-8","size":50,"mtimeMs":1760000002000,"hash":"<sha256>"}]}
```

Change types are `added`, `changed`, and `deleted`. Directory events use `kind: "directory"`. Browser-originated mutations echo their `X-Client-ID` in `origin`; external filesystem changes use an empty origin.

## Universe and packages

```http
GET /api/universe
GET /api/packages/preview/lovelace/0.3.0
```

The Universe endpoint returns the cached package index and refreshes it online when stale. The package endpoint serves a cached tarball or downloads and caches it on first use. Package names and versions are validated before any filesystem or network access.

## Errors

Errors are JSON:

```json
{
  "error": {
    "code": "conflict",
    "message": "workspace file changed"
  }
}
```

Common statuses:

- `400 Bad Request`: invalid path, package specification, or JSON body
- `401 Unauthorized`: missing/invalid token
- `403 Forbidden`: disallowed host or origin
- `404 Not Found`: missing file or route
- `409 Conflict`: stale ETag, create collision, or rename collision
- `413 Request Entity Too Large`: file/body limit exceeded
- `503 Service Unavailable`: uncached Universe/package data cannot be downloaded offline

## Security notes

- Default bind address is `127.0.0.1`; the default port is chosen by the OS.
- A cryptographically random token is generated for every process.
- Browser authentication uses an HttpOnly, SameSite=Strict cookie. The token is not embedded in the binary.
- `Host` and `Origin` are validated; CORS is not enabled.
- Static assets and APIs use a same-origin CSP, `X-Content-Type-Options: nosniff`, and framing protection.
- Writes use a temporary file in the destination directory followed by an atomic rename.
