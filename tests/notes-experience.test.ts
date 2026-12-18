import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { filterNotesByMetadata, mergeNoteSearchResults, noteFolderPath, createNoteFolderPathResolver } from "@/features/notes/local-search";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("Notes experience contracts", () => {
  const folders = [
    { id: "work", name: "工作", parent_id: null },
    { id: "reits", name: "REITs", parent_id: "work" },
  ];
  const notes = [
    { id: "1", title: "凯德商业估值", folder_id: "reits" },
    { id: "2", title: "工作复盘", folder_id: "work" },
    { id: "3", title: "旅行计划", folder_id: null },
  ];

  it("finds and ranks local note metadata before waiting for full-text search", () => {
    expect(noteFolderPath("reits", folders)).toBe("工作 / REITs");
    expect(filterNotesByMetadata(notes, folders, "凯德").map((note) => note.id)).toEqual(["1"]);
    expect(filterNotesByMetadata(notes, folders, "工作 reits").map((note) => note.id)).toEqual(["1"]);
    expect(filterNotesByMetadata(notes, folders, "工作").map((note) => note.id)).toEqual(["2", "1"]);
  });

  it("resolves nested, missing and circular folder paths without changing ranking", () => {
    const cyclic = [{ id: "a", name: "甲", parent_id: "b" }, { id: "b", name: "乙", parent_id: "a" }];
    const resolve = createNoteFolderPathResolver([...folders, ...cyclic]);
    expect(resolve("reits")).toBe("工作 / REITs");
    expect(resolve("a")).toBe("乙 / 甲");
    expect(resolve("missing")).toBe("根目录");
    expect(resolve(null)).toBe("根目录");
    const renamed = folders.map((folder) => folder.id === "work" ? { ...folder, name: "项目" } : folder);
    expect(createNoteFolderPathResolver(renamed)("reits")).toBe("项目 / REITs");
    expect(filterNotesByMetadata(notes, renamed, "项目 reits").map((note) => note.id)).toEqual(["1"]);
  });

  it("merges immediate local hits with remote body hits without duplicates", () => {
    expect(mergeNoteSearchResults([notes[0]], [notes[0], notes[2]])).toEqual([notes[0], notes[2]]);
  });

  it("keeps library search interactive instead of turning each key into App Router navigation", () => {
    const workspace = source("src/components/notes/notes-workspace.tsx");
    expect(workspace).toContain("window.history.replaceState");
    expect(workspace).toContain("已先显示本地匹配");
    expect(workspace).toContain("mergeNoteSearchResults");
    expect(workspace).not.toContain('router.replace(`/notes?');
  });

  it("keeps one clean folder navigator and routes / search to the single workspace search box", () => {
    const navigator = source("src/components/notes/notes-workspace-shell.tsx");
    expect(navigator).toContain("isNotesSearchShortcut");
    expect(navigator).toContain("notes-library-search");
    expect(navigator).toContain("folderCounts");
    expect(navigator).toContain('event.key === "Escape"');
    expect(navigator).not.toContain("快速打开…");
  });

  it("keeps crash recovery without serializing the whole draft on every keypress", () => {
    const editor = source("src/components/notes/note-editor.tsx");
    const policy = source("src/features/notes/editor/save-policy.ts");
    expect(policy).toContain("noteDraftRecoveryDebounceMs = 450");
    expect(editor).toContain("queueDraft(nextTitle, nextBody)");
    expect(editor).toContain("flushDraft();");
    expect(editor).toContain('window.addEventListener("pagehide", flush)');
    expect(editor).not.toContain("saveDraft(nextTitle, nextBody)");
  });

  it("syncs title mutations without rebuilding the persistent navigator on every keystroke", () => {
    const editor = source("src/components/notes/note-editor.tsx");
    expect(editor).toContain("navigatorTitlePublisher.queue(nextTitle)");
    expect(editor).toContain("navigatorTitlePublisher.flush()");
    expect(editor).toContain("navigatorTitlePublisher.publishNow(next)");
    expect(editor).toContain("navigatorTitlePublisher.publishNow(prev)");
    expect(editor).toContain("navigatorTitlePublisher.publishNow(draft.title)");
    expect(editor).toContain("navigatorTitlePublisher.publishNow(note.title)");
    expect(editor).toContain("navigatorTitlePublisher.publishNow(resolved.title)");
    expect(editor).not.toContain("publishNotesNavigatorTitle(note.id, nextTitle)");
  });

  it("acknowledges the authoritative autosave before derived housekeeping", () => {
    const actions = source("src/features/notes/actions.ts");
    expect(actions).toContain('import { after } from "next/server"');
    expect(actions).toContain("const previousPromise = supabase");
    expect(actions).toContain("after(async () => {");
    expect(actions).toContain("const [linkSync, entityLinkSync] = await Promise.all");
    expect(actions.indexOf("const previousPromise = supabase")).toBeLessThan(actions.indexOf('.from("notes")\n    .update'));
  });
});
