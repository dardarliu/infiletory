# Infiletory

A peer-to-peer file inventory where the catalog lives on the server but all file bytes live on user devices. Transfer files between your devices via WebRTC with server relay fallback.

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

## Tech Stack

| Component | Technology |
|-----------|-----------|
| API Server | Go |
| Database | PostgreSQL (Neon) |
| Frontend | Next.js, Tailwind CSS |
| Auth | JWT via external auth service (JWKS verification) |
| Real-time | WebSocket (presence, signaling, notifications) |
| File Transfer | WebRTC DataChannel + server relay fallback |
| Hashing | SHA-256 (streaming via hash-wasm) |

## Features

- **File catalog** with folder navigation (nested folders, create/move/delete)
- **Infile** (declare) files from any device with streaming SHA-256 hash
- **Request** files from other devices
- **WebRTC transfer** with automatic relay fallback if P2P fails, SHA-256 verified end-to-end
- **Recycle bin** with 7-day retention and manual delete
- **Session management** — remove old sessions, auto-cleanup on sign out
- **Real-time sync** across all connected devices via WebSocket
- **Mobile responsive** sidebar with toggle

## Running Locally

### Prerequisites

- Go 1.23+
- Node.js 18+
- PostgreSQL database (Neon free tier works)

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
npm run dev -- -p 3003
```

### Database

```bash
psql $DATABASE_URL -f server/migrations/001_initial.sql
```

## Deployment

- **Frontend**: Vercel
- **API**: Render (free tier, auto-HTTPS)
- **Database**: Neon (free tier)
- **Auth**: Separate auth service on Vercel

## Design

See [DESIGN.md](DESIGN.md) for the full system design including data model, API spec, WebSocket protocol, transfer mechanics, and failure handling.
