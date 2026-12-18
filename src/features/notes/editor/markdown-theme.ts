import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  scrollPastEnd,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { parseMarkdownListLine } from "./markdown-list";

type LineMeta = {
  classes: Set<string>;
  syntaxHint?: string;
  listDepth?: number;
  listMarkerWidth?: string;
};

function listMetrics(lineText: string): { depth: number; markerWidth: string } | null {
  const parsed = parseMarkdownListLine(lineText);
  if (!parsed) return null;
  const depth = Math.min(6, Math.floor((parsed.indentWidth + 1) / 3));
  let markerWidth = "1.55em";
  if (parsed.kind === "ordered") {
    const digits = String(parsed.number ?? 1).length;
    markerWidth = digits >= 3 ? "2.9em" : digits === 2 ? "2.35em" : "1.85em";
  } else if (parsed.kind === "task") {
    markerWidth = "1.65em";
  }
  return { depth, markerWidth };
}

function blockDecorations(view: EditorView) {
  const builder = new RangeSetBuilder<Decoration>();
  const lines = new Map<number, LineMeta>();
  const ensure = (from: number): LineMeta => {
    let meta = lines.get(from);
    if (!meta) {
      meta = { classes: new Set<string>() };
      lines.set(from, meta);
    }
    return meta;
  };

  for (const range of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from: range.from,
      to: range.to,
      enter(node) {
        let className: string | null = null;
        let headingLevel = 0;
        if (node.name === "Blockquote") className = "cm-note-quote";
        else if (node.name === "FencedCode" || node.name === "CodeBlock")
          className = "cm-note-code-block";
        else if (node.name === "ListItem") className = "cm-note-list-line";
        else if (/^ATXHeading([1-4])$/.test(node.name)) {
          headingLevel = Number(node.name.slice(-1));
          className = `cm-note-${node.name.toLocaleLowerCase()}`;
        } else if (node.name === "HorizontalRule")
          className = "cm-note-horizontal-rule";
        if (!className) return;

        // Code fences and blockquotes can span thousands of lines. Decorate
        // only the visible intersection, not every line in the full block.
        const clippedFrom = Math.max(node.from, range.from);
        const clippedTo = Math.min(node.to, range.to);
        if (clippedTo < clippedFrom) return;
        const first = view.state.doc.lineAt(clippedFrom).number;
        const last = view.state.doc.lineAt(clippedTo).number;
        const itemFirstLine = node.name === "ListItem" ? view.state.doc.lineAt(node.from) : null;
        const itemMetrics = itemFirstLine ? listMetrics(itemFirstLine.text) : null;

        for (let number = first; number <= last; number += 1) {
          const line = view.state.doc.line(number);
          const meta = ensure(line.from);
          meta.classes.add(className);
          if (headingLevel > 0) {
            meta.syntaxHint = "#".repeat(headingLevel);
          } else if (className === "cm-note-quote" && !meta.syntaxHint) {
            meta.syntaxHint = ">";
          } else if (className === "cm-note-list-line") {
            const own = listMetrics(line.text);
            if (own) {
              meta.classes.add("cm-note-list-item-start");
              meta.classes.delete("cm-note-list-continuation");
              meta.listDepth = own.depth;
              meta.listMarkerWidth = own.markerWidth;
            } else if (!meta.classes.has("cm-note-list-item-start")) {
              meta.classes.add("cm-note-list-continuation");
              if (itemMetrics) {
                meta.listDepth = itemMetrics.depth;
                meta.listMarkerWidth = itemMetrics.markerWidth;
              }
            }
          }
        }
      },
    });
  }

  for (const [position, meta] of [...lines.entries()].sort(
    (left, right) => left[0] - right[0],
  )) {
    const attributes: Record<string, string> = {};
    if (meta.syntaxHint) attributes["data-syntax-hint"] = meta.syntaxHint;
    if (meta.listMarkerWidth !== undefined) {
      attributes.style = `--cm-list-depth:${meta.listDepth ?? 0};--cm-list-marker-w:${meta.listMarkerWidth}`;
    }
    builder.add(
      position,
      position,
      Decoration.line({
        class: [...meta.classes].join(" "),
        ...(Object.keys(attributes).length ? { attributes } : {}),
      }),
    );
  }
  return builder.finish();
}

const markdownBlockPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = blockDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged)
        this.decorations = blockDecorations(update.view);
    }
  },
  { decorations: (value) => value.decorations },
);

