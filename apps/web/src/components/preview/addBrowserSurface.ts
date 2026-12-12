import {
  mapAtomCommandResult,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AsyncResult } from "effect/reactivity";
import type { PreviewSessionSnapshot, ScopedThreadRef } from "@t3tools/contracts";

import type { BrowserSettingsReadError, OpenPreviewMutation } from "~/browser/openFileInPreview";
import {
  isBackgroundPreview,
  readThreadPreviewState,
  setActivePreviewTab,
} from "~/previewStateStore";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";

import { openPreviewSession } from "./openPreviewSession";

export async function addBrowserSurface<E>(input: {
  readonly threadRef: ScopedThreadRef;
  readonly openPreview: OpenPreviewMutation<E>;
  readonly profileId?: string | undefined;
  readonly url?: string | undefined;
  readonly duplicateFrom?: PreviewSessionSnapshot;
}): Promise<AtomCommandResult<void, E | BrowserSettingsReadError>> {
  const source = input.duplicateFrom;
  const result = await openPreviewSession({
    openPreview: input.openPreview,
    threadRef: input.threadRef,
    ...(input.url === undefined ? {} : { url: input.url }),
    ...(input.profileId === undefined ? {} : { profileId: input.profileId }),
    ...(source === undefined
      ? {}
      : {
          ...(source.navStatus._tag === "Idle" ? {} : { url: source.navStatus.url }),
          ...(source.profileId === undefined ? {} : { profileId: source.profileId }),
          ...(source.viewport === undefined ? {} : { viewport: source.viewport }),
          ...(source.zoomFactor === undefined ? {} : { zoomFactor: source.zoomFactor }),
          ...(source.colorScheme === undefined ? {} : { colorScheme: source.colorScheme }),
          runtime: source.runtime ?? "desktop",
        }),
  });
  return mapAtomCommandResult(result, (snapshot) => {
    useRightPanelStore.getState().openBrowser(input.threadRef, snapshot.tabId);
    if (source) {
      const panels = useRightPanelStore.getState();
      const { surfaces } = selectThreadRightPanelState(panels.byThreadKey, input.threadRef);
      const sourceIndex = surfaces.findIndex(
        (surface) => surface.kind === "preview" && surface.resourceId === source.tabId,
      );
      const duplicate = surfaces.find(
        (surface) => surface.kind === "preview" && surface.resourceId === snapshot.tabId,
      );
      if (sourceIndex >= 0 && duplicate) {
        panels.moveSurface(input.threadRef, duplicate.id, sourceIndex + 1);
      }
    }
  });
}

const pendingRecentBrowserThreads = new Set<string>();

/** Reuses the most recently visited tab, or restores its URL after it was closed. */
export async function openRecentBrowserSurface<E>(input: {
  readonly threadRef: ScopedThreadRef;
  readonly openPreview: OpenPreviewMutation<E>;
}): Promise<AtomCommandResult<void, E | BrowserSettingsReadError>> {
  const state = readThreadPreviewState(input.threadRef);
  const url = state.recentlySeenUrls[0];
  const existing = url
    ? Object.values(state.sessions).find(
        (session) =>
          !isBackgroundPreview(session) &&
          session.navStatus._tag !== "Idle" &&
          session.navStatus.url === url,
      )
    : state.activeTabId
      ? state.sessions[state.activeTabId]
      : undefined;
  if (existing && !isBackgroundPreview(existing) && !state.closingTabIds.has(existing.tabId)) {
    setActivePreviewTab(input.threadRef, existing.tabId);
    useRightPanelStore.getState().openBrowser(input.threadRef, existing.tabId);
    return AsyncResult.success(undefined);
  }
  const key = scopedThreadKey(input.threadRef);
  if (pendingRecentBrowserThreads.has(key)) return AsyncResult.success(undefined);
  pendingRecentBrowserThreads.add(key);
  try {
    return await addBrowserSurface({ ...input, url });
  } finally {
    pendingRecentBrowserThreads.delete(key);
  }
}
