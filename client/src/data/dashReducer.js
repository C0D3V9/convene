// Shared dashboard state machine. The same reducer runs on every client (for
// optimistic updates and solo mode) and mirrors the server's applyDashOp, so
// all participants converge on the same dashboard.

export const emptyDashboard = () => ({ title: 'Meeting dashboard', datasets: {}, widgets: {}, filters: {}, presenter: null, focus: null, version: 0 });

export function applyDashOp(state, op, by = null) {
  const d = { ...state, datasets: { ...state.datasets }, widgets: { ...state.widgets } };
  switch (op?.type) {
    case 'dataset.put': d.datasets[op.dataset.id] = op.dataset; break;
    case 'dataset.remove':
      delete d.datasets[op.id];
      for (const [wid, w] of Object.entries(d.widgets)) if (w.datasetId === op.id) delete d.widgets[wid];
      break;
    case 'widget.put': d.widgets[op.widget.id] = { ...op.widget, updatedBy: by, updatedAt: Date.now() }; break;
    case 'widget.remove': delete d.widgets[op.id]; if (d.focus === op.id) d.focus = null; break;
    case 'filters.set': d.filters = op.filters || {}; break;
    case 'meta.set': d.title = op.title ?? d.title; break;
    case 'presenter.set': d.presenter = op.sid ?? null; break;
    case 'focus.set': d.focus = op.widgetId ?? null; break;
    case 'state.load': return { ...emptyDashboard(), ...op.state, presenter: state.presenter, version: state.version + 1 };
    case 'state.reset': return { ...emptyDashboard(), presenter: state.presenter, version: state.version + 1 };
    default: return state;
  }
  d.version = state.version + 1;
  return d;
}

/** Strip ephemeral fields so a dashboard can be saved/exported. */
export function serializeDashboard(d) {
  const { presenter, focus, version, ...rest } = d;
  return rest;
}
