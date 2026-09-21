import fs from 'fs';
import path from 'path';
import http from 'http';

const BASE_URL = 'http://localhost:5000';

async function main() {
  console.log('====================================================');
  console.log('KREWPLAY 2.0 - UPLOAD LIFECYCLE VERIFICATION');
  console.log('====================================================');

  // Step 1: Authenticate / Register a user
  const username = `verifier_${Date.now()}`;
  const email = `${username}@example.com`;
  const password = 'TestVerifierPassword123!';

  console.log(`[AUTH] Registering test user: ${username}`);
  const regRes = await fetch(`${BASE_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password }),
  });

  if (!regRes.ok) {
    const errText = await regRes.text();
    throw new Error(`Registration failed (${regRes.status}): ${errText}`);
  }

  const regData = await regRes.json();
  const token = regData.token;
  const userId = regData.user.id;
  console.log(`[AUTH] User registered successfully: id=${userId}, token length=${token.length}`);

  // Step 2: Select MKV test video
  const mkvPath = path.resolve('server/storage/mov_test_3_mto4622c/test_03_hevc_aac.mkv');
  if (!fs.existsSync(mkvPath)) {
    throw new Error(`Test MKV not found at ${mkvPath}`);
  }
  const fileStats = fs.statSync(mkvPath);
  console.log(`[MEDIA] Using HEVC MKV test file: ${mkvPath}`);
  console.log(`[MEDIA] Size: ${fileStats.size} bytes (${(fileStats.size / 1024).toFixed(1)} KB)`);

  // Step 3: Perform upload with timing measurements
  const boundary = `----WebKitFormBoundary${Math.random().toString(36).substring(2)}`;
  const fileBuffer = fs.readFileSync(mkvPath);

  const prefix = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="title"\r\n\r\n` +
    `Test HEVC MKV Movie\r\n` +
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="description"\r\n\r\n` +
    `Lifecycle verification test for HEVC MKV\r\n` +
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="video"; filename="test_hevc.mkv"\r\n` +
    `Content-Type: video/x-matroska\r\n\r\n`
  );
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`);
  const totalLength = prefix.length + fileBuffer.length + suffix.length;

  console.log(`[UPLOAD] Starting authenticated upload POST /api/movies/upload...`);
  const t0 = Date.now();
  let t4 = null;
  let t6 = null;
  let responseData = null;
  let responseStatus = null;

  await new Promise((resolve, reject) => {
    const req = http.request(
      `${BASE_URL}/api/movies/upload`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': totalLength,
        },
      },
      (res) => {
        responseStatus = res.statusCode;
        t6 = Date.now();
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try {
            responseData = JSON.parse(body);
            resolve();
          } catch (e) {
            reject(new Error(`Non-JSON response (${res.statusCode}): ${body}`));
          }
        });
      }
    );

    req.on('error', reject);

    // Stream the body and track when 100% of bytes are written
    req.write(prefix);
    req.write(fileBuffer);
    req.write(suffix);
    req.end(() => {
      t4 = Date.now();
      console.log(`[T4] HTTP upload body 100% written in ${t4 - t0}ms`);
    });
  });

  const t7 = Date.now();
  console.log(`[RESPONSE] HTTP ${responseStatus} received! Total elapsed: ${t7 - t0}ms, Latency from 100% write (T6 - T4): ${t6 - t4}ms`);
  console.log(`[RESPONSE BODY]`, JSON.stringify(responseData, null, 2));

  if (responseStatus !== 201) {
    throw new Error(`Upload failed with status ${responseStatus}: ${JSON.stringify(responseData)}`);
  }

  const movieId = responseData.id;
  console.log(`[SUCCESS] Movie created with ID: ${movieId}, initial status: ${responseData.processingStatus}`);

  // Step 4: Trace Database state & background VideoWorker progress (T8 -> T13)
  console.log(`[WORKER] Polling movie ${movieId} processing status...`);
  let finalStatus = responseData.processingStatus;
  let t8 = null;
  let t13 = null;
  const pollStart = Date.now();

  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const statusRes = await fetch(`${BASE_URL}/api/movies/${movieId}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    if (!statusRes.ok) {
      console.warn(`[POLL] Status check failed: ${statusRes.status}`);
      continue;
    }
    const movie = await statusRes.json();
    finalStatus = movie.processingStatus;
    const elapsed = Date.now() - pollStart;

    if (!t8 && (finalStatus === 'processing' || finalStatus === 'ready_adaptive')) {
      t8 = Date.now();
      console.log(`[T8] VideoWorker started processing! (elapsed ${elapsed}ms)`);
    }

    console.log(`[POLL ${i+1}] Status: ${finalStatus} (${elapsed}ms) - Progress: ${movie.processingProgress || 0}%`);

    if (finalStatus === 'ready_adaptive' || finalStatus === 'ready_original_only' || finalStatus === 'failed') {
      t13 = Date.now();
      break;
    }
  }

  // Step 5: Check library visibility
  const libRes = await fetch(`${BASE_URL}/api/movies`, {
    headers: { 'Authorization': `Bearer ${token}` },
  });
  const library = await libRes.json();
  const foundInLib = library.find((m) => m.id === movieId);

  console.log('\n====================================================');
  console.log('TIMESTAMPS SUMMARY');
  console.log('====================================================');
  console.log(`T0 (Upload request starts):               ${new Date(t0).toISOString()}`);
  console.log(`T4 (Upload body reaches 100%):            ${new Date(t4).toISOString()} (+${t4 - t0}ms)`);
  console.log(`T6 (Controller returns HTTP 201):         ${new Date(t6).toISOString()} (+${t6 - t4}ms after 100%)`);
  console.log(`T7 (Client receives HTTP 201):            ${new Date(t7).toISOString()} (+${t7 - t0}ms total)`);
  if (t8) console.log(`T8 (VideoWorker processing observed):     ${new Date(t8).toISOString()}`);
  if (t13) console.log(`T13 (Movie reaches terminal status):      ${new Date(t13).toISOString()}`);
  console.log(`Final processing status:                  ${finalStatus}`);
  console.log(`Visible in user library:                  ${Boolean(foundInLib)}`);
  console.log('====================================================\n');

  if (responseStatus === 201 && (t6 - t4) < 2000 && Boolean(foundInLib)) {
    console.log('>>> VERIFICATION PASSED: Immediate HTTP 201 response confirmed without blocking on VideoWorker! <<<');
  } else {
    console.error('>>> VERIFICATION FAILED: Bottleneck detected! <<<');
  }
}

main().catch((err) => {
  console.error('[FATAL ERROR]:', err);
  process.exit(1);
});
