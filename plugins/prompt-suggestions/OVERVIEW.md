Prompt Suggestions predicts the user's likely next follow-up prompt whenever an interactive Paseo agent finishes a turn, and shows it as a compact clickable pill directly above the composer.

## How it works

When an interactive agent completes a turn, the plugin reads the latest timeline turns, strips large fenced code blocks and noisy whitespace into a compact transcript, and asks a short-lived background helper agent for one concise predicted user prompt. The helper runs with `background: true` and `autoArchive: true`, never uses tools or explanations, and is archived immediately after finishing or when the prediction is superseded. Predictions are stored in memory per agent and pushed to the client through the `suggestions.watch` subscription.

The pill above the composer shows **Suggesting…** while a prediction runs (with a tiny cancel button) and then shows the predicted prompt. Click the pill or press `Tab` to fill the composer with the suggestion and focus the input; customize the accept shortcut in **Settings → Shortcuts**. While the suggestion is loading or ready, a new turn or a dismissed prediction resets it. If the composer already contains text, the pill hides automatically. Automatic prediction failures silently return to idle instead of showing errors, and failed manual regenerations surface a toast.

Models are discovered live from Paseo's provider snapshot and model lists and selected per provider with no cross-provider fallback. Claude, Codex, and Antigravity/Gemini have lightweight defaults: the latest non-legacy Haiku for Claude; the latest `mini`, then `luna`/`nano`/`spark`, then `sol`/fast model for Codex; and `flash-lite` → `flash` → `helium` → `hydrogen` for Antigravity/Gemini while excluding third-party Claude/GPT and `orchestrator` models. Other providers such as OpenCode Go require an explicit model choice (or Disabled). When no model is configured, no helper runs and a compact notice pill above the composer opens Settings when clicked or can be dismissed with `X`. Subagents never generate suggestions or notices. Regeneration is also available from the Command Center through the **Regenerate suggestion** action.

## Settings

In **Settings → Plugins → Prompt Suggestions**:

- **Enable prompt suggestions** — turn automatic predictions on or off (on by default).
- **Models by provider** — choose `Auto (model)`, `Disabled`, or a specific model for each provider. Providers without an automatic default show `Not set (configuration required)` until you pick a model.
- **Suggestion language** — Auto (match conversation), English, Korean, or Japanese.
- **Show loading pill** — show or hide the compact loading pill while predicting.
- **Timeout** — 10s, 15s, 20s, or 30s maximum wait for a prediction.

Requires Paseo 0.21.3 or later.
