"use client";

import { memo, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { createPortal } from "react-dom";
import { workbenchPositionSchema } from "@/features/workbench/contracts";
import { useWorkbenchActive } from "@/components/workbench/workbench-activity";
import { useNoteContinuity } from "./use-note-continuity";
import { NoteHeaderActionsContext } from "./note-header-actions-context";
import { noteDocumentCache } from "@/features/notes/document-resource";
import dynamic from "next/dynamic";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize from "rehype-sanitize";
import { remarkNoteColors } from "@/features/notes/editor/note-color-syntax";
import { noteColorElement, noteCalloutHeading, noteColorSanitizeSchema } from "@/features/notes/editor/note-color-sanitize";
import { PAPER_MOODS, readStoredPaperMood, storePaperMood, type PaperMood } from "@/features/notes/editor/paper-mood";
import type { FocusDepthMode } from "@/features/notes/editor/markdown-focus-depth";
import {
  Copy,
  Download,
  Link2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  History,
  Save as SaveIcon,
  Sparkles,
  BookOpen,
  PenLine,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { NoteTitleMotion } from "@/components/notes/notes-motion";
import { NoteReadingView } from "@/components/notes/note-reading-view";
import { NoteConflictResolver } from "@/components/notes/note-conflict-resolver";
import { NoteVersionHistory } from "@/components/notes/note-version-history";
import { canApplyNoteConflictMerge } from "@/features/notes/editor/conflict-resolution";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useActionFeedback } from "@/components/shared/action-feedback";
import { noteReferenceMarkdown } from "@/features/notes/links/reference";
import { isInternalEntityHref } from "@/features/links/parser";
import { captureNoteBeforeAiApply, captureNoteBeforeHistoryRestore, recordNotePdfExport, saveNote, setNoteContentOrigin } from "@/features/notes/actions";
import { noteAiApplyBlocker, type AiApplicationInput } from "@/features/notes/editor/ai-apply-safety";
import { isAiGeneratedNote } from "@/features/notes/content-origin";
import { markdownFilename } from "@/features/notes/utils";
import { notesWorkspaceResource } from "@/features/notes/workspace-resource";
import { captureWorkspaceScope } from "@/lib/workspace-resource-cache";
import { createNavigatorTitlePublisher } from "@/features/notes/navigator-title-sync";
import type { NoteSelection } from "@/components/notes/note-ai-assistant";
import type { DeepSeekModelId } from "@/lib/ai/deepseek";
import { loadWorkspaceSession, removeWorkspaceSession, saveWorkspaceSession } from "@/lib/workspace-session";
import { lastOpenedNoteSessionKey, lastOpenedNoteTtlMs } from "@/features/notes/navigation";
import { useWorkspacePanel } from "@/components/layout/workspace-panel-provider";
import { perfMark } from "@/lib/perf";
import {
  noteAutosaveDebounceMs,
  noteAutosaveMaxWaitMs,
  noteDraftRecoveryDebounceMs,
  noteDraftRecoveryTtlMs,
} from "@/features/notes/editor/save-policy";

// Title/status updates must not force CodeMirror through a React render.
const VisualMarkdownEditor = memo(dynamic(() => import("@/components/notes/visual-markdown-editor").then((module) => module.VisualMarkdownEditor), {
  ssr: false,
  loading: () => <div aria-label="正在载入编辑器" className="notes-editor-loading min-h-80" />,
}));
const NoteAiAssistant = dynamic(() => import("@/components/notes/note-assistant-loader").then((module) => module.NoteAssistantLoader), { ssr: false });

type Note = { id: string; title: string; body_markdown: string; revision: number; last_saved_at: string | null; content_origin?: "human" | "ai_generated" };
type PdfSnapshot = { title: string; body: string };
type NoteDraftSession = { title: string; body: string; baseRevision: number };
type SaveState = "已保存" | "有未保存修改" | "正在保存" | "保存失败" | "版本冲突";

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FullscreenSurface = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

const FOCUS_DEPTH_OPTIONS: ReadonlyArray<{ id: FocusDepthMode; label: string; hint: string }> = [
  { id: "full", label: "全文", hint: "全文清晰显示" },
  { id: "paragraph", label: "段焦", hint: "聚焦当前段落，其余柔和淡化" },
  { id: "deep", label: "深焦", hint: "深度沉浸当前段落" },
];

const pdfCloneStyles = `
  .note-pdf-export-preview, .note-pdf-export-preview * { color: #27272a !important; border-color: #e7e5e4 !important; }
  .note-pdf-export-preview { position: absolute !important; left: 0 !important; top: 0 !important; z-index: 1 !important; width: 794px !important; min-height: 1px !important; background: #ffffff !important; }
  .note-pdf-export-preview h1, .note-pdf-export-preview h2, .note-pdf-export-preview h3 { color: #18181b !important; }
  .note-pdf-export-preview pre { background: #18181b !important; color: #f4f4f5 !important; }
  .note-pdf-export-preview pre * { color: #f4f4f5 !important; }
  .note-pdf-export-preview code { background: #f4f4f5 !important; }
  .note-pdf-export-preview pre code { background: transparent !important; }
  .note-pdf-export-preview th { background: #f4f4f5 !important; }
  .note-pdf-export-preview .note-color-callout {
    color: var(--note-tone-ink) !important;
    background: var(--note-tone-surface) !important;
    border-color: var(--note-tone-edge) !important;
  }
  .note-pdf-export-preview .note-color-callout :is(p,li,[data-note-callout-heading]) { color: var(--note-tone-ink) !important; }
  .note-pdf-export-preview .note-color-text { color: var(--note-tone-ink) !important; }
  .note-pdf-export-preview .note-color-highlight { color: #252C29 !important; background: var(--note-tone-mark) !important; }
`;

function MarkdownDocument({ body }: { body: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm, remarkNoteColors]} rehypePlugins={[[rehypeSanitize, noteColorSanitizeSchema]]} components={{
    h1: ({ children }) => <h1 className="mb-5 mt-1 text-3xl font-semibold tracking-tight text-[var(--text-primary)]">{children}</h1>,
    h2: ({ children }) => <h2 className="mb-3 mt-8 border-b pb-2 text-xl font-semibold text-[var(--text-primary)]">{children}</h2>,
    h3: ({ children }) => <h3 className="mb-2 mt-6 text-base font-semibold text-[var(--text-primary)]">{children}</h3>,
    p: ({ children, node }) => <p {...(noteCalloutHeading(node) ? { "data-note-callout-heading": "true" } : {})} className="mb-4 leading-7 text-[var(--text-secondary)]">{children}</p>,
    ul: ({ children }) => <ul className="mb-4 list-disc space-y-1 pl-6 text-[var(--text-secondary)]">{children}</ul>,
    ol: ({ children }) => <ol className="mb-4 list-decimal space-y-1 pl-6 text-[var(--text-secondary)]">{children}</ol>,
    li: ({ children }) => <li className="pl-1 leading-7">{children}</li>,
    blockquote: ({ children, node }) => {
      const color = noteColorElement(node);
      return color?.role === "callout"
        ? <blockquote className="note-color-callout" data-note-tone={color.tone}>{children}</blockquote>
        : <blockquote className="mb-4 border-l-2 border-[var(--accent)] pl-4 italic text-[var(--text-secondary)]">{children}</blockquote>;
    },
    span: ({ children, node }) => {
      const color = noteColorElement(node);
      return color && color.role !== "callout"
        ? <span className={color.role === "text" ? "note-color-text" : "note-color-highlight"} data-note-tone={color.tone}>{children}</span>
        : <span>{children}</span>;
    },
    pre: ({ children }) => <pre className="mb-4 overflow-x-auto bg-[var(--accent)] p-4 text-sm leading-6 text-[var(--text-tertiary)]">{children}</pre>,
    code: ({ children, className }) => className ? <code className={className}>{children}</code> : <code className="rounded bg-[var(--surface-control)] px-1 py-0.5 font-mono text-[0.85em] text-[var(--text-primary)]">{children}</code>,
    a: ({ children, href }) => isInternalEntityHref(href) ? <a href={href} className="text-[var(--accent)] underline underline-offset-2">{children}</a> : <a href={href} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline underline-offset-2">{children}</a>,
    table: ({ children }) => <div className="mb-4 overflow-x-auto"><table className="w-full border-collapse text-left text-sm">{children}</table></div>,
    th: ({ children }) => <th className="border bg-[var(--surface-canvas)] px-3 py-2 font-medium">{children}</th>,
    td: ({ children }) => <td className="border px-3 py-2 align-top">{children}</td>,
    hr: () => <hr className="my-7 border-[var(--separator)]" />,
  }}>{body}</ReactMarkdown>;
}

