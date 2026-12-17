// Bandit Circuits order handler.
//
// POST /orders  (multipart/form-data from the quote form on banditcircuits.com)
//   Saves the order to R2 at orders/<id>/order.json and each design file at
//   orders/<id>/files/<name>. For ProtoFlow orders with a files_url, the zip is
//   copied from ProtoFlow into R2 so the order doesn't depend on their link.
//   Emails everyone in NOTIFY_TO (comma-separated) if the MAIL binding is set up. Returns { ok, id }.
// GET /health   returns { ok: true, email, notify } so you can check the Worker is up and email is wired.

const MAX_FILES = 10;
const MAX_TOTAL_UPLOAD = 50 * 1024 * 1024; // 50 MB across all uploaded files
const MAX_REMOTE_FILE = 100 * 1024 * 1024; // 100 MB for a ProtoFlow files_url

// Form fields we keep, with a length limit for each. Anything else is ignored.
const FIELDS = {
  name: 200, email: 200, company: 200, phone: 50,
  qty: 10, sides: 40, speed: 40, need_by: 20,
  parts: 80, review: 80, delivery: 80, notes: 5000,
  source: 40, pf_ref: 100, design: 120, files_url: 2000,
  layers: 10, board_w: 12, board_h: 12,
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    }
    if (url.pathname === '/health' && request.method === 'GET') {
      return json({ ok: true, email: Boolean(env.MAIL), notify: notifyList(env).length }, 200, cors);
    }
    if (url.pathname !== '/orders' || request.method !== 'POST') {
      return json({ ok: false, error: 'Not found' }, 404, cors);
    }
    if (!cors) {
      return json({ ok: false, error: 'This site is not allowed to send orders' }, 403);
    }

    let form;
    try {
      form = await request.formData();
    } catch (e) {
      return json({ ok: false, error: 'Could not read the form' }, 400, cors);
    }

    // Spam trap: a hidden field people never see. Bots fill it in.
    if ((form.get('website') || '').toString().trim() !== '') {
      return json({ ok: true, id: 'received' }, 200, cors);
    }

    const order = {};
    for (const [key, max] of Object.entries(FIELDS)) {
      const v = form.get(key);
      if (typeof v === 'string' && v.trim() !== '') order[key] = v.trim().slice(0, max);
    }

    const problems = [];
    if (!order.name) problems.push('Please add your name.');
    if (!order.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.email)) problems.push('Please add a valid email.');
    if (order.qty && !/^\d{1,6}$/.test(order.qty)) problems.push('Number of boards should be a whole number.');
    // Only ProtoFlow orders may send a files link, and only over https.
    if (order.files_url && (order.source !== 'protoflow' || !isHttps(order.files_url))) delete order.files_url;

    const uploads = form.getAll('files').filter((f) => f && typeof f === 'object' && f.size > 0);
    if (uploads.length > MAX_FILES) problems.push(`Please send at most ${MAX_FILES} files.`);
    const total = uploads.reduce((n, f) => n + f.size, 0);
    if (total > MAX_TOTAL_UPLOAD) problems.push('Files are over 50 MB in total. Email them to us instead.');
    if (uploads.length === 0 && !order.files_url) problems.push('Please upload your design files.');
    if (problems.length) return json({ ok: false, error: problems.join(' ') }, 400, cors);

    const id = orderId();
    const prefix = `orders/${id}/`;
    order.id = id;
    order.received_at = new Date().toISOString();
    order.files = [];

    for (const f of uploads) {
      const key = prefix + 'files/' + safeName(f.name, order.files.length);
      await env.ORDERS.put(key, f, {
        httpMetadata: { contentType: f.type || 'application/octet-stream' },
      });
      order.files.push({ key, name: f.name, size: f.size });
    }

    // ProtoFlow sends a link to the files instead of an upload: keep our own copy.
    if (order.files_url) {
      try {
        const res = await fetch(order.files_url, { redirect: 'follow' });
        if (!res.ok) {
          order.files_url_error = `Download failed with status ${res.status}`;
        } else {
          const body = await readLimited(res.body, MAX_REMOTE_FILE);
          if (!body) {
            order.files_url_error = 'File too large to copy (over 100 MB)';
          } else {
            const key = prefix + 'files/protoflow-files' + extFromUrl(order.files_url);
            await env.ORDERS.put(key, body, {
              httpMetadata: { contentType: res.headers.get('Content-Type') || 'application/octet-stream' },
            });
            order.files.push({ key, name: 'From ProtoFlow', size: body.byteLength });
          }
        }
      } catch (e) {
        order.files_url_error = 'Download failed';
      }
    }

    await env.ORDERS.put(prefix + 'order.json', JSON.stringify(order, null, 2), {
      httpMetadata: { contentType: 'application/json' },
    });

    // Email is best-effort: the order is already saved.
    // The result goes in email.json next to the order, so a failed email can be spotted in R2.
    const to = notifyList(env);
    if (env.MAIL && to.length && env.NOTIFY_FROM) {
      // One email per address, so an address that isn't verified yet doesn't stop the others.
      const message = {
        from: { email: env.NOTIFY_FROM, name: 'Bandit Circuits orders' },
        replyTo: order.email,
        subject: `New quote request ${id}: ${order.name}${order.source === 'protoflow' ? ' (ProtoFlow)' : ''}`,
        text: emailText(order),
      };
      ctx.waitUntil(
        Promise.all(
          to.map((addr) =>
            env.MAIL.send({ ...message, to: addr })
              .then((r) => ({ to: addr, ok: true, messageId: r && r.messageId }))
              .catch((e) => {
                console.error('order email failed', addr, e && e.code, e && e.message);
                return { to: addr, ok: false, code: (e && e.code) || 'UNKNOWN', message: String((e && e.message) || e).slice(0, 300) };
              })
          )
        )
          .then((sent) => env.ORDERS.put(prefix + 'email.json', JSON.stringify({ ok: sent.every((x) => x.ok), sent }, null, 2), {
            httpMetadata: { contentType: 'application/json' },
          }))
          .catch(() => {})
      );
    }

    return json({ ok: true, id }, 200, cors);
  },
};

