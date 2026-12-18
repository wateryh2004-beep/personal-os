import { showTooltip, type EditorView, type Tooltip } from "@codemirror/view";
import type { Extension, StateCommand } from "@codemirror/state";
import { createMarkdownLink, toggleBold, toggleBlockquote, toggleInlineCode, toggleItalic } from "./markdown-commands";
import { clearNoteInlineColor, setNoteCallout, setNoteInlineColor } from "./note-color-commands";
import { noteColorTones } from "./note-color-palette";

/** Uses the CodeMirror selection directly; no duplicate React document state. */
export function markdownSelectionToolbar(openAi?: () => void): Extension {
  return showTooltip.compute(["selection"], (state): Tooltip | null => {
    const range = state.selection.main;
    if (range.empty || !state.sliceDoc(range.from, range.to).trim()) return null;
    return {
      pos: range.from,
      end: range.to,
      above: true,
      arrow: false,
      create(view: EditorView) {
        const toolbar = document.createElement("div");
        toolbar.className = "cm-note-selection-toolbar";
        toolbar.setAttribute("role", "toolbar");
        toolbar.setAttribute("aria-label", "选区快捷格式");
        const divider = () => {
          const sep = document.createElement("span");
          sep.className = "cm-note-selection-divider";
          sep.setAttribute("aria-hidden", "true");
          toolbar.append(sep);
        };
        const action = (name: string, label: string, onClick: () => void, extraClass?: string) => {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = label;
          button.setAttribute("aria-label", name);
          button.title = name;
          if (extraClass) button.className = extraClass;
          button.addEventListener("mousedown", event => event.preventDefault());
          button.addEventListener("click", onClick);
          toolbar.append(button);
        };
        const format = (name: string, label: string, command: StateCommand, extraClass?: string) =>
          action(name, label, () => { command(view); view.focus(); }, extraClass);
        format("粗体", "B", toggleBold, "cm-sel-bold");
        format("斜体", "I", toggleItalic, "cm-sel-italic");
        format("行内代码", "</>", toggleInlineCode, "cm-sel-code");
        format("链接", "链接", createMarkdownLink);
        format("引用", "引用", toggleBlockquote);
        divider();
        const colorSelect = (role: "text" | "highlight" | "callout", title: string) => {
          const picker = document.createElement("select");
          picker.setAttribute("aria-label", title);
          picker.title = title;
          picker.className = "cm-note-color-picker";
          const placeholder = document.createElement("option");
          placeholder.value = "";
          placeholder.textContent = title;
          picker.append(placeholder);
          for (const tone of noteColorTones) {
            const option = document.createElement("option");
            option.value = tone.id;
            option.textContent = tone.label;
            picker.append(option);
          }
          if (role !== "callout") {
            const clearOpt = document.createElement("option");
            clearOpt.value = "__clear__";
            clearOpt.textContent = "清除颜色";
            picker.append(clearOpt);
          }
          // Native select supports keyboard and mobile touch. CodeMirror's
          // last selection remains authoritative while this control has focus.
          picker.addEventListener("change", () => {
            if (picker.value === "__clear__") {
              clearNoteInlineColor(view);
              view.focus();
            } else {
              const tone = noteColorTones.find(item => item.id === picker.value)?.id;
              if (tone) {
                const command = role === "callout" ? setNoteCallout(tone) : setNoteInlineColor(role, tone);
                command(view);
                view.focus();
              }
            }
            picker.value = "";
          });
          toolbar.append(picker);
        };
        colorSelect("text", "字色");
        colorSelect("highlight", "高亮");
        colorSelect("callout", "色块");
        if (openAi) {
          divider();
          action("AI 润色", "✦ AI", openAi, "cm-sel-ai");
        }
        return { dom: toolbar };
      },
    };
  });
}
