import { io } from 'socket.io-client';

async function runLiveE2EVerification() {
  console.log('=== KREWPLAY 2.0 LIVE RUNTIME SOCKET & SYNCHRONIZATION TEST ===\n');

  const SERVER_URL = 'http://localhost:5000';
  const results: Record<string, { pass: boolean; details: string }> = {};

  // 1. Connect Host Socket (Client A)
  const hostSocket = io(SERVER_URL, { transports: ['websocket'] });
  const watcherSocket = io(SERVER_URL, { transports: ['websocket'] });

  await new Promise<void>((resolve) => {
    let connected = 0;
    hostSocket.on('connect', () => {
      connected++;
      if (connected === 2) resolve();
    });
    watcherSocket.on('connect', () => {
      connected++;
      if (connected === 2) resolve();
    });
  });

  results['Two real socket clients connected'] = {
    pass: true,
    details: `Host: ${hostSocket.id}, Watcher: ${watcherSocket.id}`,
  };

  // 2. Room Creation
  let roomCode = '';
  await new Promise<void>((resolve) => {
    hostSocket.emit('room:create', {
      userId: 'user_host_1',
      username: 'Host Alice',
      movieMeta: {
        movieId: 'mov_test_1',
        movieName: 'Live Test Stream',
        sourceType: 'upload',
        manifestUrl: 'http://localhost:5000/storage/mov_test_1/manifest.mpd',
      },
    });

    hostSocket.on('room:create_success', (data: any) => {
      roomCode = data.code;
      resolve();
    });
  });

  results['Room creation & 6-char code generation'] = {
    pass: roomCode.length === 6 && roomCode === roomCode.toUpperCase(),
    details: `Room code generated: ${roomCode}`,
  };

  // 3. Room Join
  let watcherJoined = false;
  await new Promise<void>((resolve) => {
    watcherSocket.emit('room:join', {
      roomCode,
      userId: 'user_watcher_1',
      username: 'Watcher Bob',
    });

    watcherSocket.on('room:join_success', (data: any) => {
      watcherJoined = data.code === roomCode && !data.isHost;
      resolve();
    });
  });

  results['Watcher room join & metadata replication'] = {
    pass: watcherJoined,
    details: `Watcher joined room ${roomCode} with isHost = false`,
  };

  // 4. NTP Clock Sync
  let rttMs = 0;
  let offsetMs = 0;
  await new Promise<void>((resolve) => {
    const sendTime = Date.now();
    watcherSocket.emit('sync_ping', { clientTime: sendTime });
    watcherSocket.on('sync_pong', (pong: any) => {
      const receiveTime = Date.now();
      rttMs = receiveTime - sendTime;
      offsetMs = pong.serverTime - (sendTime + rttMs / 2);
      resolve();
    });
  });

  results['NTP Clock Synchronization'] = {
    pass: true,
    details: `Measured RTT: ${rttMs}ms, Clock Offset: ${offsetMs}ms`,
  };

  // 5. Host Play Command & Version Incrementation
  let receivedPlayState: any = null;
  await new Promise<void>((resolve) => {
    watcherSocket.on('playback:state', (state: any) => {
      if (state.isPlaying && state.position === 15.0) {
        receivedPlayState = state;
        resolve();
      }
    });

    hostSocket.emit('playback:command', {
      roomCode,
      action: 'play',
      position: 15.0,
      playbackRate: 1.0,
    });
  });

  results['Host Play Command & Authoritative Broadcast'] = {
    pass: receivedPlayState?.isPlaying === true && receivedPlayState?.stateVersion === 2,
    details: `Watcher received isPlaying=true, stateVersion=${receivedPlayState?.stateVersion}, position=${receivedPlayState?.position}s`,
  };

  // 6. Transit Latency & Expected Position Calculation
  const serverNow = Date.now() + offsetMs;
  const elapsedSec = (serverNow - receivedPlayState.serverTime) / 1000;
  const expectedPosition = receivedPlayState.position + elapsedSec * receivedPlayState.playbackRate;

  results['Transit Latency Compensation'] = {
    pass: expectedPosition >= 15.0,
    details: `Expected position calculated: ${expectedPosition.toFixed(3)}s (transit elapsed: ${(elapsedSec * 1000).toFixed(1)}ms)`,
  };

  // 7. Watcher Authority Rejection
  let rejectionReceived = false;
  let rejectionReason = '';
  await new Promise<void>((resolve) => {
    watcherSocket.emit('playback:command', {
      roomCode,
      action: 'play',
      position: 999.0,
    });

    watcherSocket.on('playback:rejected', (err: any) => {
      rejectionReceived = true;
      rejectionReason = err.reason;
      resolve();
    });

    // Timeout safety
    setTimeout(resolve, 1000);
  });

  results['Non-Host Playback Command Rejection'] = {
    pass: rejectionReceived,
    details: `Server rejected watcher command with: "${rejectionReason}"`,
  };

  // 8. Host Pause Command
  let receivedPauseState: any = null;
  await new Promise<void>((resolve) => {
    watcherSocket.on('playback:state', (state: any) => {
      if (!state.isPlaying && state.position === 42.0) {
        receivedPauseState = state;
        resolve();
      }
    });

    hostSocket.emit('playback:command', {
      roomCode,
      action: 'pause',
      position: 42.0,
    });
  });

  results['Host Pause Command'] = {
    pass: receivedPauseState?.isPlaying === false && receivedPauseState?.stateVersion === 3,
    details: `Watcher received isPlaying=false, stateVersion=${receivedPauseState?.stateVersion}, position=42.0s`,
  };

  // 9. Host Seek Command
  let receivedSeekState: any = null;
  await new Promise<void>((resolve) => {
    watcherSocket.on('playback:state', (state: any) => {
      if (state.position === 120.0) {
        receivedSeekState = state;
        resolve();
      }
    });

    hostSocket.emit('playback:command', {
      roomCode,
      action: 'seek',
      position: 120.0,
    });
  });

  results['Host Seek Command'] = {
    pass: receivedSeekState?.position === 120.0 && receivedSeekState?.stateVersion === 4,
    details: `Watcher received seek position=${receivedSeekState?.position}s, stateVersion=${receivedSeekState?.stateVersion}`,
  };

  // 10. Reconnect & No-Duplicate Verification
  let reconnectState: any = null;
  watcherSocket.disconnect();
  await new Promise((r) => setTimeout(r, 200));

  const reconnectedWatcher = io(SERVER_URL, { transports: ['websocket'] });
  await new Promise<void>((resolve) => {
    reconnectedWatcher.on('connect', () => {
      reconnectedWatcher.emit('room:join', {
        roomCode,
        userId: 'user_watcher_1',
        username: 'Watcher Bob',
      });
    });

    reconnectedWatcher.on('room:join_success', (data: any) => {
      reconnectState = data.roomState;
      resolve();
    });
  });

  const memberCount = reconnectState?.participants?.length || 0;
  results['Socket Reconnect & Duplicate Prevention'] = {
    pass: memberCount === 2, // Exactly 1 host + 1 watcher, no duplicate!
    details: `Reconnected successfully. Total participants in room: ${memberCount} (Host + Reconnected Watcher)`,
  };

  // Cleanup
  hostSocket.disconnect();
  reconnectedWatcher.disconnect();

  console.log('----------------------------------------------------');
  for (const [name, res] of Object.entries(results)) {
    console.log(`${res.pass ? '✓ PASS' : '✗ FAIL'} | ${name}: ${res.details}`);
  }
  console.log('----------------------------------------------------');
}

runLiveE2EVerification().catch(console.error);
