"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useWorkbenchActive } from "@/components/workbench/workbench-activity";
import CodeMirror, { ExternalChange, type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { captureEditorPosition, type EditorPosition } from "@/features/notes/editor/continuity";
import { sourceLineAttributes } from "@/features/notes/editor/source-line-attributes";
import { documentCharacterCount } from "@/features/notes/editor/document-statistics";
import { Compartment, EditorState } from "@codemirror/state";
import { indentUnit, syntaxTree } from "@codemirror/language";
import { markdown as markdownExtension, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { EditorView, tooltips, type ViewUpdate } from "@codemirror/view";
import { startCompletion } from "@codemirror/autocomplete";
import { GFM } from "@lezer/markdown";
import { tolerantBoldLabels } from "@/features/notes/editor/tolerant-bold-labels";
import { NoteOutline } from "@/components/notes/note-outline";
import type { NoteSelection } from "@/components/notes/note-ai-assistant";
import {
  activeHeadingIndexAtOffset,
  parseEditorOutline,
  type MarkdownOutlineItem,
} from "@/features/notes/editor/markdown-outline";
import { markdownEditorKeymap } from "@/features/notes/editor/markdown-keymap";
import { markdownEditorTheme, markdownVisualDecorations } from "@/features/notes/editor/markdown-theme";
import { markdownFocusDepthExtension, type FocusDepthMode } from "@/features/notes/editor/markdown-focus-depth";
import { MarkdownToolbar } from "@/features/notes/editor/markdown-toolbar";
import { markdownImagePreview } from "@/features/notes/editor/markdown-image-preview";
import { markdownSelectionToolbar } from "@/features/notes/editor/markdown-selection-toolbar";
import { markdownSectionFolding, toggleMarkdownSection } from "@/features/notes/editor/markdown-section-fold";
import { outlineFoldRanges } from "@/features/notes/editor/markdown-outline-fold-ranges";
import { foldEffect, foldedRanges, unfoldEffect } from "@codemirror/language";
import { shouldRestoreAsyncEditorFocus } from "@/features/notes/editor/async-editor-intent";
import { markdownTablePreview } from "@/features/notes/editor/markdown-table-preview";
import { markdownNoteColorDecorations } from "@/features/notes/editor/note-color-decorations";
import { pastedTsvToMarkdown } from "@/features/notes/editor/markdown-table";
import { createNoteLinkCompletion, extractNoteLinkQueryFromDoc } from "@/features/notes/editor/note-link-completion";
import { noteLinkDecoration } from "@/features/notes/editor/note-link-decoration";
import type { EntityLinkSuggestion } from "@/features/links/types";
import type { NoteLinkSuggestion } from "@/features/notes/links/types";
import {
  addMarkdownUploadPlaceholder,
  findMarkdownUploadRange,
  markdownUploadPlaceholder,
  removeMarkdownUploadPlaceholder,
} from "@/features/notes/editor/markdown-upload-placeholder";
import { extractPastedUrl } from "@/features/links/link-url";

type VisualMarkdownEditorProps = {
  markdown: string;
  /** Changes only for draft recovery, remote reconciliation or an explicit replacement. */
  contentRevision: number;
  noteId: string;
  onChange: (value: string) => void;
  onEditorReady?: (view: EditorView) => void;
  onPositionIntent?: (view: EditorView) => void;
  onPositionChange?: (position: EditorPosition) => void;
  onImageUploadStatus?: (message: string) => void;
  onOpenAi?: () => void;
  onSelectionChange?: (selection: NoteSelection | null) => void;
  focusDepth?: FocusDepthMode;
  typewriterScroll?: boolean;
  onTypingActivity?: () => void;
  controlsPortalTarget?: HTMLElement | null;
  saveStatusLabel?: string;
  saveStatusTone?: "saved" | "dirty" | "saving" | "error";
};

const markdownBasicSetup = {
  lineNumbers: false,
  highlightActiveLineGutter: false,
  foldGutter: false,
  dropCursor: true,
  allowMultipleSelections: true,
  indentOnInput: false,
  bracketMatching: true,
  closeBrackets: true,
  autocompletion: false,
  rectangularSelection: false,
  crosshairCursor: false,
  highlightActiveLine: true,
  highlightSelectionMatches: false,
  searchKeymap: true,
  foldKeymap: false,
  completionKeymap: false,
  lintKeymap: false,
  tabSize: 3,
} as const;

let imageUploadSequence = 0;

const entityLabels: Record<string, string> = { note: "笔记", todo_task: "任务", calendar_event: "日程", document: "文件" };

function nextImageUploadId() {
  imageUploadSequence += 1;
  return `note-image-${Date.now()}-${imageUploadSequence}`;
}

function centerMobileCursor(currentView: EditorView) {
  if (
    !currentView.hasFocus ||
    currentView.composing ||
    !window.matchMedia("(max-width: 767px)").matches
  ) return;
  window.requestAnimationFrame(() => {
    if (!currentView.dom.isConnected || !currentView.hasFocus) return;
    const cursor = currentView.state.selection.main.head;
    const coordinates = currentView.coordsAtPos(cursor);
    if (!coordinates) return;
    const scrollBounds = currentView.scrollDOM.getBoundingClientRect();
    const visualViewport = window.visualViewport;
    const viewportTop = visualViewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (visualViewport?.height ?? window.innerHeight);
    const visibleTop = Math.max(scrollBounds.top, viewportTop);
    const visibleBottom = Math.min(scrollBounds.bottom, viewportBottom);
    const visibleHeight = visibleBottom - visibleTop;
    if (visibleHeight <= 0) return;
    const comfortableTop = visibleTop + visibleHeight * 0.32;
    const comfortableBottom = visibleTop + visibleHeight * 0.62;
    if (coordinates.top >= comfortableTop && coordinates.bottom <= comfortableBottom) return;
    currentView.dispatch({
      effects: EditorView.scrollIntoView(cursor, { y: "center" }),
    });
  });
}

function safeImageAlt(filename: string) {
  return filename
    .replace(/\.[^.]+$/, "")
    .replace(/[\[\]()]/g, "")
    .trim() || "图片";
}

export function VisualMarkdownEditor({
  markdown,
  contentRevision,
  noteId,
  onChange,
  onImageUploadStatus,
  onOpenAi,
  onSelectionChange,
  onEditorReady,
  onPositionChange,
  onPositionIntent,
  focusDepth = "full",
  typewriterScroll = false,
  onTypingActivity,
  controlsPortalTarget,
  saveStatusLabel,
  saveStatusTone = "saved",
}: VisualMarkdownEditorProps) {
  const paneActive = useWorkbenchActive();
  const [initialMarkdown] = useState(markdown);
  const [eventHandlers] = useState(() => new Compartment());
  const [presentationMode] = useState(() => new Compartment());
  const [sourceMode, setSourceMode] = useState(false);
  const appliedContentRevision = useRef(contentRevision);
  const updateRef = useRef<(update: ViewUpdate) => void>(() => {});
  const handleUpdate = useCallback((update: ViewUpdate) => updateRef.current(update), []);
  const editorRef = useRef<ReactCodeMirrorRef>(null);
  const positionMeasureKey = useRef({});
  const changeRef = useRef(onChange);
  const typingActivityRef = useRef(onTypingActivity);
  const typewriterEnabledRef = useRef(typewriterScroll);
  const typewriterFrameRef = useRef<number | null>(null);
  const lastPublishedMarkdownRef = useRef(markdown);
  const userIntentRevisionRef = useRef(0);
  const baselineCharCountRef = useRef<number | null>(null);
  const sessionTypedCharsRef = useRef(0);
  const publishMarkdown = useCallback((value: string) => {
    if (lastPublishedMarkdownRef.current === value) return;
    lastPublishedMarkdownRef.current = value;
    changeRef.current(value);
  }, []);
  const positionIntentRef = useRef(onPositionIntent);
  const selectionRef = useRef(onSelectionChange);
  const slashImagePickerRef = useRef<HTMLInputElement>(null);
  const requestSlashImage = useCallback((currentView: EditorView) => {
    currentView.dom.closest(".life-markdown-editor")
      ?.querySelector<HTMLInputElement>("[data-note-slash-image-picker]")?.click();
  }, []);
  const [view, setView] = useState<EditorView | null>(null);

  useEffect(() => { typingActivityRef.current = onTypingActivity; }, [onTypingActivity]);
  useEffect(() => { typewriterEnabledRef.current = typewriterScroll; }, [typewriterScroll]);
  useEffect(() => () => {
    if (typewriterFrameRef.current !== null) window.cancelAnimationFrame(typewriterFrameRef.current);
  }, []);

  // The editor owns keystrokes. React echoes must not enter UIW's delayed value replay.
  useEffect(() => {
    if (!view || appliedContentRevision.current === contentRevision) return;
    appliedContentRevision.current = contentRevision;
    // An explicit AI/recovery update is not a new user keystroke.
    lastPublishedMarkdownRef.current = markdown;
    if (view.state.doc.toString() !== markdown) view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: markdown },
      annotations: ExternalChange.of(true),
    });
  }, [contentRevision, markdown, view]);
  const handleCodeMirrorChange = useCallback((value: string, update: ViewUpdate) => {
    if (update.view.composing || update.transactions.some(transaction => transaction.annotation(ExternalChange))) return;
    publishMarkdown(value);
  }, [publishMarkdown]);

  const [stateVersion, setStateVersion] = useState(0);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [foldVersion, setFoldVersion] = useState(0);
  const outlineListRef = useRef<HTMLUListElement>(null);
  const outlineHeadingsRef = useRef<MarkdownOutlineItem[]>([]);
  const activeOutlineIndexRef = useRef(-1);
  const outlineMeasureKey = useRef({});
  const flowFooterRef = useRef<HTMLDivElement>(null);
  const [outlineItems, setOutlineItems] = useState<MarkdownOutlineItem[]>([]);
  const outlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshOutline = useCallback((currentView: EditorView) => {
    const items = parseEditorOutline(currentView.state);
    outlineHeadingsRef.current = items;
    setOutlineItems(items);
  }, []);
  const queueOutline = useCallback((currentView: EditorView) => {
    if (outlineTimerRef.current) clearTimeout(outlineTimerRef.current);
    outlineTimerRef.current = setTimeout(() => { outlineTimerRef.current = null; if (currentView.dom.isConnected) refreshOutline(currentView); }, 160);
  }, [refreshOutline]);
  useEffect(() => () => { if (outlineTimerRef.current) clearTimeout(outlineTimerRef.current); }, []);
  useEffect(() => {
    if (!outlineOpen && outlineTimerRef.current) { clearTimeout(outlineTimerRef.current); outlineTimerRef.current = null; }
  }, [outlineOpen]);

  const jumpToOutlineHeading = useCallback((item: MarkdownOutlineItem) => {
    const currentView = editorRef.current?.view;
    if (!currentView) return false;
    const fresh = parseEditorOutline(currentView.state);
    const target = fresh.find(
      (heading) =>
        heading.level === item.level &&
        heading.text === item.text &&
        heading.index === item.index,
    );
    if (!target) { refreshOutline(currentView); return false; }
    currentView.dispatch({
      selection: { anchor: target.from },
      effects: EditorView.scrollIntoView(target.from, { y: "center" }),
    });
    currentView.focus();
    return true;
  }, [refreshOutline]);

  // 底部极细心流光丝 + 字数：直接写 DOM，避免高频敲字触发 React 重渲染。
  const syncFlowFooter = useCallback((currentView: EditorView, countAsSessionInput = false) => {
    const chars = currentView.state.field(documentCharacterCount);
    if (baselineCharCountRef.current === null) {
      baselineCharCountRef.current = chars;
    } else if (countAsSessionInput) {
      const diff = chars - baselineCharCountRef.current;
      if (diff > 0) sessionTypedCharsRef.current = Math.max(sessionTypedCharsRef.current, diff);
      else sessionTypedCharsRef.current += 1;
    }
    const footer = flowFooterRef.current;
    if (!footer) return;
    const countSlot = footer.querySelector<HTMLElement>('[data-status="count"]');
    if (countSlot) countSlot.textContent = `${chars.toLocaleString("zh-CN")} 字`;
    const deltaSlot = footer.querySelector<HTMLElement>('[data-status="delta"]');
    const netDelta = Math.max(0, chars - baselineCharCountRef.current);
    if (deltaSlot) {
      deltaSlot.textContent = netDelta > 0 ? `+${netDelta.toLocaleString("zh-CN")}` : "";
      deltaSlot.hidden = netDelta <= 0;
    }
    const barSlot = footer.querySelector<HTMLElement>('[data-status="flow-bar"]');
    if (barSlot) {
      const progress = sessionTypedCharsRef.current > 0
        ? Math.min(1, Math.max(0.04, sessionTypedCharsRef.current / 500))
        : 0;
      barSlot.style.transform = `scaleX(${progress.toFixed(4)})`;
      barSlot.style.opacity = progress > 0 ? "1" : "0";
    }
  }, []);

  const scheduleTypewriterCenter = useCallback((currentView: EditorView) => {
    if (!typewriterEnabledRef.current || !currentView.hasFocus || currentView.composing) return;
    if (typewriterFrameRef.current !== null) window.cancelAnimationFrame(typewriterFrameRef.current);
    typewriterFrameRef.current = window.requestAnimationFrame(() => {
      typewriterFrameRef.current = null;
      if (!currentView.dom.isConnected || !currentView.hasFocus) return;
      const head = currentView.state.selection.main.head;
      const coords = currentView.coordsAtPos(head);
      if (!coords) return;
      const scroller = currentView.scrollDOM;
      const bounds = scroller.getBoundingClientRect();
      if (bounds.height <= 0) return;
      const desiredY = bounds.top + bounds.height * 0.44;
      const delta = coords.top - desiredY;
      if (Math.abs(delta) < 36) return;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scroller.scrollTo({
        top: Math.max(0, scroller.scrollTop + delta),
        behavior: reduced ? "auto" : "smooth",
      });
    });
  }, []);

  const syncOutlineHighlight = useCallback((currentView: EditorView) => {
    if (!outlineListRef.current) return;
    currentView.requestMeasure({
      key: outlineMeasureKey.current,
      read: (measuredView) => {
        const doc = measuredView.state.doc;
        const top = Math.max(0, measuredView.scrollDOM.getBoundingClientRect().top - measuredView.documentTop);
        const topOffset = doc.lineAt(measuredView.lineBlockAtHeight(top).from).from;
        return activeHeadingIndexAtOffset(outlineHeadingsRef.current, topOffset);
      },
      write: (activeIndex) => {
        if (activeIndex === activeOutlineIndexRef.current) return;
        activeOutlineIndexRef.current = activeIndex;
        for (const button of outlineListRef.current?.querySelectorAll<HTMLButtonElement>("[data-outline-index]") ?? []) {
          const isActive = Number(button.dataset.outlineIndex) === activeIndex;
          button.classList.toggle("is-active", isActive);
          if (isActive) button.setAttribute("aria-current", "location"); else button.removeAttribute("aria-current");
          if (isActive) button.scrollIntoView({ block: "nearest" });
        }
      },
    });
  }, []);

  const refreshOutlineHighlight = useCallback(() => {
    activeOutlineIndexRef.current = -1;
    if (editorRef.current?.view) syncOutlineHighlight(editorRef.current.view);
  }, [syncOutlineHighlight]);

  useEffect(() => {
    if (!outlineOpen) return;
    const currentView = editorRef.current?.view;
    if (!currentView) return;
    refreshOutline(currentView);
    activeOutlineIndexRef.current = -1;
    syncOutlineHighlight(currentView);
  }, [outlineOpen, refreshOutline, syncOutlineHighlight]);

  useEffect(() => {
    if (!view) return;
    syncFlowFooter(view, false);
  }, [syncFlowFooter, view]);

  useEffect(() => { changeRef.current = onChange; }, [onChange]);
  useEffect(() => { positionIntentRef.current = onPositionIntent; }, [onPositionIntent]);
  useEffect(() => { selectionRef.current = onSelectionChange; }, [onSelectionChange]);
  useEffect(() => {
    if (!view || !paneActive) return;
    const visualViewport = window.visualViewport;
    const handleViewportResize = () => {
      view.requestMeasure();
      centerMobileCursor(view);
    };
    visualViewport?.addEventListener("resize", handleViewportResize);
    return () => visualViewport?.removeEventListener("resize", handleViewportResize);
  }, [view, paneActive]);

  const reportSelection = (currentView: EditorView) => {
    if (currentView.composing) return;
    const range = currentView.state.selection.main;
    if (range.empty) {
      selectionRef.current?.(null);
      return;
    }
    const selectedText = currentView.state.sliceDoc(range.from, range.to);
    if (!selectedText.trim()) {
      selectionRef.current?.(null);
      return;
    }
    const contextWindow = 400;
    const doc = currentView.state.doc;
    const contextBefore = doc.sliceString(Math.max(0, range.from - contextWindow), range.from);
    const contextAfter = doc.sliceString(range.to, Math.min(doc.length, range.to + contextWindow));
    const coordinates = currentView.coordsAtPos(range.from);
    selectionRef.current?.({
      text: selectedText,
      contextBefore,
      contextAfter,
      rect: { left: coordinates?.left ?? 0, top: coordinates?.top ?? 0 },
      replace: (text) => {
        if (currentView.state.sliceDoc(range.from, range.to) !== selectedText) return false;
        currentView.dispatch({
          changes: { from: range.from, to: range.to, insert: text },
          selection: { anchor: range.from + text.length },
          scrollIntoView: true,
          userEvent: "input",
        });
        currentView.focus();
        return true;
      },
      insertBelow: (text) => {
        if (currentView.state.sliceDoc(range.from, range.to) !== selectedText) return false;
        const insert = `\n\n${text}`;
        currentView.dispatch({
          changes: { from: range.to, insert },
          selection: { anchor: range.to + insert.length },
          scrollIntoView: true,
          userEvent: "input",
        });
        currentView.focus();
        return true;
      },
    });
  };

  const uploadImageThroughApp = useCallback(async (file: File, filename: string) => {
    const form = new FormData();
    form.set("image", file, filename);
    const response = await fetch(`/api/notes/${noteId}/images`, {
      method: "POST",
      body: form,
    });
    const payload = (await response.json()) as { src?: string; error?: string };
    if (!response.ok || !payload.src)
      throw new Error(payload.error || "图片上传失败，请重试。");
    return payload.src;
  }, [noteId]);

  const uploadImage = useCallback(async (file: File) => {
    onImageUploadStatus?.("正在上传图片…");
    try {
      const filename =
        file.name ||
        `screenshot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
      let src: string;
      if (file.size <= 4 * 1024 * 1024) {
        src = await uploadImageThroughApp(file, filename);
      } else {
        const created = await fetch("/api/files/upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filename,
            contentType: file.type,
            size: file.size,
            noteId,
          }),
        });
        const payload = (await created.json()) as {
          documentId?: string;
          uploadUrl?: string;
          error?: string;
        };
        if (!created.ok || !payload.documentId || !payload.uploadUrl)
          throw new Error(payload.error || "图片上传准备失败。");
        const sent = await fetch(payload.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type },
          body: file,
        });
        if (!sent.ok) throw new Error("图片未能传入云端存储。");
        const completed = await fetch("/api/files/upload-url", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ documentId: payload.documentId, noteId }),
        });
        const result = (await completed.json()) as { error?: string };
        if (!completed.ok)
          throw new Error(result.error || "图片上传后未能确认。");
        src = `/api/files/${payload.documentId}/download?inline=1`;
      }
      onImageUploadStatus?.("图片上传完成，正在插入…");
      return { filename, src };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "图片上传失败，请重试。";
      onImageUploadStatus?.(message);
      return null;
    }
  }, [noteId, onImageUploadStatus, uploadImageThroughApp]);

  const searchNoteLinks = useCallback(async (query: string): Promise<NoteLinkSuggestion[]> => {
    const response = await fetch(`/api/notes/link-suggestions?q=${encodeURIComponent(query)}&limit=20`, {
      credentials: "same-origin",
    });
    if (!response.ok) throw new Error("无法搜索笔记。");
    const data = (await response.json()) as { notes?: NoteLinkSuggestion[] };
    return (data.notes ?? []).filter((item) => item.id !== noteId);
  }, [noteId]);

  const searchEntities = useCallback(async (query: string): Promise<EntityLinkSuggestion[]> => {
    const response = await fetch(`/api/search?q=${encodeURIComponent(query)}&limit=20`, {
      credentials: "same-origin",
    });
    if (!response.ok) throw new Error("无法搜索。");
    const data = (await response.json()) as { results?: Array<{ entityType: string; entityId: string; title: string; href: string }> };
    return (data.results ?? [])
      .filter((item) => ["note", "todo_task", "calendar_event", "document"].includes(item.entityType))
      .filter((item) => item.entityId !== noteId)
      .map((item) => ({
        id: item.entityId,
        title: item.title,
        href: item.href,
        label: entityLabels[item.entityType] ?? "引用",
      }));
  }, [noteId]);

  const noteLinkCompletion = useMemo(
    () => createNoteLinkCompletion({
      searchNotes: searchNoteLinks,
      searchEntities,
      onSlashImage: requestSlashImage,
      onSlashAi: onOpenAi,
    }),
    [onOpenAi, requestSlashImage, searchEntities, searchNoteLinks],
  );
  const selectionToolbar = useMemo(() => markdownSelectionToolbar(onOpenAi), [onOpenAi]);

  const outlineFolds = useMemo(() => {
    void foldVersion;
    const foldable = new Set<number>();
    const folded = new Set<number>();
    if (!outlineOpen || !view) return { foldable, folded };
    const ranges = outlineFoldRanges(view.state.doc, outlineItems);
    const currentFolds = new Set<string>();
    foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
      currentFolds.add(`${from}:${to}`);
    });
    for (const [index, range] of ranges) {
      foldable.add(index);
      if (currentFolds.has(`${range.from}:${range.to}`)) folded.add(index);
    }
    return { foldable, folded };
  }, [foldVersion, outlineItems, outlineOpen, view]);

  const toggleOutlineFold = useCallback((item: MarkdownOutlineItem) => {
    const editor = editorRef.current?.view;
    if (!editor) return false;
    const fresh = parseEditorOutline(editor.state);
    const current = fresh.find(heading =>
      heading.index === item.index && heading.level === item.level && heading.text === item.text,
    );
    if (!current || !toggleMarkdownSection(editor, current.from)) return false;
    setFoldVersion(version => version + 1);
    return true;
  }, []);

  const insertUploadedImage = useCallback(async (file: File, currentView: EditorView) => {
    const initialRange = currentView.state.selection.main;
    const intentRevision = userIntentRevisionRef.current;
    const startedFocused = currentView.hasFocus;
    const selected = currentView.state.sliceDoc(initialRange.from, initialRange.to).trim();
    const uploadId = nextImageUploadId();
    currentView.dispatch({
      effects: addMarkdownUploadPlaceholder.of({
        id: uploadId,
        from: initialRange.from,
        to: initialRange.to,
      }),
    });
    const result = await uploadImage(file);
    if (!currentView.dom.isConnected) return;
    if (!result) {
      currentView.dispatch({ effects: removeMarkdownUploadPlaceholder.of(uploadId) });
      return;
    }
    const range = findMarkdownUploadRange(currentView.state, uploadId);
    if (!range) {
      currentView.dispatch({ effects: removeMarkdownUploadPlaceholder.of(uploadId) });
      onImageUploadStatus?.("图片已上传，但原插入位置已经失效，请重新插入。");
      return;
    }
    const markdownImage = `![${selected || safeImageAlt(result.filename)}](${result.src})`;
    const restore = shouldRestoreAsyncEditorFocus(startedFocused, currentView.hasFocus, intentRevision, userIntentRevisionRef.current);
    currentView.dispatch({
      changes: { from: range.from, to: range.to, insert: markdownImage },
      ...(restore ? { selection: { anchor: range.from + markdownImage.length }, scrollIntoView: true } : {}),
      effects: removeMarkdownUploadPlaceholder.of(uploadId),
      userEvent: "input",
    });
    onImageUploadStatus?.("图片已插入笔记。");
    if (restore) currentView.focus();
  }, [onImageUploadStatus, uploadImage]);

  const insertTitledLink = useCallback(async (rawUrl: string, currentView: EditorView) => {
    const range = currentView.state.selection.main;
    const token = `lt-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`;
    const placeholder = `[解析链接标题… ${token}](${rawUrl})`;
    currentView.dispatch({
      changes: { from: range.from, to: range.to, insert: placeholder },
      selection: { anchor: range.from + placeholder.length },
      scrollIntoView: true,
      userEvent: "input",
    });
    const intentRevision = userIntentRevisionRef.current;
    const startedFocused = currentView.hasFocus;
    let title: string | null = null;
    try {
      const response = await fetch(`/api/link-title?url=${encodeURIComponent(rawUrl)}`);
      if (response.ok) {
        const payload = (await response.json()) as { title?: string | null };
        title = payload.title?.trim() ? payload.title.trim() : null;
      }
    } catch {
      title = null;
    }
    if (!currentView.dom.isConnected) return;
    const text = currentView.state.doc.toString();
    const from = text.indexOf(placeholder);
    if (from === -1) return;
    const safeTitle = title
      ? title.replace(/[\n\r]/g, " ").replace(/[\[\]]/g, "")
      : rawUrl;
    const replacement = `[${safeTitle}](${rawUrl})`;
    const restore = shouldRestoreAsyncEditorFocus(startedFocused, currentView.hasFocus, intentRevision, userIntentRevisionRef.current);
    currentView.dispatch({
      changes: { from, to: from + placeholder.length, insert: replacement },
      ...(restore ? { selection: { anchor: from + replacement.length }, scrollIntoView: true } : {}),
      userEvent: "input",
    });
    if (restore) currentView.focus();
  }, []);

  const richMode = useMemo(() => [
    markdownVisualDecorations,
    markdownNoteColorDecorations,
    markdownImagePreview,
    selectionToolbar,
    markdownSectionFolding,
    markdownTablePreview,
  ], [selectionToolbar]);

  const sourceModeExtensions = useMemo(() => [
    EditorView.theme({
      "&": { fontFamily: "var(--font-mono)", fontSize: "14px" },
      ".cm-content": { fontFamily: "var(--font-mono)", fontSize: "14px" },
      ".cm-line": { fontSize: "14px", lineHeight: "1.7" },
    }),
  ], []);

  const toggleSourceMode = useCallback(() => {
    const current = editorRef.current?.view;
    if (!current) return;
    const next = !sourceMode;
    current.dispatch({ effects: presentationMode.reconfigure(next ? sourceModeExtensions : richMode) });
    setSourceMode(next);
    setFoldVersion(n => n + 1);
    current.focus();
  }, [presentationMode, richMode, sourceMode, sourceModeExtensions]);

  const extensions = useMemo(
    () => [
      markdownExtension({
        base: markdownLanguage,
        codeLanguages: languages,
        extensions: [GFM, tolerantBoldLabels],
        addKeymap: false,
        pasteURLAsLink: true,
        completeHTMLTags: false,
      }),
      indentUnit.of("   "),
      EditorState.tabSize.of(3),
      // Link/slash acceptance must run before list-continuation Enter.
      noteLinkCompletion,
      markdownEditorKeymap,
      markdownEditorTheme,
      tooltips({
        tooltipSpace(currentView) {
          const rect = currentView.scrollDOM.getBoundingClientRect();
          const padX = 16;
          const padY = 10;
          return {
            left: rect.left + padX,
            right: Math.max(rect.left + padX + 120, rect.right - padX),
            top: rect.top + padY,
            bottom: Math.max(rect.top + padY + 80, rect.bottom - padY),
          };
        },
      }),
      markdownFocusDepthExtension,
      presentationMode.of(richMode),
      noteLinkDecoration,
      markdownUploadPlaceholder,
      documentCharacterCount,
      sourceLineAttributes,
      EditorView.cursorScrollMargin.of({ x: 8, y: 36 }),
      EditorView.contentAttributes.of({
        "aria-label": "Markdown 正文编辑器",
        "aria-multiline": "true",
        autocapitalize: "sentences",
        autocorrect: "on",
        "data-note-editor": "markdown",
      }),
      eventHandlers.of([]),
    ],
    [eventHandlers, noteLinkCompletion, presentationMode, richMode],
  );

  useEffect(() => {
    if (!view) return;
    view.dispatch({ effects: eventHandlers.reconfigure(EditorView.domEventHandlers({
        wheel: (_event, currentView) => { userIntentRevisionRef.current += 1; positionIntentRef.current?.(currentView); return false; },
        touchstart: (_event, currentView) => { userIntentRevisionRef.current += 1; positionIntentRef.current?.(currentView); return false; },
        pointerdown: (_event, currentView) => { userIntentRevisionRef.current += 1; positionIntentRef.current?.(currentView); return false; },
        paste(event, currentView) {
          const image = [...(event.clipboardData?.files ?? [])].find((file) =>
            file.type.startsWith("image/"),
          );
          if (image) {
            event.preventDefault();
            void insertUploadedImage(image, currentView);
            return true;
          }
          const pastedText = event.clipboardData?.getData("text/plain") ?? "";
          const tsv = pastedTsvToMarkdown(pastedText);
          if (tsv) {
            let node = syntaxTree(currentView.state).resolveInner(currentView.state.selection.main.head, -1);
            let inCode = false;
            while (node) {
              if (node.name === "FencedCode" || node.name === "CodeBlock" || node.name === "InlineCode") {
                inCode = true;
                break;
              }
              if (!node.parent) break;
              node = node.parent;
            }
            if (!inCode) {
              event.preventDefault();
              const range = currentView.state.selection.main;
              const before = currentView.state.sliceDoc(Math.max(0, range.from - 1), range.from);
              const after = currentView.state.sliceDoc(range.to, Math.min(currentView.state.doc.length, range.to + 1));
              const prefix = range.from && before !== "\n" ? "\n\n" : "";
              const suffix = range.to < currentView.state.doc.length && after !== "\n" ? "\n\n" : "";
              currentView.dispatch({
                changes: { from: range.from, to: range.to, insert: prefix + tsv + suffix },
                selection: { anchor: range.from + prefix.length + tsv.length + suffix.length },
                scrollIntoView: true,
                userEvent: "input.paste",
              });
              return true;
            }
          }
          const pastedUrl = extractPastedUrl(pastedText);
          if (pastedUrl) {
            event.preventDefault();
            void insertTitledLink(pastedUrl, currentView);
            return true;
          }
          return false;
        },
        drop(event, currentView) {
          const image = [...(event.dataTransfer?.files ?? [])].find((file) =>
            file.type.startsWith("image/"),
          );
          if (!image) return false;
          event.preventDefault();
          const position = currentView.posAtCoords({
            x: event.clientX,
            y: event.clientY,
          });
          if (position !== null) {
            currentView.dispatch({ selection: { anchor: position } });
          }
          void insertUploadedImage(image, currentView);
          return true;
        },
        compositionend(_event, currentView) {
          queueMicrotask(() => {
            if (!currentView.dom.isConnected) return;
            publishMarkdown(currentView.state.doc.toString());
            if (extractNoteLinkQueryFromDoc(currentView.state.doc, currentView.state.selection.main.head))
              startCompletion(currentView);
            centerMobileCursor(currentView);
          });
          return false;
        },
      })) });
  }, [eventHandlers, extensions, insertTitledLink, insertUploadedImage, publishMarkdown, view]);

  const insertTable = () => {
    const currentView = editorRef.current?.view;
    if (!currentView) return;
    const range = currentView.state.selection.main;
    const table = "| 列 1 | 列 2 |\n| --- | --- |\n|  |  |";
    const previous = currentView.state.sliceDoc(Math.max(0, range.from - 1), range.from);
    const next = currentView.state.sliceDoc(range.to, Math.min(currentView.state.doc.length, range.to + 1));
    const prefix = range.from === 0 ? "" : previous === "\n" ? "\n" : "\n\n";
    const suffix = range.to === currentView.state.doc.length ? "" : next === "\n" ? "\n" : "\n\n";
    const sourceFrom = range.from + prefix.length;
    currentView.dispatch({
      changes: { from: range.from, to: range.to, insert: prefix + table + suffix },
      selection: { anchor: sourceFrom + table.indexOf("列 1") },
      scrollIntoView: true,
      userEvent: "input",
    });
    requestAnimationFrame(() => {
      if (!currentView.dom.isConnected) return;
      currentView.dom.querySelector<HTMLTextAreaElement>(
        '.cm-note-table-widget[data-table-from="' + sourceFrom + '"] textarea[data-row="-1"][data-column="0"]',
      )?.focus({ preventScroll: true });
    });
  };

  useEffect(() => {
    updateRef.current = (update: ViewUpdate) => {
      const isExternal = update.transactions.some(transaction => transaction.annotation(ExternalChange));
      if (update.docChanged || update.selectionSet) {
        if (!isExternal) {
          userIntentRevisionRef.current += 1;
        }
      }
      if (!paneActive) return;
      if (update.geometryChanged || update.selectionSet) onEditorReady?.(update.view);
      if (onPositionChange && (update.selectionSet || update.viewportChanged)) update.view.requestMeasure({
        key: positionMeasureKey.current,
        read: (current) => current.scrollDOM.clientHeight > 0 ? captureEditorPosition(current) : null,
        write: (position) => { if (position) onPositionChange(position); },
      });
      if (update.selectionSet || update.viewportChanged || update.geometryChanged)
        reportSelection(update.view);
      if (outlineOpen && update.transactions.some(transaction =>
        transaction.effects.some(effect => effect.is(foldEffect) || effect.is(unfoldEffect))
      )) setFoldVersion(version => version + 1);
      if (update.docChanged) {
        setStateVersion((version) => version + 1);
        syncFlowFooter(update.view, !isExternal);
        if (!isExternal) {
          typingActivityRef.current?.();
          scheduleTypewriterCenter(update.view);
        }
        if (outlineOpen)
          queueOutline(update.view);
      }
      if (
        outlineOpen &&
        (update.viewportChanged || update.geometryChanged || update.docChanged || update.selectionSet)
      )
        syncOutlineHighlight(update.view);
      if (update.selectionSet || update.docChanged) {
        centerMobileCursor(update.view);
      }
    };
  });

  const editorSurfaceEl = view?.dom.closest<HTMLElement>(".notes-editor-surface") ?? null;
  const microToolbar = (
    <MarkdownToolbar
      view={view}
      stateVersion={stateVersion}
      sourceMode={sourceMode}
      onToggleSourceMode={toggleSourceMode}
      onPickImage={(file) => {
        const currentView = editorRef.current?.view;
        if (currentView) void insertUploadedImage(file, currentView);
      }}
      onInsertTable={insertTable}
      onOpenAi={onOpenAi}
      portalContainer={editorSurfaceEl}
      outlineControl={
        <NoteOutline
          open={outlineOpen}
          onOpenChange={setOutlineOpen}
          disabled={!view}
          items={outlineItems}
          listRef={outlineListRef}
          onSelect={jumpToOutlineHeading}
          onToggleFold={toggleOutlineFold}
          foldableIndices={outlineFolds.foldable}
          foldedIndices={outlineFolds.folded}
          onListChange={refreshOutlineHighlight}
          portalContainer={editorSurfaceEl}
        />
      }
    />
  );

  return (
    <div
      className="life-markdown-editor relative"
      data-editor-mode={sourceMode ? "source" : "visual"}
      data-focus-depth={focusDepth}
    >
      {controlsPortalTarget ? createPortal(microToolbar, controlsPortalTarget) : (
        <div className="notes-editor-standalone-tools flex justify-end px-4 pt-2">
          {microToolbar}
        </div>
      )}
      <input ref={slashImagePickerRef} data-note-slash-image-picker type="file" accept="image/*" aria-label="选择插入图片" className="sr-only" tabIndex={-1}
        onChange={event => {
          const file = event.target.files?.[0];
          const currentView = editorRef.current?.view;
          if (file && currentView) void insertUploadedImage(file, currentView);
          event.target.value = "";
        }} />
      <CodeMirror
        ref={editorRef}
        value={initialMarkdown}
        theme="none"
        placeholder="输入 / 呼出排版命令，或直接开始记录想法…"
        spellCheck
        className="life-codemirror"
        basicSetup={markdownBasicSetup}
        indentWithTab={false}
        extensions={extensions}
        onCreateEditor={(createdView) => {
          onEditorReady?.(createdView);
          setView(createdView);
          setStateVersion((version) => version + 1);
        }}
        onUpdate={handleUpdate}
        onChange={handleCodeMirrorChange}
      />
      <div ref={flowFooterRef} className="notes-flow-footer" aria-label="写作心流与保存状态">
        <div className="notes-flow-footer-inner">
          <div className="notes-flow-meta">
            <span data-status="count" className="tabular-nums">0 字</span>
            <span data-status="delta" className="notes-flow-delta tabular-nums" hidden />
            {saveStatusLabel ? (
              <span className="notes-flow-sync" data-tone={saveStatusTone}>
                <span className="notes-flow-sync-dot" aria-hidden="true" />
                <span>{saveStatusLabel}</span>
              </span>
            ) : null}
          </div>
        </div>
        <div className="notes-flow-hairline" aria-hidden="true">
          <div data-status="flow-bar" className="notes-flow-hairline-fill" />
        </div>
      </div>
    </div>
  );
}
