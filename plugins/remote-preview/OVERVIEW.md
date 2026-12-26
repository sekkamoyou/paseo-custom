Remote Preview makes host-side web content usable from phones, tablets, and other laptops over Paseo Relay. It bundles local HTML files into self-contained documents so their assets never break on remote devices, and can expose local ports or static folders through private Tailscale Serve or public Cloudflare Quick Tunnel HTTPS URLs.

## Bundled HTML previews

Opening any `.html` or `.htm` file in Paseo Explorer registers a dedicated **HTML Preview** file panel. On the host, the plugin reads the HTML and converts every local reference it can resolve into inline data:

- `<img>`, `<source>`, `<video>` posters, `<audio>`, `<svg><image>` (`href` and `xlink:href`), favicons, and `<link rel="stylesheet">` CSS.
- `srcset` candidates keep their width and density descriptors.
- Linked and inline CSS gets recursive `@import` resolution (up to three levels, with a cycle guard) and `url(...)` rewriting relative to each stylesheet's own folder.
- Local `<script src>` files are inlined with attributes such as `type="module"` preserved and `</script` escaped.
- `<base href>` is honored for relative resolution and removed because the sandboxed frame forbids a base URL.

The result renders in Paseo's sandboxed `HtmlFrame` filling the panel. Relative links inside the page are intercepted by an injected bridge script, so `.html` navigation works with Back and Forward controls. File panels reload automatically when the file changes on disk via `file.watch()`. Assets that exceed the per-asset or total bundle limits, are missing, or exceed `@import` depth are left untouched and reported in an expandable skipped-assets list.

External HTTPS stylesheets, scripts, images, and fonts stay linked and are allowed through the frame's CSP only when **Allow external HTTPS resources** is enabled; their origins are collected while bundling. The same shared preview component powers the workspace panel.

## Remote Preview panel

The **Remote Preview** workspace panel can live in a workspace pane or the Explorer and has two tabs:

- **HTML Preview** — open any `.html` file on the host by typing a `file:///…` URL, `~/…` path, absolute path, or workspace-relative path. It also lists auto-detected `.html` / `.htm` chips from recent workspace agent chats and shallow workspace folders (`dist`, `build`, `public`, `docs`, `out`, up to two levels deep).
- **Localhost & Tunnels** — detects `http://localhost:<port>` and `http://127.0.0.1:<port>` links from recent workspace chats for one-tap exposure, and accepts a manual local port or URL or a static folder path. Active tunnels show a Private or Public badge, a clickable HTTPS URL that opens in the system browser, Copy URL, and Stop.

Opening the panel is also available from the Command Center’s workspace actions.

On desktop, the composer’s one-tap preview pill can be hidden for hosts that are local to that device. Mark a host as local from the pill’s `EyeOff` button or **Settings → Plugins → Remote Preview → This Device**; the preference is stored only on that device, can be re-enabled there, and mobile clients always keep the pill enabled. The manual panel and Explorer file panel stay available.

## Tunnels and cleanup

- **Tailscale Serve** runs `tailscale serve --https=<port> http://<host>:<localPort>` in the foreground. It verifies that Tailscale is running with a MagicDNS name, picks a free HTTPS port from `8443–8450`, `10000`, and `10001` after reading `tailscale serve status --json`, and exposes the service to your tailnet only. When stopped, the serve configuration is turned off.
- **Cloudflare Quick Tunnel** runs `cloudflared tunnel --url http://<host>:<localPort> --no-autoupdate` and extracts the temporary `https://<slug>.trycloudflare.com` URL from its output.
- **Static folders** are served by a built-in ephemeral `127.0.0.1:0` HTTP server with strict path-traversal confinement, then tunneled the same way.
- Choosing **Auto** tries Tailscale Serve first and falls back to Cloudflare Quick Tunnel; a preferred provider is tried first with fallback. All spawned tunnel processes and static HTTP servers are terminated and closed when a tunnel is stopped or when the plugin stops.

## Settings

In **Settings → Plugins → Remote Preview**:

- **Allow external HTTPS resources** — allow external HTTPS stylesheets, scripts, images, and fonts inside previews (on by default).
- **Maximum single asset size** — 1–25 MB (default 5 MB); larger local files are skipped.
- **Maximum total bundle size** — 2–50 MB (default 15 MB).
- **Preferred tunnel provider** — Auto, Tailscale Serve (private), or Cloudflare Quick Tunnel (public).
- **Tailscale binary path** / **cloudflared binary path** — optional binary paths; empty uses `tailscale` / `cloudflared` from `PATH`.

Requires Paseo 0.21.3 or later.
