import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { MovieController } from '../controllers/movie.controller.js';
import { authMiddleware } from '../middleware/auth.middleware.js';

const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi', '.ts']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB max file size
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.fieldname === 'video') {
      if (file.mimetype.startsWith('video/') || ALLOWED_VIDEO_EXTS.has(ext)) {
        return cb(null, true);
      }
      return cb(new Error('Invalid video file format. Supported: MP4, WebM, MKV, MOV.'));
    }
    if (file.fieldname === 'subtitles') {
      if (ext === '.vtt' || file.mimetype === 'text/vtt') {
        return cb(null, true);
      }
      return cb(new Error('Invalid subtitle format. Only WebVTT (.vtt) files are allowed.'));
    }
    cb(null, false);
  },
});

const uploadSub = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max subtitle size
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.vtt' || file.mimetype === 'text/vtt') {
      return cb(null, true);
    }
    return cb(new Error('Invalid subtitle format. Only WebVTT (.vtt) files are allowed.'));
  },
});

const router = Router();

// Public Read Routes
router.get('/', MovieController.listMovies);
router.get('/:id', MovieController.getMovieById);

// Protected Mutation Routes
router.post(
  '/upload',
  authMiddleware,
  upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'subtitles', maxCount: 10 },
  ]),
  MovieController.uploadMovie
);

router.post('/:id/subtitles', authMiddleware, uploadSub.single('subtitle'), MovieController.uploadSubtitle);

router.delete('/:id', authMiddleware, MovieController.deleteMovie);

export default router;
