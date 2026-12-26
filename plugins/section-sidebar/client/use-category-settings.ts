import { useSettings, useTranslation } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { messages } from "./i18n";
import {
  type AutoRule,
  type CategorySection,
  type CategorySettingsValues,
  DEFAULT_CATEGORY_SETTINGS,
  EXPLICIT_UNASSIGNED,
  type ProjectCustomIcon,
  type SectionColorKey,
  type SectionIconName,
  UNASSIGNED_SECTION_ID,
  categorySettings,
  createUniqueId,
  normalizePathForMatch,
  sidebarUiSettings,
} from "../shared/categories";
import {
  DEFAULT_SIDEBAR_SORT_MODE,
  type SidebarSortMode,
} from "../shared/sorting";

export function useCategorySettings() {
  const state = useSettings(categorySettings);
  const toast = useToast();
  const { t } = useTranslation(messages);

  const values: CategorySettingsValues =
    state.status === "ready" ? state.values : DEFAULT_CATEGORY_SETTINGS;

  const update = useCallback(
    async (
      updater: (current: CategorySettingsValues) => CategorySettingsValues,
      successMessage?: string,
    ): Promise<boolean> => {
      if (state.status !== "ready") {
        toast.error(t("toast.loadingSettings"));
        return false;
      }
      const next = updater(state.values);
      const saved = await state.save(next, state.revision);
      if (!saved) {
        await state.reload();
        toast.error(t("toast.saveFailed"));
        return false;
      }
      if (successMessage) {
        toast.show(successMessage, { variant: "success", durationMs: 2000 });
      }
      return true;
    },
    [state, t, toast],
  );

  const addSection = useCallback(
    async (input: { name: string; icon: SectionIconName; color: SectionColorKey }) => {
      const trimmed = input.name.trim();
      if (!trimmed) {
        toast.error(t("toast.sectionNameRequired"));
        return null;
      }
      let createdId: string | null = null;
      const ok = await update((current) => {
        const id = createUniqueId(
          "sec",
          trimmed,
          current.sections.map((section) => section.id),
        );
        createdId = id;
        return {
          ...current,
          sections: [
            ...current.sections,
            {
              id,
              name: trimmed,
              icon: input.icon,
              color: input.color,
            },
          ],
        };
      }, t("toast.sectionAdded", { name: trimmed }));
      return ok ? createdId : null;
    },
    [t, toast, update],
  );

  const updateSection = useCallback(
    async (
      id: string,
      patch: Partial<Pick<CategorySection, "name" | "icon" | "color">>,
    ) => {
      const trimmedName = patch.name !== undefined ? patch.name.trim() : undefined;
      if (trimmedName !== undefined && !trimmedName) {
        toast.error(t("toast.sectionNameEmpty"));
        return false;
      }
      return update(
        (current) => ({
          ...current,
          sections: current.sections.map((section) =>
            section.id === id
              ? {
                  ...section,
                  ...patch,
                  ...(trimmedName !== undefined ? { name: trimmedName } : {}),
                }
              : section,
          ),
        }),
        t("toast.sectionUpdated"),
      );
    },
    [t, toast, update],
  );

  const deleteSection = useCallback(
    async (id: string) => {
      return update((current) => {
        const nextAssignments: Record<string, string> = {};
        for (const [projectKey, assignedId] of Object.entries(current.projectAssignments)) {
          if (assignedId !== id) {
            nextAssignments[projectKey] = assignedId;
          }
        }
        return {
          ...current,
          sections: current.sections.filter((section) => section.id !== id),
          projectAssignments: nextAssignments,
          autoRules: current.autoRules.filter((rule) => rule.sectionId !== id),
        };
      }, t("toast.sectionDeleted"));
    },
    [t, update],
  );

  const moveSection = useCallback(
    async (id: string, direction: "up" | "down") => {
      return update((current) => {
        const index = current.sections.findIndex((section) => section.id === id);
        if (index < 0) {
          return current;
        }
        const targetIndex = direction === "up" ? index - 1 : index + 1;
        if (targetIndex < 0 || targetIndex >= current.sections.length) {
          return current;
        }
        const nextSections = [...current.sections];
        const [item] = nextSections.splice(index, 1);
        nextSections.splice(targetIndex, 0, item);
        return {
          ...current,
          sections: nextSections,
        };
      });
    },
    [update],
  );

  const assignProject = useCallback(
    async (
      project: { refKey: string; id: string },
      mode: { kind: "section"; sectionId: string } | { kind: "clear" } | { kind: "explicit-unassigned" },
    ) => {
      return update((current) => {
        const nextAssignments = { ...current.projectAssignments };
        // Remove any legacy id key to keep one canonical entry per project.
        delete nextAssignments[project.id];
        if (mode.kind === "clear") {
          delete nextAssignments[project.refKey];
        } else if (mode.kind === "explicit-unassigned") {
          nextAssignments[project.refKey] = EXPLICIT_UNASSIGNED;
        } else {
          nextAssignments[project.refKey] = mode.sectionId;
        }
        return {
          ...current,
          projectAssignments: nextAssignments,
        };
      });
    },
    [update],
  );

  const setProjectCustomIcon = useCallback(
    async (
      project: { refKey: string; id: string },
      icon: ProjectCustomIcon | null,
    ): Promise<boolean> => {
      return update((current) => {
        const nextIcons = { ...current.projectIcons };
        // Remove any legacy id key to keep one canonical entry per project.
        delete nextIcons[project.id];
        if (icon === null) {
          delete nextIcons[project.refKey];
        } else {
          nextIcons[project.refKey] = icon;
        }
        return {
          ...current,
          projectIcons: nextIcons,
        };
      });
    },
    [update],
  );

  const setAutoCategorizeEnabled = useCallback(
    async (enabled: boolean) => {
      return update((current) => ({
        ...current,
        autoCategorizeEnabled: enabled,
      }));
    },
    [update],
  );

  const addAutoRule = useCallback(
    async (input: { pathPrefix: string; sectionId: string }) => {
      const normalized = normalizePathForMatch(input.pathPrefix);
      if (!normalized) {
        toast.error(t("toast.rulePathRequired"));
        return false;
      }
      return update((current) => {
        const duplicate = current.autoRules.some(
          (rule) =>
            normalizePathForMatch(rule.pathPrefix) === normalized &&
            rule.sectionId === input.sectionId,
        );
        if (duplicate) {
          return current;
        }
        const nextRule: AutoRule = {
          id: createUniqueId(
            "rule",
            normalized,
            current.autoRules.map((rule) => rule.id),
          ),
          pathPrefix: normalized,
          sectionId: input.sectionId,
        };
        return {
          ...current,
          autoRules: [...current.autoRules, nextRule],
        };
      }, t("toast.ruleAdded"));
    },
    [t, toast, update],
  );

  const deleteAutoRule = useCallback(
    async (ruleId: string) => {
      return update((current) => ({
        ...current,
        autoRules: current.autoRules.filter((rule) => rule.id !== ruleId),
      }), t("toast.ruleDeleted"));
    },
    [t, update],
  );

  const setShowEmptySections = useCallback(
    async (show: boolean) => {
      return update((current) => ({
        ...current,
        showEmptySections: show,
      }));
    },
    [update],
  );

  const setWorkspaceOrder = useCallback(
    async (projectKey: string, workspaceKeys: string[]) => {
      return update((current) => ({
        ...current,
        workspaceOrderByProject: {
          ...current.workspaceOrderByProject,
          [projectKey]: workspaceKeys,
        },
      }));
    },
    [update],
  );

  const reorderOrMoveProject = useCallback(
    async (input: {
      projectKey: string;
      projectId: string;
      fromSectionId: string;
      toSectionId: string;
      nextTargetOrder: string[];
      nextSourceOrder?: string[];
    }) => {
      return update((current) => {
        const nextAssignments = { ...current.projectAssignments };
        if (input.fromSectionId !== input.toSectionId) {
          delete nextAssignments[input.projectId];
          if (input.toSectionId === UNASSIGNED_SECTION_ID) {
            if (current.autoCategorizeEnabled) {
              nextAssignments[input.projectKey] = EXPLICIT_UNASSIGNED;
            } else {
              delete nextAssignments[input.projectKey];
            }
          } else {
            nextAssignments[input.projectKey] = input.toSectionId;
          }
        }

        const nextOrderBySection: Record<string, string[]> = {
          ...current.projectOrderBySection,
          [input.toSectionId]: input.nextTargetOrder,
        };
        if (
          input.fromSectionId !== input.toSectionId &&
          input.nextSourceOrder !== undefined
        ) {
          nextOrderBySection[input.fromSectionId] = input.nextSourceOrder;
        }

        return {
          ...current,
          projectAssignments: nextAssignments,
          projectOrderBySection: nextOrderBySection,
        };
      });
    },
    [update],
  );

  return {
    state,
    values,
    isReady: state.status === "ready",
    isSaving: state.saving,
    addSection,
    updateSection,
    deleteSection,
    moveSection,
    assignProject,
    setProjectCustomIcon,
    setAutoCategorizeEnabled,
    addAutoRule,
    deleteAutoRule,
    setShowEmptySections,
    setWorkspaceOrder,
    reorderOrMoveProject,
    reset: state.reset,
    reload: state.reload,
  };
}

