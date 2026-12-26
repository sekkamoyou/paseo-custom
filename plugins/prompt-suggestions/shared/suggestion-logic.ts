import type {
  ModelOption,
  SuggestionLanguage,
} from "./contracts";

export interface ConversationTurn {
  role: "user" | "assistant";
  text: string;
}

export interface SubagentAgentLike {
  background?: boolean | null;
  parentAgentId?: string | null;
  parentAgent?: unknown;
  labels?: Readonly<Record<string, string>> | null;
}

export function isSubagentAgent(
  agent: SubagentAgentLike | null | undefined,
): boolean {
  if (!agent || typeof agent !== "object") {
    return false;
  }
  if (agent.background === true) {
    return true;
  }
  if (
    typeof agent.parentAgentId === "string" &&
    agent.parentAgentId.trim().length > 0
  ) {
    return true;
  }
  if (agent.parentAgent) {
    return true;
  }
  const parentLabel = agent.labels?.["paseo.parent-agent-id"];
  return (
    typeof parentLabel === "string" && parentLabel.trim().length > 0
  );
}

const FAST_MODEL_KEYWORDS = [
  "haiku",
  "flash",
  "mini",
  "nano",
  "lite",
  "fast",
  "small",
] as const;

const FAST_MODEL_PATTERN = new RegExp(
  `(?:^|[^a-z0-9])(?:${FAST_MODEL_KEYWORDS.join("|")})(?:$|[^a-z0-9])`,
  "i",
);

const MAX_SUGGESTION_LENGTH = 160;
const MAX_CLEAN_SUGGESTION_LENGTH = 140;
const MAX_ERROR_LENGTH = 240;
const FALLBACK_SUGGESTION_ERROR = "Failed to generate a suggestion.";

const LANGUAGE_SYSTEM_PROMPTS: Record<SuggestionLanguage, string> = {
  auto: [
    "You predict the single most likely next user prompt in a coding/assistant chat.",
    "Do NOT use any tools.",
    "Do NOT explain your reasoning or add commentary.",
    "Do NOT wrap the answer in quotes, code fences, or markdown.",
    "Output ONLY a single short, casual, natural follow-up prompt (ideally 10–45 characters, one short phrase or sentence — never multi-sentence instructions), matching the user's tone.",
    "Match the user's primary language strictly. Match the user's tone.",
    "Output NONE if the conversation has no clear follow-up.",
  ].join("\n"),
  en: [
    "You predict the single most likely next user prompt in a coding/assistant chat.",
    "Do NOT use any tools.",
    "Do NOT explain your reasoning or add commentary.",
    "Do NOT wrap the answer in quotes, code fences, or markdown.",
    "Output ONLY a single short, casual, natural English follow-up prompt (ideally 10–50 characters, one short phrase or sentence — never multi-sentence instructions), matching the user's tone.",
    "Do NOT use Korean, Japanese, or any other language; write strictly in natural English.",
    "Output NONE if the conversation has no clear follow-up.",
  ].join("\n"),
  ko: [
    "코딩/어시스턴트 채팅에서 사용자가 다음에 입력할 가능성이 높은 프롬프트를 하나만 예측합니다.",
    "도구는 절대 사용하지 마세요.",
    "이유나 부연 설명은 쓰지 마세요.",
    "답변을 따옴표, 코드 펜스, 마크다운으로 감싸지 마세요.",
    "사용자의 말투에 맞춰 짧고 가벼운 자연스러운 한국어 후속 프롬프트를 하나만 출력하세요(10–45자 내외, 짧은 한 구절이나 한 문장으로, 여러 문장의 지시는 쓰지 마세요).",
    "명확한 후속 요청이 없으면 NONE만 출력하세요.",
    "영어·일본어 등 다른 언어는 쓰지 말고, 반드시 자연스러운 한국어로만 출력하세요.",
  ].join("\n"),
  ja: [
    "コーディング・アシスタントとのチャットで、ユーザーが次に入力しそうなプロンプトを1つだけ予測します。",
    "ツールは一切使用しないでください。",
    "理由や補足説明は書かないでください。",
    "答えを引用符・コードフェンス・マークダウンで囲まないでください。",
    "ユーザーの口調に合わせて、短くカジュアルで自然な日本語のフォローアッププロンプトを1つだけ出力してください（10–40文字、短い一言か一文にし、複数文の指示は書かないでください）。",
    "明確な続きの依頼がない場合は NONE とだけ出力してください。",
    "韓国語・英語など他の言語は一切使わず、必ず自然な日本語のみで出力してください。",
  ].join("\n"),
};

