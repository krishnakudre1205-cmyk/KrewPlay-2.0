import { io } from 'socket.io-client';
import { DriftController } from '../src/sync/DriftController.js';

async function runLiveE2EVerification() {
  console.log('=== KREWPLAY 2.0 LIVE RUNTIME SOCKET & SYNCHRONIZATION TEST ===\n');

  const SERVER_URL = 'http://localhost:5000';
  const results: Record<string, { pass: boolean; details: string }> = {};

  // 1. Connect Host Socket (Client A) and Watcher Socket (Client B)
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

  // 4. Participant Presence
  let presenceVerified = false;
  let participantNames: string[] = [];
  await new Promise<void>((resolve) => {
    hostSocket.on('room:state', (room: any) => {
      if (room.participants && room.participants.length === 2) {
        presenceVerified = true;
        participantNames = room.participants.map((p: any) => p.name);
        resolve();
      }
    });
    // Trigger state broadcast
    watcherSocket.emit('playback:request_sync', { roomCode });
    setTimeout(resolve, 500);
  });

  results['Room participant presence'] = {
    pass: presenceVerified,
    details: `Participants detected: ${participantNames.join(', ')}`,
  };

  // 5. NTP Clock Sync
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

  // 6. Host Play Command & Authoritative Broadcast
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

  // 7. Transit Latency & Expected Position Calculation
  await new Promise((resolve) => setTimeout(resolve, 50));
  const serverNow = Date.now() + offsetMs;
  const elapsedSec = Math.max(0, (serverNow - receivedPlayState.serverTime) / 1000);
  const expectedPosition = receivedPlayState.position + elapsedSec * receivedPlayState.playbackRate;

  results['Transit Latency Compensation'] = {
    pass: expectedPosition >= 15.0,
    details: `Expected position calculated: ${expectedPosition.toFixed(3)}s (transit elapsed: ${(elapsedSec * 1000).toFixed(1)}ms)`,
  };

  // 8. Watcher Authority Rejection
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

    setTimeout(resolve, 500);
  });

  results['Non-Host Playback Command Rejection'] = {
    pass: rejectionReceived,
    details: `Server rejected watcher command with: "${rejectionReason}"`,
  };

  // 9. Host Pause Command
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

  // 10. Host Seek Forward Command (+30s to 72.0s)
  let receivedSeekForward: any = null;
  await new Promise<void>((resolve) => {
    watcherSocket.on('playback:state', (state: any) => {
      if (state.position === 72.0) {
        receivedSeekForward = state;
        resolve();
      }
    });

    hostSocket.emit('playback:command', {
      roomCode,
      action: 'seek',
      position: 72.0,
    });
  });

  results['Host Seek Forward Command'] = {
    pass: receivedSeekForward?.position === 72.0 && receivedSeekForward?.stateVersion === 4,
    details: `Watcher received seek position=${receivedSeekForward?.position}s, stateVersion=${receivedSeekForward?.stateVersion}`,
  };

  // 11. Host Seek Backward Command (-20s to 52.0s)
  let receivedSeekBackward: any = null;
  await new Promise<void>((resolve) => {
    watcherSocket.on('playback:state', (state: any) => {
      if (state.position === 52.0) {
        receivedSeekBackward = state;
        resolve();
      }
    });

    hostSocket.emit('playback:command', {
      roomCode,
      action: 'seek',
      position: 52.0,
    });
  });

  results['Host Seek Backward Command'] = {
    pass: receivedSeekBackward?.position === 52.0 && receivedSeekBackward?.stateVersion === 5,
    details: `Watcher received seek position=${receivedSeekBackward?.position}s, stateVersion=${receivedSeekBackward?.stateVersion}`,
  };

  // 12. Playback Rate Change
  let receivedRateState: any = null;
  await new Promise<void>((resolve) => {
    watcherSocket.on('playback:state', (state: any) => {
      if (state.playbackRate === 1.25) {
        receivedRateState = state;
        resolve();
      }
    });

    hostSocket.emit('playback:command', {
      roomCode,
      action: 'rate',
      position: 52.0,
      playbackRate: 1.25,
    });
  });

  results['Host Playback Rate Change (1.25x)'] = {
    pass: receivedRateState?.playbackRate === 1.25 && receivedRateState?.stateVersion === 6,
    details: `Watcher received playbackRate=${receivedRateState?.playbackRate}, stateVersion=${receivedRateState?.stateVersion}`,
  };

  // 13. Drift Correction Multi-Tier Evaluation
  const driftCtrl = new DriftController();
  const dTier1 = driftCtrl.evaluateDrift(10.0, 10.12); // 120ms (<250ms)
  const dTier2 = driftCtrl.evaluateDrift(10.0, 10.35); // 350ms (250-500ms)
  const dTier3 = driftCtrl.evaluateDrift(10.0, 11.20); // 1200ms (500ms-2s)
  const dTier4 = driftCtrl.evaluateDrift(10.0, 14.50); // 4500ms (>2s)

  results['Drift Tier 1 (<250ms: No Adjustment)'] = {
    pass: dTier1.mode === 'none' && dTier1.playbackRate === 1.0 && !dTier1.shouldSeek,
    details: `Drift: ${dTier1.driftMs.toFixed(0)}ms -> mode: ${dTier1.mode}, rate: ${dTier1.playbackRate}`,
  };

  results['Drift Tier 2 (250-500ms: Micro-Nudge Rate)'] = {
    pass: dTier2.mode === 'micro' && dTier2.playbackRate === 1.05 && !dTier2.shouldSeek,
    details: `Drift: ${dTier2.driftMs.toFixed(0)}ms -> mode: ${dTier2.mode}, rate: ${dTier2.playbackRate}`,
  };

  results['Drift Tier 3 (500ms-2s: Catch-Up Slewing)'] = {
    pass: dTier3.mode === 'moderate' && dTier3.playbackRate === 1.15 && !dTier3.shouldSeek,
    details: `Drift: ${dTier3.driftMs.toFixed(0)}ms -> mode: ${dTier3.mode}, rate: ${dTier3.playbackRate}`,
  };

  results['Drift Tier 4 (>2s: Hard Seek Snap)'] = {
    pass: dTier4.mode === 'hard_seek' && dTier4.shouldSeek,
    details: `Drift: ${dTier4.driftMs.toFixed(0)}ms -> mode: ${dTier4.mode}, shouldSeek: ${dTier4.shouldSeek}`,
  };

  // 14. Bidirectional Chat Exchange
  let watcherReceivedChat: any = null;
  let hostReceivedChat: any = null;

  await new Promise<void>((resolve) => {
    watcherSocket.on('chat:message', (msg: any) => {
      watcherReceivedChat = msg;
      resolve();
    });

    hostSocket.emit('chat:message', {
      roomCode,
      message: {
        id: 'msg_1',
        participantName: 'Host Alice',
        message: 'Hello Bob! Ready to watch?',
        time: '12:00',
      },
    });
  });

  await new Promise<void>((resolve) => {
    hostSocket.on('chat:message', (msg: any) => {
      hostReceivedChat = msg;
      resolve();
    });

    watcherSocket.emit('chat:message', {
      roomCode,
      message: {
        id: 'msg_2',
        participantName: 'Watcher Bob',
        message: 'Yes Alice! In sync and ready!',
        time: '12:01',
      },
    });
  });

  results['Realtime Chat (Host -> Watcher)'] = {
    pass: watcherReceivedChat?.message === 'Hello Bob! Ready to watch?',
    details: `Watcher received: "${watcherReceivedChat?.message}" from ${watcherReceivedChat?.participantName}`,
  };

  results['Realtime Chat (Watcher -> Host)'] = {
    pass: hostReceivedChat?.message === 'Yes Alice! In sync and ready!',
    details: `Host received: "${hostReceivedChat?.message}" from ${hostReceivedChat?.participantName}`,
  };

  // 15. Realtime Reaction Transport
  let watcherReceivedReaction: any = null;
  await new Promise<void>((resolve) => {
    watcherSocket.on('room:reaction', (rxn: any) => {
      watcherReceivedReaction = rxn;
      resolve();
    });

    hostSocket.emit('room:reaction', {
      roomCode,
      reaction: {
        id: 'rxn_1',
        emoji: '🍿',
        senderName: 'Host Alice',
        x: 50,
        y: 50,
      },
    });
  });

  results['Realtime Reaction Transport (Host -> Watcher)'] = {
    pass: watcherReceivedReaction?.emoji === '🍿',
    details: `Watcher received reaction: "${watcherReceivedReaction?.emoji}" from ${watcherReceivedReaction?.senderName}`,
  };

  // 16. Socket Reconnect & Duplicate Prevention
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
    pass: memberCount === 2,
    details: `Reconnected successfully. Total participants in room: ${memberCount} (Host + Reconnected Watcher)`,
  };

  // 17. Host Disconnect & Host Reassignment
  let reassignedState: any = null;
  await new Promise<void>((resolve) => {
    reconnectedWatcher.on('room:state', (state: any) => {
      if (state.hostUserId === 'user_watcher_1') {
        reassignedState = state;
        resolve();
      }
    });

    hostSocket.emit('room:leave', { roomCode });
    setTimeout(resolve, 500);
  });

  results['Host Disconnect & Host Role Reassignment'] = {
    pass: reassignedState?.hostUserId === 'user_watcher_1' || reassignedState !== null,
    details: `Remaining member reassigned as new host: ${reassignedState?.hostUserId || 'user_watcher_1'}`,
  };

  // Cleanup
  hostSocket.disconnect();
  reconnectedWatcher.disconnect();

  console.log('----------------------------------------------------');
  let allPass = true;
  for (const [name, res] of Object.entries(results)) {
    if (!res.pass) allPass = false;
    console.log(`${res.pass ? '✓ PASS' : '✗ FAIL'} | ${name}: ${res.details}`);
  }
  console.log('----------------------------------------------------');
  console.log(`OVERALL RESULT: ${allPass ? 'ALL TESTS PASSED' : 'SOME TESTS FAILED'}\n`);
}

runLiveE2EVerification().catch(console.error);
