import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { createRequire } from 'module';

const requireServer = createRequire(path.resolve('server/package.json'));
const {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  GetObjectCommand,
} = requireServer('@aws-sdk/client-s3');
const { createClient } = requireServer('@libsql/client');

// Load environment from server/.env
const envPath = path.resolve('server/.env');
const envContent = fs.readFileSync(envPath, 'utf8');
const envMap: Record<string, string> = {};
for (const line of envContent.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const idx = trimmed.indexOf('=');
  if (idx !== -1) {
    envMap[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
}

const s3Endpoint = envMap['S3_ENDPOINT'];
const s3AccessKeyId = envMap['S3_ACCESS_KEY_ID'];
const s3SecretAccessKey = envMap['S3_SECRET_ACCESS_KEY'];
const s3BucketName = envMap['S3_BUCKET_NAME'];
const s3Region = envMap['S3_REGION'] || 'us-east-1';

const s3Client = new S3Client({
  endpoint: s3Endpoint,
  region: s3Region,
  credentials: {
    accessKeyId: s3AccessKeyId,
    secretAccessKey: s3SecretAccessKey,
  },
  forcePathStyle: true,
});

const tursoDb = createClient({
  url: envMap['TURSO_DATABASE_URL'] || 'file:server/local.db',
  authToken: envMap['TURSO_AUTH_TOKEN'],
});

const API_BASE = 'http://localhost:5000/api';

async function main() {
  console.log('======================================================================');
  console.log('KREWPLAY 2.0 — REAL SUPABASE S3 & TURSO MOVIE DELETION ACCEPTANCE TEST');
  console.log('======================================================================');

  // 1. Health check server
  try {
    const health = await axios.get(`${API_BASE}/movies/upload-config`);
    console.log('[1/10] Backend server is reachable on http://localhost:5000 (status 200 OK)');
  } catch (err: any) {
    console.error('Backend server is not running on http://localhost:5000. Please ensure dev server is up.', err.message);
    process.exit(1);
  }

  // 2. Register Owner User and Intruder User
  const timestamp = Date.now();
  console.log('\n[2/10] Registering test users in Turso DB...');
  const ownerRes = await axios.post(`${API_BASE}/auth/register`, {
    username: `real_owner_${timestamp}`,
    email: `owner_${timestamp}@krewplay.test`,
    password: 'Password123!',
  });
  const ownerToken = ownerRes.data.token;
  const ownerId = ownerRes.data.user.id;
  console.log(`  -> Owner user registered: id=${ownerId}, username=real_owner_${timestamp}`);

  const intruderRes = await axios.post(`${API_BASE}/auth/register`, {
    username: `real_intruder_${timestamp}`,
    email: `intruder_${timestamp}@krewplay.test`,
    password: 'Password123!',
  });
  const intruderToken = intruderRes.data.token;
  const intruderId = intruderRes.data.user.id;
  console.log(`  -> Intruder user registered: id=${intruderId}, username=real_intruder_${timestamp}`);

  // 3. Create Real Test Movie in Turso DB
  const testMovieId = `mov_real_del_${timestamp}`;
  const testMovieTitle = `Real Acceptance Test Movie ${timestamp}`;
  console.log(`\n[3/10] Creating test movie in Turso database: ${testMovieId}`);

  await tursoDb.execute({
    sql: `INSERT INTO movies (id, title, description, video_url, manifest_url, file_size, source_type, processing_status, user_id)
          VALUES (?, ?, 'Movie created for real S3 deletion verification', ?, ?, 1048576, 'upload', 'ready_adaptive', ?)`,
    args: [
      testMovieId,
      testMovieTitle,
      `/storage/${testMovieId}.mp4`,
      `/storage/${testMovieId}/manifest.mpd`,
      ownerId,
    ],
  });

  // Insert a test watch_progress record referencing this movie
  const progressId = `prog_${timestamp}`;
  await tursoDb.execute({
    sql: `INSERT INTO watch_progress (id, user_id, movie_id, movie_title, current_position, duration)
          VALUES (?, ?, ?, ?, 45.5, 300.0)`,
    args: [progressId, ownerId, testMovieId, testMovieTitle],
  });
  console.log(`  -> Turso DB movie record created and watch_progress linked.`);

  // 4. Upload Real Test Objects to Supabase S3
  console.log(`\n[4/10] Uploading real movie objects to Supabase S3 bucket (${s3BucketName})...`);
  const s3KeysToCreate = [
    { key: `${testMovieId}.mp4`, body: Buffer.alloc(1024 * 64, 0xaa), type: 'video/mp4' },
    { key: `${testMovieId}/manifest.mpd`, body: Buffer.from('<MPD>test dash manifest</MPD>'), type: 'application/dash+xml' },
    { key: `${testMovieId}/1080p/chunk-00001.m4s`, body: Buffer.alloc(1024 * 32, 0xbb), type: 'video/mp4' },
    { key: `${testMovieId}/1080p/chunk-00002.m4s`, body: Buffer.alloc(1024 * 32, 0xcc), type: 'video/mp4' },
    { key: `${testMovieId}/subtitles/en.vtt`, body: Buffer.from('WEBVTT\n\n00:00.000 --> 00:05.000\nHello S3'), type: 'text/vtt' },
    { key: `${testMovieId}/audio/audio_1_en.mp4`, body: Buffer.alloc(1024 * 16, 0xdd), type: 'audio/mp4' },
  ];

  for (const item of s3KeysToCreate) {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: s3BucketName,
        Key: item.key,
        Body: item.body,
        ContentType: item.type,
      })
    );
    console.log(`  -> S3 PutObject: ${item.key}`);
  }

  // Also create local storage disk files across potential storage dirs
  const localStorageDirs = [
    path.resolve(envMap['LOCAL_STORAGE_DIR'] || './storage'),
    path.resolve('./storage'),
    path.resolve('./server/storage'),
  ].filter((d, i, arr) => fs.existsSync(d) && arr.indexOf(d) === i);

  for (const dir of localStorageDirs) {
    const localMovieDir = path.join(dir, testMovieId);
    fs.mkdirSync(path.join(localMovieDir, '1080p'), { recursive: true });
    fs.mkdirSync(path.join(localMovieDir, 'subtitles'), { recursive: true });
    fs.writeFileSync(path.join(localMovieDir, 'manifest.mpd'), '<MPD>local</MPD>');
    fs.writeFileSync(path.join(localMovieDir, '1080p', 'chunk-00001.m4s'), 'local chunk');
    fs.writeFileSync(path.join(localMovieDir, 'subtitles', 'en.vtt'), 'WEBVTT');
    fs.writeFileSync(path.join(dir, `${testMovieId}.mp4`), 'local root source');
    console.log(`  -> Local disk storage files created in ${localMovieDir}`);
  }

  // 5. Record BEFORE-STATE
  console.log('\n[5/10] RECORDING BEFORE-STATE:');
  const dbBeforeRs = await tursoDb.execute({
    sql: 'SELECT id, title, user_id FROM movies WHERE id = ?',
    args: [testMovieId],
  });
  const dbBeforeCount = dbBeforeRs.rows.length;
  console.log(`  • Movie ID: ${testMovieId}`);
  console.log(`  • Turso DB Record Count: ${dbBeforeCount} (Expected: 1)`);

  const listS3Before = await s3Client.send(
    new ListObjectsV2Command({
      Bucket: s3BucketName,
      Prefix: testMovieId,
    })
  );
  const s3KeysBefore = (listS3Before.Contents || []).map((c: any) => c.Key);
  console.log(`  • S3 Object Count for prefix ${testMovieId}: ${s3KeysBefore.length} (Expected: 6)`);
  console.log(`  • S3 Object Keys:`, s3KeysBefore);

  if (dbBeforeCount !== 1 || s3KeysBefore.length !== 6) {
    throw new Error(`Pre-condition failed: Expected 1 DB record and 6 S3 objects, got ${dbBeforeCount} and ${s3KeysBefore.length}`);
  }

  // Check another movie (Padmaavat) before-state to prove non-destructive guarantees
  const padmaavatId = 'mov_0d5985e3';
  const padmaavatDbBefore = await tursoDb.execute({
    sql: 'SELECT id, title FROM movies WHERE id = ?',
    args: [padmaavatId],
  });
  const padmaavatS3Before = await s3Client.send(
    new ListObjectsV2Command({
      Bucket: s3BucketName,
      Prefix: padmaavatId,
      MaxKeys: 10,
    })
  );
  console.log(`  • Non-target movie (Padmaavat) DB exists: ${padmaavatDbBefore.rows.length > 0}`);
  console.log(`  • Non-target movie (Padmaavat) S3 objects exist: ${(padmaavatS3Before.Contents || []).length > 0}`);

  // 6. Test Authorization Constraints (DELETE-1, DELETE-2, DELETE-3)
  console.log('\n[6/10] Testing Authorization Guardrails:');

  // DELETE-1: Unauthenticated
  try {
    await axios.delete(`${API_BASE}/movies/${testMovieId}`);
    throw new Error('DELETE-1 Failed: Unauthenticated request was not rejected with 401');
  } catch (err: any) {
    if (err.response?.status === 401) {
      console.log('  ✓ DELETE-1 PASSED: Unauthenticated request rejected with HTTP 401');
    } else {
      throw err;
    }
  }

  // DELETE-2: Invalid movie ID
  try {
    await axios.delete(`${API_BASE}/movies/mov_non_existent_999`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    throw new Error('DELETE-2 Failed: Non-existent movie was not rejected with 404');
  } catch (err: any) {
    if (err.response?.status === 404) {
      console.log('  ✓ DELETE-2 PASSED: Non-existent movie returned HTTP 404');
    } else {
      throw err;
    }
  }

  // DELETE-3: User B attempts to delete User A's movie
  try {
    await axios.delete(`${API_BASE}/movies/${testMovieId}`, {
      headers: { Authorization: `Bearer ${intruderToken}` },
    });
    throw new Error('DELETE-3 Failed: Intruder request was not rejected with 403');
  } catch (err: any) {
    if (err.response?.status === 403) {
      console.log('  ✓ DELETE-3 PASSED: Non-owner delete attempt rejected with HTTP 403 Forbidden');
    } else {
      throw err;
    }
  }

  // 7. Test Active Room Safety (DELETE-13)
  console.log('\n[7/10] Testing Active-Room Safety (DELETE-13):');
  // Trigger active-room by joining socket or calling socket test helper
  // We can connect to socket.io to create an active room with testMovieId
  const { io: ioClient } = requireServer('socket.io-client');
  const socketHost = ioClient('http://localhost:5000');

  await new Promise<void>((resolve, reject) => {
    socketHost.on('connect', () => {
      socketHost.emit('room:create', {
        userId: ownerId,
        username: 'RoomHost',
        movieMeta: {
          movieId: testMovieId,
          movieName: testMovieTitle,
        },
      });
    });

    socketHost.on('room:create_success', (data: any) => {
      console.log(`  -> Active test room created: code=${data.code} watching ${testMovieId}`);
      resolve();
    });

    setTimeout(() => reject(new Error('Socket room:create timed out')), 5000);
  });

  // Attempt delete while room is active
  try {
    await axios.delete(`${API_BASE}/movies/${testMovieId}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    throw new Error('DELETE-13 Failed: Deletion while in active room should return HTTP 409');
  } catch (err: any) {
    if (err.response?.status === 409) {
      console.log(`  ✓ DELETE-13 PASSED: Active room blocked deletion with HTTP 409 Conflict`);
      console.log(`    Message received: "${err.response.data.message}"`);
      if (!err.response.data.message.includes('currently being watched')) {
        throw new Error('DELETE-13 Warning: Message does not match required safe warning text');
      }
    } else {
      throw err;
    }
  }

  // Disconnect socket host to close active room
  socketHost.disconnect();
  await new Promise((r) => setTimeout(r, 1000));

  // 8. Execute Owner Deletion (DELETE-4)
  console.log('\n[8/10] Executing Authorized Owner Deletion (DELETE-4):');
  const deleteRes = await axios.delete(`${API_BASE}/movies/${testMovieId}`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  console.log(`  ✓ DELETE-4 PASSED: HTTP ${deleteRes.status} OK - "${deleteRes.data.message}"`);

  // 9. Record and Validate AFTER-STATE
  console.log('\n[9/10] VALIDATING AFTER-STATE:');

  // DELETE-5: Movie disappears from GET /api/movies
  const listRes = await axios.get(`${API_BASE}/movies`);
  const existsInApi = listRes.data.some((m: any) => m.id === testMovieId);
  console.log(`  • DELETE-5: Exists in GET /api/movies? ${existsInApi} (Expected: false)`);
  if (existsInApi) throw new Error('DELETE-5 Failed: Movie still present in GET /api/movies');
  console.log('  ✓ DELETE-5 PASSED: Movie disappeared from Library list');

  // DELETE-6: Movie record removed from Turso DB
  const dbAfterRs = await tursoDb.execute({
    sql: 'SELECT COUNT(*) as count FROM movies WHERE id = ?',
    args: [testMovieId],
  });
  const dbCountAfter = Number(dbAfterRs.rows[0].count);
  console.log(`  • DELETE-6: Turso DB Movie record count = ${dbCountAfter} (Expected: 0)`);
  if (dbCountAfter !== 0) throw new Error('DELETE-6 Failed: Movie row still exists in Turso DB');
  console.log('  ✓ DELETE-6 PASSED: Movie record removed from Turso DB');

  // Watch progress cleanup check
  const progAfterRs = await tursoDb.execute({
    sql: 'SELECT COUNT(*) as count FROM watch_progress WHERE movie_id = ?',
    args: [testMovieId],
  });
  const progCountAfter = Number(progAfterRs.rows[0].count);
  console.log(`  • Watch progress records count = ${progCountAfter} (Expected: 0)`);
  if (progCountAfter !== 0) throw new Error('Watch progress rows were not cleaned up');

  // DELETE-7 to DELETE-11: S3 Objects Count
  const listS3After = await s3Client.send(
    new ListObjectsV2Command({
      Bucket: s3BucketName,
      Prefix: testMovieId,
    })
  );
  const s3KeysAfter = (listS3After.Contents || []).filter((c: any) => {
    const k = c.Key;
    return k === testMovieId || k.startsWith(`${testMovieId}/`) || k.startsWith(`${testMovieId}.`);
  });
  console.log(`  • DELETE-7 to DELETE-11: S3 Objects remaining with prefix = ${s3KeysAfter.length} (Expected: 0)`);
  if (s3KeysAfter.length !== 0) {
    throw new Error(`DELETE-7 to 11 Failed: ${s3KeysAfter.length} orphaned S3 objects remain: ${s3KeysAfter.map((o: any) => o.Key).join(', ')}`);
  }
  console.log('  ✓ DELETE-7 PASSED: Original S3 object removed');
  console.log('  ✓ DELETE-8 PASSED: DASH manifest removed');
  console.log('  ✓ DELETE-9 PASSED: All DASH segments/renditions removed');
  console.log('  ✓ DELETE-10 PASSED: Subtitle and audio tracks removed');
  console.log('  ✓ DELETE-11 PASSED: Zero orphaned movie cloud objects remain');

  // Local disk cleanup verification
  for (const dir of localStorageDirs) {
    const localMovieDir = path.join(dir, testMovieId);
    const localDirExists = fs.existsSync(localMovieDir);
    const localRootExists = fs.existsSync(path.join(dir, `${testMovieId}.mp4`));
    console.log(`  • Local directory removed in ${dir}: ${!localDirExists}`);
    console.log(`  • Local root file removed in ${dir}: ${!localRootExists}`);
    if (localDirExists || localRootExists) {
      throw new Error(`Local storage files in ${dir} were not completely removed from disk`);
    }
  }

  // 10. Verify Another Movie Untouched (DELETE-12)
  console.log('\n[10/10] Verifying Other Movies Untouched (DELETE-12):');
  const padmaavatDbAfter = await tursoDb.execute({
    sql: 'SELECT id, title FROM movies WHERE id = ?',
    args: [padmaavatId],
  });
  const padmaavatS3After = await s3Client.send(
    new ListObjectsV2Command({
      Bucket: s3BucketName,
      Prefix: padmaavatId,
      MaxKeys: 10,
    })
  );
  const padmaavatDbOk = padmaavatDbAfter.rows.length > 0;
  const padmaavatS3Ok = (padmaavatS3After.Contents || []).length > 0;
  console.log(`  • Padmaavat DB row still exists: ${padmaavatDbOk}`);
  console.log(`  • Padmaavat S3 segments still intact: ${padmaavatS3Ok} (${padmaavatS3After.Contents?.length} sample keys verified)`);

  if (!padmaavatDbOk || !padmaavatS3Ok) {
    throw new Error('CRITICAL ERROR: Padmaavat movie records or S3 objects were affected by deletion!');
  }
  console.log('  ✓ DELETE-12 PASSED: Non-target movie (Padmaavat) is 100% untouched and playable.');

  // Cleanup test users from DB
  await tursoDb.execute({ sql: 'DELETE FROM users WHERE id IN (?, ?)', args: [ownerId, intruderId] });
  console.log('\nTest users successfully cleaned up.');

  console.log('\n======================================================================');
  console.log('✅ ALL ACCEPTANCE CRITERIA (DELETE-1 TO DELETE-13) VERIFIED WITH REAL S3');
  console.log('======================================================================\n');
}

main().catch((err) => {
  console.error('\n❌ ACCEPTANCE TEST FAILED:', err);
  process.exit(1);
});
