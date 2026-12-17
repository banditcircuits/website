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

## Switching on order emails (later)

Cloudflare sends email only from a domain set up in its Email Service, so banditcircuits.com
has to be added to the Cloudflare account first. Then verify anthony@banditcircuits.com as a
destination address and uncomment the `[[send_email]]` block in `wrangler.toml`.
On the free plan, email goes only to verified addresses, which is all this needs.
