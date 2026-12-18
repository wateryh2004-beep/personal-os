"use client";

import { createContext } from "react";
import type { PaperMood } from "@/features/notes/editor/paper-mood";

/** A document owns the toolbar host; the editor owns the action state and handlers. */
export type NoteHeaderActionsHost = {
  target: HTMLDivElement | null;
  showEditorActions: boolean;
  setPaperMood?: (mood: PaperMood) => void;
  setTypingQuiet?: (quiet: boolean) => void;
};

export const NoteHeaderActionsContext = createContext<NoteHeaderActionsHost | null>(null);
