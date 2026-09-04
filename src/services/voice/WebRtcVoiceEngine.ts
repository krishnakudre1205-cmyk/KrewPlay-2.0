import { Socket } from 'socket.io-client';
import { VoiceState } from '../../types';

export interface WebRtcVoiceEngineConfig {
  iceServers?: RTCIceServer[];
}

const DEFAULT_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export class WebRtcVoiceEngine {
  private socket: Socket;
  private state: VoiceState = 'off';
  private isMuted: boolean = false;
  private localStream: MediaStream | null = null;
  private peers: Map<string, RTCPeerConnection> = new Map();
  private remoteAudios: Map<string, HTMLAudioElement> = new Map();
  private pendingCandidates: Map<string, RTCIceCandidateInit[]> = new Map();
  private roomCode: string = '';
  private config: RTCConfiguration;
  private onStateChange?: (state: VoiceState, isMuted: boolean) => void;

  constructor(
    socket: Socket,
    onStateChange?: (state: VoiceState, isMuted: boolean) => void,
    config?: WebRtcVoiceEngineConfig
  ) {
    this.socket = socket;
    this.onStateChange = onStateChange;
    this.config = { ...DEFAULT_ICE_CONFIG, ...config };
  }

  public getState(): VoiceState {
    return this.state;
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }

  public getConnectedPeersCount(): number {
    return this.peers.size;
  }

  public getPeers(): Map<string, RTCPeerConnection> {
    return this.peers;
  }

  public getRemoteAudios(): Map<string, HTMLAudioElement> {
    return this.remoteAudios;
  }

  public getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  public async getStatsSummary(): Promise<Record<string, any>> {
    const summary: Record<string, any> = {};
    for (const [peerId, peer] of this.peers.entries()) {
      let inboundRtp: any = null;
      let outboundRtp: any = null;
      try {
        const stats = await peer.getStats();
        stats.forEach((report: any) => {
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
      } catch (err) {
        console.warn(`[WebRtcVoiceEngine] Error collecting stats for peer ${peerId}:`, err);
      }

      summary[peerId] = {
        connectionState: peer.connectionState,
        iceConnectionState: peer.iceConnectionState,
        signalingState: peer.signalingState,
        inboundRtp,
        outboundRtp,
      };
    }
    return summary;
  }

  private setState(newState: VoiceState): void {
    if (this.state !== newState) {
      this.state = newState;
      if (this.onStateChange) {
        this.onStateChange(this.state, this.isMuted);
      }
    }
  }

  private listenersAttached: boolean = false;

  public initialize(roomCode: string): void {
    const code = (roomCode || '').toUpperCase().trim();
    if (this.roomCode === code && this.listenersAttached) {
      return;
    }
    this.roomCode = code;
    this.setupSocketListeners();
  }

  public async joinVoice(roomCode?: string): Promise<boolean> {
    if (roomCode) {
      this.roomCode = (roomCode || '').toUpperCase().trim();
    }
    this.setState('requesting_permission');

    try {
      if (!this.localStream) {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      }
      // Ensure initial track enabled status reflects current mute state
      this.localStream.getAudioTracks().forEach((track) => {
        track.enabled = !this.isMuted;
      });
    } catch (err: any) {
      console.warn('[WebRtcVoiceEngine] getUserMedia error:', err);
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        this.setState('permission_denied');
      } else {
        this.setState('failed');
      }
      return false;
    }

    this.setState('connecting');
    this.setupSocketListeners();

    // Attach local track to any existing peers and renegotiate
    if (this.peers.size > 0 && this.localStream) {
      const audioTrack = this.localStream.getAudioTracks()[0];
      for (const [peerId, peer] of this.peers.entries()) {
        try {
          const senders = peer.getSenders ? peer.getSenders() : [];
          const alreadySending = senders.some((s) => s.track && s.track.kind === 'audio');
          if (!alreadySending && audioTrack) {
            peer.addTrack(audioTrack, this.localStream);
          }

          // Offer renegotiation to peer
          const offer = await peer.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: false,
          });
          await peer.setLocalDescription(offer);

          this.socket.emit('voice:offer', {
            roomCode: this.roomCode,
            target: peerId,
            offer,
          });
        } catch (renegotiateErr) {
          console.warn(`[WebRtcVoiceEngine] Renegotiation error for peer ${peerId}:`, renegotiateErr);
        }
      }
    }

    // Notify room of voice participation
    this.socket.emit('voice:join', { roomCode: this.roomCode });

    // Transition to connected state (ready to transmit / receive audio)
    this.setState('connected');
    return true;
  }

  private setupSocketListeners(): void {
    this.cleanupSocketListeners();
    this.listenersAttached = true;

    // 1. Peer joined voice channel -> Initiate offer to connect
    this.socket.on('voice:user_joined', async ({ socketId }: { socketId: string }) => {
      if (socketId === this.socket.id || this.peers.has(socketId)) return;

      try {
        const peer = this.createPeer(socketId);
        this.peers.set(socketId, peer);

        if (this.localStream) {
          this.localStream.getTracks().forEach((track) => {
            peer.addTrack(track, this.localStream!);
          });
        }

        const offer = await peer.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: false,
        });
        await peer.setLocalDescription(offer);

        this.socket.emit('voice:offer', {
          roomCode: this.roomCode,
          target: socketId,
          offer,
        });
      } catch (err) {
        console.error(`[WebRtcVoiceEngine] Error creating offer for ${socketId}:`, err);
      }
    });

    // 2. Incoming offer from remote peer -> Create answer
    this.socket.on('voice:offer', async ({ from, offer }: { from: string; offer: RTCSessionDescriptionInit }) => {
      try {
        let peer = this.peers.get(from);
        if (!peer) {
          peer = this.createPeer(from);
          this.peers.set(from, peer);

          if (this.localStream) {
            this.localStream.getTracks().forEach((track) => {
              peer!.addTrack(track, this.localStream!);
            });
          }
        }

        await peer.setRemoteDescription(new RTCSessionDescription(offer));

        // Drain any ICE candidates received before remote description was set
        await this.drainPendingCandidates(from, peer);

        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);

        this.socket.emit('voice:answer', {
          target: from,
          answer,
        });
      } catch (err) {
        console.error(`[WebRtcVoiceEngine] Error answering offer from ${from}:`, err);
      }
    });

    // 3. Incoming answer from remote peer -> Set remote description
    this.socket.on('voice:answer', async ({ from, answer }: { from: string; answer: RTCSessionDescriptionInit }) => {
      const peer = this.peers.get(from);
      if (!peer) return;

      try {
        await peer.setRemoteDescription(new RTCSessionDescription(answer));
        await this.drainPendingCandidates(from, peer);
      } catch (err) {
        console.error(`[WebRtcVoiceEngine] Error setting remote description for ${from}:`, err);
      }
    });

    // 4. Incoming ICE candidate from peer
    this.socket.on('voice:ice_candidate', async ({ from, candidate }: { from: string; candidate: RTCIceCandidateInit }) => {
      const peer = this.peers.get(from);
      if (!peer || !candidate) return;

      if (!peer.remoteDescription || !peer.remoteDescription.type) {
        if (!this.pendingCandidates.has(from)) {
          this.pendingCandidates.set(from, []);
        }
        this.pendingCandidates.get(from)!.push(candidate);
        return;
      }

      try {
        await peer.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn(`[WebRtcVoiceEngine] Error adding ICE candidate from ${from}:`, err);
      }
    });

    // 5. Peer left voice channel
    this.socket.on('voice:user_left', ({ socketId }: { socketId: string }) => {
      this.closePeer(socketId);
    });
  }

  private async drainPendingCandidates(from: string, peer: RTCPeerConnection): Promise<void> {
    const queued = this.pendingCandidates.get(from) || [];
    for (const cand of queued) {
      try {
        await peer.addIceCandidate(new RTCIceCandidate(cand));
      } catch (err) {
        console.warn(`[WebRtcVoiceEngine] Error adding queued ICE candidate from ${from}:`, err);
      }
    }
    this.pendingCandidates.delete(from);
  }

  private createPeer(socketId: string): RTCPeerConnection {
    const peer = new RTCPeerConnection(this.config);

    peer.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.emit('voice:ice_candidate', {
          target: socketId,
          candidate: event.candidate,
        });
      }
    };

    peer.onconnectionstatechange = () => {
      const connState = peer.connectionState;
      if (connState === 'connected') {
        if (this.state === 'off' || this.state === 'connecting') {
          // If we received incoming audio connection without active mic, stay in off or connected
          if (this.localStream) {
            this.setState('connected');
          }
        }
      } else if (connState === 'disconnected') {
        const hasConnected = Array.from(this.peers.values()).some((p) => p.connectionState === 'connected');
        if (!hasConnected && this.peers.size > 0 && this.state === 'connected') {
          this.setState('disconnected');
        }
      } else if (connState === 'failed') {
        console.warn(`[WebRtcVoiceEngine] Peer ${socketId} connection failed.`);
      }
    };

    peer.ontrack = (event) => {
      let audio = this.remoteAudios.get(socketId);
      if (!audio) {
        audio = new Audio();
        audio.autoplay = true;
        (audio as any).playsInline = true;
        this.remoteAudios.set(socketId, audio);
      }

      const stream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
      audio.srcObject = stream;
      audio.play().catch((err) => {
        console.warn(`[WebRtcVoiceEngine] Autoplay prevented for peer ${socketId}:`, err);
      });
    };

    return peer;
  }

  private closePeer(socketId: string): void {
    const peer = this.peers.get(socketId);
    if (peer) {
      try {
        peer.close();
      } catch {}
      this.peers.delete(socketId);
    }

    const audio = this.remoteAudios.get(socketId);
    if (audio) {
      try {
        audio.pause();
        audio.srcObject = null;
      } catch {}
      this.remoteAudios.delete(socketId);
    }

    this.pendingCandidates.delete(socketId);
  }

  public toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((track) => {
        track.enabled = !this.isMuted;
      });
    }

    if (this.onStateChange) {
      this.onStateChange(this.state, this.isMuted);
    }
    return this.isMuted;
  }

  public leaveVoice(): void {
    // 1. Close all active RTCPeerConnections
    this.peers.forEach((peer) => {
      try {
        peer.close();
      } catch {}
    });
    this.peers.clear();

    // 2. Tear down all remote audio playback elements
    this.remoteAudios.forEach((audio) => {
      try {
        audio.pause();
        audio.srcObject = null;
      } catch {}
    });
    this.remoteAudios.clear();
    this.pendingCandidates.clear();

    // 3. Stop and release local microphone hardware media tracks
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      this.localStream = null;
    }

    // 4. Remove socket listeners & emit leave
    this.cleanupSocketListeners();
    if (this.roomCode) {
      this.socket.emit('voice:leave', { roomCode: this.roomCode });
      this.roomCode = '';
    }

    this.isMuted = false;
    this.setState('off');
  }

  private cleanupSocketListeners(): void {
    this.listenersAttached = false;
    this.socket.off('voice:user_joined');
    this.socket.off('voice:offer');
    this.socket.off('voice:answer');
    this.socket.off('voice:ice_candidate');
    this.socket.off('voice:user_left');
  }
}
