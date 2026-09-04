import { io } from 'socket.io-client';

async function runLiveVoiceVerification() {
  console.log('=== KREWPLAY 2.0 LIVE RUNTIME WEBRTC VOICE SIGNALING TEST ===\n');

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

  results['Two voice clients connected'] = {
    pass: true,
    details: `Host: ${hostSocket.id}, Watcher: ${watcherSocket.id}`,
  };

  // 2. Room Creation & Joining
  let roomCode = '';
  await new Promise<void>((resolve) => {
    hostSocket.emit('room:create', {
      userId: 'user_voice_host',
      username: 'Voice Host',
    });
    hostSocket.on('room:create_success', (data: any) => {
      roomCode = data.code;
      resolve();
    });
  });

  await new Promise<void>((resolve) => {
    watcherSocket.emit('room:join', {
      roomCode,
      userId: 'user_voice_watcher',
      username: 'Voice Watcher',
    });
    watcherSocket.on('room:join_success', () => resolve());
  });

  results['Room setup for voice'] = {
    pass: roomCode.length === 6,
    details: `Room code: ${roomCode}`,
  };

  // 3. Watcher joins voice -> Host notified
  let hostNotifiedUserJoined: any = null;
  await new Promise<void>((resolve) => {
    hostSocket.on('voice:user_joined', (data: any) => {
      hostNotifiedUserJoined = data;
      resolve();
    });

    watcherSocket.emit('voice:join', { roomCode });
  });

  results['Voice user join announcement'] = {
    pass: hostNotifiedUserJoined?.socketId === watcherSocket.id,
    details: `Host received voice:user_joined for watcher ${watcherSocket.id}`,
  };

  // 4. SDP Offer Routing (Host -> Watcher)
  let watcherReceivedOffer: any = null;
  const mockOffer = { type: 'offer', sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 5004 UDP/TLS/RTP/SAVPF 111\r\n' };

  await new Promise<void>((resolve) => {
    watcherSocket.on('voice:offer', (data: any) => {
      watcherReceivedOffer = data;
      resolve();
    });

    hostSocket.emit('voice:offer', {
      roomCode,
      target: watcherSocket.id,
      offer: mockOffer,
    });
  });

  results['SDP Offer Routing'] = {
    pass: watcherReceivedOffer?.from === hostSocket.id && watcherReceivedOffer?.offer?.type === 'offer',
    details: `Watcher received SDP offer from ${watcherReceivedOffer?.from}`,
  };

  // 5. SDP Answer Routing (Watcher -> Host)
  let hostReceivedAnswer: any = null;
  const mockAnswer = { type: 'answer', sdp: 'v=0\r\no=- 67890 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 5004 UDP/TLS/RTP/SAVPF 111\r\n' };

  await new Promise<void>((resolve) => {
    hostSocket.on('voice:answer', (data: any) => {
      hostReceivedAnswer = data;
      resolve();
    });

    watcherSocket.emit('voice:answer', {
      target: hostSocket.id,
      answer: mockAnswer,
    });
  });

  results['SDP Answer Routing'] = {
    pass: hostReceivedAnswer?.from === watcherSocket.id && hostReceivedAnswer?.answer?.type === 'answer',
    details: `Host received SDP answer from ${hostReceivedAnswer?.from}`,
  };

  // 6. ICE Candidate Routing (Host -> Watcher)
  let watcherReceivedIce: any = null;
  const mockIceFromHost = { candidate: 'candidate:1 1 UDP 2122260223 192.168.1.100 5004 typ host', sdpMid: '0', sdpMLineIndex: 0 };

  await new Promise<void>((resolve) => {
    watcherSocket.on('voice:ice_candidate', (data: any) => {
      watcherReceivedIce = data;
      resolve();
    });

    hostSocket.emit('voice:ice_candidate', {
      target: watcherSocket.id,
      candidate: mockIceFromHost,
    });
  });

  results['ICE Candidate Routing (Host -> Watcher)'] = {
    pass: watcherReceivedIce?.from === hostSocket.id && watcherReceivedIce?.candidate?.candidate?.includes('UDP'),
    details: `Watcher received ICE candidate from ${watcherReceivedIce?.from}`,
  };

  // 7. ICE Candidate Routing (Watcher -> Host)
  let hostReceivedIce: any = null;
  const mockIceFromWatcher = { candidate: 'candidate:2 1 UDP 2122260223 192.168.1.101 5006 typ host', sdpMid: '0', sdpMLineIndex: 0 };

  await new Promise<void>((resolve) => {
    hostSocket.on('voice:ice_candidate', (data: any) => {
      hostReceivedIce = data;
      resolve();
    });

    watcherSocket.emit('voice:ice_candidate', {
      target: hostSocket.id,
      candidate: mockIceFromWatcher,
    });
  });

  results['ICE Candidate Routing (Watcher -> Host)'] = {
    pass: hostReceivedIce?.from === watcherSocket.id && hostReceivedIce?.candidate?.candidate?.includes('UDP'),
    details: `Host received ICE candidate from ${hostReceivedIce?.from}`,
  };

  // 8. Explicit Voice Leave Routing
  let hostReceivedUserLeft: any = null;
  await new Promise<void>((resolve) => {
    hostSocket.on('voice:user_left', (data: any) => {
      hostReceivedUserLeft = data;
      resolve();
    });

    watcherSocket.emit('voice:leave', { roomCode });
  });

  results['Explicit Voice Leave Routing'] = {
    pass: hostReceivedUserLeft?.socketId === watcherSocket.id,
    details: `Host notified of voice leave for ${hostReceivedUserLeft?.socketId}`,
  };

  // 9. Reconnect Voice & Unexpected Disconnect Handling
  let hostReceivedDisconnectUserLeft: any = null;
  await new Promise<void>((resolve) => {
    hostSocket.on('voice:user_left', (data: any) => {
      hostReceivedDisconnectUserLeft = data;
      resolve();
    });

    // Watcher rejoins then abruptly disconnects socket
    watcherSocket.emit('voice:join', { roomCode });
    setTimeout(() => {
      watcherSocket.disconnect();
    }, 100);
  });

  results['Unexpected Disconnect Voice Teardown'] = {
    pass: hostReceivedDisconnectUserLeft?.socketId !== undefined,
    details: `Host received voice:user_left on watcher disconnect`,
  };

  // Cleanup
  hostSocket.disconnect();

  console.log('----------------------------------------------------');
  let allPass = true;
  for (const [name, res] of Object.entries(results)) {
    if (!res.pass) allPass = false;
    console.log(`${res.pass ? '✓ PASS' : '✗ FAIL'} | ${name}: ${res.details}`);
  }
  console.log('----------------------------------------------------');
  console.log(`OVERALL RESULT: ${allPass ? 'ALL TESTS PASSED' : 'SOME TESTS FAILED'}\n`);
}

runLiveVoiceVerification().catch(console.error);
