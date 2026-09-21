import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  ListObjectsV2CommandOutput,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3';
import { VttValidator } from '../utils/vtt.validator.js';

const STORAGE_DRIVER = process.env.STORAGE_DRIVER || 'local';
const LOCAL_STORAGE_DIR = path.resolve(process.env.LOCAL_STORAGE_DIR || './storage');
const LOCAL_STAGING_DIR = path.resolve(LOCAL_STORAGE_DIR, 'staging');

if (!fs.existsSync(LOCAL_STORAGE_DIR)) {
  fs.mkdirSync(LOCAL_STORAGE_DIR, { recursive: true });
}
if (!fs.existsSync(LOCAL_STAGING_DIR)) {
  fs.mkdirSync(LOCAL_STAGING_DIR, { recursive: true });
}

let s3Client: S3Client | null = null;

function getBucketName(): string {
  return process.env.S3_BUCKET_NAME || process.env.SUPABASE_S3_BUCKET_NAME || process.env.S3_BUCKET || 'krewplay-videos';
}

function initS3Client(): S3Client | null {
  const driver = process.env.STORAGE_DRIVER || STORAGE_DRIVER;
  const accessKey = process.env.S3_ACCESS_KEY_ID || process.env.SUPABASE_S3_ACCESS_KEY_ID;
  const secretKey = process.env.S3_SECRET_ACCESS_KEY || process.env.SUPABASE_S3_SECRET_ACCESS_KEY || '';
  const endpoint = process.env.S3_ENDPOINT || process.env.SUPABASE_S3_ENDPOINT;
  const region = process.env.S3_REGION || process.env.SUPABASE_S3_REGION || 'ap-south-1';

  if (!s3Client && (driver === 's3' || (!process.env.STORAGE_DRIVER && accessKey)) && accessKey) {
    s3Client = new S3Client({
      region,
      endpoint,
      credentials: {
        accessKeyId: accessKey,
        secretAccessKey: secretKey,
      },
      forcePathStyle: true,
    });
  }
  return s3Client;
}

// Initial attempt (in case env is already loaded)
initS3Client();

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mpd':
      return 'application/dash+xml';
    case '.mp4':
    case '.m4v':
      return 'video/mp4';
    case '.mkv':
      return 'video/x-matroska';
    case '.webm':
      return 'video/webm';
    case '.vtt':
      return 'text/vtt';
    case '.mp3':
      return 'audio/mpeg';
    case '.aac':
      return 'audio/aac';
    case '.m4a':
      return 'audio/mp4';
    case '.wav':
      return 'audio/wav';
    case '.flac':
      return 'audio/flac';
    case '.ogg':
    case '.opus':
      return 'audio/ogg';
    default:
      return 'application/octet-stream';
  }
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  mr: 'Marathi',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
  it: 'Italian',
  pt: 'Portuguese',
  ru: 'Russian',
  ar: 'Arabic',
  ta: 'Tamil',
  te: 'Telugu',
  bn: 'Bengali',
};

export function getLanguageLabel(code: string): string {
  const normalized = (code || '').toLowerCase().split(/[-_.]/)[0];
  if (LANGUAGE_NAMES[normalized]) {
    return LANGUAGE_NAMES[normalized];
  }
  if (!code) return 'Subtitles';
  return code.charAt(0).toUpperCase() + code.slice(1);
}

export interface SubtitleTrackData {
  id: string;
  label: string;
  language: string;
  src: string;
  kind: 'subtitles' | 'captions';
  default?: boolean;
}

export class StorageService {
  static isS3Configured(): boolean {
    const client = initS3Client();
    const bucket = getBucketName();
    const driver = process.env.STORAGE_DRIVER || STORAGE_DRIVER;
    return (driver === 's3' || (!process.env.STORAGE_DRIVER && !!client)) && !!client && !!bucket;
  }

  static getS3Client(): S3Client | null {
    return initS3Client();
  }

  static getStagingDir(): string {
    return LOCAL_STAGING_DIR;
  }

