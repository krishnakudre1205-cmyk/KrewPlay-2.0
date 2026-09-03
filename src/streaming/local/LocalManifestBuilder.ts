import { MovieRendition } from '../../types';

export interface SourceVideoMeta {
  width: number;
  height: number;
  durationSec: number;
}

export interface LadderTarget {
  resolution: '360p' | '480p' | '720p' | '1080p';
  width: number;
  height: number;
  bitrate: number;
}

export class LocalManifestBuilder {
  public static calculateRepresentationLadder(meta: SourceVideoMeta): LadderTarget[] {
    const aspectRatio = meta.width > 0 && meta.height > 0 ? meta.width / meta.height : 16 / 9;
    const sourceHeight = meta.height || 720;

    const ALL_LADDER: LadderTarget[] = [
      { resolution: '360p', height: 360, width: Math.round(360 * aspectRatio), bitrate: 600000 },
      { resolution: '480p', height: 480, width: Math.round(480 * aspectRatio), bitrate: 1200000 },
      { resolution: '720p', height: 720, width: Math.round(720 * aspectRatio), bitrate: 2500000 },
      { resolution: '1080p', height: 1080, width: Math.round(1080 * aspectRatio), bitrate: 4500000 },
    ];

    // STRICT NO UPSCALING RULE: Only include targets with height <= sourceHeight
    return ALL_LADDER.filter((target) => target.height <= sourceHeight);
  }

  public static buildLocalRendition(target: LadderTarget, blobUrl: string): MovieRendition {
    return {
      resolution: target.resolution,
      bitrate: target.bitrate,
      width: target.width,
      height: target.height,
      url: blobUrl,
    };
  }
}
