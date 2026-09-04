import fs from 'fs';
import path from 'path';
import { S3Client, PutObjectCommand, DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { VttValidator } from '../utils/vtt.validator.js';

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
    const parentDir = path.dirname(targetPath);
    if (!fs.existsSync(parentDir)) {
      await fs.promises.mkdir(parentDir, { recursive: true });
    }
    await fs.promises.writeFile(targetPath, fileBuffer);
    return `/storage/${filename.replace(/\\/g, '/')}`;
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

  static async deleteMovieFiles(movieId: string): Promise<void> {
    if (!movieId || typeof movieId !== 'string' || movieId.includes('..') || movieId.includes('/') || movieId.includes('\\') || !/^[a-zA-Z0-9_-]+$/.test(movieId)) {
      throw new Error('Invalid movie ID for storage deletion');
    }
    const safeId = path.basename(movieId);

    if (STORAGE_DRIVER === 's3' && s3Client && process.env.S3_BUCKET_NAME) {
      try {
        const bucket = process.env.S3_BUCKET_NAME;
        // List and delete directory files prefix (renditions, manifest, subtitles)
        const listCmd = new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: `${safeId}/`,
        });
        const listed = await s3Client.send(listCmd);
        if (listed.Contents && listed.Contents.length > 0) {
          const deleteCmd = new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: listed.Contents.map((obj) => ({ Key: obj.Key })),
            },
          });
          await s3Client.send(deleteCmd);
        }

        // Also check any root file starting with safeId (e.g. mov_xxx.mp4)
        const rootListCmd = new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: safeId,
        });
        const rootListed = await s3Client.send(rootListCmd);
        if (rootListed.Contents && rootListed.Contents.length > 0) {
          const deleteRootCmd = new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: rootListed.Contents.map((obj) => ({ Key: obj.Key })),
            },
          });
          await s3Client.send(deleteRootCmd);
        }
        return;
      } catch (err: any) {
        console.error(`[StorageService] S3 deletion error for movie ${safeId}:`, err.message);
        throw new Error('Failed to delete movie storage files from S3');
      }
    }

    // Local Disk Driver Deletion
    try {
      const targetDir = path.resolve(path.join(LOCAL_STORAGE_DIR, safeId));
      if (!targetDir.startsWith(LOCAL_STORAGE_DIR)) {
        throw new Error('Path traversal detected during storage deletion');
      }

      // Delete rendition and subtitle directory if exists
      if (fs.existsSync(targetDir)) {
        await fs.promises.rm(targetDir, { recursive: true, force: true });
      }

      // Delete any matching source file in root storage directory (e.g. mov_xxx.mp4)
      if (fs.existsSync(LOCAL_STORAGE_DIR)) {
        const rootFiles = await fs.promises.readdir(LOCAL_STORAGE_DIR);
        for (const file of rootFiles) {
          if (file.startsWith(safeId + '.')) {
            const filePath = path.resolve(path.join(LOCAL_STORAGE_DIR, file));
            if (filePath.startsWith(LOCAL_STORAGE_DIR) && fs.existsSync(filePath)) {
              await fs.promises.unlink(filePath);
            }
          }
        }
      }
    } catch (err: any) {
      console.error(`[StorageService] Local storage deletion error for movie ${safeId}:`, err.message);
      throw new Error('Failed to delete movie storage files from disk');
    }
  }
}
