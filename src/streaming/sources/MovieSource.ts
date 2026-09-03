import { MovieSourceType, MovieRendition } from '../../types';

export interface IMovieSource {
  getId(): string;
  getType(): MovieSourceType;
  getTitle(): string;
  getDescription(): string;
  getOriginalUrl(): string;
  getManifestUrl(): string | null;
  isAdaptive(): boolean;
  getRenditions(): MovieRendition[];
  prepare(): Promise<void>;
  destroy(): void;
}
