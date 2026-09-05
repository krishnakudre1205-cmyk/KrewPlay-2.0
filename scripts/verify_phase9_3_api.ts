import { createRequire } from 'module';
import path from 'path';
const requireServer = createRequire(path.resolve('server/package.json'));
const request = requireServer('supertest');
import { app } from '../server/src/server.js';
import { db } from '../server/src/config/db.js';

async function verifyBackendConnection() {
  console.log('===============================================================');
  console.log('TASK 5 — APPLICATION BACKEND API TURSO CLOUD VERIFICATION');
  console.log('===============================================================');

  const testSuffix = Date.now();
  const username = `api_user_${testSuffix}`;
  const email = `api_${testSuffix}@krewplay.test`;
  const password = 'Password@123';

  console.log('  * 1. Testing POST /api/auth/register against Turso Cloud...');
  const regRes = await request(app)
    .post('/api/auth/register')
    .send({ username, email, password });

  if (regRes.status !== 201 || !regRes.body.token) {
    throw new Error(`Registration failed via API: status ${regRes.status}, ${JSON.stringify(regRes.body)}`);
  }
  const userId = regRes.body.user.id;
  const token = regRes.body.token;
  console.log(`    - [PASS] User registered via API! ID: ${userId}`);

  console.log('  * 2. Testing POST /api/auth/login against Turso Cloud...');
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ username, password });

  if (loginRes.status !== 200 || !loginRes.body.token) {
    throw new Error(`Login failed via API: status ${loginRes.status}`);
  }
  console.log('    - [PASS] Login authenticated via API!');

  console.log('  * 3. Testing GET /api/movies against Turso Cloud...');
  const moviesRes = await request(app)
    .get('/api/movies')
    .set('Authorization', `Bearer ${token}`);

  if (moviesRes.status !== 200 || !Array.isArray(moviesRes.body)) {
    throw new Error(`GET /api/movies failed: status ${moviesRes.status}`);
  }
  console.log(`    - [PASS] GET /api/movies succeeded! Total movies found: ${moviesRes.body.length}`);

  console.log('  * 4. Testing Zero Secret Leaks in API response...');
  const resStr = JSON.stringify({ reg: regRes.body, login: loginRes.body, movies: moviesRes.body });
  const authToken = process.env.TURSO_AUTH_TOKEN || '';
  if (authToken && resStr.includes(authToken)) {
    throw new Error('TURSO_AUTH_TOKEN leaked in API response!');
  }
  console.log('    - [PASS] Zero database secrets leaked in API responses.');

  console.log('  * 5. Cleaning up API test user from Turso Cloud...');
  await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [userId] });
  const check = await db.execute({ sql: 'SELECT COUNT(*) as c FROM users WHERE id = ?', args: [userId] });
  if (Number(check.rows[0].c) !== 0) throw new Error('User was not cleaned up');
  console.log('    - [PASS] API test user cleaned up from Turso Cloud (0 remnants).');

  console.log('\nTASK 5 VERIFIED PASS: Backend is fully connected to Turso Cloud!');
}

verifyBackendConnection().catch((err) => {
  console.error('\nTASK 5 FAILED:', err);
  process.exit(1);
});
