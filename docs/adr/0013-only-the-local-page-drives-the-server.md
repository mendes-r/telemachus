# Only the local page drives the server

The server listens on `127.0.0.1` only, so no other machine can reach it. Every web page the Operator opens can, though. A page on another site can POST to `http://localhost:<port>` (a `text/plain` body needs no CORS preflight, and the server parsed the body whatever its content type). A page can also use DNS rebinding: it makes its own hostname resolve to `127.0.0.1` and then reads the responses too. Either way a page could start a Run, approve an Output or write a skill. A Run executes shell tools in the Workspace, so a click on the wrong link would amount to running code on the Operator's machine.

So one middleware in `createApp` (`src/server/app.ts`) refuses with 403:

- any request whose `Host` header names something other than `localhost`, `127.0.0.1` or `[::1]`, which is what DNS rebinding sends;
- any request other than GET, HEAD or OPTIONS whose `Origin` header isn't the same host and port as its `Host`. Browsers always send `Origin` on a cross-site POST, PUT or DELETE.

A request with no `Origin` header is allowed. It doesn't come from a page, because browsers add the header themselves and a page can't remove it. That keeps `curl` and scripts working.

## Considered Options

- **A per-launch token in the opened URL, kept in a cookie**: it also stops other programs on the same machine. But a local program can already do anything the Operator can, and the token would break bookmarks and a second tab opened by hand. It is worth adding if Telemachus ever listens beyond loopback.
- **Require `Content-Type: application/json`**: it closes only the `text/plain` route, not rebinding, and several bodiless POSTs (`/cancel`, `/resume`) would need a header for no gain. The Origin check already covers it.
- **CORS headers**: CORS controls who may read responses, not whether a request runs. A simple POST is executed before the browser checks anything.

## Consequences

- The Vite dev proxy forwards the original `Host`, so `localhost:5173` pages still match their own `Origin`.
- Reaching Telemachus under another hostname, through `/etc/hosts`, a tunnel or a container port, is refused. Allowing that would need an explicit list of allowed hostnames, which doesn't exist yet.
