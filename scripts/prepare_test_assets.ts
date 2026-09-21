import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { db } from '../server/src/config/db.ts';

const REAL_VIDEO_SOURCE = 'D:\\Movie2.o\\Padmaavat.2018.1080p.BluRay.Hindi.5.1.ESub.x264-HDHub4u.Tv.mp4';
const FFMPEG_CMD = 'C:\\Users\\Krishna\\AppData\\Local\\Programs\\Python\\Python310\\lib\\site-packages\\imageio_ffmpeg\\binaries\\ffmpeg-win-x86_64-v7.1.exe';
const MOVIE_ID = 'mov_real_abr_test';
const OUTPUT_DIR = path.resolve('storage', MOVIE_ID);

export async function prepareRealDashAsset(): Promise<void> {
  console.log('[Asset Setup] Preparing multi-rendition DASH test asset...');
  if (!fs.existsSync(REAL_VIDEO_SOURCE)) {
    throw new Error(`Real video source not found at ${REAL_VIDEO_SOURCE}`);
  }

  const manifestPath = path.join(OUTPUT_DIR, 'manifest.mpd');
  if (fs.existsSync(manifestPath) && fs.statSync(manifestPath).size > 500) {
    console.log(`✓ DASH asset already exists at ${manifestPath}`);
    await registerMovieInDb();
    return;
  }

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(path.join(OUTPUT_DIR, '360p'), { recursive: true });
  fs.mkdirSync(path.join(OUTPUT_DIR, '480p'), { recursive: true });
  fs.mkdirSync(path.join(OUTPUT_DIR, '720p'), { recursive: true });
  fs.mkdirSync(path.join(OUTPUT_DIR, '1080p'), { recursive: true });

  const durationSec = 300;
  console.log(`[Asset Setup] Transcoding 4 video renditions (300s duration) with NVENC hardware acceleration...`);

  // 1. 360p
  console.log('  * Encoding 360p (640x360, 600 kbps)...');
  execSync(
    `"${FFMPEG_CMD}" -y -ss 0 -t ${durationSec} -i "${REAL_VIDEO_SOURCE}" -vf "scale=640:360" -c:v h264_nvenc -preset p1 -cq 26 -b:v 600k -g 96 -keyint_min 96 -sc_threshold 0 -c:a aac -b:a 128k -ar 44100 -ac 2 "${path.join(OUTPUT_DIR, '360p', 'stream.mp4')}"`,
    { stdio: 'inherit' }
  );

  // 2. 480p
  console.log('  * Encoding 480p (854x480, 1200 kbps)...');
  execSync(
    `"${FFMPEG_CMD}" -y -ss 0 -t ${durationSec} -i "${REAL_VIDEO_SOURCE}" -vf "scale=854:480" -c:v h264_nvenc -preset p1 -cq 24 -b:v 1200k -g 96 -keyint_min 96 -sc_threshold 0 -c:a aac -b:a 128k -ar 44100 -ac 2 "${path.join(OUTPUT_DIR, '480p', 'stream.mp4')}"`,
    { stdio: 'inherit' }
  );

  // 3. 720p
  console.log('  * Encoding 720p (1280x720, 2500 kbps)...');
  execSync(
    `"${FFMPEG_CMD}" -y -ss 0 -t ${durationSec} -i "${REAL_VIDEO_SOURCE}" -vf "scale=1280:720" -c:v h264_nvenc -preset p1 -cq 22 -b:v 2500k -g 96 -keyint_min 96 -sc_threshold 0 -c:a aac -b:a 128k -ar 44100 -ac 2 "${path.join(OUTPUT_DIR, '720p', 'stream.mp4')}"`,
    { stdio: 'inherit' }
  );

  // 4. 1080p
  console.log('  * Encoding 1080p (1920x1080, 4500 kbps)...');
  execSync(
    `"${FFMPEG_CMD}" -y -ss 0 -t ${durationSec} -i "${REAL_VIDEO_SOURCE}" -vf "scale=1920:1080" -c:v h264_nvenc -preset p1 -cq 20 -b:v 4500k -g 96 -keyint_min 96 -sc_threshold 0 -c:a aac -b:a 128k -ar 44100 -ac 2 "${path.join(OUTPUT_DIR, '1080p', 'stream.mp4')}"`,
    { stdio: 'inherit' }
  );

  // 5. Generate progressive DASH package with fragmented MP4 segments
  console.log('[Asset Setup] Packaging into MPEG-DASH manifest and 4s fMP4 chunks...');
  const p360 = path.join(OUTPUT_DIR, '360p', 'stream.mp4');
  const p480 = path.join(OUTPUT_DIR, '480p', 'stream.mp4');
  const p720 = path.join(OUTPUT_DIR, '720p', 'stream.mp4');
  const p1080 = path.join(OUTPUT_DIR, '1080p', 'stream.mp4');

  execSync(
    `"${FFMPEG_CMD}" -y -i "${p360}" -i "${p480}" -i "${p720}" -i "${p1080}" ` +
      `-map 0:v:0 -map 1:v:0 -map 2:v:0 -map 3:v:0 -map 0:a:0 ` +
      `-c copy -f dash -seg_duration 4 -use_template 1 -use_timeline 1 ` +
      `-init_seg_name init-$RepresentationID$.m4s -media_seg_name chunk-$RepresentationID$-$Number%05d$.m4s ` +
      `-adaptation_sets "id=0,streams=v id=1,streams=a" "manifest.mpd"`,
    { cwd: OUTPUT_DIR, stdio: 'inherit' }
  );

  console.log(`✓ Generated DASH manifest: ${manifestPath}`);
  await registerMovieInDb();
}

async function registerMovieInDb(): Promise<void> {
  const renditions = [
    { resolution: '360p', bitrate: 600000, width: 640, height: 360, url: `/storage/${MOVIE_ID}/360p/stream.mp4` },
    { resolution: '480p', bitrate: 1200000, width: 854, height: 480, url: `/storage/${MOVIE_ID}/480p/stream.mp4` },
    { resolution: '720p', bitrate: 2500000, width: 1280, height: 720, url: `/storage/${MOVIE_ID}/720p/stream.mp4` },
    { resolution: '1080p', bitrate: 4500000, width: 1920, height: 1080, url: `/storage/${MOVIE_ID}/1080p/stream.mp4` },
  ];

  await db.execute({
    sql: `INSERT OR REPLACE INTO movies (
      id, title, description, duration, video_url, manifest_url, source_type,
      processing_status, processing_progress, processing_stage, renditions_json,
      is_original_playable, playable_url, is_instant_play_ready
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )`,
    args: [
      MOVIE_ID,
      'Real ABR Test Movie (360p-1080p Multi-Rendition)',
      'Legal 1080p asset encoded with 4-rendition DASH ladder',
      60,
      `http://localhost:5000/storage/${MOVIE_ID}/manifest.mpd`,
      `http://localhost:5000/storage/${MOVIE_ID}/manifest.mpd`,
      'upload',
      'ready_adaptive',
      100,
      'ready_adaptive',
      JSON.stringify(renditions),
      1,
      `http://localhost:5000/storage/${MOVIE_ID}/720p/stream.mp4`,
      1,
    ],
  });

  console.log(`✓ Movie ${MOVIE_ID} registered in database as ready_adaptive with 4 renditions.\n`);
}

if (process.argv[1]?.includes('prepare_test_assets')) {
  prepareRealDashAsset().catch((err) => {
    console.error('Failed to prepare test asset:', err);
    process.exit(1);
  });
}
