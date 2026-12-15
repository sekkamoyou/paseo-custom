import type { PluginTimelineData } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { parseGenerativeUiMessage } from "./shared/block-parser";
import { MESSAGE_TIMELINE_KIND, MESSAGE_TIMELINE_VERSION, MessageTimelineDataSchema } from "./shared/contracts";
import { GenerativeUiComposerToggle, GenerativeUiStatusPill } from "./client/composer-toggle";
import { GenerativeUiSettingsScreen } from "./client/settings-screen";
import { GenerativeUiMessage } from "./client/widget-card";
import { messages } from "./client/i18n";

export default function contribute(client: PluginClientContext) {
  const cleanups = [
    client.addComposerPillItem({
      id: "generative-ui-status-pill",
      title: messages.message("composer.pillLabel"),
      Component: GenerativeUiStatusPill,
    }),
    client.addComposerItem({
      id: "generative-ui-toggle",
      Component: GenerativeUiComposerToggle,
    }),
    client.addTimelineTransformer({
      id: "generative-ui-message-blocks",
      query: { itemType: "assistant_message" },
      transform: ({ item, phase }) => {
        const segments = parseGenerativeUiMessage(item.text, phase);
        if (!segments) return undefined;
        return {
          items: [
            {
              type: "plugin",
              kind: MESSAGE_TIMELINE_KIND,
              version: MESSAGE_TIMELINE_VERSION,
              data: { segments } as unknown as PluginTimelineData,
            },
          ],
        };
      },
    }),
    client.addTimelineRenderer({
      kind: MESSAGE_TIMELINE_KIND,
      version: MESSAGE_TIMELINE_VERSION,
      schema: MessageTimelineDataSchema,
      Component: GenerativeUiMessage,
    }),
    client.addSettingsScreen({
      id: "settings",
      title: messages.message("plugin.settingsTitle"),
      icon: "Sparkles",
      Component: GenerativeUiSettingsScreen,
    }),
  ];

  return () => {
    for (const cleanup of cleanups) {
      void cleanup();
    }
  };
}
