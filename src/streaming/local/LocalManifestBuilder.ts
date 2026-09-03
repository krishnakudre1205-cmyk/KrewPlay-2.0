import { MovieRendition } from '../../types';

export interface SourceMediaInfo {
  width: number;
  height: number;
  bitrate?: number;
  duration?: number;
}

export interface RepresentationLadderTarget {
  resolution: '360p' | '480p' | '720p' | '1080p';
  width: number;
  height: number;
  bitrate: number;
}

export class LocalManifestBuilder {
  private static readonly LADDER_DEFS: RepresentationLadderTarget[] = [
    { resolution: '360p', width: 640, height: 360, bitrate: 600000 },
    { resolution: '480p', width: 854, height: 480, bitrate: 1200000 },
    { resolution: '720p', width: 1280, height: 720, bitrate: 2500000 },
    { resolution: '1080p', width: 1920, height: 1080, bitrate: 4500000 },
  ];

  public static calculateTargetLadder(sourceInfo: SourceMediaInfo): RepresentationLadderTarget[] {
    const sourceHeight = sourceInfo.height || 1080;
    
    // Filter targets: ONLY include resolutions <= source resolution to prevent fake upscaling
    const validTargets = this.LADDER_DEFS.filter((target) => target.height <= sourceHeight);

    // Always include at least 360p if source is lower
    if (validTargets.length === 0) {
      return [this.LADDER_DEFS[0]];
    }

    return validTargets;
  }

  public static buildRenditionObject(target: RepresentationLadderTarget, blobUrl: string): MovieRendition {
    return {
      resolution: target.resolution,
      width: target.width,
      height: target.height,
      bitrate: target.bitrate,
      manifestUrl: blobUrl,
    };
  }
}