function savedTimeLabel(value: string | null) {
  if (!value) return "已保存";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "已保存";
  return `已保存 ${new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date)}`;
}

const subscribeToHydration = () => () => {};
const clientHydrated = () => true;
const serverHydrated = () => false;

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (!copied) throw new Error("copy_failed");
}

function currentFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function NoteEditor({ note, noteAiDefaultModel, loadAiPreferences = false }: { note: Note; noteAiDefaultModel: DeepSeekModelId; loadAiPreferences?: boolean }) {
  const paneActive = useWorkbenchActive();
  const headerActionsHost = useContext(NoteHeaderActionsContext);
  const headerActionsTarget = headerActionsHost?.target;
  const setHostPaperMood = headerActionsHost?.setPaperMood;
  const setHostTypingQuiet = headerActionsHost?.setTypingQuiet;
  const feedback = useActionFeedback();
  const hydrated = useSyncExternalStore(subscribeToHydration, clientHydrated, serverHydrated);
  const [title, setTitle] = useState(note.title);
  const [navigatorTitlePublisher] = useState(() => createNavigatorTitlePublisher(note.id));
  useEffect(() => () => navigatorTitlePublisher.flush(), [navigatorTitlePublisher]);
  const [body, setBody] = useState(note.body_markdown);
  const [bodyRevision, setBodyRevision] = useState(0);
  const [draftBaseline] = useState(() => ({ title: note.title, body: note.body_markdown }));
  const replaceBody = useCallback((value: string) => { setBody(value); setBodyRevision((revision) => revision + 1); }, []);
  const { reading, switchReading, restoreContinuity, readingPaneRef, rememberReading, rememberPosition, onEditorReady, interruptEditorRestore } = useNoteContinuity(note.id);
  useEffect(() => {
    const restore = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail?.noteId !== note.id) return;
      const parsed = workbenchPositionSchema.safeParse(event.detail.position);
      if (!parsed.success) return;
      const position = parsed.data;
      restoreContinuity({ reading: position.reading ?? false, ...(position.sourceLine ? { reader: { line: position.sourceLine, offset: position.sourceOffset ?? 0 } } : {}), ...(position.anchor !== undefined ? { editor: { anchor: position.anchor, head: position.head ?? position.anchor, viewport: { line: position.sourceLine ?? 1, offset: position.sourceOffset ?? 0 }, scrollLeft: 0 } } : {}) });
    };
    window.addEventListener("personal-os:restore-note-position", restore);
    return () => window.removeEventListener("personal-os:restore-note-position", restore);
  }, [note.id, restoreContinuity]);

  const [paperMood, setPaperMoodState] = useState<PaperMood>("warm");
  const [focusDepth, setFocusDepth] = useState<FocusDepthMode>("full");
  const [typingQuiet, setTypingQuietState] = useState(false);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const [editorToolsSlot, setEditorToolsSlot] = useState<HTMLDivElement | null>(null);
  const [focusToolsSlot, setFocusToolsSlot] = useState<HTMLDivElement | null>(null);

  const setPaperMood = useCallback((mood: PaperMood) => {
    setPaperMoodState(mood);
    storePaperMood(mood);
    setHostPaperMood?.(mood);
  }, [setHostPaperMood]);

  useEffect(() => {
    const stored = readStoredPaperMood();
    const timer = window.setTimeout(() => {
      setPaperMoodState(stored);
      setHostPaperMood?.(stored);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [setHostPaperMood]);

  const setTypingQuiet = useCallback((quiet: boolean) => {
    setTypingQuietState(quiet);
    setHostTypingQuiet?.(quiet);
  }, [setHostTypingQuiet]);

  useEffect(() => () => { setHostTypingQuiet?.(false); }, [setHostTypingQuiet]);

  const handleTypingActivity = useCallback(() => {
    setTypingQuiet(true);
  }, [setTypingQuiet]);

  const [titleUndoStack, setTitleUndoStack] = useState<string[]>([]);
  const titleUndoStackRef = useRef<string[]>([]);
  const [state, setState] = useState<SaveState>("已保存");
  const [draftRecoveryUnavailable, setDraftRecoveryUnavailable] = useState(false);
  const [conflictSnapshot, setConflictSnapshot] = useState<NoteDraftSession | null>(null);
  const [historyRequest, setHistoryRequest] = useState<string | null | undefined>(undefined);
  const [lastSavedAt, setLastSavedAt] = useState(note.last_saved_at);
  const [editVersion, setEditVersion] = useState(0);
  const [pdfSnapshot, setPdfSnapshot] = useState<PdfSnapshot | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isFallbackFullscreen, setIsFallbackFullscreen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const nativeFullscreenOwnedRef = useRef(false);
  const noteAiPanel = useWorkspacePanel(`note-ai:${note.id}`);
  const [aiVisited, setAiVisited] = useState(false);
  const openAi = useCallback(() => { setAiVisited(true); noteAiPanel.open(); }, [noteAiPanel]);
  const toggleAi = () => { setAiVisited(true); noteAiPanel.toggle(); };
  const [selection, setSelection] = useState<NoteSelection | null>(null);
  const [contentOrigin, setContentOrigin] = useState(note.content_origin ?? "human");
  const [isChangingContentOrigin, startContentOriginTransition] = useTransition();
  const pdfPreviewRef = useRef<HTMLElement>(null);
  const editorSurfaceRef = useRef<HTMLElement>(null);
  const fullscreenTriggerRef = useRef<HTMLButtonElement>(null);
  const wasFullscreen = useRef(false);
  const wasFocusMode = useRef(false);
  const [editorPortalContainer, setEditorPortalContainer] = useState<HTMLElement | null>(null);
  const attachEditorSurface = useCallback((element: HTMLElement | null) => {
    editorSurfaceRef.current = element;
    setEditorPortalContainer(element);
  }, []);
  const latestContentRef = useRef({ title: note.title, body: note.body_markdown });
  const revisionRef = useRef(note.revision);
  const knownRemoteRevisionRef = useRef(note.revision);
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const saveQueuedRef = useRef(false);
  const isDirtyRef = useRef(false);
  const pendingDraftRef = useRef<NoteDraftSession | null>(null);
  const draftTimerRef = useRef<number | null>(null);
  const noteSessionKey = `notes:draft:${note.id}`;

  useEffect(() => {
    const open = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail?.noteId !== note.id) return;
      setHistoryRequest(typeof event.detail.versionId === "string" ? event.detail.versionId : null);
    };
    window.addEventListener("personal-os:review-note-version", open);
    return () => window.removeEventListener("personal-os:review-note-version", open);
  }, [note.id]);

  useEffect(() => {
    knownRemoteRevisionRef.current = Math.max(knownRemoteRevisionRef.current, note.revision);
    if (note.revision <= revisionRef.current) return;
    if (isDirtyRef.current) {
      const timer = window.setTimeout(() => setState("版本冲突"), 0);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      if (isDirtyRef.current) { if (note.revision > revisionRef.current) setState("版本冲突"); return; }
      if (note.revision <= revisionRef.current) return;
      latestContentRef.current = { title: note.title, body: note.body_markdown };
      revisionRef.current = note.revision;
      setTitle(note.title); replaceBody(note.body_markdown); setLastSavedAt(note.last_saved_at);
      navigatorTitlePublisher.publishNow(note.title);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [note.id, note.revision, note.title, note.body_markdown, note.last_saved_at, replaceBody, navigatorTitlePublisher]);

  const persistDraft = useCallback((draft: NoteDraftSession) => {
    const stored = saveWorkspaceSession<NoteDraftSession>(noteSessionKey, draft, noteDraftRecoveryTtlMs);
    setDraftRecoveryUnavailable(!stored);
  }, [noteSessionKey]);
  const clearQueuedDraft = useCallback(() => {
    pendingDraftRef.current = null;
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
  }, []);
  const flushDraft = useCallback(() => {
    const draft = pendingDraftRef.current;
    clearQueuedDraft();
    if (draft) persistDraft(draft);
  }, [clearQueuedDraft, persistDraft]);
  const queueDraft = useCallback((nextTitle: string, nextBody: string, baseRevision = revisionRef.current) => {
    pendingDraftRef.current = { title: nextTitle, body: nextBody, baseRevision };
    if (draftTimerRef.current !== null) return;
    draftTimerRef.current = window.setTimeout(() => {
      draftTimerRef.current = null;
      const draft = pendingDraftRef.current;
      pendingDraftRef.current = null;
      if (draft) persistDraft(draft);
    }, noteDraftRecoveryDebounceMs);
  }, [persistDraft]);
  const rememberOpenNote = useCallback(() => {
    saveWorkspaceSession(lastOpenedNoteSessionKey, { noteId: note.id }, lastOpenedNoteTtlMs);
  }, [note.id]);

  useEffect(() => {
    rememberOpenNote();
  }, [rememberOpenNote]);

  useEffect(() => {
    const draft = loadWorkspaceSession<NoteDraftSession>(noteSessionKey);
    if (!draft || (draft.title === draftBaseline.title && draft.body === draftBaseline.body)) return;
    const timer = window.setTimeout(() => {
      latestContentRef.current = { title: draft.title, body: draft.body };
      if (Number.isInteger(draft.baseRevision) && draft.baseRevision >= 0) {
        revisionRef.current = draft.baseRevision;
      }
      setTitle(draft.title);
      navigatorTitlePublisher.publishNow(draft.title);
      replaceBody(draft.body);
      isDirtyRef.current = true;
      setState("有未保存修改");
      setEditVersion((version) => version + 1);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [draftBaseline, note.id, noteSessionKey, replaceBody, navigatorTitlePublisher]);

  const save = useCallback(async () => {
    if (saveInFlightRef.current) {
      saveQueuedRef.current = true;
      return saveInFlightRef.current;
    }
    if (!isDirtyRef.current) return;
    if (knownRemoteRevisionRef.current > revisionRef.current) { flushDraft(); setState("版本冲突"); return; }
    const scopeIsCurrent = captureWorkspaceScope();

    const operation = (async () => {
      do {
        saveQueuedRef.current = false;
        const snapshot = latestContentRef.current;
        const expectedRevision = revisionRef.current;
        perfMark("note-autosave-start", { noteId: note.id, expectedRevision });
        setState("正在保存");
        try {
          const result = await saveNote({
            noteId: note.id,
            expectedRevision,
            title: snapshot.title,
            bodyMarkdown: snapshot.body,
          });
          if (!scopeIsCurrent()) return;
          if (result.status === "conflict") {
            isDirtyRef.current = true;
            flushDraft();
            setState("版本冲突");
            return;
          }
          if (result.revision < knownRemoteRevisionRef.current) {
            revisionRef.current = result.revision;
            isDirtyRef.current = true;
            const latest = latestContentRef.current;
            pendingDraftRef.current = { ...latest, baseRevision: result.revision };
            flushDraft(); setState("版本冲突"); return;
          }
          notesWorkspaceResource.mutate((workspace) => workspace ? { ...workspace,
            notes: workspace.notes.map((row) => row.id === note.id ? { ...row, title: snapshot.title, updated_at: result.lastSavedAt } : row),
            navigatorNotes: workspace.navigatorNotes.map((row) => row.id === note.id ? { ...row, title: snapshot.title, updated_at: result.lastSavedAt } : row),
          } : workspace);
          notesWorkspaceResource.invalidate();
          noteDocumentCache.saved(note.id, snapshot, result.revision, result.lastSavedAt);
          revisionRef.current = result.revision;
          setLastSavedAt(result.lastSavedAt);
          perfMark("note-autosave-end", { noteId: note.id, revision: result.revision });
          const latest = latestContentRef.current;
          if (latest.title === snapshot.title && latest.body === snapshot.body) {
            isDirtyRef.current = false;
            clearQueuedDraft();
            setState("已保存");
            setDraftRecoveryUnavailable(false);
            removeWorkspaceSession(noteSessionKey);
          } else {
            isDirtyRef.current = true;
            setState("有未保存修改");
            queueDraft(latest.title, latest.body, result.revision);
          }
        } catch {
          if (!scopeIsCurrent()) return;
          perfMark("note-autosave-failed", { noteId: note.id });
          const latest = latestContentRef.current;
          isDirtyRef.current = true;
          pendingDraftRef.current = { title: latest.title, body: latest.body, baseRevision: revisionRef.current };
          flushDraft();
          setState(knownRemoteRevisionRef.current > revisionRef.current ? "版本冲突" : "保存失败");
          return;
        }
      } while (saveQueuedRef.current && isDirtyRef.current);
    })();

    saveInFlightRef.current = operation;
    try {
      await operation;
    } finally {
      saveInFlightRef.current = null;
    }
  }, [clearQueuedDraft, flushDraft, note.id, noteSessionKey, queueDraft]);

  useEffect(() => {
    if (!editVersion) return;
    const timer = window.setTimeout(() => void save(), noteAutosaveDebounceMs);
    return () => window.clearTimeout(timer);
  }, [editVersion, save]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (isDirtyRef.current) void save();
    }, noteAutosaveMaxWaitMs);
    return () => window.clearInterval(timer);
  }, [save]);
  useEffect(() => { const handler = (event: KeyboardEvent) => { const focused = document.activeElement; const inEditor = editorSurfaceRef.current?.contains(focused) || headerActionsTarget?.contains(focused); if (paneActive && inEditor && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); flushDraft(); void save(); } }; window.addEventListener("keydown", handler); return () => window.removeEventListener("keydown", handler); }, [flushDraft, save, paneActive, headerActionsTarget]);
  useEffect(() => {
    const flush = () => {
      flushDraft();
      if (isDirtyRef.current) void save();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", warnBeforeUnload);
      flush();
    };
  }, [flushDraft, save]);

  // Listen to both standard and Safari webkit fullscreen changes so Esc in OS
  // fullscreen exits immersive focus mode in one seamless step without remounting.
  useEffect(() => {
    const update = () => {
      const active = currentFullscreenElement() === editorSurfaceRef.current;
      setIsFullscreen(active);
      if (active) {
        nativeFullscreenOwnedRef.current = true;
      } else if (nativeFullscreenOwnedRef.current) {
        nativeFullscreenOwnedRef.current = false;
        setFocusMode(false);
        setIsFallbackFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("webkitfullscreenchange", update);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("webkitfullscreenchange", update);
    };
  }, []);

  useEffect(() => {
    if (!pdfSnapshot || !pdfPreviewRef.current) return;
    let cancelled = false;
    const exportPdf = async () => {
      try {
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
        const element = pdfPreviewRef.current;
        if (!element || cancelled) return;
        const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
        const canvas = await html2canvas(element, {
          backgroundColor: "#ffffff",
          scale: 1.5,
          width: element.scrollWidth,
          height: element.scrollHeight,
          windowWidth: element.scrollWidth,
          windowHeight: element.scrollHeight,
          onclone: (document) => {
            const style = document.createElement("style");
            style.textContent = pdfCloneStyles;
            document.head.append(style);
          },
        });
        if (cancelled) return;
        if (!canvas.width || !canvas.height) throw new Error("empty_pdf_canvas");
        const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
        const margin = 40;
        const printableWidth = pdf.internal.pageSize.getWidth() - margin * 2;
        const printableHeight = pdf.internal.pageSize.getHeight() - margin * 2;
        const scale = printableWidth / canvas.width;
        const sourcePageHeight = Math.floor(printableHeight / scale);
        let sourceY = 0;
        let page = 0;
        while (sourceY < canvas.height) {
          const sourceHeight = Math.min(sourcePageHeight, canvas.height - sourceY);
          const pageCanvas = document.createElement("canvas");
          pageCanvas.width = canvas.width;
          pageCanvas.height = sourceHeight;
          const context = pageCanvas.getContext("2d");
          if (!context) throw new Error("canvas_unavailable");
          context.drawImage(canvas, 0, sourceY, canvas.width, sourceHeight, 0, 0, canvas.width, sourceHeight);
          if (page) pdf.addPage();
          pdf.addImage(pageCanvas.toDataURL("image/png"), "PNG", margin, margin, printableWidth, sourceHeight * scale, undefined, "FAST");
          sourceY += sourceHeight;
          page += 1;
        }
        pdf.save(markdownFilename(pdfSnapshot.title).replace(/\.md$/i, ".pdf"));
        feedback.show({ message: "PDF 已导出", tone: "success" });
        void recordNotePdfExport(note.id).catch(() => undefined);
      } catch {
        if (!cancelled) feedback.show({ message: "PDF 暂时无法生成，请重试。", tone: "error" });
      } finally {
        if (!cancelled) setPdfSnapshot(null);
      }
    };
    void exportPdf();
    return () => { cancelled = true; };
  }, [feedback, note.id, pdfSnapshot]);

  const dirty = useCallback((nextTitle: string, nextBody: string) => {
    latestContentRef.current = { title: nextTitle, body: nextBody };
    isDirtyRef.current = true;
    setState("有未保存修改");
    setEditVersion((version) => version + 1);
    queueDraft(nextTitle, nextBody);
  }, [queueDraft]);
  const handleBodyChange = useCallback((value: string) => {
    setBody(value);
    dirty(latestContentRef.current.title, value);
  }, [dirty]);

  const applyHistoricalDraft = useCallback(async (next: { title: string; body: string }) => {
    if (isDirtyRef.current || saveInFlightRef.current || state !== "已保存")
      return { ok: false, message: "请先完成当前草稿的保存，再恢复历史内容。未保存修改不会被覆盖。" };
    if (knownRemoteRevisionRef.current > revisionRef.current)
      return { ok: false, message: "检测到更新的云端修订，请先解决版本冲突。" };
    const originalRevision = revisionRef.current;
    if (next.title === latestContentRef.current.title && next.body === latestContentRef.current.body)
      return { ok: true, message: "所选内容与当前文档一致。" };
    try {
      const checkpoint = await captureNoteBeforeHistoryRestore({ noteId: note.id, expectedRevision: originalRevision });
      if (checkpoint.status !== "ready") {
        setState("版本冲突");
        return { ok: false, message: "云端版本已发生变化。未修改原文，请核对并重试。" };
      }
      if (isDirtyRef.current || saveInFlightRef.current || revisionRef.current !== originalRevision)
        return { ok: false, message: "在准备恢复时出现新的修改，已终止恢复；此前版本仍已留存。" };
      setTitle(next.title);
      replaceBody(next.body);
      navigatorTitlePublisher.publishNow(next.title);
      dirty(next.title, next.body);
      feedback.show({ message: "历史内容已进入草稿，正在通过修订号校验自动保存。", tone: "success" });
      return { ok: true, message: "已加入编辑器草稿，正在自动保存。" };
    } catch {
      return { ok: false, message: "恢复前快照保存失败，原文未被修改。请检查网络后重试。" };
    }
  }, [dirty, feedback, note.id, replaceBody, state, navigatorTitlePublisher]);

  const prepareAiApply = useCallback(async (input: AiApplicationInput): Promise<{ ok: boolean; message: string }> => {
    const check = () => noteAiApplyBlocker({
      ...input,
      currentRevision: revisionRef.current,
      knownRemoteRevision: knownRemoteRevisionRef.current,
      currentTitle: latestContentRef.current.title,
      currentBody: latestContentRef.current.body,
      isDirty: isDirtyRef.current,
      isSaving: Boolean(saveInFlightRef.current),
      saveState: state,
    });
    const blocker = check();
    if (blocker) return { ok: false, message: blocker };
    try {
      const checkpoint = await captureNoteBeforeAiApply({ noteId: note.id, ...input });
      if (checkpoint.status !== "ready")
        return { ok: false, message: checkpoint.status === "blocked_visibility"
          ? "该笔记禁止发送至 AI，未应用修改。"
          : checkpoint.status === "invalid_run"
            ? "AI 生成记录无法核实，请重新生成建议。"
            : "其他设备已修改笔记，未应用旧 AI 结果。" };
      const afterCheckpoint = check();
      if (afterCheckpoint) return { ok: false, message: afterCheckpoint };
      return { ok: true, message: "" };
    } catch {
      return { ok: false, message: "AI 修改前的恢复版本创建失败，原文未发生修改。" };
    }
  }, [note.id, state]);

  const applyConflictResolution = useCallback((
    resolved: { title: string; body: string; revision: number },
    original: { title: string; body: string },
  ): boolean => {
    const current = latestContentRef.current;
    if (state !== "版本冲突" || !canApplyNoteConflictMerge({
      localNow: current,
      localWhenOpened: original,
      localRevision: revisionRef.current,
      knownRemoteRevision: knownRemoteRevisionRef.current,
      selectedRemoteRevision: resolved.revision,
      saveInProgress: Boolean(saveInFlightRef.current),
    })) return false;
    if (resolved.title.length > 240 || resolved.body.length > 200_000) return false;
    revisionRef.current = resolved.revision;
    knownRemoteRevisionRef.current = Math.max(knownRemoteRevisionRef.current, resolved.revision);
    setTitle(resolved.title);
    replaceBody(resolved.body);
    navigatorTitlePublisher.publishNow(resolved.title);
    dirty(resolved.title, resolved.body);
    setConflictSnapshot(null);
    return true;
  }, [dirty, replaceBody, state, navigatorTitlePublisher]);

  const handleAiReplaceTitle = useCallback((newTitle: string, original: Pick<AiApplicationInput, "expectedRevision" | "expectedTitle" | "expectedBody">): boolean => {
    if (isDirtyRef.current || saveInFlightRef.current || knownRemoteRevisionRef.current !== original.expectedRevision || revisionRef.current !== original.expectedRevision || latestContentRef.current.title !== original.expectedTitle || latestContentRef.current.body !== original.expectedBody) return false;
    const next = newTitle
      .trim()
      .replace(/^[「『“”‘’"']+/, "")
      .replace(/[」』“”‘’"']+$/, "")
      .trim();
    if (!next || next === title) return false;
    titleUndoStackRef.current = [...titleUndoStackRef.current, title];
    setTitleUndoStack([...titleUndoStackRef.current]);
    setTitle(next);
    navigatorTitlePublisher.publishNow(next);
    dirty(next, latestContentRef.current.body);
    return true;
  }, [dirty, title, navigatorTitlePublisher]);

  const handleAiUndoTitle = useCallback(() => {
    const stack = titleUndoStackRef.current;
    if (!stack.length) return;
    const prev = stack[stack.length - 1];
    titleUndoStackRef.current = stack.slice(0, -1);
    setTitleUndoStack([...titleUndoStackRef.current]);
    setTitle(prev);
    navigatorTitlePublisher.publishNow(prev);
    dirty(prev, latestContentRef.current.body);
  }, [dirty, navigatorTitlePublisher]);

  const isExporting = Boolean(pdfSnapshot);
  const fullscreenActive = isFullscreen || isFallbackFullscreen;

  const exitFocusAndFullscreen = useCallback(async () => {
    nativeFullscreenOwnedRef.current = false;
    setFocusMode(false);
    setIsFallbackFullscreen(false);
    setTypingQuiet(false);
    const doc = document as FullscreenDocument;
    try {
      if (doc.fullscreenElement && doc.exitFullscreen) {
        await doc.exitFullscreen();
      } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    } catch {
      /* Already exited or restricted. */
    }
  }, [setTypingQuiet]);

  const enterFocusAndFullscreen = useCallback(async () => {
    if (reading) switchReading(false);
    noteAiPanel.close();
    setFocusMode(true);
    setTypingQuiet(false);
    const surface = editorSurfaceRef.current as FullscreenSurface | null;
    if (!surface) {
      setIsFallbackFullscreen(true);
      return;
    }
    try {
      if (surface.requestFullscreen) {
        await surface.requestFullscreen();
      } else if (surface.webkitRequestFullscreen) {
        await surface.webkitRequestFullscreen();
      } else {
        setIsFallbackFullscreen(true);
      }
    } catch {
      setIsFallbackFullscreen(true);
    }
  }, [noteAiPanel, reading, setTypingQuiet, switchReading]);

  const toggleFocusMode = useCallback(() => {
    if (focusMode || fullscreenActive) {
      void exitFocusAndFullscreen();
    } else {
      void enterFocusAndFullscreen();
    }
  }, [enterFocusAndFullscreen, exitFocusAndFullscreen, focusMode, fullscreenActive]);

  useEffect(() => {
    if (wasFullscreen.current && !fullscreenActive) fullscreenTriggerRef.current?.focus();
    wasFullscreen.current = fullscreenActive;
  }, [fullscreenActive]);

  // Focus overlays the current editor in-place. CodeMirror, drafts, history,
  // selection and scroll state are never unmounted or copied to another editor.
  useEffect(() => {
    const exiting = wasFocusMode.current && !focusMode;
    wasFocusMode.current = focusMode;
    if (!exiting) return;
    const frame = window.requestAnimationFrame(() => fullscreenTriggerRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [focusMode]);

  useEffect(() => {
    if (!focusMode && !isFallbackFullscreen) return;
    const escapeFocus = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        void exitFocusAndFullscreen();
      }
    };
    window.addEventListener("keydown", escapeFocus);
    return () => window.removeEventListener("keydown", escapeFocus);
  }, [exitFocusAndFullscreen, focusMode, isFallbackFullscreen]);

  // ⌘⇧F / Ctrl+Shift+F toggles true OS fullscreen focus writing.
  useEffect(() => {
    if (!paneActive) return;
    const onShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        toggleFocusMode();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [paneActive, toggleFocusMode]);

  // Browser-local clock formatting starts after hydration; SSR and its first
  // client pass share the truthful, timezone-independent saved state.
  const statusLabel = state === "已保存" && hydrated ? savedTimeLabel(lastSavedAt) : state;
  const saveHasError = state === "保存失败" || state === "版本冲突";
  const saveNeedsAttention = state === "有未保存修改";
  const saveTone: "saved" | "dirty" | "saving" | "error" = saveHasError
    ? "error"
    : state === "正在保存"
      ? "saving"
      : saveNeedsAttention
        ? "dirty"
        : "saved";
  const aiGenerated = isAiGeneratedNote(contentOrigin);

  const toggleContentOrigin = () => {
    const next = aiGenerated ? "human" : "ai_generated";
    setContentOrigin(next);
    startContentOriginTransition(async () => {
      try {
        await setNoteContentOrigin({ noteId: note.id, contentOrigin: next });
        feedback.show({
          message: next === "ai_generated"
            ? "已标记为 AI 生成；AI 背景读取会跳过此笔记。"
            : "已标记为人工内容。",
          tone: "success",
        });
      } catch {
        setContentOrigin(aiGenerated ? "ai_generated" : "human");
        feedback.show({ message: "标记失败，请检查网络后重试。", tone: "error" });
      }
    });
  };

  const copyFullNote = async () => {
    const text = [title.trim(), body].filter(Boolean).join("\n\n");
    try {
      await copyText(text);
      feedback.show({ message: "已复制笔记全文", tone: "success" });
    } catch {
      feedback.show({ message: "复制失败，请检查浏览器权限。", tone: "error" });
    }
  };
  const copyCurrentNoteReference = async () => {
    try {
      await copyText(noteReferenceMarkdown(title, `/notes/${note.id}`));
      feedback.show({ message: "已复制笔记引用，可粘贴到笔记、任务或日程", tone: "success" });
    } catch {
      feedback.show({ message: "复制失败，请检查浏览器权限后重试。", tone: "error" });
    }
  };
  const handleImageUploadStatus = useCallback((message: string) => {
    if (!message || message.includes("正在")) return;
    const error = message.includes("失败") || message.includes("不支持") || message.includes("失效") || message.includes("未能");
    feedback.show({ message, tone: error ? "error" : "success" });
  }, [feedback]);
  const startPdfExport = () => setPdfSnapshot({ title: title || "无标题笔记", body });

  const paperMoodPicker = (
    <div role="radiogroup" aria-label="纸面氛围" className="notes-mood-dots flex items-center gap-0.5">
      {PAPER_MOODS.map((mood) => {
        const active = paperMood === mood.id;
        return (
          <button
            key={mood.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={mood.label}
            title={mood.label}
            onClick={() => setPaperMood(mood.id)}
            className="notes-mood-dot-btn pressable inline-flex size-7 items-center justify-center rounded-full max-md:size-9"
            data-active={active || undefined}
          >
            <span
              aria-hidden="true"
              className="notes-mood-dot-swatch"
              style={{ backgroundColor: mood.swatch, borderColor: mood.ring }}
            />
          </button>
        );
      })}
    </div>
  );

  const focusDepthPicker = (
    <div role="group" aria-label="景深聚焦" className="notes-depth-group hidden items-center rounded-[9px] p-0.5 sm:inline-flex">
      {FOCUS_DEPTH_OPTIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={focusDepth === option.id}
          title={option.hint}
          onClick={() => setFocusDepth(option.id)}
          className="notes-depth-pill pressable rounded-[7px] px-2 py-1 text-[12px] font-medium"
          data-active={focusDepth === option.id || undefined}
        >
          {option.label}
        </button>
      ))}
    </div>
  );

  const handleSurfacePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!typingQuiet) return;
    const prev = lastPointerRef.current;
    if (!prev) {
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      return;
    }
    if (Math.hypot(event.clientX - prev.x, event.clientY - prev.y) > 8) {
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      setTypingQuiet(false);
    }
  };

  // Portal existing actions into the document chrome without remounting CodeMirror.
  // Native fullscreen cannot show nodes outside the fullscreen editor surface.
  const headerActions = (
    <div
      className="notes-editor-actions flex min-h-11 flex-wrap items-center gap-1"
      onMouseEnter={() => setTypingQuiet(false)}
      onFocus={() => setTypingQuiet(false)}
    >
      <div role="group" aria-label="笔记阅读方式" data-mode={reading ? "reading" : "editing"} className="notes-mode-control mr-auto flex shrink-0 gap-0.5 md:mr-2">
        <button type="button" aria-label="编辑" aria-pressed={!reading} onClick={() => switchReading(false)} className="pressable inline-flex min-h-8 items-center gap-1 rounded-[7px] px-2 text-[12px] max-md:min-h-10"><PenLine aria-hidden="true" className="size-3.5" /><span className="notes-mode-label">编辑</span></button>
        <button type="button" aria-label="阅读" aria-pressed={reading} onClick={() => switchReading(true)} className="pressable inline-flex min-h-8 items-center gap-1 rounded-[7px] px-2 text-[12px] max-md:min-h-10"><BookOpen aria-hidden="true" className="size-3.5" /><span className="notes-mode-label">阅读</span></button>
      </div>
      <span aria-live="polite" title={statusLabel} className={`notes-save-status sr-only ${saveHasError ? "text-[var(--danger)]" : saveNeedsAttention ? "text-[var(--warning)]" : ""}`}>
        {statusLabel}
      </span>
      {!reading ? focusDepthPicker : null}
      {paperMoodPicker}
      {!reading ? <div ref={setEditorToolsSlot} className="notes-editor-tools-slot flex items-center gap-0.5" /> : null}
      <Button variant={state === "已保存" ? "ghost" : "outline"} size="sm" className="notes-save-button notes-chrome-btn max-md:size-11 max-md:px-0" onClick={() => { flushDraft(); void save(); }} aria-label={`立即保存，当前状态：${statusLabel}`} title={`立即保存（${statusLabel}）`}>
        <SaveIcon aria-hidden="true" className="size-4" /><span className="notes-action-label hidden xl:inline">保存</span>
      </Button>
      <Button variant="ghost" size="sm" className="notes-ai-button notes-chrome-btn max-md:size-11 max-md:px-0" disabled={aiGenerated} onClick={toggleAi} aria-label={aiGenerated ? "AI 生成内容不会作为 AI 上下文读取" : "打开笔记 AI"} title="笔记 AI" aria-pressed={noteAiPanel.isOpen}>
        <Sparkles aria-hidden="true" className="size-4" /><span className="notes-action-label hidden xl:inline">AI</span>
      </Button>
      <Button ref={fullscreenTriggerRef} variant="ghost" size="sm" className="notes-focus-button notes-chrome-btn max-md:size-11 max-md:px-0" onClick={toggleFocusMode} aria-label="进入专注" title="全屏专注（⌘⇧F）">
        <Maximize2 aria-hidden="true" className="size-4" /><span className="notes-action-label hidden lg:inline">全屏</span>
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" className="notes-more-button notes-chrome-btn max-md:size-11" aria-label="更多笔记操作" title="更多笔记操作"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" portalContainer={fullscreenActive ? editorPortalContainer : undefined}>
          <DropdownMenuItem onSelect={() => switchReading(!reading)}>{reading ? <PenLine aria-hidden="true" /> : <BookOpen aria-hidden="true" />}{reading ? "切换到编辑" : "切换到阅读"}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { flushDraft(); void save(); }}><SaveIcon aria-hidden="true" />立即保存</DropdownMenuItem>
          <DropdownMenuItem disabled={aiGenerated} onSelect={toggleAi}><Sparkles aria-hidden="true" />打开笔记 AI</DropdownMenuItem>
          <DropdownMenuItem onSelect={toggleFocusMode}>{fullscreenActive || focusMode ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}{fullscreenActive || focusMode ? "退出全屏专注" : "全屏专注（⌘⇧F）"}</DropdownMenuItem>
          <DropdownMenuSeparator />
          {PAPER_MOODS.map((mood) => (
            <DropdownMenuItem key={mood.id} onSelect={() => setPaperMood(mood.id)}>
              纸面：{mood.label}{paperMood === mood.id ? " ✓" : ""}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {FOCUS_DEPTH_OPTIONS.map((option) => (
            <DropdownMenuItem key={option.id} onSelect={() => setFocusDepth(option.id)}>
              景深：{option.label}{focusDepth === option.id ? " ✓" : ""}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setHistoryRequest(null)}><History aria-hidden="true" />对比与恢复历史版本</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copyCurrentNoteReference()}><Link2 aria-hidden="true" />复制笔记引用</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copyFullNote()}><Copy aria-hidden="true" />复制全文</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => window.open("/api/exports/notes/" + encodeURIComponent(note.id) + "?format=print", "_blank", "noopener,noreferrer")}><Download aria-hidden="true" />打印 / 保存可搜索 PDF</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => {
            const link = document.createElement("a");
            link.href = "/api/exports/notes/" + encodeURIComponent(note.id) + "?format=html";
            link.click();
          }}><Download aria-hidden="true" />下载 HTML</DropdownMenuItem>
          <DropdownMenuItem disabled={isExporting} onSelect={startPdfExport}><Download aria-hidden="true" />{isExporting ? "正在生成 PDF…" : "导出图片式 PDF（兼容）"}</DropdownMenuItem>
          <DropdownMenuItem disabled={isChangingContentOrigin} onSelect={toggleContentOrigin}><Sparkles aria-hidden="true" />{aiGenerated ? "取消 AI 生成标记" : "标记为 AI 生成"}</DropdownMenuItem>
          {titleUndoStack.length ? <DropdownMenuItem onSelect={handleAiUndoTitle}>撤回 AI 标题</DropdownMenuItem> : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  const focusToolbar = (
    <div
      role="toolbar"
      aria-label="专注写作操作"
      className="notes-focus-topbar notes-editor-actions flex min-h-12 w-full items-center justify-end gap-2 px-4 md:px-8"
      onMouseEnter={() => setTypingQuiet(false)}
      onFocus={() => setTypingQuiet(false)}
    >
      <span role="status" aria-live="polite" className={`mr-auto text-[12px] tabular-nums ${saveHasError ? "text-[var(--danger)]" : saveNeedsAttention ? "text-[var(--warning)]" : "notes-paper-muted"}`}>
        {statusLabel}
      </span>
      {focusDepthPicker}
      {paperMoodPicker}
      <div ref={setFocusToolsSlot} className="notes-editor-tools-slot flex items-center gap-0.5" />
      <Button variant="ghost" size="sm" onClick={() => { flushDraft(); void save(); }} aria-label="专注模式立即保存" className="notes-chrome-btn min-h-9 max-md:min-h-11">
        <SaveIcon aria-hidden="true" className="size-4" /><span>保存</span>
      </Button>
      <Button variant="outline" size="sm" onClick={() => void exitFocusAndFullscreen()} aria-label="退出专注模式" className="notes-chrome-btn min-h-9 max-md:min-h-11">
        <Minimize2 aria-hidden="true" className="size-4" /><span>退出全屏</span>
      </Button>
    </div>
  );

  const activeToolsTarget = focusMode || fullscreenActive ? focusToolsSlot : editorToolsSlot;

  return (
    <section
      data-note-editor-id={note.id}
      data-note-mode={reading ? "reading" : "editing"}
      data-focus-mode={focusMode ? "on" : "off"}
      data-paper-mood={paperMood}
      data-typing-quiet={typingQuiet && !saveHasError ? "true" : "false"}
      ref={attachEditorSurface}
      onPointerMove={handleSurfacePointerMove}
      className={`notes-editor-surface flex h-full min-w-0 overflow-hidden motion-reduce:transition-none ${focusMode || isFallbackFullscreen ? "fixed inset-0 z-[80] h-[var(--app-viewport-height)]" : ""}`}
    >
      <div className="notes-editor-canvas flex min-w-0 flex-1 flex-col">
        {focusMode ? focusToolbar : ((!headerActionsHost || fullscreenActive) ? (
          <div className="notes-standalone-header flex shrink-0 items-center justify-end px-5 py-1.5 md:px-8">
            {headerActions}
          </div>
        ) : null)}
        {saveHasError ? (
          <div
            role="alert"
            aria-live="polite"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--separator)] bg-[var(--danger-soft)] px-4 py-[6px] text-[12px] leading-5 text-[var(--danger)]"
          >
            <span>{state === "保存失败"
              ? draftRecoveryUnavailable
                ? "保存失败，浏览器无法保留恢复草稿。请立即复制内容并检查网络。"
                : "保存失败，本标签页的恢复草稿已保留。请检查网络后点击保存。"
              : state === "版本冲突"
                ? "笔记发生版本冲突。已阻止覆盖云端内容，请对比两份版本并手动确认。"
                : statusLabel}</span>
            {state === "保存失败" ? <button type="button" onClick={() => { flushDraft(); void save(); }} className="pressable min-h-8 rounded-[6px] px-2 font-medium underline underline-offset-2">重试保存</button> : null}
            {saveHasError ? <button type="button" onClick={() => void copyFullNote()} className="pressable min-h-8 rounded-[6px] px-2 font-medium underline underline-offset-2">复制当前草稿</button> : null}
            {state === "版本冲突" ? <button type="button" onClick={() => { flushDraft(); setConflictSnapshot({ ...latestContentRef.current, baseRevision: revisionRef.current }); }} className="pressable min-h-8 rounded-[6px] px-2 font-medium underline underline-offset-2">对比并合并版本</button> : null}
          </div>
        ) : null}
        {draftRecoveryUnavailable ? (
          <div role="status" className="flex flex-wrap items-center gap-2 border-b border-[var(--separator)] bg-[var(--warning-soft)] px-4 py-2 text-[12px] text-[var(--warning)]">
            本机恢复草稿不可用，刷新或关闭标签页可能丢失未保存的内容。
            <button type="button" onClick={() => void copyFullNote()} className="pressable min-h-8 px-2 font-medium underline underline-offset-2">复制当前草稿</button>
          </div>
        ) : null}
        <div className="notes-editor-toolbar flex shrink-0 flex-col gap-0">
          <div className="notes-editor-title-row mx-auto flex w-full min-w-0 items-center gap-2">
            {aiGenerated ? <span title="AI 生成内容不会被 AI 读取为背景" className="shrink-0 text-[12px] text-[var(--note-paper-accent,var(--accent))]"><Sparkles aria-label="AI 生成内容" className="size-4" /></span> : null}
            <NoteTitleMotion noteId={note.id} className="flex-1" editableTitle={note.title}><input
              aria-label="笔记标题"
              hidden={reading}
              readOnly={reading}
              value={title}
              onBlur={() => navigatorTitlePublisher.flush()}
              onChange={(event) => {
                const nextTitle = event.target.value;
                titleUndoStackRef.current = [];
                setTitleUndoStack([]);
                setTitle(nextTitle);
                navigatorTitlePublisher.queue(nextTitle);
                dirty(nextTitle, latestContentRef.current.body);
              }}
              className="notes-title-input w-full min-w-0 rounded-[var(--radius-sm)] bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--note-paper-accent,var(--accent))]"
              placeholder="无标题笔记"
            />
            {reading ? <h1 className="notes-reading-title min-w-0 break-words">{title || "无标题笔记"}</h1> : null}</NoteTitleMotion>
          </div>
        </div>
        {/* Keep CodeMirror and its undo/selection/scroll state mounted in both views. */}
        <div hidden={reading} className="notes-document-body min-h-0 flex-1 overflow-hidden">
          <VisualMarkdownEditor
            markdown={body}
            contentRevision={bodyRevision}
            noteId={note.id}
            onEditorReady={onEditorReady}
            onPositionIntent={interruptEditorRestore}
            onPositionChange={rememberPosition}
            onImageUploadStatus={handleImageUploadStatus}
            onOpenAi={aiGenerated ? undefined : openAi}
            onSelectionChange={setSelection}
            onChange={handleBodyChange}
            focusDepth={focusDepth}
            typewriterScroll={focusDepth !== "full" || focusMode}
            onTypingActivity={handleTypingActivity}
            controlsPortalTarget={activeToolsTarget}
            saveStatusLabel={statusLabel}
            saveStatusTone={saveTone}
          />
        </div>
        {reading ? <div className="notes-document-body min-h-0 flex-1 overflow-hidden"><NoteReadingView body={body} paneRef={readingPaneRef} onScroll={rememberReading} /></div> : null}
      </div>
      {headerActionsHost?.target && headerActionsHost.showEditorActions && !fullscreenActive && !focusMode ? createPortal(headerActions, headerActionsHost.target) : null}
      {(!focusMode && paneActive && !aiGenerated && (aiVisited || noteAiPanel.isOpen || selection)) ? <NoteAiAssistant
        key={note.id}
        open={aiGenerated ? false : noteAiPanel.isOpen}
        onOpen={openAi}
        onClose={noteAiPanel.close}
        noteId={note.id}
        title={title}
        bodyMarkdown={body}
        defaultModel={noteAiDefaultModel}
        getRevision={() => revisionRef.current}
        onPrepareApply={prepareAiApply}
        loadPreferences={loadAiPreferences}
        selection={selection}
        onClearSelection={() => setSelection(null)}
        onReplaceNote={(suggestion) => {
          replaceBody(suggestion);
          dirty(title, suggestion);
        }}
        onReplaceTitle={handleAiReplaceTitle}
        onInsertNote={(suggestion) => {
          const nextBody = `${body}${body.trim() ? "\n\n" : ""}${suggestion}`;
          replaceBody(nextBody);
          dirty(title, nextBody);
        }}
      /> : null}
      {historyRequest !== undefined ? <NoteVersionHistory
        key={historyRequest ?? "history"}
        noteId={note.id}
        currentTitle={title}
        currentBody={body}
        initialVersionId={historyRequest}
        onApply={applyHistoricalDraft}
        onClose={() => setHistoryRequest(undefined)}
      /> : null}
      {conflictSnapshot ? <NoteConflictResolver
        noteId={note.id}
        localSnapshot={conflictSnapshot}
        onApply={applyConflictResolution}
        onClose={() => setConflictSnapshot(null)}
      /> : null}
      {pdfSnapshot ? (
        <article ref={pdfPreviewRef} className="note-pdf-export-preview fixed -left-[10000px] top-0 w-[794px] bg-[var(--surface-canvas)] p-12 text-[15px]">
          <h1 className="mb-7 text-3xl font-semibold text-[var(--text-primary)]">{pdfSnapshot.title}</h1>
          <MarkdownDocument body={pdfSnapshot.body} />
        </article>
      ) : null}
    </section>
  );
}
