// Quote form that sends orders to the Bandit Circuits order handler (Cloudflare Worker).
// Prefills from the link: the home page quote bar (?qty=&sides=&speed=) and
// ProtoFlow handoffs (?ref=&files=&design=&qty=&layers=&sides=&w=&h=).
(function () {
  var form = document.getElementById('order-form');
  if (!form) return;
  var p = new URLSearchParams(window.location.search);

  function clean(v, max) { v = (v || '').replace(/[\u0000-\u001f\u007f]/g, '').trim(); return v.length > max ? '' : v; }
  function num(v, lo, hi, intOnly) { v = clean(v, 12); if (!/^\d+(\.\d+)?$/.test(v)) return ''; var n = Number(v); if (intOnly && n % 1) return ''; return (n >= lo && n <= hi) ? v : ''; }
  function httpsUrl(v) { v = clean(v, 2000); try { var u = new URL(v); return u.protocol === 'https:' ? u.href : ''; } catch (e) { return ''; } }
  function setHidden(name, v) { if (v) form.elements[name].value = v; }
  function pick(name, v) {
    if (!v) return;
    var list = form.querySelectorAll('input[type=radio][name="' + name + '"]');
    for (var i = 0; i < list.length; i++) if (list[i].value === v) list[i].checked = true;
  }

  // Quote bar and ProtoFlow both send qty
  var qty = num(p.get('qty'), 1, 999999, true);
  if (qty) form.elements.qty.value = qty;
  pick('speed', clean(p.get('speed'), 40));
  var sidesIn = clean(p.get('sides'), 40);
  pick('sides', { '1': 'Single-sided', single: 'Single-sided', '2': 'Double-sided', double: 'Double-sided' }[sidesIn.toLowerCase()] || sidesIn);

  // ProtoFlow handoff
  var ref = clean(p.get('ref') || p.get('pf_ref'), 100);
  var files = httpsUrl(p.get('files') || p.get('files_url'));
  var design = clean(p.get('design'), 120);
  if (ref || files || design || p.get('source') === 'protoflow') {
    setHidden('source', 'protoflow');
    setHidden('pf_ref', ref);
    setHidden('design', design);
    setHidden('files_url', files);
    setHidden('layers', num(p.get('layers'), 1, 32, true));
    setHidden('board_w', num(p.get('w') || p.get('board_w'), 1, 1000));
    setHidden('board_h', num(p.get('h') || p.get('board_h'), 1, 1000));
  }
  if (files) {
    document.getElementById('of-upload').hidden = true;
    document.getElementById('of-pf-files').hidden = false;
  }

  var errBox = document.getElementById('of-error');
  function showError(msg) { errBox.textContent = msg; errBox.hidden = false; errBox.scrollIntoView({ block: 'center' }); }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    errBox.hidden = true;
    var endpoint = (form.getAttribute('data-endpoint') || '').replace(/\/+$/, '');
    if (!endpoint) { showError('This form is not connected yet. Please email anthony@banditcircuits.com.'); return; }

    var name = form.elements.name.value.trim(), email = form.elements.email.value.trim();
    if (!name) return showError('Please add your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showError('Please add a valid email.');
    var fileInput = form.elements.files;
    if (!form.elements.files_url.value && (!fileInput.files || fileInput.files.length === 0)) return showError('Please upload your design files.');
    if (fileInput.files && fileInput.files.length > 10) return showError('Please send at most 10 files.');
    var total = 0;
    for (var i = 0; fileInput.files && i < fileInput.files.length; i++) total += fileInput.files[i].size;
    if (total > 50 * 1024 * 1024) return showError('Files are over 50 MB in total. Please email them to anthony@banditcircuits.com.');

    var btn = form.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Sending...';
    fetch(endpoint + '/orders', { method: 'POST', body: new FormData(form) })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
      .then(function (res) {
        if (!res.ok) { var e2 = new Error(res.error || 'Something went wrong.'); e2.fromServer = true; throw e2; }
        form.hidden = true;
        document.getElementById('order-id').textContent = res.id;
        var done = document.getElementById('order-done');
        done.hidden = false; done.focus();
      })
      .catch(function (err) {
        showError((err && err.fromServer ? err.message : 'We couldn\'t send your request.') + ' If it keeps happening, email anthony@banditcircuits.com.');
      })
      .then(function () { btn.disabled = false; btn.textContent = 'Request quote'; });
  });
})();
