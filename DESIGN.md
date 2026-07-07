# Infiletory — Peer-to-Peer Cloud Drive

## Concept

A cloud drive where the file catalog lives on the server but all file bytes live on user devices. Transfers happen peer-to-peer via WebRTC when both source and requester are online simultaneously, with the server as a relay fallback. The catalog is the user's permanent file index — declarations persist until explicitly revoked. Users organize files into folders. Each user's data is fully isolated.

---

## Architecture

```
┌────────────────┐       JWKS        ┌───────────────┐
│  Auth Service  │◄─────────────────►│  Go API       │
│  (Vercel)      │                   │  (Render)     │
└────────────────┘                   │               │
                                     │  - catalog    │
┌────────────────┐   WebSocket +     │  - job board  │
│  Web UI        │◄─────REST────────►│  - signaling  │
│  (Next.js)     │                   │  - relay      │
└────────────────┘                   │    (fallback) │
       │                             └───────────────┘
       │         WebRTC DataChannel
       ◄──────── (direct P2P) ────────► Other browser
```

- Every user gets their own isolated catalog, devices, and request queue
- Users share no data — the server handles many users but each sees only their own
- Stateless API (except WebSocket connections) for horizontal scaling

---

## Hosting (All Free Tier)

| Component | Service | Free Tier Details |
|-----------|---------|-------------------|
| Go API + WebSocket + relay | Render | Free tier, auto-HTTPS, Docker or native build |
| PostgreSQL database | Neon | 0.5GB storage, autoscaling compute, always free |
| Web UI (Next.js) | Vercel | 100GB bandwidth/mo, serverless functions, free for personal |
| Auth Service (existing) | Vercel | Already deployed |
| Domain (optional) | Cloudflare free | DNS + free SSL |

### Render Setup
- Deploy Go binary via `render.yaml` (auto-detected)
- HTTPS handled automatically by Render

### Neon Postgres
- Use the same Neon account as the Auth service (separate database)
- Connection pooling included
- Serverless driver compatible with Go (`pgx`)

### Vercel
- Deploy Next.js frontend
- Environment variables for API URL and Auth service URL

---

## Data Model

```sql
devices
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid()
  user_id         TEXT NOT NULL          -- JWT sub claim
  name            TEXT NOT NULL
  created_at      TIMESTAMP NOT NULL DEFAULT NOW()

folders
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid()
  user_id         TEXT NOT NULL
  parent_id       UUID REFERENCES folders(id) ON DELETE RESTRICT
  name            TEXT NOT NULL
  created_at      TIMESTAMP NOT NULL DEFAULT NOW()
  UNIQUE(user_id, parent_id, name)

files
  hash            TEXT NOT NULL          -- SHA-256 hex
  user_id         TEXT NOT NULL
  size            BIGINT NOT NULL
  name            TEXT NOT NULL
  folder_id       UUID REFERENCES folders(id)
  declared_at     TIMESTAMP NOT NULL DEFAULT NOW()
  PRIMARY KEY (hash, user_id)

sources
  hash            TEXT NOT NULL
  user_id         TEXT NOT NULL
  device_id       UUID NOT NULL REFERENCES devices(id)
  declared_at     TIMESTAMP NOT NULL DEFAULT NOW()
  revoked_at      TIMESTAMP              -- NULL = active, set = revoked
  expires_at      TIMESTAMP              -- revoked_at + 7 days, then hard-deleted
  UNIQUE(hash, device_id)
  FOREIGN KEY (hash, user_id) REFERENCES files(hash, user_id) ON DELETE CASCADE

requests
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid()
  hash            TEXT NOT NULL
  user_id         TEXT NOT NULL
  requester       UUID NOT NULL REFERENCES devices(id)
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'matched', 'transferring', 'completed', 'failed'))
  created_at      TIMESTAMP NOT NULL DEFAULT NOW()
```

---

## Devices

