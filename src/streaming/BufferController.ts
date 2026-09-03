export class BufferController {
  private readonly targetBufferSec: number = 20;
  private readonly maxBufferSec: number = 45;

  public getBufferOccupancy(videoElement: HTMLVideoElement): number {
    if (!videoElement || videoElement.buffered.length === 0) return 0;
    const currentTime = videoElement.currentTime;
    for (let i = 0; i < videoElement.buffered.length; i++) {
      if (videoElement.buffered.start(i) <= currentTime && currentTime <= videoElement.buffered.end(i)) {
        return videoElement.buffered.end(i) - currentTime;
      }
    }
    return 0;
  }

  public shouldFetchSegment(bufferOccupancySec: number): boolean {
    return bufferOccupancySec < this.targetBufferSec;
  }

  public isBufferFull(bufferOccupancySec: number): boolean {
    return bufferOccupancySec >= this.maxBufferSec;
  }
}
