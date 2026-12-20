import { IMovieSource } from './MovieSource';
import { UploadedMovieSource } from './UploadedMovieSource';
import { RemoteUrlSource } from './RemoteUrlSource';
import { LocalFileSource } from './LocalFileSource';
import { YouTubeSource } from './YouTubeSource';
import { LanMovieSource } from './LanMovieSource';
import { MovieSourceConfig } from '../../types';

export class MovieSourceFactory {
  public static createSource(config: MovieSourceConfig): IMovieSource {
    const subtitles = config.subtitles || [];
    const audioTracks = config.audioTracks || [];

    switch (config.sourceType) {
      case 'upload':
        return new UploadedMovieSource(
          config.id,
          config.title,
          config.sourceUrl || '',
          config.manifestUrl || null,
          config.processingStatus || 'ready_original_only',
          config.renditions || [],
          subtitles,
          audioTracks,
          config.isOriginalPlayable !== undefined ? config.isOriginalPlayable : true,
          config.isInstantPlayReady,
          config.playableUrl || null
        );

      case 'url':
        return new RemoteUrlSource(
          config.id,
          config.title,
          config.sourceUrl || '',
          config.renditions || [],
          subtitles,
          audioTracks
        );

      case 'local':
        return new LocalFileSource(
          config.id,
          config.localFile,
          config.renditions || [],
          subtitles,
          audioTracks,
          config.title,
          config.sourceUrl
        );

      case 'lan':
        return new LanMovieSource(
          config.id,
          config.title,
          config.sourceUrl || '',
          config.renditions || [],
          subtitles,
          audioTracks
        );

      case 'youtube':
        return new YouTubeSource(
          config.id,
          config.title,
          config.videoId || '',
          config.originalUrl || config.sourceUrl,
          subtitles,
          audioTracks
        );

      default:
        throw new Error(`Unsupported movie source type: ${config.sourceType}`);
    }
  }
}
