import { describe, it, expect } from 'vitest';
import { MovieSourceFactory } from '../sources/MovieSourceFactory';
import { SubtitleTrack } from '../../types';

describe('Subtitle Track Architecture & Management', () => {
  const sampleTracks: SubtitleTrack[] = [
    {
      id: 'en',
      label: 'English',
      language: 'en',
      src: '/storage/uploads/test-movie/subtitles/en.vtt',
      kind: 'subtitles',
      default: true,
    },
    {
      id: 'hi',
      label: 'Hindi',
      language: 'hi',
      src: '/storage/uploads/test-movie/subtitles/hi.vtt',
      kind: 'subtitles',
    },
    {
      id: 'mr',
      label: 'Marathi',
      language: 'mr',
      src: '/storage/uploads/test-movie/subtitles/mr.vtt',
      kind: 'subtitles',
    },
  ];

  describe('Subtitle Metadata & Track Creation', () => {
    it('creates and retains subtitle metadata in UploadedMovieSource', () => {
      const source = MovieSourceFactory.createSource({
        id: 'm1',
        title: 'Uploaded Adaptive Movie',
        sourceType: 'upload',
        sourceUrl: 'http://localhost:5000/storage/m1.mp4',
        subtitles: sampleTracks,
      });

      const subs = source.getSubtitles();
      expect(subs).toHaveLength(3);
      expect(subs[0]).toEqual({
        id: 'en',
        label: 'English',
        language: 'en',
        src: '/storage/uploads/test-movie/subtitles/en.vtt',
        kind: 'subtitles',
        default: true,
      });
      expect(subs[1].language).toBe('hi');
      expect(subs[2].language).toBe('mr');
    });

    it('creates and retains subtitle metadata in RemoteUrlSource', () => {
      const source = MovieSourceFactory.createSource({
        id: 'u1',
        title: 'Remote Stream',
        sourceType: 'url',
        sourceUrl: 'https://example.com/video.mp4',
        subtitles: [sampleTracks[0]],
      });

      const subs = source.getSubtitles();
      expect(subs).toHaveLength(1);
      expect(subs[0].id).toBe('en');
      expect(subs[0].src).toBe('/storage/uploads/test-movie/subtitles/en.vtt');
    });

    it('creates and retains subtitle metadata in LocalFileSource', () => {
      const mockFile = new File(['mock-bytes'], 'test.mp4', { type: 'video/mp4' });
      const source = MovieSourceFactory.createSource({
        id: 'l1',
        title: 'Local Movie',
        sourceType: 'local',
        localFile: mockFile,
        subtitles: [
          {
            id: 'local_sub',
            label: 'Local English',
            language: 'en',
            src: 'blob:http://localhost:5173/mock-sub',
            kind: 'subtitles',
          },
        ],
      });

      const subs = source.getSubtitles();
      expect(subs).toHaveLength(1);
      expect(subs[0].label).toBe('Local English');
      expect(subs[0].src).toContain('blob:');
      source.cleanup();
    });

    it('gracefully handles movies without subtitles (empty array)', () => {
      const source = MovieSourceFactory.createSource({
        id: 'no_subs_movie',
        title: 'Silent Movie',
        sourceType: 'upload',
        sourceUrl: 'http://localhost:5000/storage/silent.mp4',
      });

      const subs = source.getSubtitles();
      expect(subs).toBeDefined();
      expect(subs).toEqual([]);
      expect(subs.length).toBe(0);
    });
  });

  describe('HTML5 TextTrack Selection & Mode Switching Logic', () => {
    interface MockTrack {
      id: string;
      label: string;
      language: string;
      mode: string;
    }

    interface MockVideoEl {
      textTracks: {
        length: number;
        item: (index: number) => MockTrack;
        [index: number]: MockTrack;
      };
    }

    // Helper to simulate HTML5 Video textTrackList
    function createMockVideoElement(tracks: MockTrack[]): MockVideoEl {
      const textTracks: any = [...tracks];
      textTracks.item = (index: number) => tracks[index];
      return { textTracks };
    }

    // Function replicating the TextTrack activation logic in VideoPlayer.tsx
    function applySubtitleSelection(
      videoEl: MockVideoEl,
      subtitles: SubtitleTrack[],
      selectedSubtitleId: string | null
    ) {
      if (!videoEl.textTracks) return;

      for (let i = 0; i < videoEl.textTracks.length; i++) {
        const track = videoEl.textTracks[i];
        const match = subtitles.find(
          (s) => s.id === track.id || s.language === track.language || s.label === track.label
        );

        if (selectedSubtitleId && match && match.id === selectedSubtitleId) {
          track.mode = 'showing';
        } else {
          track.mode = 'disabled';
        }
      }
    }

    it('turns subtitles ON by selecting a valid track', () => {
      const mockVideo = createMockVideoElement([
        { id: 'en', label: 'English', language: 'en', mode: 'disabled' },
        { id: 'hi', label: 'Hindi', language: 'hi', mode: 'disabled' },
      ]);

      applySubtitleSelection(mockVideo as any, sampleTracks, 'en');

      expect(mockVideo.textTracks[0].mode).toBe('showing');
      expect(mockVideo.textTracks[1].mode).toBe('disabled');
    });

    it('turns subtitles OFF when selectedSubtitleId is null or empty', () => {
      const mockVideo = createMockVideoElement([
        { id: 'en', label: 'English', language: 'en', mode: 'showing' },
        { id: 'hi', label: 'Hindi', language: 'hi', mode: 'disabled' },
      ]);

      applySubtitleSelection(mockVideo as any, sampleTracks, null);

      expect(mockVideo.textTracks[0].mode).toBe('disabled');
      expect(mockVideo.textTracks[1].mode).toBe('disabled');
    });

    it('switches between subtitle languages cleanly', () => {
      const mockVideo = createMockVideoElement([
        { id: 'en', label: 'English', language: 'en', mode: 'showing' },
        { id: 'hi', label: 'Hindi', language: 'hi', mode: 'disabled' },
        { id: 'mr', label: 'Marathi', language: 'mr', mode: 'disabled' },
      ]);

      // Switch from 'en' to 'hi'
      applySubtitleSelection(mockVideo as any, sampleTracks, 'hi');
      expect(mockVideo.textTracks[0].mode).toBe('disabled');
      expect(mockVideo.textTracks[1].mode).toBe('showing');
      expect(mockVideo.textTracks[2].mode).toBe('disabled');

      // Switch from 'hi' to 'mr'
      applySubtitleSelection(mockVideo as any, sampleTracks, 'mr');
      expect(mockVideo.textTracks[0].mode).toBe('disabled');
      expect(mockVideo.textTracks[1].mode).toBe('disabled');
      expect(mockVideo.textTracks[2].mode).toBe('showing');
    });

    it('handles non-existent or unavailable subtitle track gracefully', () => {
      const mockVideo = createMockVideoElement([
        { id: 'en', label: 'English', language: 'en', mode: 'showing' },
      ]);

      // Request track 'fr' which does not exist in sampleTracks
      applySubtitleSelection(mockVideo as any, sampleTracks, 'fr');

      // No match should be 'showing'
      expect(mockVideo.textTracks[0].mode).toBe('disabled');
    });
  });
});
