import path from 'path';
import { VideoWorker } from '../src/workers/video.worker.js';
import { MovieRepository } from '../src/repositories/movie.repository.js';
import dotenv from 'dotenv';
dotenv.config();

async function main() {
  const movieId = 'mov_0d5985e3';
  const filePath = path.resolve('storage/mov_0d5985e3.mp4');

  console.log(`[Process Padmaavat] Starting processing for ${movieId} at ${filePath}...`);
  const start = Date.now();

  try {
    await VideoWorker.processVideoJob(movieId, filePath);
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`[Process Padmaavat] Successfully completed processing in ${elapsed}s!`);

    const movie = await MovieRepository.findById(movieId);
    console.log('[Process Padmaavat] Updated movie record:', JSON.stringify(movie, null, 2));
  } catch (err: any) {
    console.error('[Process Padmaavat] Failed:', err);
    process.exit(1);
  }
}

main();
