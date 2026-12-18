// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  isPaperMood,
  PAPER_MOOD_STORAGE_KEY,
  PAPER_MOODS,
  readStoredPaperMood,
  storePaperMood,
} from "@/features/notes/editor/paper-mood";
import { markdownFocusDepthExtension } from "@/features/notes/editor/markdown-focus-depth";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

afterEach(() => {
  localStorage.clear();
});

describe("Notes Thought Recorder & Modern Document Manager", () => {
  it("persists the three paper moods in localStorage with safe fallback", () => {
    expect(PAPER_MOODS.map((m) => m.id)).toEqual(["warm", "cream", "ink"]);
    expect(readStoredPaperMood()).toBe("warm");
    storePaperMood("ink");
    expect(localStorage.getItem(PAPER_MOOD_STORAGE_KEY)).toBe("ink");
    expect(readStoredPaperMood()).toBe("ink");
    storePaperMood("cream");
    expect(readStoredPaperMood()).toBe("cream");
    localStorage.setItem(PAPER_MOOD_STORAGE_KEY, "invalid-mood");
    expect(readStoredPaperMood()).toBe("warm");
    expect(isPaperMood("warm")).toBe(true);
    expect(isPaperMood("neon")).toBe(false);
  });

  it("highlights only the active paragraph block for depth focus modes", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const doc = "# 标题\n\n第一段第一行\n第一段第二行\n\n第二段正文";
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: { anchor: doc.indexOf("第一段第一行") + 2 },
        extensions: [markdownFocusDepthExtension],
      }),
      parent: host,
    });
    try {
      const activeLines = [...host.querySelectorAll(".cm-note-focus-active")].map((el) => el.textContent);
      expect(activeLines).toEqual(["第一段第一行", "第一段第二行"]);

      view.dispatch({ selection: { anchor: doc.indexOf("第二段正文") + 1 } });
      const nextActive = [...host.querySelectorAll(".cm-note-focus-active")].map((el) => el.textContent);
      expect(nextActive).toEqual(["第二段正文"]);
    } finally {
      view.destroy();
      host.remove();
    }
  });

  it("wires true OS fullscreen with Safari fallback, Cmd+Shift+F, and lossless CodeMirror identity", () => {
    const editor = read("src/components/notes/note-editor.tsx");
    expect(editor).toContain("surface.requestFullscreen");
    expect(editor).toContain("surface.webkitRequestFullscreen");
    expect(editor).toContain("webkitfullscreenchange");
    expect(editor).toContain('event.key.toLowerCase() === "f"');
    expect(editor).toContain("setIsFallbackFullscreen(true)");
    expect(editor).toContain("data-paper-mood={paperMood}");
    expect(editor).toContain("data-typing-quiet=");
  });

  it("removes legacy IDE line/column footer and duplicate row menus", () => {
    const visualEditor = read("src/components/notes/visual-markdown-editor.tsx");
    expect(visualEditor).not.toContain("第 ${line.number} 行");
    expect(visualEditor).toContain("notes-flow-hairline");

    const workspace = read("src/components/notes/notes-workspace.tsx");
    expect(workspace).toContain("hideInlineActions");
    expect(workspace).toContain("notes-pinned-card");
    expect(workspace).toContain("notes-batch-capsule");
  });
});
