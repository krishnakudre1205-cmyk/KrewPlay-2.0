import { exec } from 'child_process';
import util from 'util';
import path from 'path';
import { MovieRepository } from '../repositories/movie.repository.js';

const execPromise = util.promisify(exec);

export interface RenditionConfig {
  resolution: '360p' | '480p' | '720p' | '1080p';
  width: number;
  height: number;
  bitrate: string;
}

const RENDITIONS: RenditionConfig[] = [
  { resolution: '360p', width: 640, height: 360, bitrate: '600k' },
  { resolution: '480p', width: 854, height: 480, bitrate: '1200k' },
  { resolution: '720p', width: 1280, height: 720, bitrate: '2500k' },
  { resolution: '1080p', width: 1920, height: 1080, bitrate: '4500k' },
];

export class VideoWorker {
  static async processVideoJob(movieId: string, inputFilePath: string): Promise<void> {
    console.log(`[VideoWorker] Starting processing job for movie: ${movieId}`);
    await MovieRepository.updateStatus(movieId, 'processing', 10);

    try {
      // Check if ffmpeg is available locally
      let hasFfmpeg = true;
      try {
        await execPromise('ffmpeg -version');
      } catch {
        hasFfmpeg = false;
        console.warn('[VideoWorker] FFmpeg CLI not found locally. Marking video ready with single representation.');
      }

      if (!hasFfmpeg) {
        await MovieRepository.updateStatus(movieId, 'ready', 100);
        return;
      }

      // Generate DASH/MSE multi-rendition segments via local FFmpeg
      const outputDir = path.dirname(inputFilePath);
      const baseName = path.basename(inputFilePath, path.extname(inputFilePath));

      for (let i = 0; i < RENDITIONS.length; i++) {
        const rend = RENDITIONS[i];
        const rendFileName = `${baseName}_${rend.resolution}.mp4`;
        const outputPath = path.join(outputDir, rendFileName);

        const cmd = `ffmpeg -y -i "${inputFilePath}" -vf "scale=${rend.width}:${rend.height}" -b:v ${rend.bitrate} -c:a copy "${outputPath}"`;
        console.log(`[VideoWorker] Transcoding ${rend.resolution}...`);
        await execPromise(cmd);

        const progress = Math.round(20 + ((i + 1) / RENDITIONS.length) * 75);
        await MovieRepository.updateStatus(movieId, 'processing', progress);
      }

      await MovieRepository.updateStatus(movieId, 'ready', 100);
      console.log(`[VideoWorker] Processing completed for movie: ${movieId}`);
    } catch (err: any) {
      console.error(`[VideoWorker] Job failed for movie ${movieId}:`, err.message);
      await MovieRepository.updateStatus(movieId, 'failed', 0);
    }
  }
}
