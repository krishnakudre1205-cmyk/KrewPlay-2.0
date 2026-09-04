import { Router } from 'express';
import multer from 'multer';
import { MovieController } from '../controllers/movie.controller.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB max file size
});

const uploadSub = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max subtitle size
});

const router = Router();

router.get('/', MovieController.listMovies);
router.get('/:id', MovieController.getMovieById);
router.post(
  '/upload',
  upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'subtitles', maxCount: 10 },
  ]),
  MovieController.uploadMovie
);
router.post('/:id/subtitles', uploadSub.single('subtitle'), MovieController.uploadSubtitle);
router.delete('/:id', MovieController.deleteMovie);

export default router;
