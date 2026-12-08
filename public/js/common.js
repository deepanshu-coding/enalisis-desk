/* shared helpers. All dynamic text goes through textContent (no innerHTML) => XSS-safe. */
var CURRENCY = '\u20B9'; // margin asset of the account is INR; change here if that ever differs
var csrf = null;
function h(tag, attrs) {
  var el = document.createElement(tag);
  if (attrs) for (var k in attrs) { if (k === 'class') el.className = attrs[k]; else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]); else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k]); }
  for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c == null || c === false) continue; el.appendChild(c.nodeType ? c : document.createTextNode(String(c))); }
  return el;
}
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
function num(v) { var n = Number(v); return Number.isFinite(n) ? n : null; }
function money(v, signed) {
  var n = num(v); if (n === null) return '\u2014';
  var s = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n < 0 ? '-' : (signed && n > 0 ? '+' : '')) + CURRENCY + s;
}
function qty(v) { var n = num(v); return n === null ? '\u2014' : n.toLocaleString('en-IN', { maximumFractionDigits: 8 }); }
function when(v) { if (!v) return '\u2014'; var d = new Date(v); return isNaN(d) ? '\u2014' : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }); }
function sign(v) { var n = num(v); return n === null || n === 0 ? '' : (n > 0 ? 'pos' : 'neg'); }
function pnl(v) { return h('span', { class: 'mono ' + sign(v) }, money(v, true)); }
function api(path, opts) {
  opts = opts || {}; var o = { method: opts.method || 'GET', headers: { 'content-type': 'application/json' }, credentials: 'same-origin' };
  if (o.method !== 'GET') o.headers['x-csrf-token'] = csrf;
  if (opts.body !== undefined) o.body = JSON.stringify(opts.body);
  return fetch(path, o).then(function (r) {
    if (r.status === 401) { location.replace('/'); throw new Error('signed out'); }
    return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || ('Request failed (' + r.status + ')')); throw e; } return j; });
  });
}
function boot(role) {
  var t = localStorage.getItem('theme'); if (t) document.documentElement.setAttribute('data-theme', t);
  return fetch('/api/auth/me', { credentials: 'same-origin' }).then(function (r) { if (!r.ok) { location.replace('/'); throw new Error('x'); } return r.json(); })
    .then(function (me) { if (me.role !== role) { location.replace(me.role === 'admin' ? '/admin.html' : '/app.html'); throw new Error('x'); } csrf = me.csrf; return me; });
}
function chrome(me, items, onNav) {
  var side = document.getElementById('side'), nav = {};
  items.forEach(function (it) {
    var a = h('a', { 'data-k': it.k, onclick: function () { select(it.k); side.classList.remove('open'); } }, it.t); nav[it.k] = a; side.appendChild(a);
  });
  function select(k) { Object.keys(nav).forEach(function (x) { nav[x].classList.toggle('on', x === k); }); onNav(k); history.replaceState(null, '', '#' + k); }
  document.getElementById('who').textContent = me.name;
  document.getElementById('menu').addEventListener('click', function () { side.classList.toggle('open'); });
  document.getElementById('theme').addEventListener('click', function () {
    var d = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', d); localStorage.setItem('theme', d);
  });
  document.getElementById('out').addEventListener('click', function () { api('/api/auth/logout', { method: 'POST' }).then(function () { location.replace('/'); }); });
  select(items.some(function (i) { return '#' + i.k === location.hash; }) ? location.hash.slice(1) : items[0].k);
}
function table(cols, rows, emptyMsg, onRow) {
  if (!rows.length) return h('div', { class: 'tw' }, h('div', { class: 'empty' }, emptyMsg));
  var tr = h('tr'); cols.forEach(function (c) { tr.appendChild(h('th', { class: c.r ? 'r' : '' }, c.t)); });
  var tb = h('tbody');
  rows.forEach(function (r) {
    var row = h('tr', { class: onRow ? 'click' : '' }); if (onRow) row.addEventListener('click', function () { onRow(r); });
    cols.forEach(function (c) { var v = c.f(r); row.appendChild(h('td', { class: (c.r ? 'r ' : '') + (c.m ? 'mono' : '') }, v)); }); tb.appendChild(row);
  });
  return h('div', { class: 'tw' }, h('table', null, h('thead', null, tr), tb));
}
function card(label, value, src, cls) {
  return h('div', { class: 'card ' + (cls || '') }, h('div', { class: 'lbl' }, label), h('div', { class: 'val mono' }, value), src ? h('div', { class: 'src' }, src) : null);
}
