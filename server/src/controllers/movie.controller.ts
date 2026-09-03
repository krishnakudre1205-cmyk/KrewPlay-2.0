import { Request, Response } from 'express';
import path from 'path';
import { MovieRepository } from '../repositories/movie.repository.js';
import { StorageService } from '../services/storage.service.js';
import { VideoWorker } from '../workers/video.worker.js';
import { cryptoUtils } from '../utils/crypto.utils.js';

export class MovieController {
  static async listMovies(_req: Request, res: Response) {
    try {
      const movies = await MovieRepository.findAll();
      const formatted = movies.map((m) => {
        let renditions = [];
        if (m.renditions_json) {
          try {
            renditions = JSON.parse(m.renditions_json);
          } catch {
            renditions = [];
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
          fileSize: m.file_size,
          createdAt: m.created_at,
        };
      });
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
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }

  static async uploadMovie(req: Request, res: Response) {
    try {
      if (!req.file) {
        res.status(400).json({ message: 'No video file provided' });
        return;
      }

      const movieId = 'mov_' + cryptoUtils.generateId(8);
      const title = req.body.title || req.file.originalname;
      const description = req.body.description || '';

      const ext = path.extname(req.file.originalname);
      const filename = `${movieId}${ext}`;

      const savedUrl = await StorageService.saveFile(req.file.buffer, filename);
      const localFilePath = StorageService.getLocalFilePath(filename);

      const movie = await MovieRepository.create({
        id: movieId,
        title,
        description,
        videoUrl: savedUrl,
        fileSize: req.file.size,
        sourceType: 'upload',
      });

      // Trigger asynchronous background rendition worker
      VideoWorker.processVideoJob(movieId, localFilePath).catch((err) =>
        console.error('[MovieController] Worker background error:', err)
      );

      res.status(201).json({
        ...movie,
        processingStatus: 'uploaded',
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }

  static async deleteMovie(req: Request, res: Response) {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      await MovieRepository.delete(id);
      res.json({ message: 'Movie deleted successfully' });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }
}
