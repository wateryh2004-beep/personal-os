"use client";

import "./note-document-shell.css";
import dynamic from "next/dynamic";
import { useWorkbenchActive, WorkbenchActivityContext } from "@/components/workbench/workbench-activity";
import Link from "next/link";
import { Inspector } from "@/components/shared/inspector";
import { useWorkspacePanel } from "@/components/layout/workspace-panel-provider";
import { lastNotesListSessionKey, notesListHref } from "@/features/notes/navigation";
import { loadWorkspaceSession } from "@/lib/workspace-session";
import { useRouter } from "next/navigation";
import { ChevronLeft, PanelRight, ExternalLink, Download, RefreshCw, PanelLeft } from "lucide-react";
import { useContext, useEffect, useMemo, useState } from "react";
import { noteAttachmentUrl, notePdfAttachments, type NoteAttachment } from "@/features/notes/attachments";
import type { PaperMood } from "@/features/notes/editor/paper-mood";
import { NotePaperMotion, NotesSurfaceMotion } from "./notes-motion";
import { NotesNavigationContext } from "./notes-navigation-context";
import { NoteHeaderActionsContext } from "./note-header-actions-context";

const FilePdfPreview = dynamic(() => import("@/components/files/file-pdf-preview").then((module) => module.FilePdfPreview), { ssr: false });

