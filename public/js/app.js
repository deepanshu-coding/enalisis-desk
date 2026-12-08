(function () {
  var page = document.getElementById('page'), snap = null, view = 'overview', ws = null, retry = 1000;
  boot('partner').then(function (me) {
    chrome(me, [{ k: 'overview', t: 'Overview' }, { k: 'positions', t: 'Open Positions' }, { k: 'orders', t: 'Orders' }, { k: 'trades', t: 'Trade History' }], function (k) { view = k; render(); });
    connect(); poll();
  });
  function poll() { api('/api/partner/snapshot').then(function (s) { snap = s; render(); }).catch(function () {}); }
  setInterval(function () { if (!ws || ws.readyState !== 1) poll(); }, 15000);
  function connect() {
    var p = location.protocol === 'https:' ? 'wss://' : 'ws://';
    ws = new WebSocket(p + location.host + '/ws');
    ws.onmessage = function (e) { var m = JSON.parse(e.data); if (m.type === 'snapshot') { snap = m.data; retry = 1000; render(); } };
    ws.onclose = function (e) { if (e.code === 4001) return location.replace('/'); setTimeout(connect, retry); retry = Math.min(retry * 2, 30000); };
  }
  function status() {
    var hl = snap.health, live = hl.dataFresh && hl.priceFeedLive;
    return h('span', { class: 'tag ' + (live ? 'ok' : 'warn') }, live ? 'Live' : 'Delayed \u00B7 updated ' + when(hl.exchangeSyncAt || snap.generatedAt));
  }
  function render() {
    if (!snap) return clear(page).appendChild(h('p', { class: 'sub' }, 'Loading\u2026'));
    clear(page);
    var f = snap.figures, b = f.breakdown;
    var titles = { overview: 'Overview', positions: 'Open Positions', orders: 'Orders', trades: 'Trade History' };
    page.appendChild(h('div', { class: 'toolbar' }, h('div', null, h('h1', null, titles[view]), h('p', { class: 'sub' }, 'Welcome, ' + snap.partner.name)), h('span', { class: 'sp' }), status()));
    if (view === 'overview') {
      page.appendChild(h('div', { class: 'grid' },
        card('Estimated current wealth', money(f.estimatedWealth), 'Wallet balance + unrealized P/L', 'hero'),
        card('My investment / allocated capital', money(f.investment)),
        card('My wallet balance', money(f.walletBalance), h('span', null, 'Investment + realized P/L' + (Number(b.wallet.adjustment) ? ' (incl. admin adjustment ' + money(b.wallet.adjustment, true) + ')' : ''))),
        card('My realized P/L', money(f.realizedPnl, true), srcLine(b.realized), sign(f.realizedPnl)),
        card('My unrealized P/L', money(f.unrealizedPnl, true), srcLine(b.unrealized), sign(f.unrealizedPnl)),
        card('My total profit / loss', money(f.totalPnl, true), 'Realized + unrealized', sign(f.totalPnl))));
      page.appendChild(h('p', { class: 'note' }, 'Figures are your allocated share of the partnership account. Exchange-derived amounts and administrator adjustments are shown separately on each card.'));
    }
    if (view === 'positions') {
      note('positions');
      page.appendChild(table([
        { t: 'Symbol', f: function (r) { return r.symbol; } }, { t: 'Side', f: function (r) { return h('span', { class: 'tag' }, r.side); } },
        { t: 'Quantity', r: 1, m: 1, f: function (r) { return qty(r.quantity); } }, { t: 'Entry', r: 1, m: 1, f: function (r) { return qty(r.entryPrice); } },
        { t: 'Mark', r: 1, m: 1, f: function (r) { return qty(r.markPrice); } }, { t: 'Leverage', r: 1, f: function (r) { return r.leverage ? r.leverage + 'x' : '\u2014'; } },
        { t: 'Liq. price', r: 1, m: 1, f: function (r) { return qty(r.liquidationPrice); } }, { t: 'Unrealized P/L', r: 1, f: function (r) { return pnl(r.unrealizedPnl); } },
        { t: 'Opened', f: function (r) { return when(r.openedAt); } }], snap.data.positions, 'No open positions since your start date.'));
    }
    if (view === 'orders') {
      note('orders');
      page.appendChild(table([
        { t: 'Time', f: function (r) { return when(r.time); } }, { t: 'Symbol', f: function (r) { return r.symbol; } }, { t: 'Side', f: function (r) { return r.side || '\u2014'; } },
        { t: 'Type', f: function (r) { return r.type || '\u2014'; } }, { t: 'Price', r: 1, m: 1, f: function (r) { return qty(r.price); } }, { t: 'Quantity', r: 1, m: 1, f: function (r) { return qty(r.quantity); } },
        { t: 'Filled', r: 1, m: 1, f: function (r) { return qty(r.filled); } }, { t: 'Status', f: function (r) { return h('span', { class: 'tag ' + (r.open ? 'warn' : '') }, r.open ? 'OPEN' : (r.status || '\u2014')); } }], snap.data.orders, 'No orders since your start date.'));
    }
    if (view === 'trades') {
      note('trades');
      page.appendChild(table([
        { t: 'Time', f: function (r) { return when(r.time); } }, { t: 'Symbol', f: function (r) { return r.symbol; } }, { t: 'Side', f: function (r) { return r.side || '\u2014'; } },
        { t: 'Price', r: 1, m: 1, f: function (r) { return qty(r.price); } }, { t: 'Quantity', r: 1, m: 1, f: function (r) { return qty(r.quantity); } },
        { t: 'Fee', r: 1, m: 1, f: function (r) { return qty(r.fee); } }, { t: 'Realized P/L', r: 1, f: function (r) { return pnl(r.realizedProfit); } }], snap.data.trades, 'No trades since your start date.'));
    }
  }
  function srcLine(x) { return [h('span', { class: 'tag' }, 'Exchange ' + money(x.exchange, true)), h('span', { class: 'tag' }, 'Admin adj. ' + money(x.adjustment, true))]; }
  function note(k) {
    var d = snap.visibleFrom[k];
    page.appendChild(h('p', { class: 'note' }, d ? 'Showing activity from ' + when(d) + ' onward.' : 'Access to this section has not been enabled yet.'));
  }
})();
