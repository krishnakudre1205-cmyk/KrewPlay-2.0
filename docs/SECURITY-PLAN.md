# KrewPlay 2.0 Security Plan

## Overview
Security in KrewPlay 2.0 is designed directly into the architecture from Phase 0. All endpoints, sockets, inputs, and media access must be explicitly authorized and validated.

---

## 1. Authentication & Authorization

### JWT Authentication Protocol
- **Tokens**: JSON Web Tokens signed with high-entropy secret (`JWT_SECRET`).
- **Expiration**: Short-lived access tokens (1 hour) with refresh mechanism or secure HTTP-only cookies.
- **Password Hashing**: Passwords salted and hashed with `bcryptjs` (work factor 10+). Never stored in plaintext.

### Protected API & Socket Middleware
- `auth.middleware.ts` validates JWT tokens on all protected REST endpoints (`/api/library`, `/api/rooms`, `/api/account`).
- `socketAuth.middleware.ts` authenticates Socket.IO connections during handshake; unauthenticated connections are dropped.
- Host authorization checked server-side for room settings and host player actions (`host_play`, `host_pause`, `host_seek`).

---

## 2. Input Validation & Request Protection

- **Zod Schema Validation**: All incoming API request bodies and socket payloads are validated against Zod schemas before processing.
- **XSS Prevention**: User chat messages and metadata fields sanitized against script injection.
- **Rate Limiting**: `express-rate-limit` configured on public endpoints (Login/Register: 5 requests/min, Chat messages: 10 messages/sec).
- **Security Headers**: `helmet` middleware enforced to set Content Security Policy (CSP), HTTP Strict Transport Security (HSTS), X-Content-Type-Options, and Frameguard.

---

## 3. Media & Storage Authorization

- **Presigned URLs**: Private video streams and asset uploads use expiring presigned S3 URLs (e.g. 15-minute validity).
- **Path Traversal Protection**: File path parameters sanitized to prevent directory traversal (`../`) attacks.
- **File Type & Size Restrictions**: Upload pipeline strictly verifies video MIME types (`video/mp4`, `video/webm`, `video/mkv`) and max file size limits.

---

## 4. Secret & Credential Handling

- **No Hardcoded Secrets**: Production keys, S3 credentials, DB tokens, and JWT secrets are loaded via environment variables (`.env`).
- **Source Control Safety**: `.env` and sensitive credential files added to `.gitignore`. `.env.example` provided as template.