export function useSidebarCollapseState() {
  const uiState = useSettings(sidebarUiSettings);
  const [localCollapsedSections, setLocalCollapsedSections] = useState<string[]>([]);
  const [localCollapsedProjects, setLocalCollapsedProjects] = useState<string[]>([]);
  const [localCollapsedParentWorkspaces, setLocalCollapsedParentWorkspaces] =
    useState<string[]>([]);
  const [localSortMode, setLocalSortMode] = useState<SidebarSortMode>(
    DEFAULT_SIDEBAR_SORT_MODE,
  );
  const hydratedRef = useRef(false);
  const collapsedSectionsRef = useRef<string[]>([]);
  const collapsedProjectsRef = useRef<string[]>([]);
  const collapsedParentWorkspacesRef = useRef<string[]>([]);
  const sortModeRef = useRef<SidebarSortMode>(DEFAULT_SIDEBAR_SORT_MODE);

  useEffect(() => {
    if (uiState.status === "ready" && !uiState.saving) {
      hydratedRef.current = true;
      const nextSections = uiState.values.collapsedSectionIds;
      const nextProjects = uiState.values.collapsedProjectKeys;
      const nextParentWorkspaces =
        uiState.values.collapsedParentWorkspaceKeys ?? [];
      const nextSortMode =
        uiState.values.sortMode ?? DEFAULT_SIDEBAR_SORT_MODE;
      collapsedSectionsRef.current = nextSections;
      collapsedProjectsRef.current = nextProjects;
      collapsedParentWorkspacesRef.current = nextParentWorkspaces;
      sortModeRef.current = nextSortMode;
      setLocalCollapsedSections(nextSections);
      setLocalCollapsedProjects(nextProjects);
      setLocalCollapsedParentWorkspaces(nextParentWorkspaces);
      setLocalSortMode(nextSortMode);
    }
  }, [uiState]);

  const persist = useCallback(
    (
      nextSections: string[],
      nextProjects: string[],
      nextParentWorkspaces: string[],
      nextSortMode: SidebarSortMode,
    ) => {
      if (uiState.status !== "ready") {
        return;
      }
      void uiState.save(
        {
          collapsedSectionIds: nextSections,
          collapsedProjectKeys: nextProjects,
          collapsedParentWorkspaceKeys: nextParentWorkspaces,
          sortMode: nextSortMode,
        },
        uiState.revision,
      );
    },
    [uiState],
  );

  const toggleSection = useCallback(
    (sectionId: string) => {
      setLocalCollapsedSections((prev) => {
        const next = prev.includes(sectionId)
          ? prev.filter((id) => id !== sectionId)
          : [...prev, sectionId];
        collapsedSectionsRef.current = next;
        persist(
          next,
          collapsedProjectsRef.current,
          collapsedParentWorkspacesRef.current,
          sortModeRef.current,
        );
        return next;
      });
    },
    [persist],
  );

  const toggleProject = useCallback(
    (projectKey: string) => {
      setLocalCollapsedProjects((prev) => {
        const next = prev.includes(projectKey)
          ? prev.filter((key) => key !== projectKey)
          : [...prev, projectKey];
        collapsedProjectsRef.current = next;
        persist(
          collapsedSectionsRef.current,
          next,
          collapsedParentWorkspacesRef.current,
          sortModeRef.current,
        );
        return next;
      });
    },
    [persist],
  );

  const toggleParentWorkspace = useCallback(
    (workspaceKey: string) => {
      setLocalCollapsedParentWorkspaces((prev) => {
        const next = prev.includes(workspaceKey)
          ? prev.filter((key) => key !== workspaceKey)
          : [...prev, workspaceKey];
        collapsedParentWorkspacesRef.current = next;
        persist(
          collapsedSectionsRef.current,
          collapsedProjectsRef.current,
          next,
          sortModeRef.current,
        );
        return next;
      });
    },
    [persist],
  );

  const setSortMode = useCallback(
    (mode: SidebarSortMode) => {
      sortModeRef.current = mode;
      setLocalSortMode(mode);
      persist(
        collapsedSectionsRef.current,
        collapsedProjectsRef.current,
        collapsedParentWorkspacesRef.current,
        mode,
      );
    },
    [persist],
  );

  return {
    collapsedSections: new Set(localCollapsedSections),
    collapsedProjects: new Set(localCollapsedProjects),
    collapsedParentWorkspaces: new Set(localCollapsedParentWorkspaces),
    toggleSection,
    toggleProject,
    toggleParentWorkspace,
    sortMode: localSortMode,
    setSortMode,
  };
}
