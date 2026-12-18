"use client";

import { useRef } from "react";
import type { StateCommand } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import {
  Bold,
  Code2,
  Eye,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Palette,
  Quote,
  Redo2,
  Table2,
  Type,
  Undo2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  createMarkdownLink,
  toggleBlockquote,
  toggleBold,
  toggleBulletList,
  toggleCodeBlock,
  toggleHeading,
  toggleInlineCode,
  toggleItalic,
  toggleOrderedList,
  toggleTaskList,
} from "./markdown-commands";
import { clearNoteInlineColor, setNoteCallout, setNoteInlineColor } from "./note-color-commands";
import { noteColorTones } from "./note-color-palette";

/**
 * Compact format & insert menu replacing the legacy permanent 15-button bar.
 * Keeps every formatting, source-toggle, color, image and table action reachable
 * for mobile and keyboard users without cluttering the writing paper.
 */
export function MarkdownToolbar({
  view,
  stateVersion,
  sourceMode = false,
  onToggleSourceMode,
  onPickImage,
  onInsertTable,
  outlineControl,
  portalContainer,
}: {
  view: EditorView | null;
  stateVersion: number;
  sourceMode?: boolean;
  onToggleSourceMode?: () => void;
  onPickImage: (file: File) => void;
  onInsertTable: () => void;
  onOpenAi?: () => void;
  outlineControl?: React.ReactNode;
  portalContainer?: HTMLElement | null;
}) {
  void stateVersion;
  const fileRef = useRef<HTMLInputElement>(null);
  const run = (command: StateCommand) => {
    if (!view) return;
    command(view);
    view.focus();
  };
  const resolvedPortal = portalContainer ?? view?.dom.closest<HTMLElement>(".notes-editor-surface") ?? undefined;

  return (
    <div className="notes-editor-micro-tools flex items-center gap-0.5" role="toolbar" aria-label="Markdown 格式工具">
      {outlineControl}
      {onToggleSourceMode ? (
        <button
          type="button"
          disabled={!view}
          aria-label={sourceMode ? "切换可视化编辑" : "切换 Markdown 源码"}
          aria-pressed={sourceMode}
          title={sourceMode ? "切换可视化编辑" : "切换 Markdown 源码"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggleSourceMode}
          className={`notes-chrome-icon-btn pressable inline-flex size-8 items-center justify-center rounded-[8px] text-[13px] font-medium disabled:opacity-35 max-md:size-11 ${sourceMode ? "is-active" : ""}`}
        >
          {sourceMode ? <Eye aria-hidden="true" className="size-4" /> : <FileCode2 aria-hidden="true" className="size-4" />}
        </button>
      ) : null}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={!view}
            aria-label="更多格式工具"
            title="格式与插入工具"
            onMouseDown={(event) => event.preventDefault()}
            className="notes-chrome-icon-btn pressable inline-flex size-8 items-center justify-center rounded-[8px] text-[13px] font-medium disabled:opacity-35 max-md:size-11"
          >
            <Type aria-hidden="true" className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          portalContainer={resolvedPortal}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            view?.focus();
          }}
          className="w-52"
        >
          <DropdownMenuLabel className="text-[12px] font-medium text-[var(--text-tertiary)]">排版与块级元素</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => run(toggleHeading(1))}><Heading1 aria-hidden="true" className="size-4" />一级标题</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleHeading(2))}><Heading2 aria-hidden="true" className="size-4" />二级标题</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleHeading(3))}><Heading3 aria-hidden="true" className="size-4" />三级标题</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleBulletList)}><List aria-hidden="true" className="size-4" />无序列表</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleOrderedList)}><ListOrdered aria-hidden="true" className="size-4" />有序列表</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleTaskList)}><ListTodo aria-hidden="true" className="size-4" />任务列表</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleBlockquote)}><Quote aria-hidden="true" className="size-4" />引用段落</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleCodeBlock)}><Code2 aria-hidden="true" className="size-4" />代码块</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-[12px] font-medium text-[var(--text-tertiary)]">行内与插入</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => run(toggleBold)}><Bold aria-hidden="true" className="size-4" />粗体（⌘B）</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleItalic)}><Italic aria-hidden="true" className="size-4" />斜体（⌘I）</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(toggleInlineCode)}><Code2 aria-hidden="true" className="size-4" />行内代码</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(createMarkdownLink)}><Link2 aria-hidden="true" className="size-4" />链接（⌘K）</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => fileRef.current?.click()}><ImagePlus aria-hidden="true" className="size-4" />插入图片</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { onInsertTable(); view?.focus(); }}><Table2 aria-hidden="true" className="size-4" />插入表格</DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger><Palette aria-hidden="true" className="size-4" />文字颜色与色块</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuLabel className="text-[12px] font-medium text-[var(--text-tertiary)]">整段色块</DropdownMenuLabel>
              {noteColorTones.map((tone) => (
                <DropdownMenuItem key={`block-${tone.id}`} onSelect={() => run(setNoteCallout(tone.id))}>{tone.label}色块</DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[12px] font-medium text-[var(--text-tertiary)]">文字与高亮</DropdownMenuLabel>
              {noteColorTones.map((tone) => (
                <DropdownMenuItem key={`ink-${tone.id}`} onSelect={() => run(setNoteInlineColor("text", tone.id))}>{tone.label}字色</DropdownMenuItem>
              ))}
              {noteColorTones.map((tone) => (
                <DropdownMenuItem key={`mark-${tone.id}`} onSelect={() => run(setNoteInlineColor("highlight", tone.id))}>{tone.label}高亮</DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => run(clearNoteInlineColor)}>清除行内颜色</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => run(undo)}><Undo2 aria-hidden="true" className="size-4" />撤销（⌘Z）</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(redo)}><Redo2 aria-hidden="true" className="size-4" />重做（⇧⌘Z）</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onToggleSourceMode?.()}>
            <FileCode2 aria-hidden="true" className="size-4" />
            {sourceMode ? "切回可视化写作" : "查看 Markdown 源码"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={fileRef}
        aria-label="插入图片"
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onPickImage(file);
          event.target.value = "";
        }}
      />
    </div>
  );
}
