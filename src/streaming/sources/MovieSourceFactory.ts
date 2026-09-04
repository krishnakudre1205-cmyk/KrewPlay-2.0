import { IMovieSource } from './MovieSource';
import { UploadedMovieSource } from './UploadedMovieSource';
import { RemoteUrlSource } from './RemoteUrlSource';
import { LocalFileSource } from './LocalFileSource';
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
          audioTracks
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
        if (!config.localFile) {
          throw new Error('Local file is required for LocalFileSource');
        }
        return new LocalFileSource(
          config.id,
          config.localFile,
          config.renditions || [],
          subtitles,
          audioTracks
        );

      default:
        throw new Error(`Unsupported movie source type: ${config.sourceType}`);
    }
  }
}
