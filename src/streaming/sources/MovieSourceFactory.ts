import { IMovieSource } from './MovieSource';
import { UploadedMovieSource } from './UploadedMovieSource';
import { RemoteUrlSource } from './RemoteUrlSource';
import { LocalFileSource } from './LocalFileSource';
import { MovieSourceConfig } from '../../types';

export class MovieSourceFactory {
  public static create(config: MovieSourceConfig): IMovieSource {
    switch (config.type) {
      case 'upload':
        return new UploadedMovieSource(config);
      case 'url':
        return new RemoteUrlSource(config);
      case 'local':
        return new LocalFileSource(config);
      default:
        throw new Error(`Unsupported movie source type: ${config.type}`);
    }
  }
}
