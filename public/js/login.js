(function () {
  var t = localStorage.getItem('theme'); if (t) document.documentElement.setAttribute('data-theme', t);
  fetch('/api/auth/me').then(function (r) { return r.ok ? r.json() : null; }).then(function (me) {
    if (me) location.replace(me.role === 'admin' ? '/admin.html' : '/app.html');
  });
  var f = document.getElementById('f'), err = document.getElementById('err'), go = document.getElementById('go');
  f.addEventListener('submit', function (e) {
    e.preventDefault(); err.textContent = ''; go.disabled = true;
    fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: f.identifier.value.trim(), password: f.password.value }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) { if (x.ok) location.replace(x.j.redirect); else { err.textContent = x.j.error || 'Sign-in failed.'; go.disabled = false; f.password.value = ''; } })
      .catch(function () { err.textContent = 'Network error. Try again.'; go.disabled = false; });
  });
})();
