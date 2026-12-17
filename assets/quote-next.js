// Instant-quote form for /quote/next/. Posts the same fields to the order handler
// (Cloudflare Worker) as /assets/order-form.js, so the Worker needs no change.
// Prefills from the link: the home page quote bar (?qty=&sides=&speed=) and
// ProtoFlow handoffs (?ref=&files=&design=&qty=&layers=&sides=&w=&h=).
// Keeps the summary panel in step with the choices. No prices are shown yet.
(function () {
  var form = document.getElementById('order-form');
  if (!form) return;
  var el = form.elements;
  var p = new URLSearchParams(window.location.search);

  function clean(v, max) { v = (v || '').replace(/[\u0000-\u001f\u007f]/g, '').trim(); return v.length > max ? '' : v; }
  function num(v, lo, hi, intOnly) { v = clean(v, 12); if (!/^\d+(\.\d+)?$/.test(v)) return ''; var n = Number(v); if (intOnly && n % 1) return ''; return (n >= lo && n <= hi) ? v : ''; }
  function httpsUrl(v) { v = clean(v, 2000); try { var u = new URL(v); return u.protocol === 'https:' ? u.href : ''; } catch (e) { return ''; } }
  function radios(name) { return form.querySelectorAll('input[type=radio][name="' + name + '"]'); }
  function radioVal(name) { var r = form.querySelector('input[type=radio][name="' + name + '"]:checked'); return r ? r.value : ''; }
  function pick(name, v) {
    if (!v) return false;
    var list = radios(name);
    for (var i = 0; i < list.length; i++) if (list[i].value === v) { list[i].checked = true; return true; }
    return false;
  }
  // Adds a chip for a value the page doesn't list (e.g. 3 layers from ProtoFlow), then picks it.
  function pickOrAdd(name, v, label) {
    if (!v || pick(name, v)) return;
    var group = form.querySelector('[data-chips="' + name + '"]');
    if (!group) return;
    var l = document.createElement('label'); l.className = 'chip';
    var i = document.createElement('input'); i.type = 'radio'; i.name = name; i.value = v; i.checked = true;
    var s = document.createElement('span'); s.textContent = label || v;
    l.appendChild(i); l.appendChild(s);
    group.insertBefore(l, group.lastElementChild && group.lastElementChild.dataset.last ? group.lastElementChild : null);
  }

  // Quantity: chips set the number box, and typing a number lights the matching chip.
  var qtyBox = el.qty;
  function syncQtyChips() {
    var v = qtyBox.value, hit = false;
    radios('qty_pick').forEach(function (r) { r.checked = r.value === v; if (r.checked) hit = true; });
    qtyBox.classList.toggle('custom', !!v && !hit);
  }
  radios('qty_pick').forEach(function (r) {
    r.addEventListener('change', function () { if (r.checked) { qtyBox.value = r.value; update(); } });
  });
  qtyBox.addEventListener('input', syncQtyChips);

  // Prefill from the link
  var qty = num(p.get('qty'), 1, 999999, true);
  if (qty) qtyBox.value = qty;
  pick('speed', clean(p.get('speed'), 40));
  var sidesIn = clean(p.get('sides'), 40);
  pick('sides', { '1': 'Single-sided', single: 'Single-sided', '2': 'Double-sided', double: 'Double-sided' }[sidesIn.toLowerCase()] || sidesIn);
  var layersIn = num(p.get('layers'), 1, 32, true);
  if (layersIn) pickOrAdd('layers', layersIn, layersIn);
  var w = num(p.get('w') || p.get('board_w'), 1, 1000), h = num(p.get('h') || p.get('board_h'), 1, 1000);
  if (w) el.board_w.value = w;
  if (h) el.board_h.value = h;

  var ref = clean(p.get('ref') || p.get('pf_ref'), 100);
  var files = httpsUrl(p.get('files') || p.get('files_url'));
  var design = clean(p.get('design'), 120);
  if (ref || files || design || p.get('source') === 'protoflow') {
    el.source.value = 'protoflow';
    if (ref) el.pf_ref.value = ref;
    if (design) el.design.value = design;
    if (files) el.files_url.value = files;
  }
  if (files) {
    document.getElementById('of-upload').hidden = true;
    document.getElementById('of-pf-files').hidden = false;
  }

  // File list under the drop zone
  var fileInput = el.files, drop = document.getElementById('of-drop'), list = document.getElementById('of-file-list');
  function size(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function showFiles() {
    list.textContent = '';
    var f = fileInput.files || [];
    for (var i = 0; i < f.length; i++) {
      var li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span');
      a.textContent = f[i].name; b.textContent = size(f[i].size);
      li.appendChild(a); li.appendChild(b); list.appendChild(li);
    }
    list.hidden = f.length === 0;
  }
  fileInput.addEventListener('change', function () { showFiles(); update(); });
  ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function () { drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function () { drop.classList.remove('over'); }); });

  // Summary panel
  var out = {};
  form.ownerDocument.querySelectorAll('[data-sum]').forEach(function (dd) { out[dd.getAttribute('data-sum')] = dd; });
  function set(key, v, fallback) {
    var dd = out[key]; if (!dd) return;
    dd.textContent = v || fallback || '—';
    dd.classList.toggle('unset', !v);
  }
  function update() {
    var q = qtyBox.value.trim();
    set('qty', q ? q + (q === '1' ? ' board' : ' boards') : '');
    var lv = radioVal('layers');
    set('layers', lv ? (/^\d+$/.test(lv) ? lv + (lv === '1' ? ' layer' : ' layers') : lv) : '');
    var bw = el.board_w.value.trim(), bh = el.board_h.value.trim();
    set('size', bw && bh ? bw + ' × ' + bh + ' mm' : '');
    set('sides', { 'Single-sided': 'One side', 'Double-sided': 'Both sides', 'Not sure': 'Not sure' }[radioVal('sides')] || '');
    set('speed', radioVal('speed'));
    set('need_by', el.need_by.value);
    set('parts', { 'Please source the parts from my BOM': 'We source from your BOM', "I'll supply the parts": 'You supply', 'A mix of both': 'Mix of both' }[radioVal('parts')] || '');
    set('review', { 'DFA check only (included)': 'DFA check (included)', 'Add a full design review (paid add-on)': 'Full design review (add-on)' }[radioVal('review')] || '');
    set('delivery', { "Local pickup (if you're nearby)": 'Local pickup', 'Ship to me': 'Ship to you' }[radioVal('delivery')] || '');
    var n = (fileInput.files || []).length;
    set('files', el.files_url.value ? 'From ProtoFlow' : (n ? n + (n === 1 ? ' file' : ' files') : ''), 'None yet');
    var d = el.design.value;
    if (out.design) { out.design.textContent = d; out.design.parentElement.hidden = !d; }
  }
  form.addEventListener('change', update);
  form.addEventListener('input', update);
  syncQtyChips();
  showFiles();
  update();

  // Send
  var errBox = document.getElementById('of-error');
  function showError(msg) { errBox.textContent = msg; errBox.hidden = false; errBox.scrollIntoView({ block: 'center' }); }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    errBox.hidden = true;
    var endpoint = (form.getAttribute('data-endpoint') || '').replace(/\/+$/, '');
    if (!endpoint) { showError('This form is not connected yet. Please email anthony@banditcircuits.com.'); return; }

    if (!el.files_url.value && (!fileInput.files || fileInput.files.length === 0)) return showError('Please upload your design files.');
    if (fileInput.files && fileInput.files.length > 10) return showError('Please send at most 10 files.');
    var total = 0;
    for (var i = 0; fileInput.files && i < fileInput.files.length; i++) total += fileInput.files[i].size;
    if (total > 50 * 1024 * 1024) return showError('Files are over 50 MB in total. Please email them to anthony@banditcircuits.com.');
    if (qtyBox.value && !/^\d{1,6}$/.test(qtyBox.value.trim())) return showError('Number of boards should be a whole number.');
    if (!el.name.value.trim()) { el.name.focus(); return showError('Please add your name.'); }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(el.email.value.trim())) { el.email.focus(); return showError('Please add a valid email.'); }

    var btn = document.getElementById('of-submit');
    btn.disabled = true; btn.textContent = 'Sending...';
    var data = new FormData(form);
    data.delete('qty_pick');
    fetch(endpoint + '/orders', { method: 'POST', body: data })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
      .then(function (res) {
        if (!res.ok) { var e2 = new Error(res.error || 'Something went wrong.'); e2.fromServer = true; throw e2; }
        document.getElementById('iq').hidden = true;
        document.getElementById('order-id').textContent = res.id;
        var done = document.getElementById('order-done');
        done.hidden = false; done.focus();
        window.scrollTo(0, 0);
      })
      .catch(function (err) {
        showError((err && err.fromServer ? err.message : 'We couldn\'t send your request.') + ' If it keeps happening, email anthony@banditcircuits.com.');
      })
      .then(function () { btn.disabled = false; btn.textContent = 'Request quote'; });
  });
})();
