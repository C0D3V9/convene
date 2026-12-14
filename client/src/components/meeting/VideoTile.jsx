import { memo, useRef } from 'react';
import { Hand, MicOff, MoreVertical, Pin, PinOff, ScreenShare, Signal, SignalLow, SignalMedium, UserX, VolumeX, Crown, Eye } from 'lucide-react';
import { useTrackElement, useTrackLive } from '../../media/hooks.js';
import { Avatar, Menu } from '../ui.jsx';

const QUALITY = {
  good: { icon: Signal, label: 'Good connection', color: 'var(--ok)' },
  fair: { icon: SignalMedium, label: 'Unstable connection', color: 'var(--warn)' },
  poor: { icon: SignalLow, label: 'Poor connection', color: 'var(--danger)' },
};

/**
 * One participant (or one screen share) on the stage.
 * kind: 'camera' | 'screen'
 */
function VideoTile({ item, width, featured = false, pinned, onPin, moderator, onHost }) {
  const { peer, kind, isSelf } = item;
  const videoRef = useRef(null);
  const track = kind === 'screen' ? peer.media?.screen : peer.media?.video;
  const live = useTrackLive(isSelf ? null : track);
  const showVideo = kind === 'screen' ? !!track && (isSelf || live) : peer.cam && !!track && (isSelf || live);
  useTrackElement(videoRef, showVideo ? track : null);
  const avatarSize = Math.max(40, Math.min(120, width * 0.22));
  const q = !isSelf && peer.quality ? QUALITY[peer.quality.level] : null;
  const compact = width < 220;
  const name = isSelf ? `${peer.name} (You)` : peer.name;

  return (
    <div
      className={`tile ${kind === 'screen' ? 'tile-screen' : ''} ${peer.speaking && kind === 'camera' ? 'speaking' : ''} ${featured ? 'featured' : ''}`}
      style={{ '--tile-color': peer.color }}
      aria-label={kind === 'screen' ? `${peer.name}’s screen` : name}
    >
      <video ref={videoRef} muted playsInline autoPlay className={isSelf && kind === 'camera' ? 'mirror' : ''} style={{ opacity: showVideo ? 1 : 0, objectFit: kind === 'screen' ? 'contain' : 'cover' }} />
      {!showVideo && (
        <div className="tile-avatar">
          {kind === 'screen' ? <div className="muted row"><ScreenShare size={18} /> Connecting to {peer.name}’s screen…</div> : (
            <span className={`avatar-pulse ${peer.speaking ? 'on' : ''}`}><Avatar name={peer.name} color={peer.color} size={avatarSize} /></span>
          )}
        </div>
      )}
      {!isSelf && peer.connection && !['connected', 'new'].includes(peer.connection) && kind === 'camera' && (
        <div className="tile-reconnect"><span className="spinner" /> {peer.connection === 'failed' ? 'Reconnecting…' : 'Connecting…'}</div>
      )}

      <div className="tile-top">
        {peer.hand && kind === 'camera' && <span className="tile-badge hand" title="Hand raised"><Hand size={compact ? 13 : 15} /></span>}
        {peer.isHost && kind === 'camera' && !compact && <span className="tile-badge" title="Host"><Crown size={13} /></span>}
        {peer.effects?.gaze && kind === 'camera' && !compact && <span className="tile-badge" title="AI eye contact on"><Eye size={13} /></span>}
        <div className="spacer" />
        {q && kind === 'camera' && <span className="tile-badge" title={`${q.label}${peer.quality.rtt ? ` · ${Math.round(peer.quality.rtt)} ms` : ''}`} style={{ color: q.color }}><q.icon size={14} /></span>}
        {!compact && (
          <Menu trigger={({ toggle }) => <button className="tile-menu icon-btn icon-btn-sm" onClick={toggle} aria-label={`Options for ${peer.name}`}><MoreVertical size={16} /></button>}>
            <button onClick={() => onPin?.(pinned ? null : item.key)}>{pinned ? <><PinOff size={16} /> Unpin</> : <><Pin size={16} /> Pin to the main screen</>}</button>
            {moderator && !isSelf && kind === 'camera' && (
              <>
                <hr />
                <button onClick={() => onHost('mute', peer)} disabled={!peer.mic}><VolumeX size={16} /> Mute for everyone</button>
                {peer.hand && <button onClick={() => onHost('lowerHand', peer)}><Hand size={16} /> Lower hand</button>}
                {!peer.isHost && <button className="danger" onClick={() => onHost('remove', peer)}><UserX size={16} /> Remove from meeting</button>}
              </>
            )}
          </Menu>
        )}
      </div>

      <div className="tile-name">
        {kind === 'screen' ? <ScreenShare size={14} /> : !peer.mic && <MicOff size={14} className="mic-off" aria-label="Muted" />}
        <span>{kind === 'screen' ? `${isSelf ? 'You are' : `${peer.name} is`} presenting` : name}</span>
        {pinned && <Pin size={13} />}
      </div>
    </div>
  );
}

export default memo(VideoTile);
