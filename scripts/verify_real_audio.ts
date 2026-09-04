import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';
import os from 'os';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ROOM_CODE = 'VOICE_TEST_' + Math.random().toString(36).substring(2, 7).toUpperCase();

interface PeerRuntimeSnapshot {
  connectionState: string;
  iceConnectionState: string;
  signalingState: string;
  localTracks: Array<{ kind: string; enabled: boolean; readyState: string }>;
  remoteTracks: Array<{ kind: string; enabled: boolean; readyState: string }>;
  remoteAudioCount: number;
  inboundRtp: {
    packetsReceived: number;
    bytesReceived: number;
    jitter: number;
    packetsLost: number;
  } | null;
  outboundRtp: {
    packetsSent: number;
    bytesSent: number;
  } | null;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

class CdpClient {
  private ws: WebSocket;
  private id = 1;

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }

  public async connect(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.on('open', () => resolve());
      this.ws.on('error', reject);
    });
  }

  public send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      const curId = this.id++;
      const handler = (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.id === curId) {
            this.ws.off('message', handler);
            if (msg.error) {
              reject(new Error(`${method} failed: ${msg.error.message}`));
            } else {
              resolve(msg.result);
            }
          }
        } catch {}
      };
      this.ws.on('message', handler);
      this.ws.send(JSON.stringify({ id: curId, method, params }));
    });
  }

  public async eval<T = any>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value as T;
  }

  public close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function waitForCdp(port: number, timeoutMs = 15000): Promise<CdpClient> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const targets = await fetchJson(`http://127.0.0.1:${port}/json`);
      const page = targets.find((t: any) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) {
        const client = new CdpClient(page.webSocketDebuggerUrl);
        await client.connect();
        await client.send('Page.enable');
        await client.send('Runtime.enable');
        return client;
      }
    } catch {}
    await sleep(500);
  }
  throw new Error(`Timeout waiting for Chrome on port ${port}`);
}

async function navigateAndWait(client: CdpClient, url: string, timeoutMs = 25000): Promise<void> {
  await client.send('Page.navigate', { url });
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(500);
    try {
      const ready = await client.eval('document.readyState === "complete" && window.location.href.includes("/room/")');
      if (ready) return;
    } catch {}
  }
}

async function getPeerSnapshot(client: CdpClient): Promise<PeerRuntimeSnapshot> {
  return await client.eval<PeerRuntimeSnapshot>(`
    (async () => {
      const engine = window.__voiceEngine;
      if (!engine) {
        return {
          connectionState: 'no_engine',
          iceConnectionState: 'none',
          signalingState: 'none',
          localTracks: [],
          remoteTracks: [],
          remoteAudioCount: 0,
          inboundRtp: null,
          outboundRtp: null,
        };
      }

      const localTracks = (engine.getLocalStream()?.getAudioTracks() || []).map(t => ({
        kind: t.kind,
        enabled: t.enabled,
        readyState: t.readyState,
      }));

      const peers = Array.from(engine.getPeers().values());
      const firstPeer = peers[0];

      let connectionState = 'no_peer';
      let iceConnectionState = 'none';
      let signalingState = 'none';
      let remoteTracks = [];
      let inboundRtp = null;
      let outboundRtp = null;

      if (firstPeer) {
        connectionState = firstPeer.connectionState;
        iceConnectionState = firstPeer.iceConnectionState;
        signalingState = firstPeer.signalingState;

        remoteTracks = firstPeer.getReceivers()
          .map(r => r.track)
          .filter(Boolean)
          .map(t => ({
            kind: t.kind,
            enabled: t.enabled,
            readyState: t.readyState,
          }));

        try {
          const stats = await firstPeer.getStats();
          stats.forEach(report => {
            if (report.type === 'inbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
              inboundRtp = {
                packetsReceived: report.packetsReceived || 0,
                bytesReceived: report.bytesReceived || 0,
                jitter: report.jitter || 0,
                packetsLost: report.packetsLost || 0,
              };
            } else if (report.type === 'outbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
              outboundRtp = {
                packetsSent: report.packetsSent || 0,
                bytesSent: report.bytesSent || 0,
              };
            }
          });
        } catch (e) {}
      }

      const remoteAudioCount = engine.getRemoteAudios().size;

      return {
        connectionState,
        iceConnectionState,
        signalingState,
        localTracks,
        remoteTracks,
        remoteAudioCount,
        inboundRtp,
        outboundRtp,
      };
    })()
  `);
}

