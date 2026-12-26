import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/i18n";
import { PromptSuggestionsSettingsScreen } from "./client/settings-screen";
import { createSuggestionPill } from "./client/suggestion-pill";

export default function contribute(client: PluginClientContext) {
  const PromptSuggestionPill = createSuggestionPill({
    onOpenSettings: () => client.openSettings("settings"),
  });

  const cleanups = [
    client.addComposerPillItem({
      id: "prompt-suggestion-pill",
      title: messages.message("plugin.title"),
      Component: PromptSuggestionPill,
    }),
    client.addAction({
      id: "accept",
      title: messages.message("action.accept"),
      icon: "CornerDownRight",
      context: "agent",
    }),
    client.addKeybinding({ action: "accept", combo: "Tab" }),
    client.addAction({
      id: "regenerate",
      title: messages.message("action.regenerate"),
      icon: "Sparkles",
      context: "agent",
    }),
    client.addCommandCenterItem({
      id: "regenerate-suggestion",
      action: "regenerate",
    }),
    client.addSettingsScreen({
      id: "settings",
      title: messages.message("plugin.title"),
      icon: "Sparkles",
      Component: PromptSuggestionsSettingsScreen,
    }),
  ];

  return () => {
    for (const cleanup of cleanups) {
      void cleanup();
    }
  };
}
