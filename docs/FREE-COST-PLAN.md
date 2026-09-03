# ₹0 Infrastructure & Cost Plan

## Overview
KrewPlay 2.0 is strictly designed to operate at **₹0 software and infrastructure cost** for development, testing, and deployment. No paid APIs, paid video transcoding services, paid databases, or paid WebRTC infrastructure are permitted.

---

## 1. Service & Tooling Matrix

| Service / Tool | Purpose | Free Tier / Plan | Free Limit | Expected Usage | Exceeded Strategy / Fallback |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **FFmpeg (CLI)** | Video transcoding & rendition generation | Open-source (Self-hosted) | Unlimited | Executed locally / as background task | Runs on host server CPU; queued jobs |
| **Supabase S3 / Cloudflare R2** | Video segment & asset storage | Free Tier | Supabase: 1 GB / R2: 10 GB storage, 10M requests | Media file storage | Automatic local disk storage fallback (`server/storage/`) |
| **Turso / libSQL** | Relational Database | Free Tier | 9 GB storage, 500M row reads/mo | Users, movies, rooms, watch progress | Local SQLite database fallback (`server/local.db`) |
| **WebRTC Native APIs** | Realtime voice chat | Browser Native (P2P STUN) | Unlimited (Public Google STUN servers) | Peer-to-peer audio streams | STUN servers (e.g. `stun:stun.l.google.com:19302`) |
| **Vercel / Netlify** | Frontend hosting | Free Hobby Plan | 100 GB bandwidth / mo | Static React client application | Local preview / self-hosted Node server |
| **Railway / Render** | Backend API & Socket server | Free Developer Tier | 500 execution hours / mo | API & Socket server | Local Node.js server execution |
| **GitHub Actions** | CI/CD Automated Testing | Free Public/Private Repo | 2,000 runner minutes / mo | Lint, type-check, unit tests, build | Local npm scripts (`npm test`) |

---

## 2. Cost Enforcement Principles
1. **No Paid Dependencies**: No third-party APIs requiring credit card billing (e.g. Mux, AWS Transcode, Twilio, Firebase Paid).
2. **Local Fallback Readiness**: Every cloud dependency (Turso DB, S3 Storage) has a built-in zero-cost local fallback (SQLite, Local File System).
3. **Pre-Generated Static Renditions**: Transcoding is performed asynchronously by background jobs, avoiding continuous runtime FFmpeg processes per viewer.