async function runTwoBrowserAudioVerification() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — PHASE 5A FINAL AUDIO VERIFICATION');
  console.log('Two Independent Chrome Browser Instances (Host vs Watcher)');
  console.log(`Room Code: ${ROOM_CODE}`);
  console.log('================================================================\n');

  const profileDirA = path.join(os.tmpdir(), 'chrome_profile_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_profile_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;

  try {
    // 1. Launch Browser A (HOST)
    console.log('[1/8] Launching Browser A (Host) on port 9222 with fake media flags...');
    chromeA = spawn(CHROME_PATH, [
      '--remote-debugging-port=9222',
      `--user-data-dir=${profileDirA}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-client-side-phishing-detection',
      '--disable-default-apps',
      '--disable-sync',
      '--window-size=1000,800',
      '--window-position=0,0',
      'about:blank',
    ]);

    // 2. Launch Browser B (WATCHER)
    console.log('[2/8] Launching Browser B (Watcher) on port 9223 with fake media flags...');
    chromeB = spawn(CHROME_PATH, [
      '--remote-debugging-port=9223',
      `--user-data-dir=${profileDirB}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-client-side-phishing-detection',
      '--disable-default-apps',
      '--disable-sync',
      '--window-size=1000,800',
      '--window-position=1020,0',
      'about:blank',
    ]);

    clientA = await waitForCdp(9222);
    clientB = await waitForCdp(9223);
    console.log('✓ Connected to both Chrome instances via Chrome DevTools Protocol.\n');

    // Navigate both to http://localhost:5173/room/<ROOM_CODE>
    console.log(`[3/8] Navigating Host to http://localhost:5173/room/${ROOM_CODE}...`);
    await navigateAndWait(clientA, `http://localhost:5173/room/${ROOM_CODE}`);

    console.log(`[4/8] Navigating Watcher to http://localhost:5173/room/${ROOM_CODE}...`);
    await navigateAndWait(clientB, `http://localhost:5173/room/${ROOM_CODE}`);

    // Wait until window.__voiceEngine is ready in both
    console.log('Waiting for voice engines to mount in both browsers...');
    for (let i = 0; i < 30; i++) {
      try {
        const h = await clientA.eval('!!window.__voiceEngine');
        const w = await clientB.eval('!!window.__voiceEngine');
        if (h && w) break;
      } catch {}
      await sleep(500);
    }

    // Verify engines initialized
    const hostInit = await clientA.eval<boolean>(`!!window.__voiceEngine`);
    const watcherInit = await clientB.eval<boolean>(`!!window.__voiceEngine`);
    console.log(`✓ Voice engines mounted in both browsers: Host=${hostInit}, Watcher=${watcherInit}\n`);

    // =========================================================================
    // TEST 1 — HOST → WATCHER
    // =========================================================================
    console.log('----------------------------------------------------------------');
    console.log('TEST 1 — HOST -> WATCHER AUDIO TRANSPORT');
    console.log('----------------------------------------------------------------');

    console.log('Host enables microphone...');
    const hostMicJoined = await clientA.eval<boolean>(`window.__voiceEngine.joinVoice('${ROOM_CODE}')`);
    console.log(`Host joinVoice returned: ${hostMicJoined}`);

    // Allow WebRTC offer/answer, ICE gathering, and media flow
    console.log('Waiting 5 seconds for WebRTC peer connection & media streaming...');
    await sleep(5000);

    const snapshotA_T1 = await getPeerSnapshot(clientA);
    const snapshotB_T1 = await getPeerSnapshot(clientB);

    console.log('\n[Browser A (Host) Runtime State - Test 1]:');
    console.log(`- connectionState:    ${snapshotA_T1.connectionState}`);
    console.log(`- iceConnectionState: ${snapshotA_T1.iceConnectionState}`);
    console.log(`- signalingState:     ${snapshotA_T1.signalingState}`);
    console.log(`- localTracks:        ${JSON.stringify(snapshotA_T1.localTracks)}`);
    console.log(`- outboundRtp:        ${JSON.stringify(snapshotA_T1.outboundRtp)}`);

    console.log('\n[Browser B (Watcher) Runtime State - Test 1]:');
    console.log(`- connectionState:    ${snapshotB_T1.connectionState}`);
    console.log(`- iceConnectionState: ${snapshotB_T1.iceConnectionState}`);
    console.log(`- signalingState:     ${snapshotB_T1.signalingState}`);
    console.log(`- remoteTracks:       ${JSON.stringify(snapshotB_T1.remoteTracks)}`);
    console.log(`- remoteAudioCount:   ${snapshotB_T1.remoteAudioCount}`);
    console.log(`- inboundRtp:         ${JSON.stringify(snapshotB_T1.inboundRtp)}`);

    const t1_hostLocalTrackOk = snapshotA_T1.localTracks.some(t => t.kind === 'audio' && t.enabled);
    const t1_hostConnected = snapshotA_T1.connectionState === 'connected';
    const t1_watcherConnected = snapshotB_T1.connectionState === 'connected';
    const t1_watcherHasRemoteTrack = snapshotB_T1.remoteTracks.some(t => t.kind === 'audio');
    const t1_watcherAudioElemOk = snapshotB_T1.remoteAudioCount > 0;
    const t1_inboundPacketsOk = (snapshotB_T1.inboundRtp?.packetsReceived || 0) > 0;
    const t1_inboundBytesOk = (snapshotB_T1.inboundRtp?.bytesReceived || 0) > 0;

    console.log('\nTEST 1 VERIFICATION CHECKS:');
    console.log(`1. Host local audio track exists:            ${t1_hostLocalTrackOk ? 'PASS' : 'FAIL'}`);
    console.log(`2. Host RTCPeerConnection connected:         ${t1_hostConnected ? 'PASS' : 'FAIL'}`);
    console.log(`3. Watcher RTCPeerConnection connected:      ${t1_watcherConnected ? 'PASS' : 'FAIL'}`);
    console.log(`4. Watcher received remote audio track:      ${t1_watcherHasRemoteTrack ? 'PASS' : 'FAIL'}`);
    console.log(`5. Watcher remote audio element attached:    ${t1_watcherAudioElemOk ? 'PASS' : 'FAIL'}`);
    console.log(`6. Inbound RTP packets received (>0):        ${t1_inboundPacketsOk ? `PASS (${snapshotB_T1.inboundRtp?.packetsReceived} packets)` : 'FAIL'}`);
    console.log(`7. Inbound RTP bytes received (>0):          ${t1_inboundBytesOk ? `PASS (${snapshotB_T1.inboundRtp?.bytesReceived} bytes)` : 'FAIL'}`);

    const test1Passed = t1_hostLocalTrackOk && t1_hostConnected && t1_watcherConnected &&
      t1_watcherHasRemoteTrack && t1_watcherAudioElemOk && t1_inboundPacketsOk && t1_inboundBytesOk;

    // =========================================================================
    // TEST 2 — WATCHER → HOST
    // =========================================================================
    console.log('\n----------------------------------------------------------------');
    console.log('TEST 2 — WATCHER -> HOST AUDIO TRANSPORT');
    console.log('----------------------------------------------------------------');

    console.log('Watcher enables microphone...');
    const watcherMicJoined = await clientB.eval<boolean>(`window.__voiceEngine.joinVoice('${ROOM_CODE}')`);
    console.log(`Watcher joinVoice returned: ${watcherMicJoined}`);

    console.log('Waiting 5 seconds for renegotiation & bidirectional media streaming...');
    await sleep(5000);

    const snapshotA_T2 = await getPeerSnapshot(clientA);
    const snapshotB_T2 = await getPeerSnapshot(clientB);

    console.log('\n[Browser B (Watcher) Runtime State - Test 2]:');
    console.log(`- localTracks:        ${JSON.stringify(snapshotB_T2.localTracks)}`);
    console.log(`- outboundRtp:        ${JSON.stringify(snapshotB_T2.outboundRtp)}`);

    console.log('\n[Browser A (Host) Runtime State - Test 2]:');
    console.log(`- connectionState:    ${snapshotA_T2.connectionState}`);
    console.log(`- remoteTracks:       ${JSON.stringify(snapshotA_T2.remoteTracks)}`);
    console.log(`- remoteAudioCount:   ${snapshotA_T2.remoteAudioCount}`);
    console.log(`- inboundRtp:         ${JSON.stringify(snapshotA_T2.inboundRtp)}`);

    const t2_watcherLocalTrackOk = snapshotB_T2.localTracks.some(t => t.kind === 'audio' && t.enabled);
    const t2_hostHasRemoteTrack = snapshotA_T2.remoteTracks.some(t => t.kind === 'audio');
    const t2_hostInboundPacketsOk = (snapshotA_T2.inboundRtp?.packetsReceived || 0) > 0;
    const t2_hostInboundBytesOk = (snapshotA_T2.inboundRtp?.bytesReceived || 0) > 0;

    console.log('\nTEST 2 VERIFICATION CHECKS:');
    console.log(`1. Watcher local audio track exists:         ${t2_watcherLocalTrackOk ? 'PASS' : 'FAIL'}`);
    console.log(`2. Host received remote audio track:         ${t2_hostHasRemoteTrack ? 'PASS' : 'FAIL'}`);
    console.log(`3. Host inbound RTP packets received (>0):   ${t2_hostInboundPacketsOk ? `PASS (${snapshotA_T2.inboundRtp?.packetsReceived} packets)` : 'FAIL'}`);
    console.log(`4. Host inbound RTP bytes received (>0):     ${t2_hostInboundBytesOk ? `PASS (${snapshotA_T2.inboundRtp?.bytesReceived} bytes)` : 'FAIL'}`);

    const test2Passed = t2_watcherLocalTrackOk && t2_hostHasRemoteTrack && t2_hostInboundPacketsOk && t2_hostInboundBytesOk;

    // =========================================================================
    // TEST 3 — MUTE / UNMUTE
    // =========================================================================
    console.log('\n----------------------------------------------------------------');
    console.log('TEST 3 — HOST MUTE AND UNMUTE');
    console.log('----------------------------------------------------------------');

    console.log('Host mutes microphone...');
    await clientA.eval(`window.__voiceEngine.toggleMute()`);
    const snapshotA_Muted = await getPeerSnapshot(clientA);
    const t3_mutedOk = snapshotA_Muted.localTracks.every(t => !t.enabled) && snapshotA_Muted.connectionState === 'connected';
    console.log(`Host muted state: localTracks enabled=${JSON.stringify(snapshotA_Muted.localTracks.map(t => t.enabled))}, connection=${snapshotA_Muted.connectionState} -> ${t3_mutedOk ? 'PASS' : 'FAIL'}`);

    console.log('Host unmutes microphone...');
    await clientA.eval(`window.__voiceEngine.toggleMute()`);
    const snapshotA_Unmuted = await getPeerSnapshot(clientA);
    const t3_unmutedOk = snapshotA_Unmuted.localTracks.some(t => t.enabled) && snapshotA_Unmuted.connectionState === 'connected';
    console.log(`Host unmuted state: localTracks enabled=${JSON.stringify(snapshotA_Unmuted.localTracks.map(t => t.enabled))}, connection=${snapshotA_Unmuted.connectionState} -> ${t3_unmutedOk ? 'PASS' : 'FAIL'}`);

    const test3Passed = t3_mutedOk && t3_unmutedOk;

    // =========================================================================
    // TEST 4 — LEAVE
    // =========================================================================
    console.log('\n----------------------------------------------------------------');
    console.log('TEST 4 — WATCHER LEAVE');
    console.log('----------------------------------------------------------------');

    console.log('Watcher leaves voice channel...');
    await clientB.eval(`window.__voiceEngine.leaveVoice()`);
    await sleep(2000);

    const snapshotA_T4 = await getPeerSnapshot(clientA);
    const watcherState_T4 = await clientB.eval<string>(`window.__voiceEngine.getState()`);

    console.log(`Host peer map size:       ${await clientA.eval<number>('window.__voiceEngine.getPeers().size')}`);
    console.log(`Host remote audio count:  ${snapshotA_T4.remoteAudioCount}`);
    console.log(`Watcher voice state:      ${watcherState_T4}`);

    const t4_hostPeerCleaned = (await clientA.eval<number>('window.__voiceEngine.getPeers().size')) === 0;
    const t4_hostAudioCleaned = snapshotA_T4.remoteAudioCount === 0;
    const t4_watcherOff = watcherState_T4 === 'off';

    console.log('\nTEST 4 VERIFICATION CHECKS:');
    console.log(`1. Remote peer removed on Host:              ${t4_hostPeerCleaned ? 'PASS' : 'FAIL'}`);
    console.log(`2. Remote audio element cleaned up on Host:  ${t4_hostAudioCleaned ? 'PASS' : 'FAIL'}`);
    console.log(`3. Watcher transitioned to 'off':            ${t4_watcherOff ? 'PASS' : 'FAIL'}`);

    const test4Passed = t4_hostPeerCleaned && t4_hostAudioCleaned && t4_watcherOff;

    // =========================================================================
    // TEST 5 — RECONNECT
    // =========================================================================
    console.log('\n----------------------------------------------------------------');
    console.log('TEST 5 — WATCHER RECONNECT');
    console.log('----------------------------------------------------------------');

    console.log('Watcher rejoins voice channel...');
    await clientB.eval(`window.__voiceEngine.joinVoice('${ROOM_CODE}')`);
    console.log('Waiting 5 seconds for voice reconnection & media flow...');
    await sleep(5000);

    const snapshotA_T5 = await getPeerSnapshot(clientA);
    const snapshotB_T5 = await getPeerSnapshot(clientB);

    console.log(`Host connectionState:     ${snapshotA_T5.connectionState}`);
    console.log(`Watcher connectionState:  ${snapshotB_T5.connectionState}`);
    console.log(`Watcher inboundRtp:       ${JSON.stringify(snapshotB_T5.inboundRtp)}`);

    const t5_reconnected = snapshotA_T5.connectionState === 'connected' && snapshotB_T5.connectionState === 'connected';
    const t5_mediaFlowing = (snapshotB_T5.inboundRtp?.packetsReceived || 0) > 0;

    console.log('\nTEST 5 VERIFICATION CHECKS:');
    console.log(`1. Host & Watcher reconnected:               ${t5_reconnected ? 'PASS' : 'FAIL'}`);
    console.log(`2. Remote media stream received again:       ${t5_mediaFlowing ? 'PASS' : 'FAIL'}`);

    const test5Passed = t5_reconnected && t5_mediaFlowing;

    // =========================================================================
    // TEST 6 — PERMISSION DENIED
    // =========================================================================
    console.log('\n----------------------------------------------------------------');
    console.log('TEST 6 — PERMISSION DENIED HANDLING');
    console.log('----------------------------------------------------------------');

    const permDeniedResult = await clientB.eval<any>(`
      (async () => {
        window.__voiceEngine.leaveVoice();
        const origGetUserMedia = navigator.mediaDevices.getUserMedia;
        navigator.mediaDevices.getUserMedia = () => {
          const err = new Error('Permission denied');
          err.name = 'NotAllowedError';
          return Promise.reject(err);
        };

        const joined = await window.__voiceEngine.joinVoice('${ROOM_CODE}');
        const state = window.__voiceEngine.getState();

        navigator.mediaDevices.getUserMedia = origGetUserMedia;
        return { joined, state };
      })()
    `);

    console.log(`Permission Denied Test Result: joined=${permDeniedResult.joined}, state=${permDeniedResult.state}`);
    const test6Passed = permDeniedResult.joined === false && permDeniedResult.state === 'permission_denied';
    console.log(`Permission denied graceful handling:        ${test6Passed ? 'PASS' : 'FAIL'}`);

    // =========================================================================
    // FINAL SUMMARY
    // =========================================================================
    console.log('\n================================================================');
    console.log('FINAL REAL AUDIO VERIFICATION SUMMARY');
    console.log('================================================================');
    console.log(`TEST 1 — HOST -> WATCHER:          ${test1Passed ? 'PASS' : 'FAIL'}`);
    console.log(`TEST 2 — WATCHER -> HOST:          ${test2Passed ? 'PASS' : 'FAIL'}`);
    console.log(`TEST 3 — MUTE / UNMUTE:            ${test3Passed ? 'PASS' : 'FAIL'}`);
    console.log(`TEST 4 — LEAVE CLEANUP:            ${test4Passed ? 'PASS' : 'FAIL'}`);
    console.log(`TEST 5 — RECONNECT:                ${test5Passed ? 'PASS' : 'FAIL'}`);
    console.log(`TEST 6 — PERMISSION DENIED:        ${test6Passed ? 'PASS' : 'FAIL'}`);

    const allPassed = test1Passed && test2Passed && test3Passed && test4Passed && test5Passed && test6Passed;
    console.log(`\nOVERALL CLASSIFICATION: ${allPassed ? 'VERIFIED' : 'IMPLEMENTED — SIGNALING VERIFIED, MEDIA PATH NOT FULLY VERIFIED'}`);
    console.log('================================================================\n');

    if (!allPassed) {
      process.exit(1);
    }
  } catch (err: any) {
    console.error('VERIFICATION ERROR:', err);
    process.exit(1);
  } finally {
    if (clientA) clientA.close();
    if (clientB) clientB.close();
    if (chromeA) chromeA.kill();
    if (chromeB) chromeB.kill();

    // Clean up temp profile dirs
    try {
      fs.rmSync(profileDirA, { recursive: true, force: true });
      fs.rmSync(profileDirB, { recursive: true, force: true });
    } catch {}
  }
}

runTwoBrowserAudioVerification();
