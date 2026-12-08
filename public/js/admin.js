(function () {
  var page = document.getElementById('page'), view = 'overview', openId = null, ov = null, sock = null;
  boot('admin').then(function (me) {
    chrome(me, [{ k: 'overview', t: 'Partners overview' }, { k: 'audit', t: 'Audit log' }, { k: 'exchange', t: 'Exchange feed' }], function (k) { view = k; openId = null; show(); });
    var p = location.protocol === 'https:' ? 'wss://' : 'ws://';
    (function c() { sock = new WebSocket(p + location.host + '/ws'); sock.onmessage = function () { if (view === 'overview' && !openId && !document.querySelector('dialog[open]')) load(); }; sock.onclose = function () { setTimeout(c, 5000); }; })();
  });
  function show() { if (view === 'overview') load(); else if (view === 'audit') audit(); else exchange(); }
  function head(t, s, extra) { return h('div', { class: 'toolbar' }, h('div', null, h('h1', null, t), s ? h('p', { class: 'sub' }, s) : null), h('span', { class: 'sp' }), extra); }
  function fail(e) { clear(page).appendChild(h('p', { class: 'note warn' }, e.message)); }

  function load() {
    api('/api/admin/overview').then(function (d) { ov = d; if (view === 'overview' && !openId) draw(); }).catch(fail);
  }
  function draw() {
    clear(page); var t = ov.totals, hl = ov.health;
    page.appendChild(head('Partners overview', 'Consolidated view. Each partner only ever sees their own figures.',
      [h('span', { class: 'tag ' + (hl.dataFresh ? 'ok' : 'bad') }, hl.dataFresh ? 'Exchange data fresh' : 'Exchange data stale'), ' ', h('button', { class: 'btn', onclick: newPartner }, 'Add partner')]));
    page.appendChild(h('div', { class: 'grid' }, card('Total allocated', money(t.investment)), card('Total wallet balances', money(t.walletBalance)), card('Total realized', money(t.realizedPnl, true), null, sign(t.realizedPnl)),
      card('Total unrealized', money(t.unrealizedPnl, true), null, sign(t.unrealizedPnl)), card('Total estimated wealth', money(t.estimatedWealth))));
    page.appendChild(h('h2', null, 'Partners'));
    page.appendChild(table([
      { t: 'Partner', f: function (p) { return p.name; } }, { t: 'Email', f: function (p) { return p.email; } },
      { t: 'Status', f: function (p) { return h('span', { class: 'tag ' + (p.status === 'active' ? 'ok' : 'bad') }, p.status); } },
      { t: 'Investment', r: 1, m: 1, f: function (p) { return money(p.figures.investment); } }, { t: 'Wallet', r: 1, m: 1, f: function (p) { return money(p.figures.walletBalance); } },
      { t: 'Realized', r: 1, f: function (p) { return pnl(p.figures.realizedPnl); } }, { t: 'Unrealized', r: 1, f: function (p) { return pnl(p.figures.unrealizedPnl); } },
      { t: 'Est. wealth', r: 1, m: 1, f: function (p) { return money(p.figures.estimatedWealth); } }], ov.partners, 'No partners yet. Add the first partner.', function (p) { openId = p.id; detail(); }));
  }

  function field(label, input) { return h('div', { class: 'fld' }, h('label', null, label), input); }
  function toLocal(iso) { if (!iso) return ''; var d = new Date(iso), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function toIso(v) { return v ? new Date(v).toISOString() : null; }

  function newPartner() {
    var f = {}, err = h('div', { class: 'err' }), dlg = h('dialog');
    function inp(k, type, ph) { f[k] = h('input', { type: type || 'text', placeholder: ph || '', autocomplete: 'off' }); return f[k]; }
    var form = h('form', { class: 'in' }, h('h2', null, 'Add partner'),
      field('Full name', inp('fullName')), field('Email (login)', inp('email', 'email')), field('Temporary password (min 10 chars)', inp('password', 'password')),
      field('Investment amount', inp('investment', 'text', '0')),
      h('div', { class: 'row' }, field('Positions visible from', inp('pf', 'datetime-local')), field('Orders visible from', inp('of', 'datetime-local')), field('Trades visible from', inp('tf', 'datetime-local'))),
      err, h('div', { class: 'toolbar' }, h('button', { class: 'btn', type: 'submit' }, 'Create'), h('button', { class: 'btn ghost', type: 'button', onclick: function () { dlg.close(); } }, 'Cancel')));
    form.addEventListener('submit', function (e) {
      e.preventDefault(); err.textContent = '';
      api('/api/admin/partners', { method: 'POST', body: { fullName: f.fullName.value, email: f.email.value, password: f.password.value, investment: f.investment.value || '0', positionsFrom: toIso(f.pf.value), ordersFrom: toIso(f.of.value), tradesFrom: toIso(f.tf.value) } })
        .then(function () { dlg.close(); dlg.remove(); load(); }).catch(function (x) { err.textContent = x.message; });
    });
    dlg.appendChild(form); document.body.appendChild(dlg); dlg.addEventListener('close', function () { dlg.remove(); }); dlg.showModal();
  }

  function detail() {
    Promise.all([api('/api/admin/partners/' + openId + '/snapshot'), api('/api/admin/partners/' + openId + '/ledger'), api('/api/admin/overview')]).then(function (r) {
      var s = r[0], led = r[1].ledger, ovp = r[2].partners.filter(function (p) { return p.id === openId; })[0], f = s.figures, b = f.breakdown;
      clear(page);
      page.appendChild(head(s.partner.name, s.partner.email, [h('span', { class: 'tag ' + (s.status === 'active' ? 'ok' : 'bad') }, s.status), ' ', h('button', { class: 'btn ghost', onclick: function () { openId = null; load(); } }, '\u2190 All partners')]));
      page.appendChild(h('div', { class: 'grid' }, card('Investment', money(f.investment)), card('Wallet balance', money(f.walletBalance), 'Adj. ' + money(b.wallet.adjustment, true)),
        card('Realized P/L', money(f.realizedPnl, true), 'Exchange ' + money(b.realized.exchange, true) + ' \u00B7 Adj. ' + money(b.realized.adjustment, true), sign(f.realizedPnl)),
        card('Unrealized P/L', money(f.unrealizedPnl, true), 'Exchange ' + money(b.unrealized.exchange, true) + ' \u00B7 Adj. ' + money(b.unrealized.adjustment, true), sign(f.unrealizedPnl)),
        card('Estimated wealth', money(f.estimatedWealth))));
      page.appendChild(h('p', { class: 'note' }, 'Partner currently sees ' + s.data.positions.length + ' position(s), ' + s.data.orders.length + ' order(s), ' + s.data.trades.length + ' trade(s) based on their start dates.'));

      // adjustments
      var a = { field: h('select', null, h('option', { value: 'wallet' }, 'Wallet balance'), h('option', { value: 'realized' }, 'Realized P/L'), h('option', { value: 'unrealized' }, 'Unrealized P/L')),
        dir: h('select', null, h('option', { value: 'increase' }, 'Increase (+)'), h('option', { value: 'decrease' }, 'Decrease (\u2212)')), amt: h('input', { inputmode: 'decimal', placeholder: '0.00' }), why: h('input', { placeholder: 'Reason (required, kept in audit ledger)' }) };
      var aerr = h('div', { class: 'err' });
      var aform = h('form', { class: 'panel' }, h('h2', null, 'Adjust displayed figures'), h('div', { class: 'row' }, field('Figure', a.field), field('Direction', a.dir), field('Amount', a.amt)), field('Reason', a.why), aerr, h('button', { class: 'btn', type: 'submit' }, 'Record adjustment'));
      aform.addEventListener('submit', function (e) { e.preventDefault(); aerr.textContent = '';
        api('/api/admin/partners/' + openId + '/adjust', { method: 'POST', body: { field: a.field.value, direction: a.dir.value, amount: a.amt.value.trim(), reason: a.why.value } }).then(detail).catch(function (x) { aerr.textContent = x.message; }); });
      page.appendChild(aform);

      // investment
      var iv = { amt: h('input', { inputmode: 'decimal', value: f.investment.replace(/\.?0+$/, '') }), why: h('input', { placeholder: 'Reason (required)' }) }, ierr = h('div', { class: 'err' });
      var iform = h('form', { class: 'panel' }, h('h2', null, 'Investment / allocated capital'), h('div', { class: 'row' }, field('Amount', iv.amt), field('Reason', iv.why)), ierr, h('button', { class: 'btn', type: 'submit' }, 'Update investment'));
      iform.addEventListener('submit', function (e) { e.preventDefault(); ierr.textContent = '';
        api('/api/admin/partners/' + openId + '/investment', { method: 'POST', body: { amount: iv.amt.value.trim(), reason: iv.why.value } }).then(detail).catch(function (x) { ierr.textContent = x.message; }); });
      page.appendChild(iform);

      // account + visibility
      var ac = { name: h('input', { value: s.partner.name }), email: h('input', { type: 'email', value: s.partner.email }), status: h('select', null, h('option', { value: 'active' }, 'Active'), h('option', { value: 'suspended' }, 'Suspended')), pw: h('input', { type: 'password', placeholder: 'Leave blank to keep', autocomplete: 'new-password' }),
        pf: h('input', { type: 'datetime-local', value: toLocal(s.visibleFrom.positions) }), of: h('input', { type: 'datetime-local', value: toLocal(s.visibleFrom.orders) }), tf: h('input', { type: 'datetime-local', value: toLocal(s.visibleFrom.trades) }) };
      ac.status.value = s.status; var cerr = h('div', { class: 'err' }), cok = h('div', { class: 'okmsg' });
      var cform = h('form', { class: 'panel' }, h('h2', null, 'Account & visibility'), h('div', { class: 'row' }, field('Name', ac.name), field('Email', ac.email), field('Status', ac.status), field('Reset password', ac.pw)),
        h('p', { class: 'sub' }, 'Start dates are enforced in database queries. Leave empty to hide the section entirely.'),
        h('div', { class: 'row' }, field('Open Positions from', ac.pf), field('Orders from', ac.of), field('Trade History from', ac.tf)), cerr, cok, h('button', { class: 'btn', type: 'submit' }, 'Save changes'));
      cform.addEventListener('submit', function (e) { e.preventDefault(); cerr.textContent = ''; cok.textContent = '';
        var body = { fullName: ac.name.value, email: ac.email.value, status: ac.status.value, positionsFrom: toIso(ac.pf.value), ordersFrom: toIso(ac.of.value), tradesFrom: toIso(ac.tf.value) };
        if (ac.pw.value) body.password = ac.pw.value;
        api('/api/admin/partners/' + openId, { method: 'PATCH', body: body }).then(function () { cok.textContent = 'Saved.'; ac.pw.value = ''; }).catch(function (x) { cerr.textContent = x.message; }); });
      page.appendChild(cform);

      page.appendChild(h('h2', null, 'Immutable adjustment ledger'));
      page.appendChild(table([{ t: 'When', f: function (x) { return when(x.created_at); } }, { t: 'Figure', f: function (x) { return x.field; } }, { t: 'Type', f: function (x) { return x.direction; } },
        { t: 'Delta', r: 1, f: function (x) { return pnl(x.signed_delta); } }, { t: 'Before', r: 1, m: 1, f: function (x) { return money(x.before_value); } }, { t: 'After', r: 1, m: 1, f: function (x) { return money(x.after_value); } },
        { t: 'Reason', f: function (x) { return x.reason; } }, { t: 'By', f: function (x) { return x.admin_login; } }], led, 'No changes recorded yet.'));
    }).catch(fail);
  }

  function audit() {
    api('/api/admin/audit').then(function (d) {
      clear(page); page.appendChild(head('Audit log', 'Append-only. Logins, partner changes and adjustments.'));
      page.appendChild(table([{ t: 'When', f: function (x) { return when(x.created_at); } }, { t: 'Actor', f: function (x) { return x.actor_type + (x.actor_id ? ' #' + x.actor_id : ''); } }, { t: 'Action', f: function (x) { return x.action; } },
        { t: 'Detail', f: function (x) { return JSON.stringify(x.detail).slice(0, 140); } }, { t: 'IP', f: function (x) { return x.ip || ''; } }], d.audit, 'Nothing logged yet.'));
    }).catch(fail);
  }
  function exchange() {
    api('/api/admin/exchange').then(function (d) {
      clear(page); page.appendChild(head('Exchange feed', 'Administrator-only technical status of the centralized account connection.'));
      var s = d.streams, hl = d.health;
      page.appendChild(h('div', { class: 'grid' },
        card('Exchange credentials', hl.exchangeConfigured ? 'Configured' : 'Missing', 'Stored server-side only'),
        card('REST sync', hl.dataFresh ? 'Fresh' : 'Stale', 'Last: ' + when(hl.exchangeSyncAt)),
        card('Market stream', s.marketStream.connected ? (s.marketStream.stale ? 'Stale' : 'Connected') : 'Disconnected', 'Last: ' + when(s.marketStream.lastMessageAt)),
        card('Account stream', s.accountStream.configured ? (s.accountStream.connected ? 'Connected' : 'Disconnected') : 'Not configured', s.accountStream.lastError ? 'Error: ' + s.accountStream.lastError : 'Events: ' + (Object.keys(s.accountStream.eventsSeen).join(', ') || 'none yet'))));
      page.appendChild(h('h2', null, 'Open positions on the exchange (admin only)'));
      page.appendChild(table([{ t: 'Symbol', f: function (x) { return x.symbol; } }, { t: 'Side', f: function (x) { return x.position_type; } }, { t: 'Qty', r: 1, m: 1, f: function (x) { return qty(x.quantity); } },
        { t: 'Entry', r: 1, m: 1, f: function (x) { return qty(x.entry_price); } }, { t: 'Opened', f: function (x) { return when(x.opened_at); } }], d.positions, 'No open positions.'));
    }).catch(fail);
  }
})();