- Each browser session stores its `device_id` in `localStorage`
- On first visit (no device_id in localStorage), client registers a new device
- A device is "online" when its WebSocket connection is active
- Closing the tab = offline immediately (WebSocket disconnects)
- Users can rename devices
- **Maximum 10 devices per user**
- Device ID is sent with every declare/request call so the server knows which session is acting

---

## API

All endpoints require `Authorization: Bearer <jwt>`. User identity derived from JWT `sub` claim. All data access scoped by user_id. Device ID is passed in a `X-Device-ID` header (from localStorage).

### Devices

```
POST   /api/devices             {name}
  → Registers this browser session as a device
  → Rejects if user already has 10 devices
  ← {id, name, created_at}

PATCH  /api/devices/:id         {name}
  → Rename a device
  ← {id, name}

GET    /api/devices
  → List all devices for this user
  ← [{id, name, created_at, online}]

POST   /api/ws/ticket
  → Issue a single-use WebSocket ticket (expires in 30s)
  ← {ticket, expires_in: 30}
```

### Folders

```
POST   /api/folders             {name, parent_id?}
  → Create a folder
  ← {id, name, parent_id, created_at}

PATCH  /api/folders/:id         {name?, parent_id?}
  → Rename or move a folder
  ← {id, name, parent_id}

DELETE /api/folders/:id
  → Delete folder, contents move to parent (or root)
  ← 204

GET    /api/folders
  → Full folder tree for this user
  ← [{id, name, parent_id, created_at}]
```

### Files (Catalog)

```
POST   /api/files/declare       {hash, size, name, folder_id?}
  → Declare a file from this device (device_id from header)
  → If file exists and this device has a revoked source, restores that source
  → If file exists, adds this device as a new source
  → If file is new, creates file entry + source
  ← {hash, name, size, folder_id, sources: [{device_id, device_name, revoked_at?}]}

POST   /api/files/revoke        {hash, device_id?}
  → If device_id provided: revokes just that source
  → If no device_id: revokes ALL sources for this file
  → Cancels pending requests if no active sources remain
  → File stays in catalog (visible in trash view)
  ← 204

PATCH  /api/files/:hash         {name?, folder_id?}
  → Rename or move file to different folder
  ← {hash, name, size, folder_id}

GET    /api/files               ?folder_id=<id|root>&search=<query>
  → List files that have at least one active source (revoked_at IS NULL)
  ← [{hash, name, size, folder_id, declared_at, sources: [{device_id, device_name, online}]}]

GET    /api/files/:hash
  → File detail with all sources (active and revoked)
  ← {hash, name, size, folder_id, declared_at, sources: [{device_id, device_name, online, revoked_at?}]}
```

### Recycle Bin

```
GET    /api/trash
  → List files where ALL sources are revoked (no active sources remain)
  → Also shows files with some revoked sources (partial revocation)
  ← [{hash, name, size, folder_id, sources: [{device_id, device_name, revoked_at, expires_at}]}]

POST   /api/trash/restore       {hash, device_id?}
  → If device_id provided: restores that one source (clears revoked_at + expires_at)
  → If no device_id: restores ALL revoked sources for this file
  ← {hash, name, size, folder_id, sources: [...]}

POST   /api/trash/delete        {hash, device_id?}
  → If device_id provided: permanently deletes that revoked source
  → If no device_id: permanently deletes ALL revoked sources for this file
  → If no sources remain, deletes the file entry
  ← 204
```

Revoked sources are also automatically hard-deleted by the server cleanup job after 7 days.

### Requests (Job Board)

```
POST   /api/requests            {hash}
  → Request a file to this device (device_id from header)
  → Only sources with revoked_at IS NULL can fulfill
  ← {id, hash, status, created_at}

GET    /api/requests
  → Outgoing: requests this device made
  → Incoming: pending requests for files this device has declared (active sources only)
  ← {outgoing: [...], incoming: [...]}

DELETE /api/requests/:id
  → Cancel a pending request
  ← 204
```

