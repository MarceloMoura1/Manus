/**
 * Pure keyboard & line-break helpers for the Atendimento chat composer.
 */

export type ComposerKeyAction =
  | "insert_newline"
  | "shortcut_next"
  | "shortcut_prev"
  | "shortcut_apply"
  | "shortcut_dismiss"
  | "cancel_edit"
  | "submit"
  | "noop";

export function insertComposerLineBreak(
  text: string,
  selectionStart?: number | null,
  selectionEnd?: number | null
): { nextText: string; nextCursorPosition: number } {
  const safeText = typeof text === "string" ? text : "";
  const start =
    typeof selectionStart === "number" &&
    Number.isFinite(selectionStart) &&
    selectionStart >= 0
      ? Math.min(selectionStart, safeText.length)
      : safeText.length;
  const end =
    typeof selectionEnd === "number" &&
    Number.isFinite(selectionEnd) &&
    selectionEnd >= start
      ? Math.min(selectionEnd, safeText.length)
      : start;

  const nextText = `${safeText.slice(0, start)}\n${safeText.slice(end)}`;
  return {
    nextText,
    nextCursorPosition: start + 1,
  };
}

export function resolveComposerKeyAction(params: {
  key: string;
  shiftKey: boolean;
  isComposing?: boolean;
  shortcutsPopoverOpen: boolean;
  hasMatchingShortcuts: boolean;
  isEditing: boolean;
}): ComposerKeyAction {
  const {
    key,
    shiftKey,
    isComposing = false,
    shortcutsPopoverOpen,
    hasMatchingShortcuts,
    isEditing,
  } = params;

  if (isComposing) return "noop";

  // Shift + Enter sempre insere quebra de linha, sem enviar nem ser interceptado por atalhos
  if (key === "Enter" && shiftKey) {
    return "insert_newline";
  }

  if (shortcutsPopoverOpen && hasMatchingShortcuts) {
    if (key === "ArrowDown") return "shortcut_next";
    if (key === "ArrowUp") return "shortcut_prev";
    if (key === "Tab" || key === "Enter") return "shortcut_apply";
    if (key === "Escape") return "shortcut_dismiss";
  }

  if (key === "Escape" && isEditing) {
    return "cancel_edit";
  }

  if (key === "Enter") {
    return "submit";
  }

  return "noop";
}

