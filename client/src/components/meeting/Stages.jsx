import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp } from 'lucide-react';
import { useSize } from '../../media/hooks.js';
import VideoTile from './VideoTile.jsx';

const GAP = 10;
export const tierFor = (w) => (w >= 560 ? 'high' : w >= 250 ? 'mid' : 'low');

/** Choose the column count that maximises tile area for n tiles of a given aspect. */
export function bestGrid(n, W, H, aspect = 16 / 9) {
  let best = { cols: 1, rows: 1, w: 0, h: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    let w = (W - GAP * (cols - 1)) / cols;
    let h = w / aspect;
    if (h * rows + GAP * (rows - 1) > H) { h = (H - GAP * (rows - 1)) / rows; w = h * aspect; }
    if (w * h > best.w * best.h) best = { cols, rows, w, h };
  }
  return best;
}

/** Adaptive gallery with pagination — scales to large meetings. */
export function GridStage({ items, pinned, onPin, moderator, onHost, reportTiers }) {
  const ref = useRef(null);
  const { width: W, height: H } = useSize(ref);
  const [page, setPage] = useState(0);
  const pageSize = W < 700 ? 6 : W < 1100 ? 12 : 20;
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const cur = Math.min(page, pages - 1);

  // Keep active speakers visible: if someone talking is off-page, bring them onto this page.
  const visible = useMemo(() => {
    const slice = items.slice(cur * pageSize, cur * pageSize + pageSize);
    const offSpeakers = items.filter((it, i) => it.peer.speaking && (i < cur * pageSize || i >= (cur + 1) * pageSize));
    for (const sp of offSpeakers.slice(0, 2)) {
      const idx = [...slice].reverse().findIndex((it) => !it.isSelf && !it.peer.speaking && it.key !== pinned);
      if (idx >= 0) slice[slice.length - 1 - idx] = sp;
    }
    return slice;
  }, [items, cur, pageSize, pinned]);

  const grid = bestGrid(visible.length || 1, Math.max(0, W), Math.max(0, H));
  const tileW = Math.floor(grid.w), tileH = Math.floor(grid.h);

  useEffect(() => {
    const tiers = {};
    for (const it of visible) if (!it.isSelf) tiers[it.peer.sid] = tierFor(tileW);
    reportTiers(tiers);
  }, [visible, tileW, reportTiers]);

  return (
    <div className="stage-grid" ref={ref}>
      <div className="grid-inner" style={{ gridTemplateColumns: `repeat(${grid.cols}, ${tileW}px)`, gridAutoRows: `${tileH}px` }}>
        {visible.map((it) => (
          <VideoTile key={it.key} item={it} width={tileW} pinned={pinned === it.key} onPin={onPin} moderator={moderator} onHost={onHost} />
        ))}
      </div>
      {pages > 1 && (
        <>
          <button className="page-btn left" onClick={() => setPage(Math.max(0, cur - 1))} disabled={cur === 0} aria-label="Previous page"><ChevronLeft size={22} /></button>
          <button className="page-btn right" onClick={() => setPage(Math.min(pages - 1, cur + 1))} disabled={cur === pages - 1} aria-label="Next page"><ChevronRight size={22} /></button>
          <div className="page-dots" aria-label={`Page ${cur + 1} of ${pages}`}>{Array.from({ length: pages }, (_, i) => <i key={i} className={i === cur ? 'on' : ''} />)}</div>
        </>
      )}
    </div>
  );
}

/** One featured item (pinned / screen share / active speaker) + filmstrip. */
export function SpotlightStage({ featured, others, pinned, onPin, moderator, onHost, reportTiers, children }) {
  const ref = useRef(null);
  const stripRef = useRef(null);
  const { width: W } = useSize(ref);
  const [showStrip, setShowStrip] = useState(true);
  const narrow = W < 760;
  const stripW = narrow ? 160 : 232;
  const maxStrip = narrow ? 3 : 6;
  const shown = showStrip ? others.slice(0, maxStrip) : [];
  const overflow = others.length - shown.length;

  useEffect(() => {
    const tiers = {};
    if (featured && !featured.isSelf && featured.kind === 'camera') tiers[featured.peer.sid] = 'high';
    for (const it of shown) if (!it.isSelf && !tiers[it.peer.sid]) tiers[it.peer.sid] = 'low';
    reportTiers(tiers);
  }, [featured, shown, reportTiers]);

  return (
    <div className={`stage-spotlight ${narrow ? 'narrow' : ''}`} ref={ref}>
      <div className="spotlight-main">
        {children || (featured && <VideoTile item={featured} width={Math.max(300, W - stripW)} featured pinned={pinned === featured.key} onPin={onPin} moderator={moderator} onHost={onHost} />)}
      </div>
      {others.length > 0 && (
        <aside className="filmstrip" ref={stripRef} style={{ width: showStrip ? stripW : 44 }}>
          <button className="icon-btn icon-btn-sm strip-toggle" onClick={() => setShowStrip((s) => !s)} aria-label={showStrip ? 'Hide participants' : 'Show participants'}>
            {showStrip ? (narrow ? <ChevronRight size={16} /> : <ChevronUp size={16} />) : <ChevronDown size={16} />}
          </button>
          {shown.map((it) => (
            <div key={it.key} className="strip-tile" style={{ height: stripW * 0.5625 }}>
              <VideoTile item={it} width={stripW} pinned={pinned === it.key} onPin={onPin} moderator={moderator} onHost={onHost} />
            </div>
          ))}
          {overflow > 0 && showStrip && <div className="strip-more">+{overflow} more</div>}
        </aside>
      )}
    </div>
  );
}