### Transfers

```
POST   /api/transfers/accept    {request_id}
  → Source signals readiness to send (must be an active source for the file)
  → Status: pending → matched, records accepting device
  → Only this device can upload for this transfer
  ← 200

POST   /api/transfers/complete  {request_id, hash}
  → Requester confirms receipt + hash verification
  → If hash matches: status → completed
  → If hash doesn't match: status → failed → resets to pending
  ← 200
```

Signaling (WebRTC offers/answers) and the relay fallback are handled via WebSocket and the relay endpoint — see Transfer Mechanics below.

---

## Auth Integration

### Token Verification (Go API)

```go
import "github.com/lestrrat-go/jwx/v2/jwk"
import "github.com/lestrrat-go/jwx/v2/jwt"

cache := jwk.NewCache(ctx)
cache.Register(authURL + "/.well-known/jwks", jwk.WithRefreshInterval(1*time.Hour))

func authenticate(r *http.Request) (userID string, err error) {
    token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
    keyset, _ := cache.Get(ctx, authURL+"/.well-known/jwks")
    parsed, err := jwt.Parse([]byte(token), jwt.WithKeySet(keyset), jwt.WithIssuer(authURL))
    if err != nil { return "", ErrUnauthorized }
    return parsed.Subject(), nil
}
```

### User Identity

The JWT `sub` claim is used directly as `user_id` in all tables. No user table — the Auth service is the source of truth for user existence.

---

## WebSocket Protocol

Connection uses a single-use ticket (not raw JWT in URL):
1. Client calls `POST /api/ws/ticket` with Bearer JWT → receives `{ticket, expires_in: 30}`
2. Client connects to `wss://api.domain.com/ws?ticket=<ticket>&device=<device_id>`
3. Server validates ticket (must exist, not expired, not used) and immediately invalidates it
4. Connection established — server associates it with the device

One connection per device.

### Server → Client Messages

```json
{"type": "job:new", "data": {"request_id": "...", "file_name": "...", "file_hash": "...", "requester_device": "..."}}
{"type": "transfer:complete", "data": {"request_id": "..."}}
{"type": "transfer:failed", "data": {"request_id": "...", "reason": "..."}}
{"type": "device:online", "data": {"device_id": "...", "device_name": "..."}}
{"type": "device:offline", "data": {"device_id": "...", "device_name": "..."}}
{"type": "signal:offer", "data": {"request_id": "...", "sdp": "...", "ice_candidates": [...]}}
{"type": "signal:answer", "data": {"request_id": "...", "sdp": "...", "ice_candidates": [...]}}
{"type": "signal:ice", "data": {"request_id": "...", "candidate": "..."}}
{"type": "relay:start", "data": {"request_id": "..."}}
```

### Client → Server Messages

```json
{"type": "ping"}
{"type": "signal:offer", "data": {"request_id": "...", "sdp": "...", "ice_candidates": [...]}}
{"type": "signal:answer", "data": {"request_id": "...", "sdp": "...", "ice_candidates": [...]}}
{"type": "signal:ice", "data": {"request_id": "...", "candidate": "..."}}
{"type": "relay:request", "data": {"request_id": "..."}}
```

WebSocket handles signaling for WebRTC + notifications. All catalog mutations still go through REST.

---

## Transfer Mechanics

### Primary: WebRTC (Peer-to-Peer)

File bytes flow directly between browsers. The server only relays signaling messages (~1KB).

```
Source browser ◄────── DataChannel (direct) ──────► Requester browser
                              │
                     Server only handles:
                     1. Signal offer/answer/ICE via WebSocket
                     2. Zero file bytes
```

### Transfer Flow

