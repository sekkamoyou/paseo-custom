Generative UI lets any Paseo model provider (Claude, Codex, Gemini, OpenCode, and others) render visual widgets—such as SVG diagrams and flowcharts, charts, gauges, calculators, sliders, bill splitters, simulators, and live previews—directly inline inside chat replies.

## How it works

Generative UI is **OFF by default**. When off, no extra system prompt and no tools are injected into the chat session. When enabled, the plugin appends a concise visual-first system prompt so the model embeds `generative-ui` code blocks directly inside its reply whenever a diagram, chart, or live interactive widget genuinely improves the explanation. The plugin parses those blocks inline alongside normal Markdown, so widgets appear directly in the conversation rather than hidden inside a collapsed tool-call dropdown.

Widgets run inside Paseo's sandboxed `HtmlFrame` with automatic light/dark theme variables (`--paseo-*`) and cannot access external network origins, cookies, or storage. Each widget card supports resetting state, viewing/copying HTML source, and collapsing.

## Controls

- Toggle Generative UI per chat using the **Generative UI** toggle in the composer (available in active chat, draft, and new-workspace composers), or click the **Generative UI** pill above the composer.
- The **Generative UI** pill uses Paseo's native composer pill styling: its Sparkles icon is colored blue when on and muted monochrome when off.
- Switching the toggle on an idle active chat automatically reloads the session so the prompt is added or removed right away. Running turns are never interrupted.
- In **Settings → Plugins → Generative UI**, enable **Enable Generative UI by default** to turn it on for new chats, adjust the default maximum widget height, or reset per-chat overrides.

Requires Paseo 0.20.2 or later.
