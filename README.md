# Infiletory

Transfer files between your devices — no cloud storage needed.

Think of it like AirDrop, but it works across any of your devices through the browser. Your files stay on your devices at all times; the server only remembers *which* files you have and *where* they are. When you need a file on another device, the two browsers connect directly and transfer it — no upload to a third-party server required.

## How it works

1. **Declare** a file from any device — this adds it to your personal catalog
2. **Request** that file from a different device — the request appears on all your other sessions
3. **Accept** the request from a session that has the file — the transfer starts automatically
4. The file moves directly between browsers. If a direct connection can't be established, the server relays it as a fallback.

Both devices must be online at the same time. No file data is ever stored on the server.

## Features

- File catalog with nested folders
- Direct peer-to-peer transfers (WebRTC), server relay fallback
- SHA-256 verification on every transfer
- Recycle bin with 7-day recovery window
- Multi-device — manage up to 10 sessions
- Real-time sync across all connected devices
- Mobile responsive

## Tech Stack

| Layer | Technology |
|-------|-----------|
| API | Go (Render) |
| Database | PostgreSQL (Neon) |
| Frontend | Next.js, Tailwind CSS (Vercel) |
| Auth | JWT via external auth service (JWKS) |
| Real-time | WebSocket + WebRTC DataChannel |

## Running locally

### Prerequisites

- Go 1.23+
- Node.js 18+
- PostgreSQL (Neon free tier works)

### Server

```bash
cd server
cp .env.example .env  # fill in DATABASE_URL and AUTH_JWKS_URL
go mod tidy
go run ./cmd/api
```

### Frontend

```bash
cd web
npm install
cp .env.local.example .env.local  # fill in API and auth URLs
npm run dev
```

### Database

```bash
psql $DATABASE_URL -f server/migrations/001_initial.sql
```

## Architecture

```
┌────────────────┐       JWKS        ┌───────────────┐
│  Auth Service  │◄─────────────────►│  Go API       │
│  (Vercel)      │                   │  (Render)     │
└────────────────┘                   │               │
                                     │  - catalog    │
┌────────────────┐   WebSocket +     │  - signaling  │
│  Web UI        │◄─────REST────────►│  - relay      │
│  (Next.js)     │                   │    (fallback) │
└────────────────┘                   └───────────────┘
       │         WebRTC DataChannel
       ◄──────── (direct P2P) ────────► Other browser
```

- **No file storage on the server** — bytes transfer directly between browsers
- **WebRTC primary, server relay fallback** — works behind strict NATs
- **Per-user isolation** — each user sees only their own catalog and devices
- **Stateless API** — user identity from JWT `sub` claim, no user table

## Transfer flow

1. Requester posts to job board → source accepts → server registers transfer peers
2. Source creates WebRTC offer → signaled via WebSocket → requester answers
3. DataChannel opens → source streams file bytes directly to requester
4. Requester hashes received bytes (SHA-256) → calls complete endpoint
5. **Fallback**: if ICE negotiation fails within 10s, both sides switch to server relay (`io.Pipe` stream)
6. **Failure recovery**: if transfer fails mid-stream, request resets to pending so another source can accept

## Limits

- 10 devices per user
- 10,000 files per user
- 500 folders (20 levels deep) per user
- 10 GB/day server relay bandwidth per user
- 3 concurrent relay transfers per user

## Design

See [DESIGN.md](DESIGN.md) for the full system design including data model, API spec, WebSocket protocol, and failure handling.
