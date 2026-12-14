// WebRTC full-mesh transport.
//
// Design notes
// ------------
// * Fixed transceiver layout. The newcomer (initiator) creates five sendrecv
//   transceivers in a fixed order: audio, camera, cutout, screen, screen-audio.
//   The answerer adopts them (same m-line order) and attaches its own tracks
//   before answering. After that, every media change (mute, camera off, start
//   screen share, effects) is a `replaceTrack` — no renegotiation, no glare,
//   instant switching.
// * Receiver-driven quality. Each viewer tells each sender what it needs
//   ('high' | 'mid' | 'low' | 'off' + whether it wants the cutout stream) based
//   on how large that person's tile is on screen. Senders apply per-connection
//   RTCRtpSender encodings (bitrate, resolution scale, frame rate, active), and
//   split an upload budget across peers. That keeps large meetings stable.
// * Resilience. ICE restarts on failure, queued ICE candidates, periodic
//   getStats() for connection-quality indicators.

export const SLOTS = ['audio', 'video', 'cutout', 'screen', 'screenAudio'];
const SLOT_KIND = { audio: 'audio', video: 'video', cutout: 'video', screen: 'video', screenAudio: 'audio' };

const UPLOAD_BUDGET = 6_000_000; // bps across all peers for camera video
const TIERS = {
  high: { max: 2_000_000, scale: 1, fps: 30 },
  mid: { max: 800_000, scale: 1.5, fps: 30 },
  low: { max: 260_000, scale: 2.5, fps: 15 },
};

export class PeerMesh extends EventTarget {
  constructor({ iceServers, sendSignal, sendPref, getTracks }) {
    super();
    this.iceServers = iceServers;
    this.sendSignal = sendSignal;
    this.sendPrefMsg = sendPref;
    this.getTracks = getTracks;
    /** @type {Map<string, any>} */
    this.peers = new Map();
    this.statsTimer = setInterval(() => this.collectStats(), 2000);
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  _create(sid, initiator) {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: 'max-bundle' });
    const peer = {
      sid, pc, initiator, configured: false, makingOffer: false, pending: [],
      remote: Object.fromEntries(SLOTS.map((s) => [s, null])),
      theirPref: { video: 'mid', cutout: false, screen: true }, // what they want from me
      myPref: null, // what I last asked of them
      quality: { level: 'unknown', rtt: null, kbps: null, fps: null, loss: null },
      prevStats: null, restartTimer: null,
    };
    this.peers.set(sid, peer);

