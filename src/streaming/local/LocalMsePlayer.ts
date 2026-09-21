import { MovieRendition } from '../../types';

export interface LocalMsePlayerState {
  activeRendition: MovieRendition | null;
  isSwitching: boolean;
  bufferedRanges: { start: number; end: number }[];
  lastSwitchTimeSec: number;
}

export class LocalMsePlayer {
  private activeRendition: MovieRendition | null = null;
  private isSwitching: boolean = false;

  public initialize(initialRendition: MovieRendition, videoElement: HTMLVideoElement): void {
    this.activeRendition = initialRendition;
    if (videoElement.src !== initialRendition.url) {
      videoElement.src = initialRendition.url;
    }
  }

  public async switchRendition(
    targetRendition: MovieRendition,
    videoElement: HTMLVideoElement
  ): Promise<boolean> {
    if (!targetRendition || !videoElement) return false;
    if (this.activeRendition?.url === targetRendition.url) return true;

    this.isSwitching = true;
    const savedTime = videoElement.currentTime;
    const isPlaying = !videoElement.paused;

    try {
      // Smooth local representation switch preserving currentTime playhead
      videoElement.src = targetRendition.url;
      
      // Wait for metadata loaded to restore playhead position cleanly
      await new Promise<void>((resolve) => {
        const onLoaded = () => {
          videoElement.removeEventListener('loadedmetadata', onLoaded);
          resolve();
        };
        videoElement.addEventListener('loadedmetadata', onLoaded, { once: true });
        
        // Timeout fallback if event fires immediately
        setTimeout(resolve, 300);
      });

      // Restore playhead position (NO RESTART FROM 0s!)
      videoElement.currentTime = savedTime;

      if (isPlaying) {
        try {
          await videoElement.play();
        } catch {
          // autoplay / user interaction boundary fallback
        }
      }

      this.activeRendition = targetRendition;
      return true;

    } catch (err) {
      console.warn('[LocalMsePlayer] Rendition switch failed, restoring previous:', err);
      if (this.activeRendition) {
        videoElement.src = this.activeRendition.url;
        videoElement.currentTime = savedTime;
      }
      return false;
    } finally {
      this.isSwitching = false;
    }
  }

  public getActiveRendition(): MovieRendition | null {
    return this.activeRendition;
  }

  public getIsSwitching(): boolean {
    return this.isSwitching;
  }

  public cleanup(): void {
    this.activeRendition = null;
    this.isSwitching = false;
  }
}
