import fs from 'fs';
import path from 'path';
import http from 'http';

const BASE_URL = 'http://localhost:5000';

async function main() {
  console.log('====================================================');
  console.log('KREWPLAY 2.0 - KNOWN-GOOD H.264/AAC DASH VERIFICATION');
  console.log('====================================================');

  const username = `h264_verifier_${Date.now()}`;
  const regRes = await fetch(`${BASE_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@example.com`, password: 'TestVerifierPassword123!' }),
  });

  const regData = await regRes.json();
  const token = regData.token;

  const h264Path = path.resolve('server/storage/mov_test_1_mto45op3/test_01_h264_aac.mp4');
  const fileBuffer = fs.readFileSync(h264Path);
  const boundary = `----WebKitFormBoundary${Math.random().toString(36).substring(2)}`;

  const prefix = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="title"\r\n\r\n` +
    `Known-Good H264 Movie\r\n` +
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="video"; filename="test_h264.mp4"\r\n` +
    `Content-Type: video/mp4\r\n\r\n`
  );
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`);
  const totalLength = prefix.length + fileBuffer.length + suffix.length;

  console.log('[UPLOAD] Uploading H.264 MP4...');
  let responseData = null;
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
        let body = '';
        res.on('data', (c) => body += c);
        res.on('end', () => {
          console.log(`[UPLOAD RESPONSE ${res.statusCode}]`, body);
          try {
            responseData = JSON.parse(body);
          } catch {
            responseData = { error: body };
          }
          resolve();
        });
      }
    );
    req.on('error', reject);
    req.write(prefix);
    req.write(fileBuffer);
    req.write(suffix);
    req.end();
  });

  const movieId = responseData.id;
  console.log(`[UPLOAD] Movie uploaded with ID: ${movieId}`);

  console.log('[WORKER] Waiting for ready_adaptive status...');
  let status = responseData.processingStatus;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const statusRes = await fetch(`${BASE_URL}/api/movies/${movieId}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    const movie = await statusRes.json();
    status = movie.processingStatus;
    if (status === 'ready_adaptive') break;
  }

  console.log(`[STATUS] Movie reached status: ${status}`);
  if (status !== 'ready_adaptive') {
    throw new Error(`Movie did not reach ready_adaptive: ${status}`);
  }

  // Check generated manifest and segments
  const manifestRes = await fetch(`${BASE_URL}/storage/${movieId}/manifest.mpd`);
  if (!manifestRes.ok) throw new Error(`Manifest returned ${manifestRes.status}`);
  const manifestText = await manifestRes.text();

  const hasMpd = manifestText.includes('<MPD') && manifestText.includes('mediaPresentationDuration');
  const hasInit = manifestText.includes('init-') && fs.existsSync(path.resolve(`server/storage/${movieId}/init-0.m4s`));
  const hasChunk = manifestText.includes('chunk-') && fs.existsSync(path.resolve(`server/storage/${movieId}/chunk-0-00001.m4s`));

  console.log(`[MANIFEST] Valid MPD: ${hasMpd}`);
  console.log(`[SEGMENTS] Init segment exists: ${hasInit}`);
  console.log(`[SEGMENTS] Media segment exists: ${hasChunk}`);

  if (hasMpd && hasInit && hasChunk) {
    console.log('>>> KNOWN-GOOD H.264 DASH TEST PASSED! <<<');
  } else {
    throw new Error('Verification failed!');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
