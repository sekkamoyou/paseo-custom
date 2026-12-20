import type { PluginProjectSnapshot, PluginTheme } from "@getpaseo/plugin";
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { createElement, useEffect, useRef, useState } from "react";
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  PROJECT_ICON_OPTIONS,
  type ProjectCustomIcon,
  SECTION_COLOR_OPTIONS,
  type SectionColorKey,
  extractFirstGraphemeOrEmoji,
  getSectionColorHex,
} from "../shared/categories";
import { messages } from "./i18n";
import { ProjectIcon } from "./project-icon";

const CLIENT_ICON_MAX_PX = 64;
const QUICK_EMOJIS = [
  "🚀",
  "🧠",
  "💼",
  "⚙️",
  "🎨",
  "📱",
  "🌐",
  "✉️",
  "⌨️",
  "🎵",
  "🤖",
  "📦",
] as const;

type ProjectIconTab = "preset" | "emoji" | "image";

export interface ProjectIconModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  project: PluginProjectSnapshot | null;
  currentIcon: ProjectCustomIcon | null;
  hostLabel?: string | null;
  isRemoteHost?: boolean;
  saving?: boolean;
  onSaveIcon(
    icon: ProjectCustomIcon,
  ): Promise<{ ok: boolean; error?: string | null }>;
  onSaveImage(input: {
    dataUri?: string;
    sourcePath?: string;
  }): Promise<{ ok: boolean; error?: string | null }>;
  onRestoreDefault(): Promise<{ ok: boolean; error?: string | null }>;
}