    pc.onicecandidate = ({ candidate }) => { if (candidate) this.sendSignal(sid, { candidate }); };
    pc.ontrack = (ev) => {
      const idx = pc.getTransceivers().indexOf(ev.transceiver);
      const slot = SLOTS[idx];
      if (!slot) return;
      peer.remote[slot] = ev.track;
      const changed = () => this.emit('remote', { sid, slot });
      ev.track.onunmute = changed;
      ev.track.onmute = changed;
      ev.track.onended = changed;
      changed();
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      this.emit('state', { sid, state: st });
      if (st === 'connected') { clearTimeout(peer.restartTimer); this.applyEncodings(peer); }
      if (!peer.initiator) return;
      if (st === 'failed') pc.restartIce();
      if (st === 'disconnected') {
        clearTimeout(peer.restartTimer);
        peer.restartTimer = setTimeout(() => { if (pc.connectionState === 'disconnected') pc.restartIce(); }, 3000);
      }
    };
    pc.onnegotiationneeded = async () => {
      if (!peer.initiator) return; // only the initiator ever offers → no glare
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        this.sendSignal(sid, { description: pc.localDescription });
      } catch (err) { console.error('[rtc] offer failed', err); } finally { peer.makingOffer = false; }
    };
    return peer;
  }

  /** Newcomer → existing participant. */
  connect(sid) {
    if (this.peers.has(sid)) return;
    const peer = this._create(sid, true);
    const tracks = this.getTracks();
    for (const slot of SLOTS) {
      peer.pc.addTransceiver(tracks[slot] || SLOT_KIND[slot], {
        direction: 'sendrecv',
        ...(SLOT_KIND[slot] === 'video' && { sendEncodings: [{ maxBitrate: TIERS.mid.max }] }),
      });
    }
    peer.configured = true;
  }

  async handleSignal(from, { description, candidate }) {
    let peer = this.peers.get(from);
    if (!peer) {
      if (description?.type !== 'offer') return;
      peer = this._create(from, false);
    }
    const { pc } = peer;
    try {
      if (description) {
        if (description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable')) {
          if (peer.initiator) return; // never expected; ignore stray offers
          await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
        }
        await pc.setRemoteDescription(description);
        if (description.type === 'offer') {
          if (!peer.configured) {
            // Adopt the initiator's transceivers and attach our own media before answering.
            const tracks = this.getTracks();
            pc.getTransceivers().forEach((tr, i) => {
              const slot = SLOTS[i];
              if (!slot) return;
              tr.direction = 'sendrecv';
              tr.sender.replaceTrack(tracks[slot] || null);
            });
            peer.configured = true;
          }
          await pc.setLocalDescription();
          this.sendSignal(from, { description: pc.localDescription });
        }
        for (const c of peer.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      } else if (candidate) {
        if (!pc.remoteDescription) peer.pending.push(candidate);
        else await pc.addIceCandidate(candidate).catch((e) => console.warn('[rtc] candidate', e));
      }
    } catch (err) {
      console.error('[rtc] signaling error', err);
    }
  }

  remove(sid) {
    const peer = this.peers.get(sid);
    if (!peer) return;
    clearTimeout(peer.restartTimer);
    peer.pc.ontrack = peer.pc.onicecandidate = peer.pc.onconnectionstatechange = peer.pc.onnegotiationneeded = null;
    peer.pc.close();
    this.peers.delete(sid);
    this.emit('removed', { sid });
  }

  /** Push the current local tracks into every connection (no renegotiation). */
  updateLocalTracks() {
    const tracks = this.getTracks();
    for (const peer of this.peers.values()) {
      if (!peer.configured) continue;
      peer.pc.getTransceivers().forEach((tr, i) => {
        const slot = SLOTS[i];
        if (!slot || tr.currentDirection === 'stopped') return;
        const want = tracks[slot] || null;
        if (tr.sender.track !== want) tr.sender.replaceTrack(want).catch((e) => console.warn('[rtc] replaceTrack', e));
      });
      this.applyEncodings(peer);
    }
  }

  /** A remote viewer told us how it wants to receive us. */
  setTheirPref(sid, pref) {
    const peer = this.peers.get(sid);
    if (!peer || !pref) return;
    peer.theirPref = { ...peer.theirPref, ...pref };
    this.applyEncodings(peer);
    this.emit('theirPref');
  }

  /** Tell a remote sender how we want to receive them (deduplicated). */
  requestFrom(sid, pref) {
    const peer = this.peers.get(sid);
    if (!peer) return;
    const key = JSON.stringify(pref);
    if (peer.myPref === key) return;
    peer.myPref = key;
    this.sendPrefMsg(sid, pref);
  }

  /** Does any connected viewer currently want our cutout stream? */
  get cutoutWanted() { return [...this.peers.values()].some((p) => p.theirPref.cutout); }

  async applyEncodings(peer) {
    const n = Math.max(1, this.peers.size);
    const trs = peer.pc.getTransceivers();
    const set = async (slot, fn) => {
      const sender = trs[SLOTS.indexOf(slot)]?.sender;
      if (!sender) return;
      const params = sender.getParameters();
      if (!params.encodings?.length) return; // not negotiated yet; re-applied on 'connected'
      fn(params);
      try { await sender.setParameters(params); } catch { /* ignore transient InvalidStateError */ }
    };
    const pref = peer.theirPref;
    const share = UPLOAD_BUDGET / n;
    await set('video', (p) => {
      const e = p.encodings[0];
      if (pref.video === 'off') { e.active = false; return; }
      const tier = TIERS[pref.video] || TIERS.mid;
      e.active = true;
      e.maxBitrate = Math.round(Math.max(150_000, Math.min(tier.max, share)));
      // more participants → lower resolution earlier
      e.scaleResolutionDownBy = n > 12 && pref.video !== 'high' ? Math.max(tier.scale, 2.5) : tier.scale;
      e.maxFramerate = tier.fps;
    });
    await set('cutout', (p) => {
      const e = p.encodings[0];
      e.active = !!pref.cutout;
      e.maxBitrate = Math.round(Math.max(150_000, Math.min(450_000, share)));
      e.maxFramerate = n > 10 ? 15 : 24;
    });
    await set('screen', (p) => {
      const e = p.encodings[0];
      e.active = pref.screen !== false;
      e.maxBitrate = 2_500_000;
      p.degradationPreference = 'maintain-resolution';
    });
  }

  async collectStats() {
    let rttSum = 0, rttN = 0, kbps = 0, fpsSum = 0, fpsN = 0, lost = 0, recv = 0;
    for (const peer of this.peers.values()) {
      if (peer.pc.connectionState !== 'connected') continue;
      let report;
      try { report = await peer.pc.getStats(); } catch { continue; }
      let bytes = 0, fps = 0, pLost = 0, pRecv = 0, rtt = null;
      report.forEach((s) => {
        if (s.type === 'inbound-rtp') {
          bytes += s.bytesReceived || 0;
          pLost += s.packetsLost || 0; pRecv += s.packetsReceived || 0;
          if (s.kind === 'video' && s.framesPerSecond) fps = Math.max(fps, s.framesPerSecond);
        }
        if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime != null) rtt = s.currentRoundTripTime * 1000;
      });
      const now = performance.now();
      const prev = peer.prevStats;
      peer.prevStats = { bytes, lost: pLost, recv: pRecv, t: now };
      if (!prev) continue;
      const peerKbps = ((bytes - prev.bytes) * 8) / (now - prev.t);
      const dRecv = pRecv - prev.recv, dLost = Math.max(0, pLost - prev.lost);
      const loss = dRecv + dLost > 0 ? (dLost / (dRecv + dLost)) * 100 : 0;
      const level = rtt == null ? 'unknown' : rtt < 250 && loss < 3 ? 'good' : rtt < 600 && loss < 8 ? 'fair' : 'poor';
      peer.quality = { level, rtt, kbps: peerKbps, fps, loss };
      if (rtt != null) { rttSum += rtt; rttN++; }
      kbps += peerKbps; if (fps) { fpsSum += fps; fpsN++; }
      lost += dLost; recv += dRecv;
    }
    this.summary = { rtt: rttN ? rttSum / rttN : null, kbps, fps: fpsN ? fpsSum / fpsN : null, loss: recv + lost ? (lost / (recv + lost)) * 100 : 0 };
    this.emit('stats', this.summary);
  }

  dispose() {
    clearInterval(this.statsTimer);
    for (const sid of [...this.peers.keys()]) this.remove(sid);
  }
}
