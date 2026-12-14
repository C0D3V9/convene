import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

/** Re-render whenever a MediaEngine (or any EventTarget) fires `change`. */
export function useEngine(engine, event = 'change') {
  const versionRef = useRef(0);
  return useSyncExternalStore(
    (cb) => {
      if (!engine) return () => {};
      const fn = () => { versionRef.current++; cb(); };
      engine.addEventListener(event, fn);
      return () => engine.removeEventListener(event, fn);
    },
    () => versionRef.current,
  );
}

export function useMeeting(client) {
  return useSyncExternalStore(client.subscribe, client.getSnapshot);
}

/** Attach a MediaStreamTrack to a <video>/<audio> element. */
export function useTrackElement(ref, tracks, { sinkId } = {}) {
  const list = (Array.isArray(tracks) ? tracks : [tracks]).filter(Boolean);
  const key = list.map((t) => t.id).join(',');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!list.length) { el.srcObject = null; return; }
    el.srcObject = new MediaStream(list);
    el.play?.().catch(() => { /* autoplay blocked until user gesture; retried below */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    if (sinkId !== undefined && ref.current?.setSinkId) ref.current.setSinkId(sinkId).catch(() => {});
  }, [sinkId, ref]);
}

/** Observe an element's size. */
export function useSize(ref) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ width: e.contentRect.width, height: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Re-render when a remote track toggles mute (first frames arriving, sender paused). */
export function useTrackLive(track) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!track) return;
    const f = () => force((n) => n + 1);
    track.addEventListener('mute', f); track.addEventListener('unmute', f); track.addEventListener('ended', f);
    return () => { track.removeEventListener('mute', f); track.removeEventListener('unmute', f); track.removeEventListener('ended', f); };
  }, [track]);
  return !!track && !track.muted && track.readyState === 'live';
}
