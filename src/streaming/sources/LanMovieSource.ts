import { BaseMovieSource } from './MovieSource';
import { MovieRendition, SubtitleTrack, AudioTrack } from '../../types';

/**
 * Movie source for movies streamed directly from the user's PC through the
 * KrewPlay Local Network Media Server (HTTP Range requests).
 */
export class LanMovieSource extends BaseMovieSource {
  private streamUrl: string;

  constructor(
    id: string,
    title: string,
    streamUrl: string,
    renditions: MovieRendition[] = [],
    subtitles: SubtitleTrack[] = [],
    audioTracks: AudioTrack[] = []
  ) {
    super(id, title, 'lan', subtitles, audioTracks);
    this.streamUrl = streamUrl;
    this.renditions = renditions.length > 0 ? renditions : [
      {
        resolution: 'original',
        bitrate: 0,
        url: streamUrl,
      },
    ];
  }

  public getInitialPlayableUrl(): string {
    return this.streamUrl;
  }
}
