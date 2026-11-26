// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { GFM } from "@lezer/markdown";
import { describe, expect, it, vi } from "vitest";
import { EntityMarkdown } from "@/components/links/entity-markdown";
import { tolerantBoldLabels } from "@/features/notes/editor/tolerant-bold-labels";
import { renderPortableNoteHtml } from "@/features/notes/export/html";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", props, children),
}));

const examples = [
  ["情景题数量：", "4 道"],
  ["预计总时长：", "20 分钟"],
  ["每题准备：", "60 秒"],
  ["每题回答：", "120 秒"],
  ["评估方式：", "招聘团队人工评估"],
  ["重新录制：", "每题一次"],
];

function editor(source: string) {
  return EditorState.create({
    doc: source,
    extensions: [markdown({ base: markdownLanguage, extensions: [GFM, tolerantBoldLabels] })],
  });
}

function strongNodes(state: EditorState) {
  const nodes: string[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === "StrongEmphasis") {
        nodes.push(state.sliceDoc(node.from, node.to));
        expect(node.node.getChildren("EmphasisMark")).toHaveLength(2);
      }
    },
  });
  return nodes;
}

function readNote(source: string, noteColors = true) {
  return renderToStaticMarkup(createElement(EntityMarkdown, { body: source, noteColors }));
}

describe("Notes tolerant bold field labels", () => {
  it("renders all six malformed bullet labels in the live parser, reading and portable HTML", () => {
    const source = examples.map(([label, value]) => "- **" + label + " **" + value).join("\n\n");
    const state = editor(source);
    expect(strongNodes(state)).toEqual(examples.map(([label]) => "**" + label + " **"));
    expect(state.doc.toString()).toBe(source);
    for (const html of [readNote(source), renderPortableNoteHtml("Test", source)]) {
      for (const [label, value] of examples) expect(html).toContain("<strong>" + label + "</strong> " + value);
      expect(html).not.toContain("**");
    }
  });

  it("also handles a Chinese colon directly before a value without inserting spaces", () => {
    const source = "- **每题准备：**60 秒\n- **评估方式：**人工评估\n- **正常加粗**";
    const state = editor(source);
    expect(strongNodes(state)).toEqual(["**每题准备：**", "**评估方式：**", "**正常加粗**"]);
    expect(state.doc.toString()).toBe(source);
    for (const html of [readNote(source), renderPortableNoteHtml("Test", source)]) {
      expect(html).toContain("<strong>每题准备：</strong>60 秒");
      expect(html).toContain("<strong>评估方式：</strong>人工评估");
      expect(html).toContain("<strong>正常加粗</strong>");
    }
  });

  it("keeps canonical emphasis, code, escaped and unfinished markers intact", () => {
    const source = [
      "- **正常：** 4",
      "- " + "\u0060**代码： **4\u0060",
      "- \\**转义： **4",
      "- **未完成： ",
      "",
      "~~~md",
      "**代码块： **4",
      "~~~",
    ].join("\n");
    const state = editor(source);
    expect(strongNodes(state)).toEqual(["**正常：**"]);
    expect(state.doc.toString()).toBe(source);
    for (const html of [readNote(source), renderPortableNoteHtml("Test", source)]) {
      expect(html).toContain("<strong>正常：</strong> 4");
      expect(html).toContain("**代码： **4");
      expect(html).toContain("**代码块： **4");
      expect(html).not.toContain("<strong>转义");
      expect(html).not.toContain("<strong>未完成");
    }
    expect(readNote("**字段： **4", false)).not.toContain("<strong>");
  });

  it("reparses incrementally as the label is completed without rewriting input", () => {
    const start = "- **每题准备： ";
    const before = editor(start);
    expect(strongNodes(before)).toEqual([]);
    const after = before.update({ changes: { from: start.length, insert: "**60 秒" } }).state;
    expect(strongNodes(after)).toEqual(["**每题准备： **"]);
    expect(after.doc.toString()).toBe(start + "**60 秒");
  });
});
