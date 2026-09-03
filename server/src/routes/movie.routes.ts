import { Router } from 'express';
import multer from 'multer';
import { MovieController } from '../controllers/movie.controller.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB max file size
});

const router = Router();

router.get('/', MovieController.listMovies);
router.get('/:id', MovieController.getMovieById);
router.post('/upload', upload.single('video'), MovieController.uploadMovie);
router.delete('/:id', MovieController.deleteMovie);

export default router;
