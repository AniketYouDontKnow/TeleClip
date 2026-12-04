# TeleClip Studio — Telegram Video Browser & Clipper

A full-stack web application that logs into your personal Telegram account via MTProto, displays all your chats/groups/channels and videos, streams videos immediately over HTTP `206 Partial Content` byte ranges (without waiting for multi-GB downloads), and lets you clip segments right inside the player to **download as MP4** or **send back to Telegram** (`Saved Messages` or any chat).

## Prerequisites

- **Node.js 20+**
- **FFmpeg** on your system `PATH` (`ffmpeg -version`)
- **Telegram App Credentials** (`API ID` & `API Hash`) — free from <https://my.telegram.org> (**API development tools**). You can enter them directly on the web login screen or set them in `.env`.

## Quick Start

```bash
# Development mode (starts both API server on :3001 and Vite web UI on :5173)
npm run dev
```

Then open **<http://localhost:5173>** in your browser.

### Production Build & Single-Server Start

```bash
npm run build
npm start
```

Serves both the compiled React frontend and API at **<http://127.0.0.1:3001>**.

## Features

- **Direct Telegram MTProto Login**: Sign in with Phone + OTP (+ 2FA Cloud Password if enabled). Credentials and session string are encrypted locally at rest with **AES-256-GCM** in `.data/session.enc`.
- **All Chats & Videos**: Browse `Saved Messages`, Channels, Groups, and Direct chats with instant search, category filters, and optional scanning of uncompressed video documents (`.mkv`, `.mp4`, `.mov`).
- **Instant HTTP Range Video Streaming**: Scrub and play large Telegram videos immediately via 512 KB-aligned MTProto chunk streaming.
- **In-Player Video Clipper**:
  - Visual selection timeline, dual sliders, `[ Set Start Here` / `Set End Here ]` buttons, loop preview, and `±1s` fine-tune controls.
  - **Fast Copy** (`-c copy`) for near-instant lossless cuts, or **Accurate** (`libx264` + `aac`) for exact sub-second frame cuts.
  - **Download MP4** directly in your browser or **Send to Telegram** (`Saved Messages` or any chat) in one click.

## Scripts

- `npm test` — Run unit, Express API integration, and React UI tests
- `npm run test:coverage` — Run test suite with 80%+ coverage enforcement
- `npm run typecheck` — TypeScript check across client and server
- `npm run lint` — ESLint check across `src/` and `tests/`
- `npm run build` — Production build (`dist/` + `dist-server/`)
