import fs from 'fs';
import path from 'path';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';

const STORAGE_DRIVER = process.env.STORAGE_DRIVER || 'local';
const LOCAL_STORAGE_DIR = path.resolve(process.env.LOCAL_STORAGE_DIR || './storage');

if (!fs.existsSync(LOCAL_STORAGE_DIR)) {
  fs.mkdirSync(LOCAL_STORAGE_DIR, { recursive: true });
}

let s3Client: S3Client | null = null;
if (STORAGE_DRIVER === 's3' && process.env.S3_ACCESS_KEY_ID) {
  s3Client = new S3Client({
    region: process.env.S3_REGION || 'us-east-1',
    endpoint: process.env.S3_ENDPOINT,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
    },
  });
}

export class StorageService {
  static async saveFile(fileBuffer: Buffer, filename: string): Promise<string> {
    if (STORAGE_DRIVER === 's3' && s3Client && process.env.S3_BUCKET_NAME) {
      const command = new PutObjectCommand({
        Bucket: process.env.S3_BUCKET_NAME,
        Key: filename,
        Body: fileBuffer,
      });
      await s3Client.send(command);
      return `${process.env.S3_ENDPOINT}/${process.env.S3_BUCKET_NAME}/${filename}`;
    }

    // Local Disk Storage Fallback
    const targetPath = path.join(LOCAL_STORAGE_DIR, filename);
    await fs.promises.writeFile(targetPath, fileBuffer);
    return `/storage/${filename}`;
  }

  static getLocalFilePath(filename: string): string {
    return path.join(LOCAL_STORAGE_DIR, filename);
  }
}
