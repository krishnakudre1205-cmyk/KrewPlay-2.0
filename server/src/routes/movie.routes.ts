import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { MovieController } from '../controllers/movie.controller.js';
import { authMiddleware } from '../middleware/auth.middleware.js';
import { StorageService } from '../services/storage.service.js';
import { cryptoUtils } from '../utils/crypto.utils.js';

const ALLOWED_MEDIA_EXTS = new Set([
  // Video Containers
  '.mp4', '.mkv', '.webm', '.mov', '.avi', '.wmv', '.flv', '.m4v', '.ts', '.mpeg', '.mpg', '.3gp', '.ogv',
  // Audio Containers & Music
  '.mp3', '.aac', '.m4a', '.wav', '.flac', '.ogg', '.opus', '.wma', '.alac',
  // Probed extension
  '.web3mp',
]);

const MAX_MOVIE_UPLOAD_SIZE_MB = parseInt(process.env.MAX_MOVIE_UPLOAD_SIZE_MB || '10240', 10);
const MAX_MOVIE_UPLOAD_SIZE_BYTES = MAX_MOVIE_UPLOAD_SIZE_MB * 1024 * 1024;

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const stagingDir = StorageService.getStagingDir();
    if (!fs.existsSync(stagingDir)) {
      fs.mkdirSync(stagingDir, { recursive: true });
    }
    cb(null, stagingDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const unique = `stage_${Date.now()}_${cryptoUtils.generateId(8)}${ext}`;
    cb(null, unique);
  },
});

function cleanupStagedFiles(req: any) {
  try {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    if (req.files) {
      const filesMap = req.files as { [fieldname: string]: Express.Multer.File[] };
      for (const key of Object.keys(filesMap)) {
        for (const f of filesMap[key]) {
          if (f.path && fs.existsSync(f.path)) {
            fs.unlinkSync(f.path);
          }
        }
      }
    }
  } catch (cleanErr) {
    console.warn('[MovieRoutes] Staged file cleanup error:', cleanErr);
  }
}

const upload = multer({
  storage: diskStorage,
  limits: { fileSize: MAX_MOVIE_UPLOAD_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.fieldname === 'video') {
      if (file.mimetype.startsWith('video/') || file.mimetype.startsWith('audio/') || ALLOWED_MEDIA_EXTS.has(ext)) {
        return cb(null, true);
      }
      return cb(new Error('Invalid video file format. Supported: MP4, MKV, WebM, MOV, AVI, WMV, FLV, TS, MP3, AAC, FLAC, WAV, OGG, OPUS, M4A, etc.'));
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
  storage: diskStorage,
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

// Public Upload Config Endpoint (tells client configured limits before upload)
router.get('/upload-config', (_req, res) => {
  const formattedLimit = MAX_MOVIE_UPLOAD_SIZE_MB >= 1024
    ? `${(MAX_MOVIE_UPLOAD_SIZE_MB / 1024).toFixed(1).replace(/\.0$/, '')} GB`
    : `${MAX_MOVIE_UPLOAD_SIZE_MB} MB`;

  res.json({
    maxUploadSizeMb: MAX_MOVIE_UPLOAD_SIZE_MB,
    maxUploadSizeBytes: MAX_MOVIE_UPLOAD_SIZE_BYTES,
    maxSubtitleSizeMb: 10,
    formattedLimit,
    allowedExtensions: Array.from(ALLOWED_MEDIA_EXTS),
  });
});

router.get('/:id', MovieController.getMovieById);

// Protected Mutation Routes
router.post(
  '/upload',
  authMiddleware,
  (req, res, next) => {
    console.log(`[UPLOAD] request received: ${req.method} ${req.originalUrl}`);
    req.on('aborted', () => {
      console.warn('[UPLOAD] client connection aborted during upload');
      cleanupStagedFiles(req);
    });

    upload.fields([
      { name: 'video', maxCount: 1 },
      { name: 'subtitles', maxCount: 10 },
    ])(req, res, (err) => {
      if (err) {
        cleanupStagedFiles(req);
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          const formattedLimit = MAX_MOVIE_UPLOAD_SIZE_MB >= 1024
            ? `${(MAX_MOVIE_UPLOAD_SIZE_MB / 1024).toFixed(1).replace(/\.0$/, '')} GB`
            : `${MAX_MOVIE_UPLOAD_SIZE_MB} MB`;
          return res.status(413).json({
            message: `Movie file is too large. Maximum allowed size is ${formattedLimit}.`,
            code: 'FILE_TOO_LARGE',
            maxSizeBytes: MAX_MOVIE_UPLOAD_SIZE_BYTES,
            maxSizeMb: MAX_MOVIE_UPLOAD_SIZE_MB,
          });
        }
        return next(err);
      }
      console.log(`[UPLOAD] multer complete: ${req.files ? Object.keys(req.files).join(',') : 'no files'}`);
      next();
    });
  },
  MovieController.uploadMovie
);

router.post('/:id/subtitles', authMiddleware, uploadSub.single('subtitle'), MovieController.uploadSubtitle);

router.post('/:id/retry-processing', authMiddleware, MovieController.retryProcessing);

router.delete('/:id', authMiddleware, MovieController.deleteMovie);

export default router;
