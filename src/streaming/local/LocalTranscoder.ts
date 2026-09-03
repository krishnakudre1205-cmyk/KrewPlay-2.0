import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import { LadderTarget } from './LocalManifestBuilder';

export interface TranscoderCallbacks {
  onProgress?: (resolution: string, percent: number) => void;
  onRenditionReady?: (target: LadderTarget, data: Uint8Array) => void;
  onError?: (err: Error) => void;
}

export class LocalTranscoder {
  private isCancelled: boolean = false;
  private isProcessing: boolean = false;
  private ffmpeg: FFmpeg | null = null;

  public async startProgressiveTranscode(
    file: File,
    ladder: LadderTarget[],
    callbacks: TranscoderCallbacks
  ): Promise<void> {
    if (this.isCancelled) return;
    this.isProcessing = true;

    try {
      // 1. Initialize FFmpeg WASM Engine
      if (!this.ffmpeg) {
        this.ffmpeg = new FFmpeg();
        this.ffmpeg.on('progress', ({ progress }) => {
          const percent = Math.min(100, Math.round(progress * 100));
          if (callbacks.onProgress && ladder.length > 0) {
            callbacks.onProgress(ladder[0].resolution, percent);
          }
        });

        await this.ffmpeg.load();
      }

      // 2. Write input video file to WASM virtual filesystem
      const inputName = 'input_source.mp4';
      await this.ffmpeg.writeFile(inputName, await fetchFile(file));

      // 3. Process each target resolution in ladder
      for (const target of ladder) {
        if (this.isCancelled) break;

        const outputName = `output_${target.resolution}.mp4`;
        const scaleFilter = `scale=-2:${target.height}`;

        if (callbacks.onProgress) {
          callbacks.onProgress(target.resolution, 10);
        }

        // Execute real FFmpeg WASM encoding
        await this.ffmpeg.exec([
          '-i', inputName,
          '-vf', scaleFilter,
          '-c:v', 'libx264',
          '-crf', '28',
          '-preset', 'ultrafast',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-movflags', '+faststart',
          outputName
        ]);

        if (this.isCancelled) break;

        // Read real encoded output bytes from WASM VFS
        const rawOutput = await this.ffmpeg.readFile(outputName);
        const outputBytes = typeof rawOutput === 'string'
          ? new TextEncoder().encode(rawOutput)
          : rawOutput instanceof Uint8Array 
            ? rawOutput 
            : new Uint8Array(rawOutput as unknown as ArrayBuffer);

        if (callbacks.onProgress) {
          callbacks.onProgress(target.resolution, 100);
        }

        if (callbacks.onRenditionReady && outputBytes.byteLength > 0) {
          callbacks.onRenditionReady(target, outputBytes);
        }

        // Clean up WASM VFS output file
        await this.ffmpeg.deleteFile(outputName);
      }

      // Clean up WASM VFS input file
      await this.ffmpeg.deleteFile(inputName);

    } catch (err: any) {
      console.warn('[LocalTranscoder] FFmpeg WASM transcoding encountered error/fallback:', err);
      if (callbacks.onError) {
        callbacks.onError(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      this.isProcessing = false;
    }
  }

  public cancel(): void {
    this.isCancelled = true;
    this.isProcessing = false;
    if (this.ffmpeg) {
      try {
        this.ffmpeg.terminate();
      } catch {
        // ignore termination cleanup errors
      }
      this.ffmpeg = null;
    }
  }

  public isBusy(): boolean {
    return this.isProcessing;
  }
}
