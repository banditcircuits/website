# Bandit Circuits order handler

A Cloudflare Worker that takes quote requests from banditcircuits.com and saves each one,
with its design files, to the R2 bucket `bandit-orders`:

- `orders/<id>/order.json`: the request (contact details, board details, ProtoFlow ref)
- `orders/<id>/files/...`: uploaded files, or a copy of the ProtoFlow files link

It emails anthony@banditcircuits.com about each order once email is switched on (see below).
Until then, orders are still saved; check them in R2.

Endpoints:
- `POST /orders`: multipart form from `/quote/new/` (and later `/quote/` and `/protoflow/`)
- `GET /health`: returns `{"ok":true}`

## One-time setup in the Cloudflare dashboard

1. **R2 bucket:** Storage & databases > R2 Object Storage > Create bucket, named `bandit-orders`.
2. **Deploy from GitHub:** Compute > Workers & Pages > Create > Import a repository, pick
   `banditcircuits/website`, name the Worker `website`, and set the root directory to `worker`
   (Settings > Build > Build configuration). Leave the deploy command as `npx wrangler deploy`.
   The Worker's name in the dashboard has to match `name` in `wrangler.toml`, or the build stops.
   Every merge to `main` then redeploys the Worker.
3. **Worker address:** after the first deploy, copy the `*.workers.dev` address and put it in the
   `data-endpoint` attribute of the form in `quote/new/index.html`.

## Order emails

Each order is emailed from orders@banditcircuits.com to everyone in `NOTIFY_TO`
(anthony@, trevor@ and info@banditcircuits.com), with Reply-To set to the customer.
The result of each send is saved next to the order as `email.json`, and
`GET /health` shows `"email": true` once the email binding is live.

One-time setup, in this order:

1. **Add banditcircuits.com to Cloudflare** (Add a domain, Free plan). Before you continue,
   check that the imported DNS records match the ones at Squarespace: the Google Workspace
   MX records, every TXT record (SPF, Google DKIM, DMARC, site verification), and the
   GitHub Pages A records and `www` CNAME. Set the GitHub Pages records to DNS only (grey cloud).
2. **Switch nameservers at Squarespace** to the two Cloudflare gives you (turn off DNSSEC
   at Squarespace first if it is on). Wait until Cloudflare shows the domain as Active.
3. **Turn on sending:** Compute > Email Service > Email Sending, onboard banditcircuits.com.
   This adds records under `cf-bounce` only. Don't turn on Email Routing for the domain:
   it replaces the MX records and Gmail would stop receiving mail.
4. **Verify the three addresses:** Email Service > Email Routing > Destination addresses,
   add each one and click the link in the email Cloudflare sends.

On the Workers Free plan, Cloudflare only sends to verified destination addresses.