1. Source accepts request → status: matched
2. Source creates WebRTC peer connection + data channel
3. Source generates SDP offer + ICE candidates
4. Source sends `signal:offer` via WebSocket → server forwards to requester
5. Requester creates answer → sends `signal:answer` via WebSocket → server forwards to source
6. ICE candidates trickle via `signal:ice` messages
7. DataChannel opens → source reads file, streams bytes directly to requester
8. Requester hashes received bytes → calls `POST /transfers/complete`

### Fallback: Server Relay

If WebRTC connection fails (strict NAT, corporate firewalls, etc.), fall back to relaying through the server.

**When to fall back**: if ICE negotiation doesn't produce a connected DataChannel within 10 seconds, the client sends `relay:request` via WebSocket. Server responds with `relay:start` to both peers.

```
POST   /api/transfers/upload    {request_id}
  → Content-Type: application/octet-stream
  → Chunked transfer encoding
  → Server pipes bytes directly to requester via io.Copy (~64KB buffer)
  ← 200

GET    /api/transfers/download  {request_id}
  → Blocks until source starts uploading
  ← Content-Type: application/octet-stream, chunked response
```

```go
func handleRelay(requestID string) {
    pr, pw := io.Pipe()
    // Source writes to pw via POST /transfers/upload
    // Requester reads from pr via GET /transfers/download
}
```

### Relay Bandwidth Limits

Since the server relay uses shared server bandwidth, per-user limits apply:

