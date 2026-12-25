Usage Sidebar adds a compact usage meter to the Paseo sidebar footer and a full usage dashboard for every configured provider account.

## How it works

A small **Usage** row sits at the bottom of the sidebar with a collapse toggle and a manual refresh button. Collapsing the widget hides the Usage title and shows compact inline per-provider usage percentages on a single row so each provider stays visible at a glance, even on small screens. Under it, resident mini-meters show the most relevant quota windows for each provider account—summary windows by default, chosen round-robin across providers so Claude, Codex, Antigravity, OpenCode Go, and others each get a slot—with a provider icon, compact label, reset countdown, percentage, and a slim progress bar with an optional pace marker. Tapping any meter or the header opens a usage overview modal, where every account is listed with plan and account labels, all quota windows, reset times, balances, and details. Pin individual windows to choose exactly which meters appear in the sidebar, rename pinned items inline, reorder them, hide accounts you do not need, and inspect or unhide unavailable accounts. Usage data comes from `paseo usage ls --json` with a 15-second cache and falls back to Paseo's provider usage API when the CLI is unavailable; error messages are sanitized and never expose credentials.

## Controls

- Click the sidebar **Usage** header or any mini-meter to open the usage overview modal. Use the maximize button in the modal to expand to the full usage screen, or open the full screen from the Command Center shortcut (**Open Usage Sidebar**).
- In the modal or full screen, switch between **Used %** and **Remaining %**, refresh with `--refresh`, pin or unpin windows, rename pinned items, hide accounts, and open settings.
- In **Settings → Plugins → Usage Sidebar**, choose the percentage mode, toggle pace markers and reset countdowns, set the auto-refresh interval (30–600 seconds), clear pinned rows, or unhide all accounts.

Requires Paseo 0.20.2 or later.
