import { describe, it, expect } from 'vitest';
import { MovieSourceFactory } from './MovieSourceFactory';
import { RemoteUrlSource } from './RemoteUrlSource';

describe('MovieSource Abstraction & Factory', () => {
  it('creates UploadedMovieSource correctly via factory', () => {
    const source = MovieSourceFactory.create({
      id: 'mov_1',
      type: 'upload',
      title: 'Inception',
      videoUrl: 'http://localhost:5000/storage/inception.mp4',
    });

    expect(source.getType()).toBe('upload');
    expect(source.getTitle()).toBe('Inception');
    expect(source.getOriginalUrl()).toBe('http://localhost:5000/storage/inception.mp4');
    expect(source.isAdaptive()).toBe(false);
  });

  it('validates RemoteUrlSource URL syntax and error handling', async () => {
    expect(RemoteUrlSource.validateUrlSyntax('https://example.com/video.mp4')).toBe(true);
    expect(RemoteUrlSource.validateUrlSyntax('invalid-url-string')).toBe(false);

    const validSource = MovieSourceFactory.create({
      id: 'url_1',
      type: 'url',
      title: 'Pasted Stream',
      videoUrl: 'https://example.com/video.mp4',
    });

    await expect(validSource.prepare()).resolves.not.toThrow();

    const invalidSource = MovieSourceFactory.create({
      id: 'url_2',
      type: 'url',
      title: 'Bad Stream',
      videoUrl: 'not-a-url',
    });

    await expect(invalidSource.prepare()).rejects.toThrow('Invalid URL format');
  });

  it('instantiates LocalFileSource with instant Blob URL generation', async () => {
    // Mock Blob and URL.createObjectURL for test environment
    const mockFile = new File(['dummy video content'], 'sample.mp4', { type: 'video/mp4' });
    globalThis.URL.createObjectURL = (_blob: Blob) => `blob:http://localhost/${Math.random()}`;
    globalThis.URL.revokeObjectURL = () => {};

    const localSource = MovieSourceFactory.create({
      id: 'local_1',
      type: 'local',
      title: 'My Home Video',
      localFile: mockFile,
    });

    expect(localSource.getType()).toBe('local');
    expect(localSource.getTitle()).toBe('My Home Video');

    await localSource.prepare();
    const url = localSource.getOriginalUrl();
    expect(url).toContain('blob:');

    localSource.destroy();
  });
});
