import { RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

export type FocusDepthMode = "full" | "paragraph" | "deep";

function isBlankLine(text: string): boolean {
  return text.trim().length === 0;
}

function isHeadingLine(text: string): boolean {
  return /^\s*#{1,6}\s/.test(text);
}

/**
 * Computes the active paragraph block around the main selection so paragraph/deep
 * focus modes can dim surrounding prose without scanning outside visible ranges.
 */
function activeParagraphDecorations(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  const main = view.state.selection.main;
  const startLineNum = doc.lineAt(main.from).number;
  const endLineNum = doc.lineAt(main.to).number;

  let blockStart = startLineNum;
  let blockEnd = endLineNum;

  const firstText = doc.line(startLineNum).text;
  if (!isBlankLine(firstText) && !isHeadingLine(firstText)) {
    while (blockStart > 1) {
      const prevText = doc.line(blockStart - 1).text;
      if (isBlankLine(prevText) || isHeadingLine(prevText)) break;
      blockStart -= 1;
    }
  }

  const lastText = doc.line(endLineNum).text;
  if (!isBlankLine(lastText) && !isHeadingLine(lastText)) {
    while (blockEnd < doc.lines) {
      const nextText = doc.line(blockEnd + 1).text;
      if (isBlankLine(nextText) || isHeadingLine(nextText)) break;
      blockEnd += 1;
    }
  }

  const builder = new RangeSetBuilder<Decoration>();
  const decorated = new Set<number>();

  for (const range of view.visibleRanges) {
    const visStart = Math.max(blockStart, doc.lineAt(range.from).number);
    const visEnd = Math.min(blockEnd, doc.lineAt(range.to).number);
    for (let num = visStart; num <= visEnd; num += 1) {
      if (decorated.has(num)) continue;
      decorated.add(num);
      const line = doc.line(num);
      builder.add(line.from, line.from, Decoration.line({ class: "cm-note-focus-active" }));
    }
  }

  return builder.finish();
}

export const markdownFocusDepthExtension: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = activeParagraphDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = activeParagraphDecorations(update.view);
      }
    }
  },
  { decorations: (value) => value.decorations },
);
