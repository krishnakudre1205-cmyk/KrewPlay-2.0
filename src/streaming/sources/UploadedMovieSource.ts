import { BaseMovieSource } from './MovieSource';
import { MovieRendition } from '../../types';

export class UploadedMovieSource extends BaseMovieSource {
  private videoUrl: string;

  constructor(id: string, title: string, videoUrl: string, renditions: MovieRendition[] = []) {
    super(id, title, 'upload');
    this.videoUrl = videoUrl;
    this.renditions = renditions;

    if (this.renditions.length === 0) {
      this.renditions = [
        {
          resolution: 'original',
          bitrate: 4500000,
          url: videoUrl,
        },
      ];
    }
  }

  public getInitialPlayableUrl(): string {
    return this.videoUrl;
  }
}
