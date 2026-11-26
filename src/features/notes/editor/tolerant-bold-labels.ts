import type { MarkdownConfig } from "@lezer/markdown";
import type { Nodes, PhrasingContent, Root, Text } from "mdast";
import type { Plugin } from "unified";

// A narrow compatibility rule for AI-generated field labels. CommonMark
// rejects whitespace before a closing delimiter, and punctuation followed
// immediately by a letter/digit (e.g. "**日期：**今天"). Keep all other
// emphasis rules, and never change the stored Markdown or source offsets.
const maxLabelScan = 112;
const labelPattern = /^\*\*([\p{L}\p{N}][\p{L}\p{N}\p{M} \t()（）/、·.-]{0,79}[:：])([ \t]{0,16})\*\*(?!\*)/u;

export function tolerantBoldLabelAt(source: string, from: number) {
  if (from < 0 || !source.startsWith("**", from)) return null;
  const previous = source[from - 1];
  if (previous === "*" || previous === "\\") return null;
  const match = labelPattern.exec(source.slice(from, from + maxLabelScan));
  if (!match) return null;
  const to = from + match[0].length;
  // Leave canonical strong emphasis to the normal parser.
  if (!match[2] && !/^[\p{L}\p{N}]/u.test(source.slice(to, to + 2))) return null;
  return { from, to, text: match[1], trailingSpace: match[2] };
}

/** Native syntax nodes let the existing highlighter and marker decorations
 * render labels without adding a second decoration scan on every keystroke. */
export const tolerantBoldLabels: MarkdownConfig = {
  parseInline: [{
    name: "NoteTolerantBoldLabel",
    before: "Emphasis",
    parse(cx, next, pos) {
      if (next !== 42 || cx.char(pos + 1) !== 42 || cx.hasOpenLink) return -1;
      const from = Math.max(cx.offset, pos - 1);
      const label = tolerantBoldLabelAt(cx.slice(from, Math.min(cx.end, pos + maxLabelScan)), pos - from);
      if (!label) return -1;
      const to = from + label.to;
      return cx.addElement(cx.elt("StrongEmphasis", pos, to, [
        cx.elt("EmphasisMark", pos, pos + 2),
        cx.elt("EmphasisMark", to - 2, to),
      ]));
    },
  }],
};

function renderTextLabels(node: Text, source: string): PhrasingContent[] {
  const from = node.position?.start.offset;
  const to = node.position?.end.offset;
  // A text node can contain decoded entities, escapes or removed block
  // prefixes. Do not reinterpret it unless it is an exact source slice.
  if (from === undefined || to === undefined || source.slice(from, to) !== node.value) return [node];
  const result: PhrasingContent[] = [];
  let consumed = 0;
  for (let index = node.value.indexOf("**"); index !== -1; index = node.value.indexOf("**", index + 2)) {
    const label = tolerantBoldLabelAt(node.value, index);
    if (!label) continue;
    if (index > consumed) result.push({ type: "text", value: node.value.slice(consumed, index) });
    result.push({ type: "strong", children: [{ type: "text", value: label.text }] });
    if (label.trailingSpace) result.push({ type: "text", value: label.trailingSpace });
    consumed = label.to;
    index = consumed - 2;
  }
  if (!consumed) return [node];
  if (consumed < node.value.length) result.push({ type: "text", value: node.value.slice(consumed) });
  return result;
}

/** Reading and portable HTML/print share the same narrow rule. Only literal
 * text children of prose blocks are eligible; code, links and existing
 * emphasis stay with the standard parser. */
export const remarkTolerantBoldLabels: Plugin<[], Root> = () => (tree, file) => {
  const source = String(file);
  if (!source.includes("**")) return;
  const walk = (node: Nodes) => {
    if (node.type === "paragraph" || node.type === "heading" || node.type === "tableCell") {
      node.children = node.children.flatMap(child => child.type === "text" ? renderTextLabels(child, source) : [child]);
      return;
    }
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(tree);
};