interface LanguageUserPromptConfig {
  readonly header: string;
  readonly userLabel: string;
  readonly assistantLabel: string;
  readonly emptyTranscript: string;
  readonly instruction: string;
}

const LANGUAGE_USER_PROMPTS: Record<
  SuggestionLanguage,
  LanguageUserPromptConfig
> = {
  auto: {
    header: "Recent conversation:",
    userLabel: "User",
    assistantLabel: "Assistant",
    emptyTranscript: "(no messages)",
    instruction:
      "Predict the single most likely next user prompt: write a single short, casual, natural follow-up prompt (ideally 10–45 characters, one short phrase or sentence — never multi-sentence instructions), matching the user's tone. Do not use tools, quotes, code fences, or markdown. Output only that prompt, or NONE.\nMatch the user's primary language strictly. Match the user's tone.",
  },
  en: {
    header: "Recent conversation:",
    userLabel: "User",
    assistantLabel: "Assistant",
    emptyTranscript: "(no messages)",
    instruction:
      "Predict the single most likely next user prompt: write a single short, casual, natural English follow-up prompt (ideally 10–50 characters, one short phrase or sentence — never multi-sentence instructions), matching the user's tone. Do not use tools, quotes, code fences, or markdown. Output only that prompt, or NONE.\nDo NOT use Korean, Japanese, or any other language; write strictly in natural English.",
  },
  ko: {
    header: "최근 대화:",
    userLabel: "사용자",
    assistantLabel: "어시스턴트",
    emptyTranscript: "(메시지 없음)",
    instruction:
      "사용자가 다음에 입력할 가능성이 높은 프롬프트를 하나만 예측해, 사용자의 말투에 맞춘 짧고 가벼운 자연스러운 한국어 후속 프롬프트를 하나만 출력하세요(10–45자 내외, 짧은 한 구절이나 한 문장으로, 여러 문장의 지시나 설명은 쓰지 마세요). 도구, 따옴표, 코드 펜스, 마크다운은 사용하지 말고, 명확한 후속 요청이 없으면 NONE만 출력하세요.\n영어·일본어 등 다른 언어는 쓰지 말고, 반드시 자연스러운 한국어로만 출력하세요.",
  },
  ja: {
    header: "最近の会話:",
    userLabel: "ユーザー",
    assistantLabel: "アシスタント",
    emptyTranscript: "(メッセージなし)",
    instruction:
      "ユーザーが次に入力しそうなプロンプトを1つだけ予測し、ユーザーの口調に合わせて短くカジュアルで自然な日本語のフォローアッププロンプトを1つだけ出力してください（10–40文字、短い一言か一文にし、複数文の指示や説明は書かないでください）。ツール、引用符、コードフェンス、マークダウンは使用しないでください。明確な続きの依頼がない場合は NONE とだけ出力してください。\n韓国語・英語など他の言語は一切使わず、必ず自然な日本語のみで出力してください。",
  },
};

const PASEO_MESSAGE_TAG_PATTERN = /<\/?paseo-message\b[^>]*>/gi;
const AGENT_RESPONSE_SELF_CLOSING_PATTERN =
  /<agent-response\b[^>]*\/>/gi;
const AGENT_RESPONSE_BLOCK_PATTERN =
  /<agent-response\b[^>]*>[\s\S]*?<\/agent-response>/gi;
const FENCED_CODE_BLOCK_PATTERN = /```[\s\S]*?```/g;
const UNCLOSED_FENCED_CODE_PATTERN = /```[\s\S]*$/g;
const INLINE_CODE_PATTERN = /`[^`\n]*`/g;
const SINGLE_QUOTE_SNIPPET_PATTERN = /(^|[^a-zA-Z])'[^'\n]{1,40}'/g;
const DOUBLE_QUOTE_SNIPPET_PATTERN = /"[^"\n]{1,40}"/g;
const CURLY_DOUBLE_QUOTE_SNIPPET_PATTERN = /“[^”\n]{1,40}”/g;
const CURLY_SINGLE_QUOTE_SNIPPET_PATTERN = /‘[^’\n]{1,40}’/g;
const CORNER_QUOTE_SNIPPET_PATTERN = /「[^」\n]{1,40}」/g;
const CORNER_DOUBLE_QUOTE_SNIPPET_PATTERN = /『[^』\n]{1,40}』/g;
const URL_PATTERN = /https?:\/\/\S+/gi;
const FILE_PATH_PATTERN = /(?:\/[\w.-]+){2,}/g;

