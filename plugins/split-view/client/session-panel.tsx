import { useAgent, useAgents, useTranslation, type PluginPanelProps } from "@getpaseo/plugin/client";
import { AgentChat } from "@getpaseo/plugin/client/ui";
import { useEffect } from "react";
import { Text } from "react-native";
import { z } from "zod";
import { messages } from "./i18n";

export const sessionParams = z.object({
  agentId: z.string().min(1),
  hostId: z.string().optional(),
  title: z.string().optional(),
  projectName: z.string().optional(),
});

export function SessionPanel({ host, params, tab, theme }: PluginPanelProps<z.output<typeof sessionParams>>) {
  const { t } = useTranslation(messages);
  const [agentRef] = useAgents({
    hosts: [params.hostId ?? host.id],
    where: (agent) => agent.id === params.agentId,
  });
  const agentTitle = useAgent(agentRef ?? "", (agent) => agent.title);
  const title = agentTitle?.trim() || params.title?.trim() || t("untitledSession");
  const tabTitle = params.projectName ? [params.projectName, title].join(" · ") : title;
  const { setTitle } = tab;

  useEffect(() => {
    setTitle(tabTitle);
  }, [setTitle, tabTitle]);

  return AgentChat ? (
    <AgentChat agentId={params.agentId} hostId={params.hostId} />
  ) : (
    <Text selectable={false} style={{ color: theme.colors.foreground, padding: 16 }}>
      {t("chatUnavailable")}
    </Text>
  );
}
