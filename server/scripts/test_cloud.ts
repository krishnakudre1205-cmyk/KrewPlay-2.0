import { db } from '../src/config/db.js';
import { StorageService } from '../src/services/storage.service.js';
import { ListObjectsV2Command } from '@aws-sdk/client-s3';

async function testServices() {
  console.log('--- Testing Cloud Services ---');
  try {
    const res = await db.execute('SELECT 1 as connected;');
    console.log('Turso DB Test: CONNECTED (Found rows:', res.rows.length, ')');
  } catch (err: any) {
    console.error('Turso DB Error:', err.message);
  }

  try {
    const s3Active = StorageService.isS3Configured();
    console.log('S3 Configured:', s3Active);
    if (s3Active) {
      const client = StorageService.getS3Client();
      if (client) {
        const res = await client.send(
          new ListObjectsV2Command({
            Bucket: process.env.S3_BUCKET_NAME,
            MaxKeys: 1,
          })
        );
        console.log('S3 Bucket Connection Test: CONNECTED (HTTP status:', res.$metadata?.httpStatusCode, ')');
      }
    }
  } catch (err: any) {
    console.error('S3 Error:', err.message);
  }
}

testServices().then(() => process.exit(0)).catch((e) => {
  console.error(e);
  process.exit(1);
});
