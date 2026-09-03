# ₹0 Infrastructure & Cost Plan

## Overview
KrewPlay 2.0 is strictly designed to operate at **₹0 software and infrastructure cost** for development, testing, and deployment. No paid APIs, paid video transcoding services, paid databases, or paid WebRTC infrastructure are permitted.

---

## 1. Multi-Source Cost Impact Analysis

| Movie Source Mode | Processing Cost | Storage Cost | Bandwidth Cost | Zero-Cost Strategy |
| :--- | :--- | :--- | :--- | :--- |
| **1. Upload Movie** | ₹0 (Local Server FFmpeg) | ₹0 (Supabase S3 / R2 free tier / Local disk fallback) | ₹0 (Direct S3 / Local chunking) | Background server jobs queued on host CPU |
| **2. Paste Video URL** | ₹0 (No processing) | ₹0 (No server storage) | ₹0 (User fetches direct from origin URL) | Client-side HTTP Range stream; 0 server bandwidth |
| **3. Play Local File** | ₹0 (In-Browser WebWorker WASM FFmpeg) | ₹0 (Browser OPFS / IndexedDB) | ₹0 (100% On-Device Local Playback) | **Zero server load, zero cloud storage, zero network usage** |
| *Cloud Import (Future)* | ₹0 (Client OAuth direct fetch) | ₹0 (No server storage) | ₹0 (Pass-through stream) | Direct client-to-cloud stream |
| *P2P Watch (Future)* | ₹0 (No transcoding) | ₹0 (RAM / IndexedDB buffer) | ₹0 (WebRTC P2P mesh) | Peer-to-peer data channel distribution |

---

## 2. Service & Tooling Matrix

| Service / Tool | Purpose | Free Tier / Plan | Free Limit | Expected Usage | Exceeded Strategy / Fallback |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **FFmpeg (CLI & WASM)** | Video transcoding & local rendition generation | Open-source (Self-hosted & In-browser) | Unlimited | Server background jobs & local WebWorker | Runs on host server or client browser WASM |
| **Supabase S3 / Cloudflare R2** | Video segment & asset storage | Free Tier | Supabase: 1 GB / R2: 10 GB storage, 10M requests | Media file storage | Automatic local disk storage fallback (`server/storage/`) |
| **Turso / libSQL** | Relational Database | Free Tier | 9 GB storage, 500M row reads/mo | Users, movies, rooms, watch progress | Local SQLite database fallback (`server/local.db`) |
| **WebRTC Native APIs** | Realtime voice chat | Browser Native (P2P STUN) | Unlimited (Public Google STUN servers) | Peer-to-peer audio streams | STUN servers (e.g. `stun:stun.l.google.com:19302`) |
| **Vercel / Netlify** | Frontend hosting | Free Hobby Plan | 100 GB bandwidth / mo | Static React client application | Local preview / self-hosted Node server |
| **Railway / Render** | Backend API & Socket server | Free Developer Tier | 500 execution hours / mo | API & Socket server | Local Node.js server execution |
| **GitHub Actions** | CI/CD Automated Testing | Free Public/Private Repo | 2,000 runner minutes / mo | Lint, type-check, unit tests, build | Local npm scripts (`npm test`) |

---

## 3. Cost Enforcement Principles
1. **No Paid Dependencies**: No third-party APIs requiring credit card billing (e.g. Mux, AWS Transcode, Twilio, Firebase Paid).
2. **Local Fallback Readiness**: Every cloud dependency (Turso DB, S3 Storage) has a built-in zero-cost local fallback (SQLite, Local File System).
3. **Local File Offloading**: `Play Local File` operates with **₹0 server CPU, zero cloud bandwidth, and zero server storage**, serving as the ultimate zero-cost playback mode for massive video libraries.