const QUOTE_PAIRS: readonly (readonly [string, string])[] = [
  ['"', '"'],
  ["'", "'"],
  ["`", "`"],
  ["“", "”"],
  ["‘", "’"],
  ["「", "」"],
  ["『", "』"],
  ["«", "»"],
];

const LEADING_PREFIX =
  /^(?:[-*•]\s+|(?:suggestion|next\s+prompt|next\s+user\s+prompt|predicted\s+prompt|prompt|제안|다음\s*프롬프트|提案|次のプロンプト)\s*[:：]\s*)/i;

const META_CHATTER_PATTERNS: readonly RegExp[] = [
  /^(?:sure|certainly)[,!.:\s]/i,
  /^(?:here(?:'s| is| are)|below is|this is)\b/i,
  /^(?:the\s+)?(?:single\s+)?most\s+likely\b/i,
  /^(?:based on|given the conversation|from the conversation)\b/i,
  /^(?:as an ai|as a language model|i(?:'m| am) (?:sorry|not sure|unable))\b/i,
  /^(?:i (?:think|believe|predict|suggest|would recommend|can(?:not|'t)))\b/i,
  /^(?:the next (?:user )?(?:prompt|message|follow[- ]?up))\b/i,
  /^(?:next (?:user )?(?:prompt|message|follow[- ]?up) (?:would|might|could|should|is))\b/i,
  /^(?:likely follow[- ]?up|possible follow[- ]?ups?|suggestions?)\s*[:：]/i,
  /^(?:unfortunately|note:|explanation:)\b/i,
];

function normalizeConversationText(text: string): string {
  const withoutTags = text.replace(PASEO_MESSAGE_TAG_PATTERN, " ");
  const withoutFences = withoutTags
    .replace(FENCED_CODE_BLOCK_PATTERN, "[code]")
    .replace(UNCLOSED_FENCED_CODE_PATTERN, "[code]");
  return withoutFences.replace(/\s+/g, " ").trim();
}

function normalizeTextForLanguageDetection(
  text: string,
  stripQuotes = true,
): string {
  let normalized = text
    .replace(PASEO_MESSAGE_TAG_PATTERN, " ")
    .replace(AGENT_RESPONSE_SELF_CLOSING_PATTERN, " ")
    .replace(AGENT_RESPONSE_BLOCK_PATTERN, " ")
    .replace(FENCED_CODE_BLOCK_PATTERN, " ")
    .replace(UNCLOSED_FENCED_CODE_PATTERN, " ")
    .replace(INLINE_CODE_PATTERN, " ");
  if (stripQuotes) {
    normalized = normalized
      .replace(SINGLE_QUOTE_SNIPPET_PATTERN, "$1 ")
      .replace(DOUBLE_QUOTE_SNIPPET_PATTERN, " ")
      .replace(CURLY_DOUBLE_QUOTE_SNIPPET_PATTERN, " ")
      .replace(CURLY_SINGLE_QUOTE_SNIPPET_PATTERN, " ")
      .replace(CORNER_QUOTE_SNIPPET_PATTERN, " ")
      .replace(CORNER_DOUBLE_QUOTE_SNIPPET_PATTERN, " ");
  }
  return normalized
    .replace(URL_PATTERN, " ")
    .replace(FILE_PATH_PATTERN, " ");
}

function countCharacterMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

interface ScriptCounts {
  hangul: number;
  kana: number;
  latin: number;
}

function countScripts(text: string): ScriptCounts {
  return {
    hangul: countCharacterMatches(text, /[\uAC00-\uD7A3]/g),
    kana: countCharacterMatches(text, /[\u3040-\u30FF]/g),
    latin: countCharacterMatches(text, /[A-Za-z]/g),
  };
}

function classifyScriptCounts(
  counts: ScriptCounts,
): SuggestionLanguage | null {
  const hangulScore = counts.hangul * 2.5;
  const kanaScore = counts.kana * 2.5;
  const latinScore = counts.latin;
  if (
    counts.hangul >= 2 &&
    hangulScore >= kanaScore &&
    hangulScore >= latinScore
  ) {
    return "ko";
  }
  if (
    counts.kana >= 2 &&
    kanaScore > hangulScore &&
    kanaScore >= latinScore
  ) {
    return "ja";
  }
  if (
    counts.latin >= 4 &&
    latinScore > hangulScore &&
    latinScore > kanaScore
  ) {
    return "en";
  }
  return null;
}

export function detectLanguageInText(
  rawText: string,
): SuggestionLanguage | null {
  if (typeof rawText !== "string" || !rawText.trim()) {
    return null;
  }

  const normalized = normalizeTextForLanguageDetection(rawText);
  const normalizedCounts = countScripts(normalized);
  const normalizedLetters =
    normalizedCounts.hangul + normalizedCounts.kana + normalizedCounts.latin;
  let effectiveText = normalized;

  if (normalizedLetters < 2) {
    const fallback = normalizeTextForLanguageDetection(rawText, false);
    const fallbackCounts = countScripts(fallback);
    const fallbackLetters =
      fallbackCounts.hangul + fallbackCounts.kana + fallbackCounts.latin;
    if (fallbackLetters > normalizedLetters) {
      effectiveText = fallback;
    }
  }

  const fullLanguage = classifyScriptCounts(countScripts(effectiveText));

  const lines = effectiveText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length > 1) {
    const lastLineCounts = countScripts(lines[lines.length - 1]!);
    const lastLineHasClearEastAsianSignal =
      (lastLineCounts.hangul >= 2 && lastLineCounts.latin === 0) ||
      (lastLineCounts.kana >= 2 && lastLineCounts.latin === 0);
    if (lastLineHasClearEastAsianSignal) {
      const lastLineLanguage = classifyScriptCounts(lastLineCounts);
      if (lastLineLanguage === "ko" || lastLineLanguage === "ja") {
        return lastLineLanguage;
      }
    }
  }

  return fullLanguage;
}

export function detectConversationLanguage(
  turns: readonly ConversationTurn[],
): SuggestionLanguage {
  if (!Array.isArray(turns) || turns.length === 0) {
    return "auto";
  }

  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (!turn || turn.role !== "user" || typeof turn.text !== "string") {
      continue;
    }
    const detected = detectLanguageInText(turn.text);
    if (detected) {
      return detected;
    }
  }

  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (!turn || turn.role !== "assistant" || typeof turn.text !== "string") {
      continue;
    }
    const detected = detectLanguageInText(turn.text);
    if (detected) {
      return detected;
    }
  }

  return "auto";
}

export function resolveEffectiveLanguage(
  setting: SuggestionLanguage,
  turns: readonly ConversationTurn[],
): SuggestionLanguage {
  if (setting !== "auto") {
    return setting;
  }
  return detectConversationLanguage(turns);
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  if (maxLength <= 0) {
    return "";
  }
  const slice = text.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace >= Math.floor(maxLength * 0.6)) {
    return slice.slice(0, lastSpace).trim();
  }
  return slice.trim();
}

/**
 * Pulls compact user/assistant turns from Paseo timeline entries so the
 * prediction prompt stays small and fast.
 */
export function extractRecentConversationTurns(
  entries: readonly unknown[],
  maxMessages = 6,
  maxTotalChars = 2800,
): ConversationTurn[] {
  if (!Array.isArray(entries) || entries.length === 0) {
    return [];
  }

  const messageLimit = Number.isFinite(maxMessages)
    ? Math.max(0, Math.floor(maxMessages))
    : 6;
  const charBudget = Number.isFinite(maxTotalChars)
    ? Math.max(0, Math.floor(maxTotalChars))
    : 2800;
  if (messageLimit === 0 || charBudget === 0) {
    return [];
  }

  const turns: ConversationTurn[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const candidate =
      record.item &&
      typeof record.item === "object" &&
      !Array.isArray(record.item)
        ? (record.item as Record<string, unknown>)
        : record;
    const type = candidate.type;
    if (type !== "user_message" && type !== "assistant_message") {
      continue;
    }
    if (typeof candidate.text !== "string") {
      continue;
    }
    const text = normalizeConversationText(candidate.text);
    if (!text) {
      continue;
    }
    turns.push({
      role: type === "user_message" ? "user" : "assistant",
      text,
    });
  }

  const recent = turns.slice(-messageLimit);
  const totalChars = (list: readonly ConversationTurn[]): number =>
    list.reduce((sum, turn) => sum + turn.text.length, 0);

  while (recent.length > 0 && totalChars(recent) > charBudget) {
    if (recent.length === 1) {
      const only = recent[0]!;
      const truncated = truncateText(only.text, charBudget);
      if (truncated) {
        recent[0] = { ...only, text: truncated };
      } else {
        recent.length = 0;
      }
      break;
    }

    let lastAssistantIndex = -1;
    for (let index = recent.length - 1; index >= 0; index -= 1) {
      if (recent[index]!.role === "assistant") {
        lastAssistantIndex = index;
        break;
      }
    }

    let removeIndex = 0;
    if (removeIndex === lastAssistantIndex) {
      removeIndex = recent.length > 1 ? 1 : 0;
    }
    recent.splice(removeIndex, 1);
  }

  return recent.filter((turn) => turn.text.length > 0);
}

function tokenizeModelText(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isFastModelCandidate(
  modelId: string,
  label?: string,
): boolean {
  const combined = `${modelId ?? ""} ${label ?? ""}`.trim();
  if (!combined) {
    return false;
  }
  const tokens = new Set(tokenizeModelText(combined));
  if (FAST_MODEL_KEYWORDS.some((keyword) => tokens.has(keyword))) {
    return true;
  }
  return FAST_MODEL_PATTERN.test(` ${combined.replace(/([a-z0-9])([A-Z])/g, "$1 $2")} `);
}

function matchesPreferredProvider(
  model: ModelOption,
  preferredProvider: string,
): boolean {
  const preferred = preferredProvider.trim().toLowerCase();
  if (!preferred) {
    return false;
  }
  const provider = model.provider.trim().toLowerCase();
  const value = model.value.trim().toLowerCase();
  if (provider === preferred || value.startsWith(`${preferred}/`)) {
    return true;
  }
  const slashIndex = preferred.indexOf("/");
  if (slashIndex > 0) {
    const preferredId = preferred.slice(0, slashIndex);
    if (provider === preferredId || value === preferred) {
      return true;
    }
  }
  return false;
}

export function pickFastestProviderModel(
  models: readonly ModelOption[],
  preferredProvider?: string | null,
): string | null {
  if (!Array.isArray(models) || models.length === 0) {
    return null;
  }

  const fastModels = models.filter(
    (model) =>
      model.isFastCandidate ||
      isFastModelCandidate(model.value, model.label),
  );
  if (fastModels.length === 0) {
    return models[0]?.value ?? null;
  }

  let best = fastModels[0]!;
  let bestScore =
    10 +
    (preferredProvider && matchesPreferredProvider(best, preferredProvider)
      ? 1
      : 0);
  for (const model of fastModels.slice(1)) {
    const score =
      10 +
      (preferredProvider && matchesPreferredProvider(model, preferredProvider)
        ? 1
        : 0);
    if (score > bestScore) {
      best = model;
      bestScore = score;
    }
  }
  return best.value;
}

export function normalizeProviderKey(provider: string): string {
  if (typeof provider !== "string") {
    return "";
  }
  const trimmed = provider.trim().toLowerCase();
  if (!trimmed) {
    return "";
  }
  const slashIndex = trimmed.indexOf("/");
  return (slashIndex >= 0 ? trimmed.slice(0, slashIndex) : trimmed).trim();
}

function isClaudeProviderKey(key: string): boolean {
  return key === "claude" || key.startsWith("claude-");
}

function isCodexProviderKey(key: string): boolean {
  return key === "codex" || key.startsWith("codex-");
}

function isGeminiProviderKey(key: string): boolean {
  return (
    key === "antigravity" || key === "gemini" || key.startsWith("gemini-")
  );
}

export function isAutoSupportedProvider(provider: string): boolean {
  const key = normalizeProviderKey(provider);
  return (
    isClaudeProviderKey(key) ||
    isCodexProviderKey(key) ||
    isGeminiProviderKey(key)
  );
}

function providersShareFamily(a: string, b: string): boolean {
  if (!a || !b) {
    return false;
  }
  if (a === b) {
    return true;
  }
  if (isClaudeProviderKey(a) && isClaudeProviderKey(b)) {
    return true;
  }
  if (isCodexProviderKey(a) && isCodexProviderKey(b)) {
    return true;
  }
  if (isGeminiProviderKey(a) && isGeminiProviderKey(b)) {
    return true;
  }
  return false;
}

function modelMatchesProvider(
  model: ModelOption,
  providerKey: string,
): boolean {
  const modelProvider = normalizeProviderKey(model.provider ?? "");
  if (providersShareFamily(modelProvider, providerKey)) {
    return true;
  }
  const valueProvider = normalizeProviderKey(model.value ?? "");
  return providersShareFamily(valueProvider, providerKey);
}

function getModelId(model: ModelOption): string {
  const value = typeof model.value === "string" ? model.value : "";
  const slashIndex = value.indexOf("/");
  return slashIndex >= 0 ? value.slice(slashIndex + 1) : value;
}

function getModelMatchText(model: ModelOption): string {
  return `${getModelId(model)} ${model.label ?? ""}`.toLowerCase();
}

export function isLegacyModel(model: ModelOption): boolean {
  return (
    model.legacy === true ||
    /\b(?:legacy|previous release)\b/i.test(model.description ?? "")
  );
}

function extractVersionTuple(model: ModelOption): number[] {
  const text = `${getModelId(model)} ${model.label ?? ""}`;
  for (const match of text.matchAll(/\d+(?:[.-]\d+)*/g)) {
    const parts = match[0]
      .split(/[.-]/)
      .map((part) => Number.parseInt(part, 10));
    if (parts.length === 0 || parts.length > 4) {
      continue;
    }
    if (
      parts.some(
        (part) => !Number.isFinite(part) || part < 0 || part > 99,
      )
    ) {
      continue;
    }
    return parts;
  }
  return [];
}

export function compareModelVersionDesc(
  a: ModelOption,
  b: ModelOption,
): number {
  const aParts = extractVersionTuple(a);
  const bParts = extractVersionTuple(b);
  const length = Math.max(aParts.length, bParts.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (bParts[index] ?? 0) - (aParts[index] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

function pickLatestModel(
  models: readonly ModelOption[],
): ModelOption | null {
  if (models.length === 0) {
    return null;
  }
  return [...models].sort(compareModelVersionDesc)[0] ?? null;
}

function pickLatestFromTiers(
  candidates: readonly ModelOption[],
  tierMatchers: readonly ((model: ModelOption) => boolean)[],
): ModelOption | null {
  const nonLegacy = candidates.filter((model) => !isLegacyModel(model));
  const legacy = candidates.filter((model) => isLegacyModel(model));
  for (const pool of [nonLegacy, legacy]) {
    for (const matches of tierMatchers) {
      const picked = pickLatestModel(pool.filter(matches));
      if (picked) {
        return picked;
      }
    }
  }
  return null;
}

const HAIKU_MODEL_PATTERN = /\bhaiku\b/i;
const CODEX_MINI_PATTERN = /\bmini\b/i;
const CODEX_LUNA_NANO_SPARK_PATTERN =
  /\b(?:luna|nano|spark)\b/i;
const CODEX_SOL_PATTERN = /\bsol\b/i;
const NON_GEMINI_MODEL_PATTERN =
  /\b(?:claude|gpt|opus|sonnet|haiku)\b/i;
const ORCHESTRATOR_MODEL_PATTERN = /orchestrator/i;
const FLASH_LITE_MODEL_PATTERN = /\bflash[-_ ]?lite\b/i;
const FLASH_MODEL_PATTERN = /\bflash\b/i;
const HELIUM_MODEL_PATTERN = /\bhelium\b/i;
const HYDROGEN_MODEL_PATTERN = /\bhydrogen\b/i;

function matchesCodexFastTier(model: ModelOption): boolean {
  return (
    CODEX_SOL_PATTERN.test(getModelMatchText(model)) ||
    isFastModelCandidate(getModelId(model), model.label)
  );
}

function isEligibleGeminiModel(model: ModelOption): boolean {
  const text = getModelMatchText(model);
  return (
    !NON_GEMINI_MODEL_PATTERN.test(text) &&
    !ORCHESTRATOR_MODEL_PATTERN.test(text)
  );
}

export function pickDefaultModelForProvider(
  provider: string,
  providerModels: readonly ModelOption[],
): ModelOption | null {
  const providerKey = normalizeProviderKey(provider);
  if (
    !providerKey ||
    !Array.isArray(providerModels) ||
    providerModels.length === 0 ||
    !isAutoSupportedProvider(providerKey)
  ) {
    return null;
  }

  const matching = providerModels.filter(
    (model) => model && modelMatchesProvider(model, providerKey),
  );
  if (matching.length === 0) {
    return null;
  }

  if (isClaudeProviderKey(providerKey)) {
    return pickLatestFromTiers(matching, [
      (model) => HAIKU_MODEL_PATTERN.test(getModelMatchText(model)),
    ]);
  }

  if (isCodexProviderKey(providerKey)) {
    return pickLatestFromTiers(matching, [
      (model) => CODEX_MINI_PATTERN.test(getModelMatchText(model)),
      (model) =>
        CODEX_LUNA_NANO_SPARK_PATTERN.test(getModelMatchText(model)),
      matchesCodexFastTier,
    ]);
  }

  if (isGeminiProviderKey(providerKey)) {
    const eligible = matching.filter(isEligibleGeminiModel);
    return pickLatestFromTiers(eligible, [
      (model) => FLASH_LITE_MODEL_PATTERN.test(getModelMatchText(model)),
      (model) => FLASH_MODEL_PATTERN.test(getModelMatchText(model)),
      (model) => HELIUM_MODEL_PATTERN.test(getModelMatchText(model)),
      (model) => HYDROGEN_MODEL_PATTERN.test(getModelMatchText(model)),
    ]);
  }

  return null;
}

export function pickLightweightThinkingOptionId(
  model: Pick<ModelOption, "thinkingOptionIds"> | null | undefined,
): string | undefined {
  const ids = model?.thinkingOptionIds;
  if (!Array.isArray(ids)) {
    return undefined;
  }
  if (ids.includes("off")) {
    return "off";
  }
  if (ids.includes("low")) {
    return "low";
  }
  return undefined;
}

export function buildSuggestionSystemPrompt(
  language: SuggestionLanguage,
): string {
  return LANGUAGE_SYSTEM_PROMPTS[language];
}

export function buildSuggestionUserPrompt(
  turns: readonly ConversationTurn[],
  language: SuggestionLanguage,
): string {
  const effectiveLanguage = resolveEffectiveLanguage(language, turns);
  const config = LANGUAGE_USER_PROMPTS[effectiveLanguage];
  const transcript = turns
    .map(
      (turn) =>
        `${turn.role === "user" ? config.userLabel : config.assistantLabel}: ${turn.text}`,
    )
    .join("\n");
  return [
    config.header,
    transcript || config.emptyTranscript,
    "",
    config.instruction,
  ].join("\n");
}

function stripMarkdownFences(raw: string): string {
  let text = raw.trim();
  if (!text.startsWith("```")) {
    return text;
  }
  const firstNewline = text.indexOf("\n");
  if (firstNewline !== -1) {
    text = text.slice(firstNewline + 1);
    text = text.replace(/\n?```\s*$/, "");
  } else {
    text = text.replace(/^```/, "").replace(/```$/, "");
  }
  return text.trim();
}

function firstNonEmptyLine(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return "";
}

function stripLeadingLabels(value: string): string {
  let text = value.trim();
  for (let index = 0; index < 5; index += 1) {
    const next = text.replace(LEADING_PREFIX, "").trim();
    if (next === text) {
      break;
    }
    text = next;
  }
  return text;
}

function stripOuterQuotes(value: string): string {
  let text = value.trim();
  let changed = true;
  while (changed && text.length >= 2) {
    changed = false;
    for (const [open, close] of QUOTE_PAIRS) {
      if (text.startsWith(open) && text.endsWith(close)) {
        text = text.slice(open.length, text.length - close.length).trim();
        changed = true;
        break;
      }
    }
  }
  return text;
}

function isNoneToken(value: string): boolean {
  return /^(?:none|null|n\/a|na)\.?$/i.test(value.trim());
}

function isMetaChatter(value: string): boolean {
  return META_CHATTER_PATTERNS.some((pattern) => pattern.test(value));
}

const PROVIDER_ERROR_PATTERNS: readonly RegExp[] = [
  /^\[(?:system\s+error|error|warning|rate\s*limit|quota)\]/i,
  /^(?:system\s+error|api\s+error|rate\s*limit(?:\s+error)?|quota\s+exceeded|usage\s+limit|overloaded|unauthorized|authentication\s+(?:error|failed))\b[:\s-]*/i,
  /you(?:'|’)?ve\s+hit\s+your\s+.*limit/i,
  /hit\s+your\s+(?:\d+[- ]?hour|daily|weekly|monthly|usage|rate)\s+limit/i,
  /\b(?:too\s+many\s+requests|quota\s+exceeded|insufficient\s+quota|credit\s+balance\s+is\s+too\s+low|billing\s+(?:error|limit)|service\s+temporarily\s+unavailable|overloaded_error)\b/i,
  /\b(?:http\s*)?(?:401|402|403|429|500|502|503|529)\b.*\b(?:error|limit|denied|unavailable|overloaded)\b/i,
];

const RATE_LIMIT_ERROR_PATTERN = /\brate\s*limit(?:ed)?\b/i;
const RATE_LIMIT_ERROR_CONTEXT_PATTERN =
  /\b(?:exceeded|reached|hit|error|limited|try\s+again|too\s+many|retry|wait|quota|429)\b/i;
const RATE_LIMIT_BENIGN_MENTION_PATTERN =
  /\brate\s*limit(?:ed)?\s+(?:test|tests|spec|specs|logic|code|check|checks|bug|issue|middleware|policy|handling|message)\b/i;

export function isProviderErrorText(raw: string): boolean {
  if (typeof raw !== "string") {
    return false;
  }
  const text = raw.trim();
  if (!text) {
    return false;
  }
  if (PROVIDER_ERROR_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }
  if (
    RATE_LIMIT_ERROR_PATTERN.test(text) &&
    !RATE_LIMIT_BENIGN_MENTION_PATTERN.test(text) &&
    RATE_LIMIT_ERROR_CONTEXT_PATTERN.test(text)
  ) {
    return true;
  }
  return false;
}

export function parseSuggestionOutput(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  let text = raw.trim();
  if (!text) {
    return null;
  }
  if (isProviderErrorText(text)) {
    return null;
  }

  text = stripMarkdownFences(text);
  if (!text) {
    return null;
  }

  let line = firstNonEmptyLine(text);
  if (!line) {
    return null;
  }
  if (isProviderErrorText(line)) {
    return null;
  }

  line = stripLeadingLabels(line);
  line = stripOuterQuotes(line);
  line = stripLeadingLabels(line);
  line = stripOuterQuotes(line);

  text = line.replace(/\s+/g, " ").trim();
  if (!text) {
    return null;
  }
  if (isProviderErrorText(text)) {
    return null;
  }
  if (isNoneToken(text)) {
    return null;
  }
  if (isMetaChatter(text)) {
    return null;
  }
  if (text.length < 2) {
    return null;
  }
  if (text.length > MAX_SUGGESTION_LENGTH) {
    return null;
  }
  if (!/[\p{L}\p{N}]/u.test(text)) {
    return null;
  }
  if (text.length > MAX_CLEAN_SUGGESTION_LENGTH) {
    return truncateText(text, MAX_CLEAN_SUGGESTION_LENGTH);
  }
  return text;
}

export function sanitizeSuggestionError(err: unknown): string {
  let text = "";
  if (typeof err === "string") {
    text = err;
  } else if (err instanceof Error) {
    text = err.message;
  } else if (
    err &&
    typeof err === "object" &&
    typeof (err as { message?: unknown }).message === "string"
  ) {
    text = (err as { message: string }).message;
  } else if (typeof err === "number" || typeof err === "boolean") {
    text = String(err);
  }

  let cleaned = text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (!cleaned) {
    return FALLBACK_SUGGESTION_ERROR;
  }

  cleaned = cleaned
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer <redacted>")
    .replace(
      /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|github_pat|xox[baprs]|AIza)[-_A-Za-z0-9]{6,}\b/g,
      "<redacted>",
    )
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
      "<redacted>",
    )
    .replace(/(?:https?|wss?|paseo|relay):\/\/[^\s"'`]+/gi, "<redacted>")
    .replace(/[A-Za-z]:\\[^\s"'`]+/g, "<redacted>")
    .replace(/(^|[\s(=:"'`])(?:~\/|\/)[^\s"'`),;]+/g, "$1<redacted>")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "<redacted>")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return FALLBACK_SUGGESTION_ERROR;
  }
  if (cleaned.length > MAX_ERROR_LENGTH) {
    return `${cleaned.slice(0, MAX_ERROR_LENGTH - 3).trimEnd()}...`;
  }
  return cleaned;
}
