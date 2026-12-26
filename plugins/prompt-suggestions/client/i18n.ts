import { defineTranslations } from "@getpaseo/plugin/client";

export const messages = defineTranslations({
  resources: {
    en: {
      plugin: {
        title: "Prompt Suggestions",
      },
      action: {
        accept: "Accept suggestion",
        regenerate: "Regenerate suggestion",
      },
      pill: {
        loading: "Suggesting…",
        acceptLabel: "Accept suggestion",
        dismissLabel: "Dismiss suggestion",
        cancelLabel: "Cancel suggestion",
        configureProvider: "Select model for {{provider}}",
      },
      settings: {
        generalTitle: "General",
        enabledLabel: "Enable prompt suggestions",
        enabledHint:
          "Predict your likely next follow-up prompt when an agent finishes a turn.",
        sectionProviders: "Models by provider",
        providerAutoOption: "Auto ({{model}})",
        providerAutoHint: "Auto-selected model: {{model}}",
        providerDisabledOption: "Disabled",
        providerUnsetOption: "Not set (configuration required)",
        providerUnconfiguredHint:
          "Choose a model to enable suggestions for {{provider}}.",
        providerLegacyTag: "Legacy",
        languageLabel: "Suggestion language",
        languageHint: "Language used for predicted prompts.",
        languageAuto: "Auto (match conversation)",
        languageEn: "English",
        languageKo: "Korean",
        languageJa: "Japanese",
        showLoadingLabel: "Show loading pill",
        showLoadingHint:
          "Show a compact \"Suggesting…\" pill while a prediction is running.",
        timeoutLabel: "Timeout",
        timeoutHint: "How long to wait for a suggestion before giving up.",
        timeoutOption: "{{seconds}}s",
        shortcutTitle: "Shortcut",
        shortcutHint:
          "Press Tab to accept a suggestion. Customize this shortcut in Settings → Shortcuts.",
      },
      toast: {
        loadingSettings:
          "Settings are still loading. Please try again shortly.",
        saveFailed: "Failed to save settings. Please try again.",
        regenerated: "Suggestion regenerated.",
        noSuggestion: "No suggestion available.",
      },
    },
    ko: {
      plugin: {
        title: "예측 제안",
      },
      action: {
        accept: "제안 수락",
        regenerate: "제안 다시 생성",
      },
      pill: {
        loading: "예측 중…",
        acceptLabel: "제안 수락",
        dismissLabel: "제안 닫기",
        cancelLabel: "제안 취소",
        configureProvider: "{{provider}} 모델 지정 필요",
      },
      settings: {
        generalTitle: "일반",
        enabledLabel: "예측 제안 사용",
        enabledHint:
          "에이전트가 턴을 마치면 다음에 입력할 가능성이 높은 프롬프트를 예측합니다.",
        sectionProviders: "제공자별 모델",
        providerAutoOption: "자동 ({{model}})",
        providerAutoHint: "자동 선택: {{model}}",
        providerDisabledOption: "사용 안 함",
        providerUnsetOption: "미지정 (설정 필요)",
        providerUnconfiguredHint:
          "{{provider}}에서 예측 제안을 사용하려면 모델을 선택하세요.",
        providerLegacyTag: "레거시",
        languageLabel: "제안 언어",
        languageHint: "예측 프롬프트에 사용할 언어입니다.",
        languageAuto: "자동 (대화 언어 따르기)",
        languageEn: "영어",
        languageKo: "한국어",
        languageJa: "일본어",
        showLoadingLabel: "로딩 표시",
        showLoadingHint:
          "예측 중에 간결한 \"예측 중…\" 표시를 보여줍니다.",
        timeoutLabel: "제한 시간",
        timeoutHint: "제안을 기다리는 최대 시간입니다.",
        timeoutOption: "{{seconds}}초",
        shortcutTitle: "단축키",
        shortcutHint:
          "Tab을 눌러 제안을 수락합니다. 이 단축키는 Settings → Shortcuts에서 변경할 수 있습니다.",
      },
      toast: {
        loadingSettings:
          "설정을 불러오는 중입니다. 잠시 후 다시 시도해주세요.",
        saveFailed: "설정을 저장하지 못했습니다. 다시 시도해주세요.",
        regenerated: "제안을 다시 생성했습니다.",
        noSuggestion: "표시할 제안이 없습니다.",
      },
    },
    ja: {
      plugin: {
        title: "予測サジェスト",
      },
      action: {
        accept: "提案を採用",
        regenerate: "提案を再生成",
      },
      pill: {
        loading: "予測中…",
        acceptLabel: "提案を採用",
        dismissLabel: "提案を閉じる",
        cancelLabel: "提案をキャンセル",
        configureProvider: "{{provider}} のモデル設定が必要",
      },
      settings: {
        generalTitle: "一般",
        enabledLabel: "予測サジェストを有効にする",
        enabledHint:
          "エージェントがターンを終えると、次に入力しそうなフォローアッププロンプトを予測します。",
        sectionProviders: "プロバイダー別モデル",
        providerAutoOption: "自動 ({{model}})",
        providerAutoHint: "自動選択: {{model}}",
        providerDisabledOption: "無効",
        providerUnsetOption: "未設定（指定が必要）",
        providerUnconfiguredHint:
          "{{provider}} で予測サジェストを有効にするにはモデルを選択してください。",
        providerLegacyTag: "旧モデル",
        languageLabel: "サジェスト言語",
        languageHint: "予測プロンプトに使う言語です。",
        languageAuto: "自動 (会話に合わせる)",
        languageEn: "英語",
        languageKo: "韓国語",
        languageJa: "日本語",
        showLoadingLabel: "読み込み中の表示",
        showLoadingHint:
          "予測中にコンパクトな「予測中…」ピルを表示します。",
        timeoutLabel: "タイムアウト",
        timeoutHint: "提案を待つ最大時間です。",
        timeoutOption: "{{seconds}}秒",
        shortcutTitle: "ショートカット",
        shortcutHint:
          "Tab を押して提案を採用します。このショートカットは Settings → Shortcuts で変更できます。",
      },
      toast: {
        loadingSettings:
          "設定を読み込み中です。しばらくしてから再度お試しください。",
        saveFailed: "設定の保存に失敗しました。もう一度お試しください。",
        regenerated: "提案を再生成しました。",
        noSuggestion: "表示できるサジェストがありません。",
      },
    },
  },
});