function notifyList(env) {
  return (env.NOTIFY_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers || {}) },
  });
}

// Read a response body, giving up (null) once it passes max bytes.
async function readLimited(stream, max) {
  if (!stream) return new Uint8Array(0);
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

function isHttps(v) {
  try { return new URL(v).protocol === 'https:'; } catch (e) { return false; }
}

function orderId() {
  const d = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14); // YYYYMMDDHHMMSS
  const r = crypto.getRandomValues(new Uint8Array(3));
  return `${d}-${[...r].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function safeName(name, i) {
  const clean = (name || '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 100);
  return `${String(i + 1).padStart(2, '0')}-${clean || 'file'}`;
}

function extFromUrl(u) {
  const m = new URL(u).pathname.match(/\.(zip|tar|gz|tgz|7z|rar)$/i);
  return m ? '.' + m[1].toLowerCase() : '';
}

function emailText(o) {
  const line = (label, v) => (v ? `${label}: ${v}\n` : '');
  let t = `New quote request ${o.id}\n\n`;
  t += line('Name', o.name) + line('Email', o.email) + line('Company', o.company) + line('Phone', o.phone);
  t += '\n' + line('Boards', o.qty) + line('Board type', o.sides) + line('Turnaround', o.speed) + line('Need by', o.need_by);
  t += line('Parts', o.parts) + line('Design review', o.review) + line('Delivery', o.delivery);
  if (o.source === 'protoflow') {
    t += '\nFrom ProtoFlow\n' + line('ProtoFlow ref', o.pf_ref) + line('Design', o.design) + line('Layers', o.layers);
    if (o.board_w && o.board_h) t += `Size: ${o.board_w} x ${o.board_h} mm\n`;
    if (o.files_url_error) t += `Files link problem: ${o.files_url_error}\n`;
  }
  t += '\nFiles (in R2, bucket bandit-orders):\n';
  t += o.files.length ? o.files.map((f) => `- ${f.key}`).join('\n') + '\n' : '- none\n';
  if (o.notes) t += `\nNotes:\n${o.notes}\n`;
  return t;
}
