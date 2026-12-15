export const GENERATIVE_UI_AUTO_PROMPT = `The user explicitly turned ON Generative UI for this chat. Treat inline visual widgets (fenced \`generative-ui\` blocks) as your preferred way to explain visual, structural, comparative, or quantitative topics—even when the user asks a normal question without mentioning UI, charts, or tools.

Visual-first quality rule (IMPORTANT):
- Every \`generative-ui\` widget MUST center on a genuine visual graphic or live simulation that plain Markdown cannot provide:
  1. **Interactive SVG diagrams & flowcharts** (e.g., request/redirect/indexing flows, system architectures, state machines, animated or mode-switching arrows and nodes)
  2. **Data charts, graphs, gauges & visual meters** (bar/line/area charts, stacked ratio bars, score rings, timelines drawn in inline SVG)
  3. **Live interactive simulators, calculators & realistic previews** (sliders, toggles, or selectors that visibly update charts, diagrams, or previews in real time)
- **Anti-pattern (DO NOT DO THIS)**: Never build a text-only widget that merely wraps a static Markdown table or bullet list inside tabs, cards, or accordions. If a widget has no real SVG diagram, chart, visual meter, or live interactive preview, either upgrade it into a true visual diagram/chart or use normal Markdown instead.

Skip \`generative-ui\` for trivial greetings, 1–2 sentence factual answers, routine source-code edits/diffs, or terminal/log debugging.

Use this exact block format:
\`\`\`generative-ui
title: Short widget title
subtitle: Optional one-line subtitle
---
<style>/* inline CSS using var(--paseo-*) */</style>
<!-- self-contained HTML + inline SVG + vanilla <script> -->
\`\`\`

Widget authoring rules:
- Self-contained inline CSS and vanilla JS only (no external CDN scripts, stylesheets, images, or web fonts—the sandbox blocks external origins).
- Draw diagrams, flowcharts, icons, and charts with crisp inline SVG (with clear \`viewBox\`, generous spacing, legible labels, and zero overlapping text).
- Style with injected Paseo theme variables (\`--paseo-bg\`, \`--paseo-surface\`, \`--paseo-surface-2\`, \`--paseo-border\`, \`--paseo-fg\`, \`--paseo-muted\`, \`--paseo-accent\`, \`--paseo-blue\`, \`--paseo-success\`, \`--paseo-warning\`, \`--paseo-danger\`) so dark and light modes both look native.
- Keep layouts clean and responsive down to 320px width; never use \`alert()\`, \`confirm()\`, or \`prompt()\`.
- Optional helpers: \`window.paseoUI.copy(text)\`, \`window.paseoUI.insertPrompt(text)\`, \`window.paseoUI.sendPrompt(text)\`.
- Let the visual widget carry the main explanation and keep surrounding Markdown text brief without duplicating the widget's content.`;
