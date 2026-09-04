import { Request, Response } from 'express';
import path from 'path';
import { MovieRepository } from '../repositories/movie.repository.js';
import { StorageService, SubtitleTrackData } from '../services/storage.service.js';
import { VideoWorker } from '../workers/video.worker.js';
import { cryptoUtils } from '../utils/crypto.utils.js';
import { AuthenticatedRequest } from '../middleware/auth.middleware.js';

export class MovieController {
  static async listMovies(_req: Request, res: Response) {
    try {
      const movies = await MovieRepository.findAll();
      const formatted = await Promise.all(
        movies.map(async (m) => {
          let renditions = [];
          if (m.renditions_json) {
            try {
              renditions = JSON.parse(m.renditions_json);
            } catch {
              renditions = [];
            }
          }

          let subtitles: SubtitleTrackData[] = [];
          if (m.subtitle_tracks_json) {
            try {
              subtitles = JSON.parse(m.subtitle_tracks_json);
            } catch {
              subtitles = [];
            }
          }
          if (subtitles.length === 0) {
            try {
              subtitles = await StorageService.listSubtitles(m.id);
            } catch {}
          }

          let audioTracks: any[] = [];
          if (m.audio_tracks_json) {
            try {
              audioTracks = JSON.parse(m.audio_tracks_json);
            } catch {
              audioTracks = [];
            }
          }

          return {
            id: m.id,
            title: m.title,
            description: m.description,
            videoUrl: m.video_url,
            manifestUrl: m.manifest_url,
            sourceType: m.source_type || 'upload',
            posterUrl: m.poster_url,
            processingStatus: m.processing_status || 'ready_original_only',
            processingProgress: m.processing_progress || 100,
            renditions,
            subtitles,
            audioTracks,
            fileSize: m.file_size,
            userId: m.user_id,
            createdAt: m.created_at,
          };
        })
      );
      res.json(formatted);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }

  static async getMovieById(req: Request, res: Response) {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const movie = await MovieRepository.findById(id);
      if (!movie) {
        res.status(404).json({ message: 'Movie not found' });
        return;
      }

      let renditions = [];
      if (movie.renditions_json) {
        try {
          renditions = JSON.parse(movie.renditions_json);
        } catch {
          renditions = [];
        }
      }

      let subtitles: SubtitleTrackData[] = [];
      if (movie.subtitle_tracks_json) {
        try {
          subtitles = JSON.parse(movie.subtitle_tracks_json);
        } catch {
          subtitles = [];
        }
      }
      if (subtitles.length === 0) {
        try {
          subtitles = await StorageService.listSubtitles(movie.id);
        } catch {}
      }

      let audioTracks: any[] = [];
      if (movie.audio_tracks_json) {
        try {
          audioTracks = JSON.parse(movie.audio_tracks_json);
        } catch {
          audioTracks = [];
        }
      }

      res.json({
        id: movie.id,
        title: movie.title,
        description: movie.description,
        videoUrl: movie.video_url,
        manifestUrl: movie.manifest_url,
        sourceType: movie.source_type || 'upload',
        posterUrl: movie.poster_url,
        processingStatus: movie.processing_status || 'ready_original_only',
        processingProgress: movie.processing_progress || 100,
        renditions,
        subtitles,
        audioTracks,
        userId: movie.user_id,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }

  static async uploadMovie(req: Request, res: Response) {
    try {
      let videoFile: Express.Multer.File | undefined = req.file;
      let subtitleFiles: Express.Multer.File[] = [];

      if (req.files) {
        const filesMap = req.files as { [fieldname: string]: Express.Multer.File[] };
        if (filesMap['video'] && filesMap['video'][0]) {
          videoFile = filesMap['video'][0];
        }
        if (filesMap['subtitles']) {
          subtitleFiles = filesMap['subtitles'];
        }
      }

      if (!videoFile) {
        res.status(400).json({ message: 'No video file provided' });
        return;
      }

      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;

      const movieId = 'mov_' + cryptoUtils.generateId(8);
      const title = req.body.title || videoFile.originalname;
      const description = req.body.description || '';

      const ext = path.extname(videoFile.originalname);
      const filename = `${movieId}${ext}`;

      const savedUrl = await StorageService.saveFile(videoFile.buffer, filename);
      const localFilePath = StorageService.getLocalFilePath(filename);

      // Handle optional uploaded subtitles
      const savedSubtitleTracks: SubtitleTrackData[] = [];
      for (const subFile of subtitleFiles) {
        try {
          const { track } = await StorageService.saveSubtitle(movieId, subFile.originalname, subFile.buffer);
          savedSubtitleTracks.push(track);
        } catch (subErr) {
          console.warn(`[MovieController] Skipping invalid subtitle ${subFile.originalname}:`, subErr);
        }
      }

      const movie = await MovieRepository.create({
        id: movieId,
        title,
        description,
        videoUrl: savedUrl,
        fileSize: videoFile.size,
        sourceType: 'upload',
        userId,
      });

      if (savedSubtitleTracks.length > 0) {
        await MovieRepository.updateSubtitles(movieId, JSON.stringify(savedSubtitleTracks));
      }

      // Trigger asynchronous background rendition worker
      VideoWorker.processVideoJob(movieId, localFilePath).catch((err) =>
        console.error('[MovieController] Worker background error:', err)
      );

      res.status(201).json({
        ...movie,
        processingStatus: 'uploaded',
        subtitles: savedSubtitleTracks,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }

  static async uploadSubtitle(req: Request, res: Response) {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const movie = await MovieRepository.findById(id);
      if (!movie) {
        res.status(404).json({ message: 'Movie not found' });
        return;
      }

      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;
      if (movie.user_id && movie.user_id !== userId) {
        res.status(403).json({ message: 'You do not have permission to add subtitles to this movie' });
        return;
      }

      if (!req.file) {
        res.status(400).json({ message: 'No subtitle file provided' });
        return;
      }

      const { track } = await StorageService.saveSubtitle(id, req.file.originalname, req.file.buffer);

      // Update movie record
      let currentSubs: SubtitleTrackData[] = [];
      if (movie.subtitle_tracks_json) {
        try {
          currentSubs = JSON.parse(movie.subtitle_tracks_json);
        } catch {}
      }
      currentSubs = currentSubs.filter((t) => t.language !== track.language);
      currentSubs.push(track);

      await MovieRepository.updateSubtitles(id, JSON.stringify(currentSubs));

      res.status(201).json({
        message: 'Subtitle uploaded successfully',
        subtitle: track,
        subtitles: currentSubs,
      });
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  }

  static async deleteMovie(req: Request, res: Response) {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const movie = await MovieRepository.findById(id);
      if (!movie) {
        res.status(404).json({ message: 'Movie not found' });
        return;
      }

      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user?.id;
      if (movie.user_id && movie.user_id !== userId) {
        res.status(403).json({ message: 'You do not have permission to delete this movie' });
        return;
      }

      try {
        await StorageService.deleteMovieFiles(id);
      } catch (storageErr: any) {
        console.warn(`[MovieController] Storage cleanup warning for movie ${id}:`, storageErr.message);
      }

      await MovieRepository.delete(id);
      res.json({ message: 'Movie deleted successfully' });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }
}