/**
 * Markdown stays canonical in the document, but its structural punctuation is
 * visually hidden so Notes reads like a document rather than source code.
 */
function markupDecorations(view: EditorView) {
  const builder = new RangeSetBuilder<Decoration>();
  for (const range of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from: range.from,
      to: range.to,
      enter(node) {
        if (node.name === "HeaderMark" || node.name === "EmphasisMark")
          builder.add(node.from, node.to, Decoration.mark({ class: "cm-note-markdown-hidden" }));
        else if (node.name === "HorizontalRule")
          builder.add(node.from, node.to, Decoration.mark({ class: "cm-note-markdown-hidden" }));
        else if (node.name === "QuoteMark") {
          const line = view.state.doc.lineAt(node.from);
          const prefixEnd = node.to < line.to && /\s/.test(view.state.sliceDoc(node.to, node.to + 1))
            ? node.to + 1
            : node.to;
          builder.add(node.from, prefixEnd, Decoration.replace({}));
        }
        else if (node.name === "TaskMarker") {
          const checked = view.state.sliceDoc(node.from, node.to).toLowerCase().includes("x");
          builder.add(node.from, node.to, Decoration.replace({ widget: new MarkdownMarkerWidget(checked ? "☑" : "☐", "cm-note-task-marker") }));
          const line = view.state.doc.lineAt(node.from);
          if (node.to < line.to && /\s/.test(view.state.sliceDoc(node.to, node.to + 1)))
            builder.add(node.to, node.to + 1, Decoration.replace({}));
        } else if (node.name === "ListMark") {
          const isTask = node.node.parent?.getChild("Task") !== null;
          const isOrdered = node.node.parent?.parent?.name === "OrderedList";
          const marker = view.state.sliceDoc(node.from, node.to).trim();
          const line = view.state.doc.lineAt(node.from);
          const parsed = parseMarkdownListLine(line.text);
          // Hide raw leading spaces on nested list lines so CSS hanging indent
          // owns horizontal alignment without double-indenting wrapped text.
          if (node.from > line.from && /^\s+$/.test(view.state.sliceDoc(line.from, node.from))) {
            builder.add(line.from, node.from, Decoration.replace({}));
          }
          // Replace the complete source prefix ("- ", "1. "), rather than
          // only its punctuation. Keeping the source whitespace beside the
          // widget makes an active, empty list item look like raw Markdown.
          // A task checkbox is rendered separately below, so its prefix ends
          // immediately before the checkbox markup.
          const prefixEnd = isTask
            ? Math.min(line.to, node.to + 1)
            : parsed
              ? line.from + parsed.contentStart
              : node.to;
          builder.add(node.from, prefixEnd, Decoration.replace(
            isTask
              ? {}
              : { widget: new MarkdownMarkerWidget(isOrdered ? marker : "•", "cm-note-list-marker") },
          ));
        }
      },
    });
  }
  return builder.finish();
}

class MarkdownMarkerWidget extends WidgetType {
  constructor(
    private readonly label: string,
    private readonly className: string,
  ) {
    super();
  }

  eq(other: MarkdownMarkerWidget) {
    return this.label === other.label && this.className === other.className;
  }

  toDOM() {
    const marker = document.createElement("span");
    marker.className = this.className;
    marker.textContent = this.label;
    marker.setAttribute("aria-hidden", "true");
    return marker;
  }
}

const markdownMarkupPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = markupDecorations(view); }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) this.decorations = markupDecorations(update.view);
    }
  },
  { decorations: (value) => value.decorations },
);

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: "1.45em", fontFamily: "var(--font-notes-sans, var(--font-sans))", fontWeight: "650", letterSpacing: "-0.024em", color: "var(--note-paper-ink, var(--text-primary))" },
  { tag: tags.heading2, fontSize: "1.21em", fontFamily: "var(--font-notes-sans, var(--font-sans))", fontWeight: "620", letterSpacing: "-0.02em", color: "var(--note-paper-ink, var(--text-primary))" },
  { tag: tags.heading3, fontSize: "1.08em", fontFamily: "var(--font-notes-sans, var(--font-sans))", fontWeight: "600", letterSpacing: "-0.014em", color: "var(--note-paper-ink, var(--text-primary))" },
  { tag: tags.heading4, fontFamily: "var(--font-notes-sans, var(--font-sans))", fontWeight: "600", color: "var(--note-paper-ink, var(--text-primary))" },
  { tag: tags.strong, fontWeight: "650", color: "var(--note-paper-ink, var(--text-primary))" },
  { tag: tags.emphasis, fontStyle: "italic", color: "var(--note-paper-ink, var(--text-primary))" },
  { tag: tags.strikethrough, textDecoration: "line-through", color: "var(--note-paper-tertiary, var(--text-tertiary))" },
  { tag: [tags.monospace, tags.processingInstruction], fontFamily: "var(--font-mono)", color: "var(--note-paper-ink, var(--text-primary))" },
  { tag: [tags.link, tags.url], color: "var(--note-paper-accent, var(--accent))", textDecoration: "underline", textDecorationColor: "color-mix(in srgb, var(--note-paper-accent, var(--accent)) 45%, transparent)", textUnderlineOffset: "3px" },
  { tag: [tags.meta, tags.punctuation, tags.contentSeparator], color: "var(--note-paper-tertiary, var(--text-tertiary))" },
  { tag: tags.quote, color: "var(--note-paper-secondary, var(--text-secondary))" },
]);

export const markdownHeadingLineStyles = {
  h1: { lineHeight: "1.36" },
  h2: { lineHeight: "1.42" },
  h3: { lineHeight: "1.52" },
  h4: { lineHeight: "1.65" },
} as const;