- **10 GB per user per day** relayed through server
- **3 concurrent relay transfers** per user
- WebRTC transfers have no server-side limits (bytes don't touch the server)

These limits only apply to the fallback relay path — not to WebRTC transfers.

### Failure Handling

| Failure | Behavior |
|---------|----------|
| WebRTC connection fails | Fall back to server relay |
| Source disconnects mid-transfer | Status → pending, another source can accept |
| Requester disconnects mid-transfer | Status → pending |
| Hash mismatch on complete | Status → pending, source may need to re-declare |
| Neither device online | Request stays pending indefinitely |
| Source accepts but never starts (timeout) | After 60s, status → pending, another source can accept |

---

## Folder Behavior

- Folders are virtual organization — purely metadata
- Nested up to 20 levels deep, max 500 folders per user
- A file belongs to one folder (or root if folder_id is NULL)
- Moving a file = updating folder_id
- Deleting a folder: API moves all contents (files + subfolders) to the parent folder first, then deletes the empty folder (DB enforces RESTRICT — can't delete a folder with children)
- Folder names unique within the same parent for the same user
- Empty folders are allowed

---

## Revocation and Recycle Bin

Revocation is a property of individual **sources**, not of files. A file is just a catalog entry — sources are what's revocable.

### Revoke
```
POST /api/files/revoke {hash, device_id?}
```
- If `device_id` omitted: revokes ALL sources for this file
- If `device_id` provided: revokes just that one source
- Sets `revoked_at` and `expires_at` on affected sources
- Cancels pending requests if no active sources remain
- After 7 days per source: cleanup job hard-deletes that source row
- If all sources are deleted, the file row is also deleted

### Restore
```
POST /api/trash/restore {hash, device_id?}
```
- Clears `revoked_at` and `expires_at` on the specified source (or all if no device_id)
- Source becomes active again immediately

### Recycle Bin View

```
┌────────────────────────────────────────────────────────────┐
│  Recycle Bin                                               │
├────────────────────────────────────────────────────────────┤
│  photo.zip (4.2MB)                                         │
│    Revoked: Laptop (5 days left), Phone (3 days left)      │
│    Active: Desktop                                         │
│    [Restore Laptop] [Restore Phone] [Restore All]          │
│                                                            │
│  thesis.pdf (2.1MB)                                        │
│    Revoked: Desktop (6 days left)                          │
│    Active: none                                            │
│    [Restore Desktop]                                       │
└────────────────────────────────────────────────────────────┘
```

### Automatic Cleanup
- Background job runs hourly
- Deletes source rows where `expires_at < NOW()`
- If a file has zero sources remaining (all expired), deletes the file row too
- Users can also manually delete revoked sources via `POST /api/trash/delete`

### Re-declaring a revoked source
If a user declares a file from a device that already has a revoked source for it, the source is restored automatically (same as explicit restore).

---

## Security

| Concern | Approach |
|---------|----------|
| User auth | JWT from Auth service, verified via JWKS |
| User isolation | All queries scoped by user_id from JWT `sub` |
| File integrity | SHA-256 verified by receiver post-transfer |
| Transport | HTTPS + WSS with TLS everywhere |
| WebSocket auth | Single-use ticket, not JWT in URL |
| Accidental revocation | 7-day retention on revoked sources; restore anytime |
| CSRF | Bearer token auth, not cookies |

### Limits

- 10 devices per user
- 10,000 files per user
- 20 folder depth, 500 folders per user
- Hash must be valid 64-char hex, name max 255 chars

---

## Design Decisions and Trade-offs

| Decision | Trade-off |
|----------|-----------|
| WebRTC primary, server relay fallback | P2P keeps server load near zero; relay fallback ensures it works behind strict NATs at the cost of server bandwidth (rate-limited) |
| No file storage on server | Zero hosting cost for data, but both parties must be online simultaneously |
| No auto-declare on download | User controls what they're sources for, but requires manual action to increase availability |
| Revocation on sources, not files | Granular control (revoke from one device, keep others); slightly more complex model |
| 7-day retention with optional manual delete | Protects against accidental revocation by default; users can still permanently delete from trash immediately if desired |
| Declarations permanent until revoked | Files never disappear unexpectedly, but stale entries possible if user forgets to revoke |
| Postgres over SQLite | Needed for multi-user concurrency; Neon free tier sufficient |
| WebSocket for notifications | Real-time UX, but adds connection state management complexity |

---

## Potential Issues and Mitigations

### 1. Stale Declarations
**Problem**: User declares a file, deletes it locally, never revokes. Fulfillment will always fail from that source.

**Mitigation**: After N consecutive failed fulfillments from a source, surface a warning in the UI ("this source may be stale — revoke it?").

### 2. WebSocket Reconnection
**Problem**: Flaky networks cause frequent disconnects. Device flickers online/offline.

**Mitigation**: 30-second grace period before marking offline. Client auto-reconnects with exponential backoff.

### 3. Large File Hashing in Browser
**Problem**: Hashing a large file in a Web Worker takes time.

**Mitigation**: Stream-hash using SubtleCrypto with `File.slice()`. Show progress bar. Constant memory usage regardless of file size.

### 4. Single Point of Failure
**Problem**: Render instance goes down = entire system unavailable (catalog + signaling). Active WebRTC transfers would continue (already connected) but no new transfers can start.

**Mitigation**: Acceptable for v1 portfolio project. For production: multiple instances behind a load balancer.

---

## v1 Scope

1. **Go server** on Render:
   - JWT verification via JWKS
   - REST API: devices, folders, files, sources, requests, trash
   - WebSocket for presence, notifications, and WebRTC signaling
   - Server relay fallback (`io.Pipe` + `io.Copy`) with per-user bandwidth limits
   - Background cleanup job for expired sources (hourly)
2. **PostgreSQL** on Neon free tier
3. **Next.js web UI** on Vercel:
   - Login via Auth service
   - File catalog with folder navigation
   - Declare files (drag-and-drop, file picker, Web Worker hashing)
   - Request files, view pending requests
   - Fulfill requests (re-select file, verify hash, WebRTC transfer)
   - Automatic fallback to server relay if P2P fails
   - Recycle bin (view revoked sources, restore individually or all)
   - WebSocket connection for real-time status

## v2

- Chunked/resumable transfers (4MB chunks, per-chunk hashing)
- Resume from different source device
- Transfer progress bar with byte count
- Multiple concurrent transfers
- Bulk declare (select many files)
- Search/filter in catalog
- Transfer history log
- File preview metadata (type, thumbnail for images)