export function ProjectIconModal({
  open,
  onOpenChange,
  theme,
  project,
  currentIcon,
  hostLabel,
  isRemoteHost = false,
  saving = false,
  onSaveIcon,
  onSaveImage,
  onRestoreDefault,
}: ProjectIconModalProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const [tab, setTab] = useState<ProjectIconTab>("preset");
  const [presetIcon, setPresetIcon] = useState<string>(PROJECT_ICON_OPTIONS[0]);
  const [presetColor, setPresetColor] = useState<SectionColorKey>("blue");

  const [emojiDefault, setEmojiDefault] = useState("");
  const [emojiInputKey, setEmojiInputKey] = useState(0);
  const emojiRef = useRef("");
  const [hasEmoji, setHasEmoji] = useState(false);
  const [emojiPreview, setEmojiPreview] = useState("");

  const [imagePathDefault, setImagePathDefault] = useState("");
  const [imagePathInputKey, setImagePathInputKey] = useState(0);
  const imagePathRef = useRef("");
  const [hasImagePath, setHasImagePath] = useState(false);
  const [imageDataUri, setImageDataUri] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const fileInputRef = useRef<any>(null);

  const [busy, setBusy] = useState(false);
  const wasOpenRef = useRef(false);
  const lastProjectIdRef = useRef<string | null>(null);
  const isOpen = open && project !== null;

  useEffect(() => {
    const projectId = project?.ref.id ?? null;
    const shouldReset =
      isOpen &&
      (!wasOpenRef.current || projectId !== lastProjectIdRef.current);
    if (shouldReset) {
      const nextTab: ProjectIconTab =
        currentIcon?.kind === "emoji"
          ? "emoji"
          : currentIcon?.kind === "image"
            ? "image"
            : "preset";
      setTab(nextTab);
      setPresetIcon(
        currentIcon?.kind === "preset"
          ? currentIcon.icon
          : PROJECT_ICON_OPTIONS[0],
      );
      setPresetColor(
        currentIcon?.kind === "preset" ? currentIcon.color : "blue",
      );
      const emojiValue = currentIcon?.kind === "emoji" ? currentIcon.emoji : "";
      emojiRef.current = emojiValue;
      setEmojiDefault(emojiValue);
      setEmojiPreview(emojiValue);
      setHasEmoji(emojiValue.trim().length > 0);
      setEmojiInputKey((key) => key + 1);
      imagePathRef.current = "";
      setImagePathDefault("");
      setHasImagePath(false);
      setImagePathInputKey((key) => key + 1);
      setImageDataUri(null);
      setSelectedFileName(null);
      setBusy(false);
    }
    wasOpenRef.current = isOpen;
    lastProjectIdRef.current = isOpen ? projectId : null;
  }, [isOpen, project?.ref.id, currentIcon]);

  if (!project) {
    return null;
  }

  const applyEmoji = (emoji: string) => {
    emojiRef.current = emoji;
    setEmojiDefault(emoji);
    setEmojiPreview(emoji);
    setHasEmoji(emoji.trim().length > 0);
    setEmojiInputKey((key) => key + 1);
  };

  const applyPickedDataUri = (
    dataUri: string,
    fileName: string | null,
  ) => {
    setImageDataUri(dataUri);
    setSelectedFileName(fileName);
    imagePathRef.current = "";
    setImagePathDefault("");
    setHasImagePath(false);
    setImagePathInputKey((key) => key + 1);
  };

  const handlePickedFile = (file: any) => {
    if (!file) {
      return;
    }
    const fileSize = typeof file.size === "number" ? file.size : 0;
    if (fileSize > 10 * 1024 * 1024) {
      toast.error(t("projectIconModal.imageTooLarge"));
      return;
    }
    const fileName = typeof file.name === "string" ? file.name : "";
    const fileType = typeof file.type === "string" ? file.type : "";
    const FileReaderCtor = (
      globalThis as unknown as { FileReader?: new () => any }
    ).FileReader;
    if (!FileReaderCtor) {
      toast.error(t("projectIconModal.saveFailed"));
      return;
    }
    const reader = new FileReaderCtor();
    reader.onerror = () => {
      toast.error(t("projectIconModal.saveFailed"));
    };
    reader.onload = () => {
      const rawDataUri = reader.result;
      if (typeof rawDataUri !== "string" || !rawDataUri.startsWith("data:")) {
        toast.error(t("projectIconModal.saveFailed"));
        return;
      }
      const isSvg =
        fileType === "image/svg+xml" ||
        /\.svg$/i.test(fileName) ||
        rawDataUri.startsWith("data:image/svg+xml");
      if (isSvg) {
        applyPickedDataUri(rawDataUri, fileName || null);
        return;
      }

      const doc = (
        globalThis as unknown as {
          document?: { createElement?: (tag: string) => any };
        }
      ).document;
      if (!doc || typeof doc.createElement !== "function") {
        applyPickedDataUri(rawDataUri, fileName || null);
        return;
      }
      try {
        const img = doc.createElement("img");
        img.onload = () => {
          try {
            const width = Number(img.naturalWidth || img.width || 0);
            const height = Number(img.naturalHeight || img.height || 0);
            if (!width || !height) {
              applyPickedDataUri(rawDataUri, fileName || null);
              return;
            }
            const scale = Math.min(
              1,
              CLIENT_ICON_MAX_PX / Math.max(width, height),
            );
            const targetWidth = Math.max(1, Math.round(width * scale));
            const targetHeight = Math.max(1, Math.round(height * scale));
            if (!doc || typeof doc.createElement !== "function") {
              applyPickedDataUri(rawDataUri, fileName || null);
              return;
            }
            const canvas = doc.createElement("canvas");
            canvas.width = targetWidth;
            canvas.height = targetHeight;
            const context = canvas.getContext("2d");
            if (!context) {
              applyPickedDataUri(rawDataUri, fileName || null);
              return;
            }
            context.drawImage(img, 0, 0, targetWidth, targetHeight);
            const resized = canvas.toDataURL("image/png");
            if (
              typeof resized === "string" &&
              resized.startsWith("data:image/png;base64,")
            ) {
              applyPickedDataUri(resized, fileName || null);
            } else {
              applyPickedDataUri(rawDataUri, fileName || null);
            }
          } catch {
            applyPickedDataUri(rawDataUri, fileName || null);
          }
        };
        img.onerror = () => {
          applyPickedDataUri(rawDataUri, fileName || null);
        };
        img.src = rawDataUri;
      } catch {
        applyPickedDataUri(rawDataUri, fileName || null);
      }
    };
    reader.readAsDataURL(file);
  };

  const chooseImageFile = () => {
    if (Platform.OS !== "web") {
      return;
    }
    const input = fileInputRef.current;
    if (!input || typeof input.click !== "function") {
      toast.error(t("projectIconModal.saveFailed"));
      return;
    }
    input.click();
  };

  const errorMessageFor = (error: string | null | undefined, fallback: string) => {
    switch (error) {
      case "REMOTE_UNSUPPORTED":
        return t("projectIconModal.remoteUnsupported");
      case "INVALID_SVG":
        return t("projectIconModal.invalidSvg");
      case "IMAGE_TOO_LARGE_OR_UNSUPPORTED":
        return t("projectIconModal.imageTooLarge");
      default:
        return error ?? fallback;
    }
  };

  const handleRestore = async () => {
    if (busy || saving) {
      return;
    }
    setBusy(true);
    try {
      const result = await onRestoreDefault();
      if (!result.ok) {
        toast.error(
          errorMessageFor(result.error, t("projectIconModal.restoreFailed")),
        );
        return;
      }
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  const emojiSelection = extractFirstGraphemeOrEmoji(emojiRef.current);
  const saveDisabled =
    busy ||
    saving ||
    (tab === "emoji" && !hasEmoji) ||
    (tab === "image" &&
      (isRemoteHost || (!imageDataUri && !hasImagePath)));

  const handleSave = async () => {
    if (saveDisabled) {
      return;
    }
    setBusy(true);
    try {
      let result: { ok: boolean; error?: string | null };
      if (tab === "preset") {
        result = await onSaveIcon({
          kind: "preset",
          icon: presetIcon,
          color: presetColor,
        });
      } else if (tab === "emoji") {
        if (!emojiSelection) {
          toast.error(t("projectIconModal.emojiRequired"));
          return;
        }
        result = await onSaveIcon({ kind: "emoji", emoji: emojiSelection });
      } else {
        if (isRemoteHost) {
          toast.error(t("projectIconModal.remoteUnsupported"));
          return;
        }
        const dataUri = imageDataUri ?? undefined;
        const sourcePath = imagePathRef.current.trim() || undefined;
        if (!dataUri && !sourcePath) {
          toast.error(t("projectIconModal.imageRequired"));
          return;
        }
        result = await onSaveImage({ dataUri, sourcePath });
      }
      if (!result.ok) {
        toast.error(errorMessageFor(result.error, t("projectIconModal.saveFailed")));
        return;
      }
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  const colorHex = getSectionColorHex(presetColor);
  const previewBorderRadius = Math.max(4, Math.round(28 * 0.24));

  return (
    <Modal
      title={t("projectIconModal.title")}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Modal.Content>
        <View
          style={[
            styles.previewHeader,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <View style={styles.previewIconSlot}>
            {tab === "preset" ? (
              <View
                style={[
                  styles.previewBadge,
                  {
                    width: 28,
                    height: 28,
                    borderRadius: previewBorderRadius,
                    backgroundColor: `${colorHex}24`,
                    borderColor: `${colorHex}55`,
                  },
                ]}
              >
                <Icon name={presetIcon} size={18} color={colorHex} />
              </View>
            ) : tab === "emoji" ? (
              <View
                style={[
                  styles.previewBadge,
                  styles.previewEmojiBadge,
                  { width: 28, height: 28, borderRadius: previewBorderRadius },
                ]}
              >
                {emojiPreview ? (
                  <Text
                    selectable={false}
                    style={styles.previewEmojiText}
                  >
                    {emojiPreview}
                  </Text>
                ) : (
                  <Icon
                    name="Smile"
                    size={16}
                    color={theme.colors.foregroundMuted}
                  />
                )}
              </View>
            ) : imageDataUri ? (
              <Image
                source={{ uri: imageDataUri }}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: previewBorderRadius,
                }}
                resizeMode="contain"
              />
            ) : hasImagePath || imagePathRef.current.trim() ? (
              <Icon name="Image" size={18} color={theme.colors.foregroundMuted} />
            ) : currentIcon?.kind === "image" ? (
              <ProjectIcon project={project} size={28} customIcon={currentIcon} />
            ) : (
              <Icon name="Image" size={18} color={theme.colors.foregroundMuted} />
            )}
          </View>
          <View style={styles.previewTextBlock}>
            <Text
              numberOfLines={1}
              style={[styles.previewName, { color: theme.colors.foreground }]}
            >
              {project.displayName}
            </Text>
            {hostLabel ? (
              <View
                style={[
                  styles.hostPill,
                  { backgroundColor: theme.colors.surface2 },
                ]}
              >
                <Icon name="Server" size={9} color={theme.colors.foregroundMuted} />
                <Text
                  numberOfLines={1}
                  style={[styles.hostPillText, { color: theme.colors.foregroundMuted }]}
                >
                  {hostLabel}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.tabRow}>
          {(["preset", "emoji", "image"] as const).map((tabKey) => {
            const selected = tab === tabKey;
            const label =
              tabKey === "preset"
                ? t("projectIconModal.tabPreset")
                : tabKey === "emoji"
                  ? t("projectIconModal.tabEmoji")
                  : t("projectIconModal.tabImage");
            return (
              <Pressable
                key={tabKey}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPress={() => setTab(tabKey)}
                style={[
                  styles.tabButton,
                  {
                    backgroundColor: selected
                      ? theme.colors.surface2
                      : theme.colors.surface1,
                    borderColor: selected
                      ? theme.colors.accent
                      : theme.colors.border,
                  },
                ]}
              >
                <Text
                  selectable={false}
                  style={[
                    styles.tabText,
                    {
                      color: selected
                        ? theme.colors.foreground
                        : theme.colors.foregroundMuted,
                      fontWeight: selected ? "600" : "500",
                    },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {tab === "preset" ? (
          <>
            <View style={styles.field}>
              <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
                {t("projectIconModal.presetLabel")}
              </Text>
              <View style={styles.iconGrid}>
                {PROJECT_ICON_OPTIONS.map((iconName) => {
                  const selected = presetIcon === iconName;
                  return (
                    <Pressable
                      key={iconName}
                      accessibilityRole="button"
                      accessibilityLabel={iconName}
                      onPress={() => setPresetIcon(iconName)}
                      style={[
                        styles.iconOption,
                        {
                          backgroundColor: selected
                            ? `${colorHex}22`
                            : theme.colors.surface1,
                          borderColor: selected ? colorHex : theme.colors.border,
                        },
                      ]}
                    >
                      <Icon
                        name={iconName}
                        size={16}
                        color={selected ? colorHex : theme.colors.foregroundMuted}
                      />
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.field}>
              <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
                {t("projectIconModal.colorLabel")}
              </Text>
              <View style={styles.chipRow}>
                {SECTION_COLOR_OPTIONS.map((option) => {
                  const selected = option.key === presetColor;
                  const colorLabel = t(`colors.${option.key}`);
                  return (
                    <Pressable
                      key={option.key}
                      accessibilityRole="button"
                      accessibilityLabel={colorLabel}
                      onPress={() => setPresetColor(option.key)}
                      style={[
                        styles.colorDotButton,
                        {
                          backgroundColor: selected
                            ? theme.colors.surface2
                            : theme.colors.surface1,
                          borderColor: selected ? option.hex : theme.colors.border,
                        },
                      ]}
                    >
                      <View
                        style={[styles.colorDot, { backgroundColor: option.hex }]}
                      />
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </>
        ) : null}

        {tab === "emoji" ? (
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
              {t("projectIconModal.emojiLabel")}
            </Text>
            <TextInput
              key={emojiInputKey}
              defaultValue={emojiDefault}
              onChangeText={(next) => {
                emojiRef.current = next;
                const first = extractFirstGraphemeOrEmoji(next);
                setEmojiPreview(first);
                setHasEmoji(first.length > 0);
              }}
              placeholder={t("projectIconModal.emojiPlaceholder")}
              placeholderTextColor={theme.colors.foregroundMuted}
              maxLength={16}
              style={[
                styles.input,
                {
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.border,
                },
              ]}
            />
            <View style={styles.chipRow}>
              {QUICK_EMOJIS.map((emoji) => (
                <Pressable
                  key={emoji}
                  accessibilityRole="button"
                  accessibilityLabel={emoji}
                  onPress={() => applyEmoji(emoji)}
                  style={[
                    styles.emojiChip,
                    {
                      backgroundColor: theme.colors.surface1,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <Text selectable={false} style={styles.emojiChipText}>
                    {emoji}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {tab === "image" ? (
          <View style={styles.field}>
            {Platform.OS === "web"
              ? createElement("input", {
                  ref: fileInputRef,
                  type: "file",
                  accept:
                    "image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,image/gif,.png,.jpg,.jpeg,.webp,.svg,.ico,.gif",
                  style: {
                    position: "absolute",
                    width: 1,
                    height: 1,
                    opacity: 0,
                    overflow: "hidden",
                    pointerEvents: "none",
                  },
                  onChange: (event: any) => {
                    const inputEl = event?.target ?? fileInputRef.current;
                    const files = inputEl?.files;
                    const file =
                      files && files.length > 0 ? files[0] : null;
                    if (file) {
                      handlePickedFile(file);
                    }
                    if (inputEl) {
                      inputEl.value = "";
                    }
                  },
                })
              : null}
            {isRemoteHost ? (
              <Text style={[styles.hint, { color: theme.colors.foregroundMuted }]}>
                {t("projectIconModal.remoteImageNote")}
              </Text>
            ) : (
              <>
                {Platform.OS === "web" ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={chooseImageFile}
                    style={[
                      styles.fileButton,
                      {
                        backgroundColor: theme.colors.surface1,
                        borderColor: theme.colors.border,
                      },
                    ]}
                  >
                    <Icon name="Image" size={14} color={theme.colors.accent} />
                    <Text
                      selectable={false}
                      style={[styles.fileButtonText, { color: theme.colors.accent }]}
                    >
                      {t("projectIconModal.imageChooseFile")}
                    </Text>
                  </Pressable>
                ) : null}
                {imageDataUri ? (
                  <View style={styles.imagePreviewRow}>
                    <View
                      style={[
                        styles.imagePreviewBox,
                        {
                          backgroundColor: theme.colors.surface1,
                          borderColor: theme.colors.border,
                        },
                      ]}
                    >
                      <Image
                        source={{ uri: imageDataUri }}
                        style={{ width: 64, height: 64 }}
                        resizeMode="contain"
                      />
                    </View>
                    {selectedFileName ? (
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.imageFileName,
                          { color: theme.colors.foreground },
                        ]}
                      >
                        {selectedFileName}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                <Text style={[styles.label, { color: theme.colors.foregroundMuted }]}>
                  {t("projectIconModal.pathLabel")}
                </Text>
                <TextInput
                  key={imagePathInputKey}
                  defaultValue={imagePathDefault}
                  onChangeText={(next) => {
                    imagePathRef.current = next;
                    setHasImagePath(next.trim().length > 0);
                    setSelectedFileName(null);
                    if (next.trim()) {
                      setImageDataUri(null);
                    }
                  }}
                  placeholder={t("projectIconModal.pathPlaceholder")}
                  placeholderTextColor={theme.colors.foregroundMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.input,
                    {
                      color: theme.colors.foreground,
                      backgroundColor: theme.colors.surface1,
                      borderColor: theme.colors.border,
                    },
                  ]}
                />
                <Text style={[styles.hint, { color: theme.colors.foregroundMuted }]}>
                  {t("projectIconModal.imageHint")}
                </Text>
              </>
            )}
          </View>
        ) : null}

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            disabled={busy || saving}
            onPress={() => void handleRestore()}
            style={[
              styles.button,
              {
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              selectable={false}
              style={[styles.buttonText, { color: theme.colors.foregroundMuted }]}
            >
              {t("projectIconModal.restoreDefault")}
            </Text>
          </Pressable>

          <View style={styles.primaryActions}>
            <Pressable
              accessibilityRole="button"
              disabled={busy || saving}
              onPress={() => onOpenChange(false)}
              style={[
                styles.button,
                {
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Text
                selectable={false}
                style={[styles.buttonText, { color: theme.colors.foreground }]}
              >
                {t("common.cancel")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={saveDisabled}
              onPress={() => void handleSave()}
              style={[
                styles.button,
                {
                  backgroundColor: saveDisabled
                    ? theme.colors.surface2
                    : theme.colors.accent,
                },
              ]}
            >
              <Text
                selectable={false}
                style={[
                  styles.buttonText,
                  {
                    color: saveDisabled
                      ? theme.colors.foregroundMuted
                      : theme.colors.accentForeground,
                  },
                ]}
              >
                {busy || saving
                  ? t("projectIconModal.saving")
                  : t("common.save")}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  previewHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  previewIconSlot: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  previewBadge: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  previewEmojiBadge: {
    backgroundColor: "rgba(148, 163, 184, 0.16)",
  },
  previewEmojiText: {
    fontSize: 18,
    lineHeight: 24,
  },
  previewTextBlock: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  previewName: {
    fontSize: 14,
    fontWeight: "600",
  },
  hostPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  hostPillText: {
    fontSize: 10,
    fontWeight: "600",
  },
  tabRow: {
    flexDirection: "row",
    gap: 6,
  },
  tabButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  tabText: {
    fontSize: 12,
  },
  field: {
    gap: 8,
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  hint: {
    fontSize: 11,
    lineHeight: 16,
  },
  iconGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  iconOption: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  colorDotButton: {
    width: 30,
    height: 30,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  colorDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  emojiChip: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emojiChipText: {
    fontSize: 18,
  },
  fileButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 8,
    paddingVertical: 10,
  },
  fileButtonText: {
    fontSize: 13,
    fontWeight: "600",
  },
  imagePreviewRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  imagePreviewBox: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
  },
  imageFileName: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 8,
  },
  primaryActions: {
    flexDirection: "row",
    gap: 8,
  },
  button: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
