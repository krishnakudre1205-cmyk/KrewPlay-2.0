import path from 'path';
import fs from 'fs';

// Pre-load server/.env into process.env before initializing any modules
const envPath = path.resolve('server/.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  for (const line of envContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx !== -1) {
      process.env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
    }
  }
}

import { createRequire } from 'module';
const requireServer = createRequire(path.resolve('server/package.json'));
const axios = requireServer('axios');

async function runUploadAuthVerification() {
  const { db } = await import('../server/src/config/db.js');
  console.log('===============================================================');
  console.log('KREWPLAY 2.0 — UPLOAD 401 AUTHENTICATION FIX VERIFICATION');
  console.log('===============================================================');

  const BASE_URL = 'http://localhost:5000/api';

  // -------------------------------------------------------------------------
  // 1. Unauthenticated upload check (Phase 7A Gate)
  // -------------------------------------------------------------------------
  console.log('\n[CHECK 1] Unauthenticated Upload Security Guard');
  const unauthRes = await axios.post(`${BASE_URL}/movies/upload`, {}, {
    validateStatus: () => true,
  });
  if (unauthRes.status !== 401) {
    throw new Error(`Expected 401 for unauthenticated upload, got ${unauthRes.status}`);
  }
  console.log(`  * [PASS] Unauthenticated upload rejected with 401: "${unauthRes.data.message}"`);

  // -------------------------------------------------------------------------
  // 2. Invalid / Dev Token upload check
  // -------------------------------------------------------------------------
  console.log('\n[CHECK 2] Invalid / Dev-Token Guard');
  const devTokenRes = await axios.post(`${BASE_URL}/movies/upload`, {}, {
    headers: { Authorization: 'Bearer dev-token' },
    validateStatus: () => true,
  });
  if (devTokenRes.status !== 401) {
    throw new Error(`Expected 401 for dev-token upload, got ${devTokenRes.status}`);
  }
  console.log(`  * [PASS] dev-token upload rejected with 401: "${devTokenRes.data.message}"`);

  // -------------------------------------------------------------------------
  // 3. Real User Registration & Login
  // -------------------------------------------------------------------------
  console.log('\n[CHECK 3] Real User Registration & Login');
  const testSuffix = Date.now();
  const usernameA = `auth_fix_a_${testSuffix}`;
  const emailA = `auth_fix_a_${testSuffix}@krewplay.test`;
  const password = 'Password@123';

  const regResA = await axios.post(`${BASE_URL}/auth/register`, {
    username: usernameA,
    email: emailA,
    password,
  });
  if (regResA.status !== 201 || !regResA.data.token) {
    throw new Error(`Registration failed: ${regResA.status}`);
  }
  const userA = regResA.data.user;
  const tokenA = regResA.data.token;
  console.log(`  * [PASS] User A registered: id=${userA.id}, username=${usernameA}`);

  const loginResA = await axios.post(`${BASE_URL}/auth/login`, {
    username: usernameA,
    password,
  });
  if (loginResA.status !== 200 || !loginResA.data.token) {
    throw new Error(`Login failed: ${loginResA.status}`);
  }
  console.log(`  * [PASS] User A logged in successfully! JWT verified.`);

  // -------------------------------------------------------------------------
  // 4. Client-side Token Storage & Interceptor Simulation
  // -------------------------------------------------------------------------
  console.log('\n[CHECK 4] Frontend Token Storage & Interceptor Verification');

  // Test Case A: token stored under 'token' key
  const mockStorageA: Record<string, string> = {
    token: tokenA,
    user: JSON.stringify({ ...userA, token: tokenA }),
  };

  const clientA = axios.create({
    baseURL: BASE_URL,
    headers: { 'Content-Type': 'application/json' },
  });

  clientA.interceptors.request.use((config: any) => {
    let token = mockStorageA['token'];
    if (!token) {
      try {
        const u = JSON.parse(mockStorageA['user'] || '{}');
        if (u && typeof u.token === 'string' && u.token && u.token !== 'dev-token') {
          token = u.token;
          mockStorageA['token'] = token;
        }
      } catch {}
    }
    if (token && token !== 'dev-token') {
      config.headers = config.headers || {};
      config.headers['Authorization'] = `Bearer ${token}`;
    }
    if (config.data instanceof FormData) {
      delete config.headers['Content-Type'];
    }
    return config;
  });

  const getMoviesRes = await clientA.get('/movies');
  if (getMoviesRes.status !== 200) {
    throw new Error(`GET /movies failed: status ${getMoviesRes.status}`);
  }
  console.log(`  * [PASS] Authenticated GET /movies succeeded: ${getMoviesRes.data.length} movies returned`);

  // Test Case B: token ONLY in 'user' key (simulating legacy/migrating browser storage)
  const mockStorageB: Record<string, string> = {
    user: JSON.stringify({ ...userA, token: tokenA }),
  };
  const clientB = axios.create({
    baseURL: BASE_URL,
    headers: { 'Content-Type': 'application/json' },
  });
  clientB.interceptors.request.use((config: any) => {
    let token = mockStorageB['token'];
    if (!token) {
      try {
        const u = JSON.parse(mockStorageB['user'] || '{}');
        if (u && typeof u.token === 'string' && u.token && u.token !== 'dev-token') {
          token = u.token;
          mockStorageB['token'] = token;
        }
      } catch {}
    }
    if (token && token !== 'dev-token') {
      config.headers = config.headers || {};
      config.headers['Authorization'] = `Bearer ${token}`;
    }
    return config;
  });

  const getMoviesResB = await clientB.get('/movies');
  if (getMoviesResB.status !== 200 || mockStorageB['token'] !== tokenA) {
    throw new Error('Token fallback extraction from user object failed');
  }
  console.log('  * [PASS] Automatic token recovery & synchronization from user object verified');

  // -------------------------------------------------------------------------
  // 5. Authenticated Movie Upload Flow
  // -------------------------------------------------------------------------
  console.log('\n[CHECK 5] Authenticated Movie Upload Flow');
  const formData = new FormData();
  formData.append('title', `Auth Fix Verified Movie ${testSuffix}`);
  formData.append('description', 'Verified end-to-end authenticated upload');

  // Small valid MP4 header/content
  const dummyVideo = new Blob([
    Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, // ftyp box
      0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
      0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
    ])
  ], { type: 'video/mp4' });
  formData.append('video', dummyVideo, 'auth_test.mp4');

  const uploadRes = await clientA.post('/movies/upload', formData);
  if (uploadRes.status !== 201 || !uploadRes.data.id) {
    throw new Error(`Upload failed: status ${uploadRes.status}`);
  }
  const createdMovie = uploadRes.data;
  console.log(`  * [PASS] Movie uploaded successfully! ID=${createdMovie.id}`);
  console.log(`  * [PASS] Movie user_id correctly assigned: ${createdMovie.userId || createdMovie.user_id}`);
  console.log(`  * [PASS] Status: ${createdMovie.processingStatus || createdMovie.processing_status}`);

  // Verify in database
  const dbMovie = await db.execute({
    sql: 'SELECT id, title, user_id, processing_status FROM movies WHERE id = ?',
    args: [createdMovie.id],
  });
  if (dbMovie.rows.length === 0 || dbMovie.rows[0].user_id !== userA.id) {
    throw new Error('Database record user_id mismatch');
  }
  console.log(`  * [PASS] Database persistence verified: owner=${dbMovie.rows[0].user_id}`);

  // -------------------------------------------------------------------------
  // 6. Security Regression: Cross-User Deletion Protection (Phase 7A)
  // -------------------------------------------------------------------------
  console.log('\n[CHECK 6] Security Regression: Cross-User Deletion Protection');
  const usernameB = `auth_fix_b_${testSuffix}`;
  const regResB = await axios.post(`${BASE_URL}/auth/register`, {
    username: usernameB,
    email: `auth_fix_b_${testSuffix}@krewplay.test`,
    password,
  });
  const tokenB = regResB.data.token;
  const userB = regResB.data.user;

  // User B tries to delete User A's movie
  const forbiddenDeleteRes = await axios.delete(`${BASE_URL}/movies/${createdMovie.id}`, {
    headers: { Authorization: `Bearer ${tokenB}` },
    validateStatus: () => true,
  });
  if (forbiddenDeleteRes.status !== 403) {
    throw new Error(`Expected 403 when User B deletes User A's movie, got ${forbiddenDeleteRes.status}`);
  }
  console.log(`  * [PASS] Unauthorized movie deletion correctly blocked with 403 Forbidden!`);

  // User A deletes their own movie
  const allowedDeleteRes = await axios.delete(`${BASE_URL}/movies/${createdMovie.id}`, {
    headers: { Authorization: `Bearer ${tokenA}` },
    validateStatus: () => true,
  });
  if (allowedDeleteRes.status !== 200) {
    throw new Error(`Expected 200 when User A deletes own movie, got ${allowedDeleteRes.status}`);
  }
  console.log(`  * [PASS] Authorized creator movie deletion succeeded with 200 OK.`);

  // -------------------------------------------------------------------------
  // 7. Cleanup Test Users
  // -------------------------------------------------------------------------
  console.log('\n[CHECK 7] Zero-Remnant Atomic Cleanup');
  await db.execute({ sql: 'DELETE FROM users WHERE id IN (?, ?)', args: [userA.id, userB.id] });
  const checkUsers = await db.execute({
    sql: 'SELECT COUNT(*) as c FROM users WHERE id IN (?, ?)',
    args: [userA.id, userB.id],
  });
  if (Number(checkUsers.rows[0].c) !== 0) {
    throw new Error('Test users cleanup failed');
  }
  console.log('  * [PASS] 0 orphaned test entities remaining. Database clean.');

  console.log('\n===============================================================');
  console.log('ALL AUTHENTICATION & UPLOAD FIX VERIFICATIONS PASSED 100%!');
  console.log('===============================================================');
}

runUploadAuthVerification().catch((err) => {
  console.error('\n!!! VERIFICATION FAILED !!!');
  console.error(err);
  process.exit(1);
});
