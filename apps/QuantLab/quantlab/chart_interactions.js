/* Horizontal time navigation; independent visible-data scales for every subplot. */
(async () => {
  const figure = JSON.parse(document.getElementById('figure-data').textContent);
  const gd = document.getElementById('chart');
  const DAY = 86400000;
  const number = value => typeof value === 'number' && Number.isFinite(value);
  const timestamp = value => typeof value === 'number' ? value : Date.parse(value);
  const dates = figure.data[0].x.map(timestamp);
  const bounds = [dates[0] - DAY, dates[dates.length - 1] + DAY];
  const xAxes = Object.keys(figure.layout).filter(k => /^xaxis\d*$/.test(k));
  const yAxes = Object.keys(figure.layout).filter(k => /^yaxis\d*$/.test(k));
  const series = figure.data.map((trace, index) => ({
    trace: structuredClone(trace), index, dates: trace.x.map(timestamp),
    axis: (trace.yaxis || 'y').replace(/^y/, 'yaxis'),
  }));

  function normalizeRange(start, end) {
    if (!number(start) || !number(end) || start >= end) return bounds.slice();
    const width = Math.min(bounds[1] - bounds[0], Math.max(14 * DAY, end - start));
    let left = Math.max(bounds[0], Math.min((start + end - width) / 2, bounds[1] - width));
    let right = left + width;
    // Long suspensions/holidays must not leave every subplot empty.
    if (!dates.some(d => d >= left && d <= right)) {
      const center = (left + right) / 2;
      const nearest = dates.reduce((a, b) => Math.abs(a - center) < Math.abs(b - center) ? a : b);
      left = Math.max(bounds[0], Math.min(nearest - width / 2, bounds[1] - width));
      right = left + width;
    }
    return [left, right];
  }

  function visibleRanges(start, end) {
    const values = Object.fromEntries(yAxes.map(axis => [axis, []]));
    const zeroAxes = new Set();
    for (const {trace, index, dates: xs, axis} of series) {
      const visibility = gd.data?.[index]?.visible ?? trace.visible;
      if (visibility === 'legendonly' || visibility === false) continue;
      if (trace.type === 'bar' || trace.fill === 'tozeroy') zeroAxes.add(axis);
      const fields = trace.type === 'candlestick' ? ['open', 'high', 'low', 'close'] : ['y'];
      // Include adjacent endpoints for continuous lines crossing the viewport boundary.
      let first = xs.findIndex(d => d >= start);
      let last = xs.findLastIndex(d => d <= end);
      if (first < 0 || last < 0) continue;
      const continuous = trace.type === 'scatter' && (trace.mode || '').includes('lines');
      if (continuous) { first = Math.max(0, first - 1); last = Math.min(xs.length - 1, last + 1); }
      if (first > last) continue;
      for (let i = first; i <= last; i++) {
        for (const field of fields) {
          const value = trace[field]?.[i];
          if (number(value)) values[axis].push(value);
        }
      }
    }
    // RSI should retain its conventional 0–100 reading and its threshold lines.
    const rsiAxis = series.find(s => s.trace.name === 'RSI')?.axis;
    const updates = {};
    for (const axis of yAxes) {
      const ys = values[axis];
      if (!ys.length) continue;
      if (zeroAxes.has(axis)) ys.push(0);
      let low = Math.min(...ys), high = Math.max(...ys);
      const pad = Math.max((high - low) * .08, Math.max(Math.abs(high), Math.abs(low)) * .005, .001);
      const range = axis === rsiAxis ? [0, 100] : [low - pad, high + pad];
      if (zeroAxes.has(axis) && low >= 0) range[0] = 0;
      // Positive prices and cash values never acquire meaningless negative scales.
      if (axis === 'yaxis' && low > 0) range[0] = Math.max(0, range[0]);
      updates[`${axis}.range`] = range;
      updates[`${axis}.autorange`] = false;
    }
    return updates;
  }

  let currentRange = bounds.slice();
  function navigationUpdates(start, end) {
    currentRange = normalizeRange(start, end);
    const updates = visibleRanges(...currentRange);
    for (const axis of xAxes) {
      updates[`${axis}.range`] = currentRange.map(d => new Date(d).toISOString());
      updates[`${axis}.autorange`] = false;
    }
    const count = dates.filter(d => d >= currentRange[0] && d <= currentRange[1]).length;
    document.getElementById('window-label').textContent = `${new Date(currentRange[0]).toISOString().slice(0, 10)} → ${new Date(currentRange[1]).toISOString().slice(0, 10)} · ${count} 根日线`;
    return updates;
  }

  const initial = navigationUpdates(...bounds);
  for (const [key, value] of Object.entries(initial)) {
    const [axis, property] = key.split('.');
    figure.layout[axis][property] = value;
  }
  await Plotly.newPlot(gd, figure.data, figure.layout, {
    responsive: true, displaylogo: false, scrollZoom: true, doubleClick: false,
    showAxisDragHandles: false, showAxisRangeEntryBoxes: false,
    modeBarButtonsToRemove: ['zoom2d', 'pan2d', 'select2d', 'lasso2d', 'autoScale2d', 'resetScale2d', 'zoomIn2d', 'zoomOut2d'],
  });

  // Serialize relayouts and coalesce fast wheel events; our own Y changes never feed back.
  let pendingRange = null, updating = false;
  async function navigate(start, end) {
    pendingRange = [start, end];
    if (updating) return;
    updating = true;
    try {
      while (pendingRange) {
        const range = pendingRange;
        pendingRange = null;
        await Plotly.relayout(gd, navigationUpdates(...range));
      }
    } finally { updating = false; }
  }
  gd.on('plotly_relayout', event => {
    if (updating) return;
    for (const axis of xAxes) {
      if (event[`${axis}.autorange`]) { navigate(...bounds); return; }
      const range = event[`${axis}.range`];
      if (range || (`${axis}.range[0]` in event && `${axis}.range[1]` in event)) {
        navigate(timestamp(range ? range[0] : event[`${axis}.range[0]`]), timestamp(range ? range[1] : event[`${axis}.range[1]`]));
        return;
      }
    }
  });
  gd.on('plotly_restyle', () => navigate(...currentRange));
  // Precision touchpads report two-finger horizontal movement as wheel.deltaX.
  // Plotly's scrollZoom only handles the vertical component, so consume the
  // horizontal gesture here and translate its pixel distance into time.
  gd.addEventListener('wheel', event => {
    const axis = gd._fullLayout?.xaxis;
    if (!axis || !event.deltaX) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? axis._length : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    // Let predominantly vertical wheel gestures keep their date-zoom behavior.
    if (Math.abs(dx) < Math.abs(dy)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const width = currentRange[1] - currentRange[0];
    const shift = dx / Math.max(axis._length, 1) * width;
    navigate(currentRange[0] + shift, currentRange[1] + shift);
  }, {capture: true, passive: false});
  gd.on('plotly_doubleclick', () => { navigate(...bounds); return false; });
  document.getElementById('reset-view').onclick = () => navigate(...bounds);
  document.querySelectorAll('[data-months]').forEach(button => {
    button.onclick = () => {
      const end = new Date(dates[dates.length - 1]);
      const start = new Date(end);
      start.setUTCMonth(start.getUTCMonth() - Number(button.dataset.months));
      navigate(start.getTime(), end.getTime() + DAY);
    };
  });
  for (const mode of ['pan', 'zoom']) {
    document.getElementById(`${mode}-mode`).onclick = () => {
      Plotly.relayout(gd, {dragmode: mode});
      for (const item of ['pan', 'zoom']) document.getElementById(`${item}-mode`).setAttribute('aria-pressed', String(item === mode));
    };
  }
  // Expose readiness for smoke checks and keep all chart data local to this frame.
  gd.dataset.ready = 'true';
})();