  /**
   * Upload a local file to S3 using streaming.
   * Files <= 10MB use standard single PutObject with stream.
   * Files > 10MB (up to 10GB+) use S3 Multipart Upload streaming in 10MB parts.
   * Zero entire-file RAM buffering is guaranteed.
   */
  static async uploadFileToS3(localFilePath: string, s3Key: string, contentType?: string): Promise<void> {
    if (!this.isS3Configured()) return;

    const bucket = getBucketName();
    const mime = contentType || getMimeType(localFilePath);
    const stat = await fs.promises.stat(localFilePath);
    const fileSize = stat.size;
    const PART_SIZE = 10 * 1024 * 1024; // 10MB per part

    if (fileSize <= PART_SIZE) {
      await s3Client!.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: s3Key,
          Body: fs.createReadStream(localFilePath),
          ContentLength: fileSize,
          ContentType: mime,
        })
      );
      return;
    }

    // Large file S3 Multipart Upload (memory bounded to 10MB part stream)
    const createRes = await s3Client!.send(
      new CreateMultipartUploadCommand({
        Bucket: bucket,
        Key: s3Key,
        ContentType: mime,
      })
    );
    const uploadId = createRes.UploadId;
    if (!uploadId) {
      throw new Error(`Failed to initiate S3 multipart upload for key ${s3Key}`);
    }

    try {
      const parts: { ETag: string; PartNumber: number }[] = [];
      const numParts = Math.ceil(fileSize / PART_SIZE);

      for (let partNumber = 1; partNumber <= numParts; partNumber++) {
        const start = (partNumber - 1) * PART_SIZE;
        const end = Math.min(start + PART_SIZE - 1, fileSize - 1);
        const partLength = end - start + 1;
        const partStream = fs.createReadStream(localFilePath, { start, end });

        const uploadPartRes = await s3Client!.send(
          new UploadPartCommand({
            Bucket: bucket,
            Key: s3Key,
            UploadId: uploadId,
            PartNumber: partNumber,
            Body: partStream,
            ContentLength: partLength,
          })
        );

        if (!uploadPartRes.ETag) {
          throw new Error(`S3 upload part ${partNumber} did not return an ETag`);
        }

        parts.push({
          ETag: uploadPartRes.ETag,
          PartNumber: partNumber,
        });
      }

      await s3Client!.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: s3Key,
          UploadId: uploadId,
          MultipartUpload: { Parts: parts },
        })
      );
    } catch (err) {
      // Clean up incomplete multipart upload on failure to prevent orphaned parts in bucket
      await s3Client!.send(
        new AbortMultipartUploadCommand({
          Bucket: bucket,
          Key: s3Key,
          UploadId: uploadId,
        })
      ).catch((abortErr) => {
        console.warn(`[StorageService] Failed to abort multipart upload for ${s3Key}:`, abortErr);
      });
      throw err;
    }
  }

  /**
   * Saves a disk-staged uploaded movie file to local storage.
   * Uses atomic rename on local filesystem (instantaneous zero-copy, <1ms, 0 RAM).
   * S3 cloud sync is handled asynchronously in the background by VideoWorker.
   */
  static async saveUploadedMovieFile(stagedFilePath: string, targetFilename: string): Promise<string> {
    const targetPath = path.join(LOCAL_STORAGE_DIR, targetFilename);
    const parentDir = path.dirname(targetPath);
    if (!fs.existsSync(parentDir)) {
      await fs.promises.mkdir(parentDir, { recursive: true });
    }

    // Atomic move on disk (instantaneous zero-copy on same drive, <1ms)
    try {
      await fs.promises.rename(stagedFilePath, targetPath);
    } catch (err: any) {
      if (err.code === 'EXDEV') {
        await fs.promises.copyFile(stagedFilePath, targetPath);
        await fs.promises.unlink(stagedFilePath);
      } else {
        throw err;
      }
    }

    return `/storage/${targetFilename.replace(/\\/g, '/')}`;
  }

  /**
   * Backwards-compatible buffer save helper (used by unit tests)
   */
  static async saveFile(fileBuffer: Buffer, filename: string): Promise<string> {
    const targetPath = path.join(LOCAL_STORAGE_DIR, filename);
    const parentDir = path.dirname(targetPath);
    if (!fs.existsSync(parentDir)) {
      await fs.promises.mkdir(parentDir, { recursive: true });
    }
    await fs.promises.writeFile(targetPath, fileBuffer);

    return `/storage/${filename.replace(/\\/g, '/')}`;
  }

  static async uploadDirectoryToS3(prefix: string, localDir: string): Promise<string[]> {
    if (!this.isS3Configured()) return [];

    const uploadedKeys: string[] = [];
    const walk = async (currentDir: string, relativePath = ''): Promise<void> => {
      const entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);
        const rel = relativePath ? `${relativePath}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(fullPath, rel);
        } else if (entry.isFile()) {
          const s3Key = `${prefix}/${rel}`.replace(/\\/g, '/');
          await this.uploadFileToS3(fullPath, s3Key, getMimeType(entry.name));
          uploadedKeys.push(s3Key);
        }
      }
    };

    await walk(localDir);
    return uploadedKeys;
  }

  static async streamS3Object(key: string, req: any, res: any): Promise<void> {
    if (!this.isS3Configured()) {
      throw new Error('S3 storage driver is not configured');
    }

    const bucket = getBucketName();
    const rangeHeader = req.headers?.range;

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      Range: rangeHeader,
    });

    const response = await s3Client!.send(command);

    res.setHeader('Content-Type', response.ContentType || getMimeType(key));
    res.setHeader('Accept-Ranges', 'bytes');

    if (response.ContentLength !== undefined) {
      res.setHeader('Content-Length', response.ContentLength);
    }

    if (response.ContentRange) {
      res.setHeader('Content-Range', response.ContentRange);
      res.status(206);
    } else {
      res.status(200);
    }

    if (response.Body instanceof Readable) {
      response.Body.pipe(res);
      req.on('close', () => {
        (response.Body as any)?.destroy?.();
      });
    } else if (response.Body && typeof (response.Body as any).pipe === 'function') {
      (response.Body as any).pipe(res);
      req.on('close', () => {
        (response.Body as any).destroy?.();
      });
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of response.Body as any) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      res.end(Buffer.concat(chunks));
    }
  }

  static async saveSubtitle(
    movieId: string,
    filename: string,
    fileBuffer: Buffer
  ): Promise<{ track: SubtitleTrackData; localPath: string }> {
    const valid = VttValidator.validate(filename, fileBuffer);
    if (!valid.valid) {
      throw new Error(valid.error || 'Invalid WebVTT file');
    }

    const safeFilename = path.basename(filename);
    const relativeStoragePath = `${movieId}/subtitles/${safeFilename}`;
    const subDir = path.join(LOCAL_STORAGE_DIR, movieId, 'subtitles');
    await fs.promises.mkdir(subDir, { recursive: true });

    const localPath = path.join(subDir, safeFilename);
    await fs.promises.writeFile(localPath, fileBuffer);

    if (this.isS3Configured()) {
      await s3Client!.send(
        new PutObjectCommand({
          Bucket: process.env.S3_BUCKET_NAME,
          Key: relativeStoragePath,
          Body: fileBuffer,
          ContentType: 'text/vtt',
        })
      );
    }

    const langCode = safeFilename.replace(/\.vtt$/i, '').toLowerCase();
    const label = getLanguageLabel(langCode);

    const track: SubtitleTrackData = {
      id: `sub_${movieId}_${langCode}`,
      label,
      language: langCode,
      src: `/storage/${relativeStoragePath}`,
      kind: 'subtitles',
      default: langCode === 'en' || langCode.startsWith('en'),
    };

    return { track, localPath };
  }

  static async listSubtitles(movieId: string): Promise<SubtitleTrackData[]> {
    const subDir = path.join(LOCAL_STORAGE_DIR, movieId, 'subtitles');
    if (!fs.existsSync(subDir)) {
      return [];
    }

    const files = await fs.promises.readdir(subDir);
    const vttFiles = files.filter((f) => f.toLowerCase().endsWith('.vtt'));

    return vttFiles.map((file) => {
      const langCode = file.replace(/\.vtt$/i, '').toLowerCase();
      return {
        id: `sub_${movieId}_${langCode}`,
        label: getLanguageLabel(langCode),
        language: langCode,
        src: `/storage/${movieId}/subtitles/${file}`,
        kind: 'subtitles',
        default: langCode === 'en' || langCode.startsWith('en'),
      };
    });
  }

  static getLocalFilePath(filename: string): string {
    return path.join(LOCAL_STORAGE_DIR, filename);
  }

  static async deleteMovieFiles(movieId: string): Promise<{ deletedS3Keys: string[]; count: number }> {
    if (!movieId || typeof movieId !== 'string' || movieId.includes('..') || movieId.includes('/') || movieId.includes('\\') || !/^[a-zA-Z0-9_-]+$/.test(movieId)) {
      throw new Error('Invalid movie ID for storage deletion');
    }
    const safeId = path.basename(movieId);
    const deletedS3Keys: string[] = [];

    // Helper to strictly match objects belonging only to this movie (preventing prefix collision with another movie)
    const isMovieObject = (key: string): boolean => {
      return key === safeId || key.startsWith(`${safeId}/`) || key.startsWith(`${safeId}.`);
    };

    const activeClient = this.getS3Client();
    if (this.isS3Configured() && activeClient) {
      try {
        const bucket = getBucketName();

        // 1. Paginated discovery of all S3 objects belonging to this movie
        let continuationToken: string | undefined = undefined;
        const allMatchingKeys: string[] = [];

        do {
          const listCmd = new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: safeId,
            ContinuationToken: continuationToken,
          });
          const listRes: ListObjectsV2CommandOutput = await activeClient.send(listCmd);

          if (listRes.Contents && listRes.Contents.length > 0) {
            for (const obj of listRes.Contents) {
              if (obj.Key && isMovieObject(obj.Key)) {
                allMatchingKeys.push(obj.Key);
              }
            }
          }

          continuationToken = listRes.IsTruncated ? listRes.NextContinuationToken : undefined;
        } while (continuationToken);

        // 2. Batch delete objects in chunks of up to 1000 (S3 API limit per DeleteObjectsCommand)
        const BATCH_SIZE = 1000;
        for (let i = 0; i < allMatchingKeys.length; i += BATCH_SIZE) {
          const batch = allMatchingKeys.slice(i, i + BATCH_SIZE);
          if (batch.length > 0) {
            const deleteCmd = new DeleteObjectsCommand({
              Bucket: bucket,
              Delete: {
                Objects: batch.map((k) => ({ Key: k })),
                Quiet: true,
              },
            });
            await activeClient.send(deleteCmd);
            deletedS3Keys.push(...batch);
          }
        }

        // 3. Post-deletion verification: verify zero movie objects remain in S3
        const verifyCmd = new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: safeId,
          MaxKeys: 10,
        });
        const verifyRes: ListObjectsV2CommandOutput = await activeClient.send(verifyCmd);
        const remainingKeys = (verifyRes.Contents || []).filter((o) => o.Key && isMovieObject(o.Key));
        if (remainingKeys.length > 0) {
          console.warn(`[StorageService] Warning: ${remainingKeys.length} objects remained after initial delete for ${safeId}, attempting second pass...`);
          const retryDeleteCmd = new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: remainingKeys.map((k) => ({ Key: k.Key! })),
            },
          });
          await activeClient.send(retryDeleteCmd);
        }
      } catch (err: any) {
        console.error(`[StorageService] S3 deletion error for movie ${safeId}:`, err.message);
        throw new Error(`Failed to delete movie storage files from S3: ${err.message}`);
      }
    }

    // Local Disk Cleanup (clean up across active storage directories and staging areas)
    try {
      const storageDirs = [
        LOCAL_STORAGE_DIR,
        path.resolve(process.cwd(), 'storage'),
        path.resolve(process.cwd(), 'server', 'storage'),
        path.resolve(process.cwd(), '..', 'storage'),
      ].filter((dir, idx, self) => fs.existsSync(dir) && self.indexOf(dir) === idx);

      for (const storageDir of storageDirs) {
        const targetDir = path.resolve(path.join(storageDir, safeId));
        if (!targetDir.startsWith(storageDir)) {
          throw new Error('Path traversal detected during storage deletion');
        }

        // Delete rendition and subtitle directory if exists
        if (fs.existsSync(targetDir)) {
          await fs.promises.rm(targetDir, { recursive: true, force: true });
        }

        // Delete any matching source file in root storage directory (e.g. mov_xxx.mp4)
        const rootFiles = await fs.promises.readdir(storageDir);
        for (const file of rootFiles) {
          if (file.startsWith(safeId + '.')) {
            const filePath = path.resolve(path.join(storageDir, file));
            if (filePath.startsWith(storageDir) && fs.existsSync(filePath)) {
              await fs.promises.unlink(filePath);
            }
          }
        }

        // Also clean up any orphan staged files matching safeId
        const stagingDir = path.join(storageDir, 'staging');
        if (fs.existsSync(stagingDir)) {
          const stagingFiles = await fs.promises.readdir(stagingDir);
          for (const file of stagingFiles) {
            if (file.includes(safeId)) {
              const stagedPath = path.resolve(path.join(stagingDir, file));
              if (stagedPath.startsWith(stagingDir) && fs.existsSync(stagedPath)) {
                await fs.promises.unlink(stagedPath);
              }
            }
          }
        }
      }
    } catch (err: any) {
      console.error(`[StorageService] Local storage deletion error for movie ${safeId}:`, err.message);
      throw new Error(`Failed to delete movie storage files from disk: ${err.message}`);
    }

    return { deletedS3Keys, count: deletedS3Keys.length };
  }
}
