# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Infltry** (infiletory) — a peer-to-peer file inventory where the catalog lives on the server but all file bytes live on user devices. Transfers happen via WebRTC (direct P2P) with server relay as fallback. Each user's data is fully isolated.

## Tech Stack

- **API Server**: Go, deployed on Oracle Cloud Always Free (ARM, systemd service)
- **Database**: PostgreSQL on Neon free tier, accessed via `pgx`
- **Frontend**: Next.js on Vercel
- **Auth**: External auth service (Vercel), JWT verified via JWKS using `github.com/lestrrat-go/jwx/v2`
- **Real-time**: WebSocket for presence/notifications/signaling; WebRTC DataChannel for file transfer
- **TLS**: Let's Encrypt via certbot

## Architecture

The server is stateless (except WebSocket connections). User identity comes from JWT `sub` claim — no user table exists. All DB queries are scoped by `user_id`. Device identity is tracked via `X-Device-ID` header (stored in browser localStorage).

Key data flow: catalog mutations go through REST; signaling and notifications go through WebSocket; file bytes go peer-to-peer (or through server relay if WebRTC fails within 10s).

## Key Design Constraints

- Revocation is per-source (device), not per-file. A file with all sources revoked appears in trash but persists 7 days before hard-delete.
- Re-declaring a file from a device that has a revoked source restores that source automatically.
- No file bytes are stored server-side. Both parties must be online simultaneously.
- Server relay is rate-limited: 10 GB/user/day, 3 concurrent relay transfers.
- WebSocket auth uses single-use tickets (30s expiry), not raw JWT in URL.
- Limits: 10 devices, 10,000 files, 500 folders (20 depth), per user.

## Data Model Relationships

`files` (keyed by hash+user_id) → `sources` (which devices have it) → `requests` (job board for transfers). A file exists in the catalog as long as it has any source (active or within 7-day revocation window). Folders are virtual organization only.

## Build & Run (Server)

```bash
cd server
cp .env.example .env  # fill in real values
go mod tidy
go run ./cmd/api
```

Run migrations against your Neon database manually:
```bash
psql $DATABASE_URL -f migrations/001_initial.sql
```

Required env vars: `DATABASE_URL`, `AUTH_JWKS_URL`. Optional: `ADDR` (default `:8080`).

## Transfer Flow

1. Requester posts to job board → source accepts → WebRTC signaling via WebSocket → DataChannel streams bytes → requester verifies SHA-256 hash
2. Fallback: if ICE fails in 10s, relay via `io.Pipe` (source POSTs bytes, requester GETs chunked stream)
3. Failures reset request to pending so another source can accept