export function NoteDocumentShell({ noteId, editor, inspector, attachments = [], location }: {
  noteId: string; editor: React.ReactNode; inspector: React.ReactNode; attachments?: NoteAttachment[]; location?: { href: string; label: string };
}) {
  const paneActive = useWorkbenchActive();
  const pdfs = notePdfAttachments(attachments);
  const [view, setView] = useState<"markdown" | "pdf">(pdfs[0]?.role === "primary_pdf" ? "pdf" : "markdown");
  const [editorVisited, setEditorVisited] = useState(view === "markdown");
  const [pdfVisited, setPdfVisited] = useState(view === "pdf");
  const [readerVersion, setReaderVersion] = useState(0);
  const [pdfId, setPdfId] = useState(pdfs[0]?.id ?? "");
  const selectedPdf = pdfs.find((file) => file.id === pdfId) ?? pdfs[0];
  const noteInspector = useWorkspacePanel(`note-inspector:${noteId}`);
  const router = useRouter();
  const openNavigation = useContext(NotesNavigationContext);
  const [headerActionsTarget, setHeaderActionsTarget] = useState<HTMLDivElement | null>(null);
  const [paperMood, setPaperMood] = useState<PaperMood>("warm");
  const [typingQuiet, setTypingQuiet] = useState(false);

  const headerContextValue = useMemo(() => ({
    target: headerActionsTarget,
    showEditorActions: view === "markdown" || !selectedPdf,
    setPaperMood,
    setTypingQuiet,
  }), [headerActionsTarget, selectedPdf, view]);

  useEffect(() => {
    const restore = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail?.noteId !== noteId) return;
      if (event.detail.view === "pdf") {
        const pdf = pdfs.find((file) => file.id === event.detail.documentId) ?? (!event.detail.documentId ? selectedPdf : undefined);
        if (!pdf) return;
        setPdfId(pdf.id); setPdfVisited(true); setView("pdf");
      } else if (event.detail.view === "markdown") { setEditorVisited(true); setView("markdown"); }
    };
    window.addEventListener("personal-os:restore-note-reader", restore);
    return () => window.removeEventListener("personal-os:restore-note-reader", restore);
  }, [noteId, pdfs, selectedPdf]);

  const returnToNotesList = () => {
    const session = loadWorkspaceSession<{ href?: string }>(lastNotesListSessionKey);
    router.replace(notesListHref(session), { scroll: false, transitionTypes: ["note-return"] });
  };

  return (
    <NotesSurfaceMotion><NoteHeaderActionsContext.Provider value={headerContextValue}><section
      data-note-document-id={noteId}
      data-note-paper={noteId}
      data-note-reader-view={view}
      data-paper-mood={paperMood}
      data-typing-quiet={typingQuiet ? "true" : "false"}
      className="notes-document-shell relative flex h-full min-h-0 overflow-hidden"
    >
      <NotePaperMotion noteId={noteId} />
      <div className="notes-document-main relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          className="notes-document-location flex h-12 shrink-0 items-center gap-1 px-3"
          onMouseEnter={() => setTypingQuiet(false)}
          onFocus={() => setTypingQuiet(false)}
        >
          <button
            type="button"
            onClick={returnToNotesList}
            className="notes-chrome-icon-btn pressable pointer-events-auto inline-flex size-9 items-center justify-center rounded-[var(--radius-md)] max-md:size-11"
            aria-label="返回笔记列表"
          >
            <ChevronLeft className="size-[18px]" aria-hidden="true" />
          </button>
          {openNavigation ? <button type="button" onClick={openNavigation} aria-label="打开笔记文件" className="notes-chrome-icon-btn pressable inline-flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] md:hidden"><PanelLeft aria-hidden="true" className="size-[18px]" /></button> : null}
          <nav aria-label="文档位置" className="min-w-0 flex-1">
            {location ? <Link href={location.href} title={location.label} aria-label={`返回文件夹：${location.label}`} className="notes-location-crumb block truncate rounded-[var(--radius-sm)] py-2 text-[12px] leading-7 focus-visible:outline-2 focus-visible:outline-[var(--note-paper-accent,var(--accent))]">{location.label}</Link> : null}
          </nav>
          <div ref={setHeaderActionsTarget} className="notes-header-actions flex min-w-0 shrink-0 items-center gap-1" data-note-header-actions />
          <button
            type="button"
            onClick={noteInspector.toggle}
            aria-pressed={noteInspector.isOpen}
            aria-label={noteInspector.isOpen ? "关闭笔记详情" : "打开笔记详情"}
            title="文档详情与双向关联"
            className={`notes-chrome-icon-btn pressable pointer-events-auto inline-flex size-9 items-center justify-center rounded-[8px] max-md:size-11 ${noteInspector.isOpen ? "is-active" : ""}`}
          >
            <PanelRight className="size-4" aria-hidden="true" />
          </button>
        </div>
        {pdfs.length > 0 ? <div className="flex h-11 shrink-0 items-center gap-1 border-b border-[var(--note-paper-sep,var(--separator))] px-3 md:px-6" role="group" aria-label="文档阅读方式">
          <button type="button" aria-pressed={view === "markdown"} onClick={() => { setEditorVisited(true); setView("markdown"); }} className={`pressable rounded-[8px] px-3 py-1.5 text-[12px] ${view === "markdown" ? "bg-[var(--note-paper-accent-soft,var(--surface-selected))] text-[var(--note-paper-accent,var(--accent))]" : "notes-paper-muted hover:bg-[var(--note-paper-hover,var(--surface-hover))]"}`}>正文</button>
          <button type="button" aria-pressed={view === "pdf"} onClick={() => { setPdfVisited(true); setView("pdf"); }} className={`pressable rounded-[8px] px-3 py-1.5 text-[12px] ${view === "pdf" ? "bg-[var(--note-paper-accent-soft,var(--surface-selected))] text-[var(--note-paper-accent,var(--accent))]" : "notes-paper-muted hover:bg-[var(--note-paper-hover,var(--surface-hover))]"}`}>PDF</button>
          <span className="notes-paper-muted ml-2 hidden truncate text-[12px] sm:block">{selectedPdf?.role === "pdf_snapshot" ? "飞书导入时的原始排版" : selectedPdf?.title}</span>
        </div> : null}
        {/* Keep the editor mounted so drafts and in-flight autosaves survive view changes. */}
        <div className="notes-document-editor-slot min-h-0 flex-1" hidden={view === "pdf" && !!selectedPdf}><WorkbenchActivityContext.Provider value={paneActive && (view === "markdown" || !selectedPdf)}>{editorVisited || !selectedPdf ? editor : null}</WorkbenchActivityContext.Provider></div>
        {/* Internal document tabs retain the visited reader; only the outer pane pauses its session. */}
        {pdfVisited && selectedPdf ? <div hidden={view !== "pdf"} className="notes-document-pdf-pane flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--separator)] px-3 py-2 text-[12px]">
            {pdfs.length > 1 ? <select aria-label="选择 PDF" value={selectedPdf.id} onChange={(event) => setPdfId(event.target.value)} className="ui-field min-w-0 max-w-full flex-1 rounded-[8px] bg-[var(--surface-control)] px-2 py-1.5 text-[var(--text-primary)]">{pdfs.map((pdf) => <option key={pdf.id} value={pdf.id}>{pdf.title}</option>)}</select> : <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">{selectedPdf.original_filename}</span>}
            <button type="button" onClick={() => setReaderVersion((version) => version + 1)} aria-label="重新加载 PDF" className="pressable inline-flex size-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"><RefreshCw className="size-3.5" aria-hidden="true" /></button>
            <a href={`/api/files/${selectedPdf.id}/preview`} target="_blank" rel="noopener noreferrer" className="pressable inline-flex items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-[var(--accent)] hover:bg-[var(--accent-soft)]"><ExternalLink className="size-3.5" aria-hidden="true" />独立窗口</a>
            <a href={noteAttachmentUrl(selectedPdf.id)} className="pressable inline-flex items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-[var(--accent)] hover:bg-[var(--accent-soft)]"><Download className="size-3.5" aria-hidden="true" />下载</a>
          </div>
          <div className="notes-document-pdf-slot min-h-0 min-w-0 flex-1 overflow-hidden p-3"><FilePdfPreview key={`${selectedPdf.id}:${readerVersion}`} documentId={selectedPdf.id} title={selectedPdf.title} active={paneActive} embedded persistProgress /></div>
          <p className="shrink-0 px-3 py-1.5 text-[12px] text-[var(--text-tertiary)]">若浏览器无法显示 PDF，可在独立窗口阅读或下载。PDF 原件不会随正文编辑而改变。</p>
        </div> : null}
      </div>
      <Inspector
        open={noteInspector.isOpen}
        title="详情与关联"
        onClose={noteInspector.close}
        className="notes-inspector"
      >
        {inspector}
      </Inspector>
    </section></NoteHeaderActionsContext.Provider></NotesSurfaceMotion>
  );
}