const editorTheme = EditorView.theme({
  "&": {
    minHeight: "100%",
    height: "100%",
    backgroundColor: "var(--note-paper-bg, var(--surface-canvas))",
    color: "var(--note-paper-ink, var(--text-primary))",
    fontFamily: "var(--font-notes-sans, var(--font-sans))",
    fontSize: "16.5px",
    fontFeatureSettings: '"kern" 1, "liga" 1',
    fontKerning: "normal",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    minHeight: "0",
    height: "100%",
    overflow: "auto",
    overscrollBehavior: "contain",
    scrollPaddingBlock: "28%",
    scrollbarGutter: "stable",
    paddingInline: "var(--note-page-gutter, 32px)",
    fontFamily: "var(--font-notes-sans, var(--font-sans))",
    lineHeight: "1.94",
    letterSpacing: "0.014em",
  },
  ".cm-content": {
    boxSizing: "border-box",
    width: "100%",
    maxWidth: "var(--note-column-width, 624px)",
    minHeight: "100%",
    margin: "0 auto",
    padding: "0 0 128px",
    caretColor: "var(--note-paper-accent, var(--accent))",
  },
  ".cm-line": {
    position: "relative",
    minHeight: "1.94em",
    padding: "0",
  },
  ".cm-activeLine": { backgroundColor: "transparent" },
  "&.cm-focused .cm-activeLine": { backgroundColor: "transparent" },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--note-paper-accent, var(--accent))",
    borderLeftWidth: "1.75px",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--note-paper-accent-soft, var(--accent-soft)) !important",
  },
  ".cm-gutters": { display: "none" },
  ".cm-placeholder": { color: "var(--note-paper-tertiary, var(--text-tertiary))", fontStyle: "normal" },
  ".cm-note-list-line": {
    paddingTop: "2px",
    paddingBottom: "2px",
  },
  ".cm-note-list-line.cm-note-list-item-start": {
    paddingLeft: "calc(var(--cm-list-depth, 0) * 1.6em + var(--cm-list-marker-w, 1.85em))",
    textIndent: "calc(-1 * var(--cm-list-marker-w, 1.85em))",
  },
  ".cm-note-list-line.cm-note-list-continuation": {
    paddingLeft: "calc(var(--cm-list-depth, 0) * 1.6em + var(--cm-list-marker-w, 1.85em))",
    textIndent: "0",
  },
  ".cm-note-list-marker, .cm-note-task-marker": {
    display: "inline-block",
    width: "var(--cm-list-marker-w, 1.85em)",
    textIndent: "0",
    paddingRight: "0.35em",
    boxSizing: "border-box",
    verticalAlign: "top",
    color: "var(--note-paper-tertiary, var(--text-tertiary))",
    fontVariantNumeric: "tabular-nums",
    textAlign: "left",
    userSelect: "none",
  },
  ".cm-note-task-marker": { color: "var(--note-paper-accent, var(--accent))" },
  ".cm-note-quote": {
    borderLeft: "2px solid color-mix(in srgb, var(--note-paper-accent, var(--accent)) 45%, transparent)",
    backgroundColor: "transparent",
    color: "var(--note-paper-secondary, var(--text-secondary))",
    paddingLeft: "16px",
  },
  ".cm-note-code-block": {
    backgroundColor: "var(--note-paper-code-bg, color-mix(in srgb, var(--surface-control) 72%, var(--surface-canvas)))",
    color: "var(--note-paper-ink, var(--text-primary))",
    fontFamily: "var(--font-mono)",
    fontSize: "0.88em",
    lineHeight: "1.7",
    letterSpacing: "0",
    paddingLeft: "14px",
    paddingRight: "14px",
  },
  ".cm-note-atxheading1": markdownHeadingLineStyles.h1,
  ".cm-note-atxheading2": markdownHeadingLineStyles.h2,
  ".cm-note-atxheading3": markdownHeadingLineStyles.h3,
  ".cm-note-atxheading4": markdownHeadingLineStyles.h4,
  ".cm-note-markdown-hidden": {
    color: "transparent !important",
    fontSize: "0 !important",
    letterSpacing: "0 !important",
    textDecoration: "none !important",
  },
  ".cm-note-horizontal-rule": {
    position: "relative",
    minHeight: "1.94em",
  },
  ".cm-note-horizontal-rule::after": {
    position: "absolute",
    top: "50%",
    right: "0",
    left: "0",
    height: "1px",
    backgroundColor: "var(--note-paper-sep, var(--separator))",
    content: '""',
  },
  ".cm-note-image-upload": {
    display: "inline-flex",
    alignItems: "center",
    marginLeft: "6px",
    borderRadius: "6px",
    backgroundColor: "var(--note-paper-accent-soft, var(--accent-soft))",
    padding: "1px 8px",
    color: "var(--note-paper-accent, var(--accent))",
    fontSize: "12px",
    lineHeight: "1.6",
  },
  ".cm-note-image-upload-range": {
    borderRadius: "3px",
    backgroundColor: "var(--note-paper-accent-soft, var(--accent-soft))",
  },
  ".cm-note-image-preview": {
    position: "relative",
    display: "block",
    width: "fit-content",
    maxWidth: "100%",
    margin: "16px 0",
    textIndent: "0",
    cursor: "pointer",
  },
  ".cm-note-image-preview img": {
    display: "block",
    maxWidth: "100%",
    maxHeight: "540px",
    borderRadius: "10px",
    objectFit: "contain",
    backgroundColor: "transparent",
  },
  ".cm-note-image-preview-error": {
    minHeight: "72px",
    minWidth: "240px",
    alignItems: "center",
    justifyContent: "center",
    border: "1px solid var(--note-paper-sep, var(--border-subtle))",
    borderRadius: "10px",
    backgroundColor: "var(--note-paper-code-bg, var(--surface-sidebar))",
  },
  ".cm-note-image-preview-error img": { display: "none" },
  ".cm-note-image-preview-error::after": {
    content: "attr(data-error)",
    padding: "12px",
    color: "var(--note-paper-secondary, var(--text-secondary))",
    fontSize: "13px",
  },
  ".cm-note-internal-link": { cursor: "pointer" },
  ".cm-note-internal-link-label": {
    borderRadius: "4px",
    backgroundColor: "var(--note-paper-accent-soft, var(--accent-soft))",
    color: "var(--note-paper-accent, var(--accent))",
    fontWeight: "560",
    textDecoration: "none",
  },
  ".cm-note-internal-link-url": {
    color: "transparent",
    fontSize: "0",
    textDecoration: "none",
  },
  ".cm-focused .cm-note-internal-link-label:hover": {
    backgroundColor: "var(--note-paper-accent-soft, var(--accent-soft))",
    textDecoration: "underline",
    textUnderlineOffset: "2px",
  },
  ".cm-tooltip.cm-note-link-completion": {
    zIndex: "20",
    overflow: "hidden",
    minWidth: "min(336px, calc(100vw - 24px))",
    maxWidth: "min(440px, calc(100vw - 24px))",
    padding: "5px",
    border: "1px solid var(--note-paper-sep, var(--border))",
    borderRadius: "12px",
    backgroundColor: "var(--note-paper-elevated, var(--surface-elevated))",
    boxShadow: "var(--shadow-popover)",
    fontFamily: "var(--font-notes-sans, var(--font-sans))",
  },
  ".cm-note-link-completion > ul": {
    maxHeight: "min(344px, 46vh)",
    margin: "0",
    padding: "0",
    fontFamily: "var(--font-notes-sans, var(--font-sans))",
    fontSize: "14px",
    lineHeight: "1.35",
  },
  ".cm-note-link-completion > ul > li": {
    display: "flex",
    alignItems: "center",
    minHeight: "40px",
    gap: "10px",
    margin: "1px 0",
    padding: "7px 10px",
    borderRadius: "8px",
    color: "var(--note-paper-secondary, var(--text-secondary))",
    cursor: "pointer",
    transition: "background-color var(--motion-fast) var(--ease-standard), color var(--motion-fast) var(--ease-standard)",
  },
  ".cm-note-link-completion > ul > li:hover": {
    backgroundColor: "var(--note-paper-hover, var(--surface-hover))",
    color: "var(--note-paper-ink, var(--text-primary))",
  },
  ".cm-note-link-completion > ul > li[aria-selected]": {
    backgroundColor: "var(--note-paper-accent-soft, var(--accent-soft))",
    color: "var(--note-paper-ink, var(--text-primary))",
  },
  ".cm-note-link-completion .cm-completionLabel": {
    overflow: "hidden",
    flex: "1",
    color: "inherit",
    fontWeight: "560",
    letterSpacing: "-0.01em",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  ".cm-note-link-completion .cm-completionMatchedText": {
    color: "var(--note-paper-accent, var(--accent))",
    fontWeight: "650",
    textDecoration: "none",
  },
  ".cm-note-link-completion .cm-completionDetail": {
    maxWidth: "42%",
    overflow: "hidden",
    marginLeft: "auto",
    color: "var(--note-paper-tertiary, var(--text-tertiary))",
    fontSize: "12px",
    fontStyle: "normal",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  ".cm-tooltip-hover": {
    zIndex: "21",
    maxWidth: "min(340px, calc(100vw - 24px))",
    border: "1px solid var(--note-paper-sep, var(--border-subtle))",
    borderRadius: "10px",
    backgroundColor: "var(--note-paper-elevated, var(--surface-canvas))",
    boxShadow: "var(--shadow-popover)",
  },
  ".cm-note-link-preview": {
    display: "grid",
    gap: "6px",
    width: "300px",
    padding: "11px 12px",
    color: "var(--note-paper-secondary, var(--text-secondary))",
    fontFamily: "var(--font-notes-sans, var(--font-sans))",
    fontSize: "12px",
    lineHeight: "1.55",
    cursor: "pointer",
  },
  ".cm-note-link-preview:hover": {
    backgroundColor: "var(--note-paper-hover, var(--surface-hover))",
  },
  ".cm-note-link-preview strong": { color: "var(--note-paper-ink, var(--text-primary))", fontSize: "13px" },
  ".cm-note-link-preview span": { color: "var(--note-paper-tertiary, var(--text-tertiary))" },
  ".cm-note-link-preview p": {
    display: "-webkit-box",
    overflow: "hidden",
    margin: "2px 0 0",
    color: "var(--note-paper-secondary, var(--text-secondary))",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: "4",
  },
  ".cm-note-link-preview-broken": { color: "var(--danger)" },
  ".cm-panels": {
    backgroundColor: "var(--note-paper-elevated, var(--surface-canvas))",
    color: "var(--note-paper-ink, var(--text-primary))",
  },
  ".cm-search": { borderBottom: "1px solid var(--note-paper-sep, var(--border-subtle))" },
  "@media (max-width: 640px)": {
    "&": { fontSize: "16px" },
    ".cm-scroller": { scrollbarGutter: "auto", scrollPaddingBlock: "24%", paddingInline: "18px" },
    ".cm-content": {
      padding: "0 0 max(calc(env(safe-area-inset-bottom) + 56px + var(--tab-bar-height)), 84px)",
    },
    ".cm-line": { minHeight: "1.88em" },
  },
});

/** Shared geometry never unmounts; visual decorations are a switchable layer. */
export const markdownEditorTheme: Extension = [editorTheme, EditorView.lineWrapping, scrollPastEnd()];
export const markdownVisualDecorations: Extension = [
  syntaxHighlighting(markdownHighlight),
  markdownBlockPlugin,
  markdownMarkupPlugin,
];
