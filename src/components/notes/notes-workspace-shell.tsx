"use client";

import { workbenchDragMime } from "@/features/workbench/contracts";
import { publishOperationReceipt } from "@/features/workbench/operation-contracts";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  Folder,
  FolderPlus,
  Menu,
  MoreHorizontal,
  Star,
  Trash2,
} from "lucide-react";
import { NewNoteSubmitButton } from "@/components/notes/new-note-submit-button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { createFolder, createNoteInFolder, moveFolder, moveNote, openDailyNote, renameFolder } from "@/features/notes/actions";
import { notesDragAutoScrollDelta } from "@/features/notes/drag-auto-scroll";
import { canMoveFolderTo, expandedFolderPath, visibleExpandedFolders } from "@/features/notes/folder-tree";
import { isNotesSearchShortcut } from "@/features/notes/search-shortcut";
import { lastNotesListSessionKey, notesListHref } from "@/features/notes/navigation";
import { loadWorkspaceSession } from "@/lib/workspace-session";
import { captureWorkspaceScope, useWorkspaceResourceLease } from "@/lib/workspace-resource-cache";
import { notesWorkspaceResource } from "@/features/notes/workspace-resource";
import { NotesNavigationContext } from "./notes-navigation-context";
import { releaseMobileBackLayerForNavigation } from "@/lib/mobile/use-mobile-back-layer";

export type NotesNavigatorFolder = { id: string; name: string; parent_id: string | null };
export type NotesNavigatorNote = { id: string; title: string; folder_id: string | null; updated_at: string; content_origin: string | null; mutation_revision?: number };
type DraggedNavigatorItem = { kind: "note" | "folder"; id: string; title: string; parentId: string | null; mutation_revision?: number };

function NotesNavigator({ folders, notes, documentView, onNavigate }: { folders: NotesNavigatorFolder[]; notes: NotesNavigatorNote[]; documentView?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const activeNoteId = /^\/notes\/([0-9a-f-]{36})$/i.exec(pathname)?.[1] ?? null;
  const notesResource = useWorkspaceResourceLease(notesWorkspaceResource);
  const searchParams = useSearchParams();
  const router = useRouter();
  const closeForNavigation = (href: string) => {
    if (!onNavigate) return;
    if (new URL(href, window.location.href).href !== window.location.href) releaseMobileBackLayerForNavigation("sheet");
    onNavigate();
  };
  const selectedFolderId = searchParams.get("folder");
  const activeView = searchParams.get("view");
  const [expanded, setExpanded] = useState<Set<string>>(() => expandedFolderPath(folders, selectedFolderId));
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [creatingIn, setCreatingIn] = useState<string | null | undefined>(undefined);
  const [folderName, setFolderName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [optimisticMove, setOptimisticMove] = useState<{ item: DraggedNavigatorItem; targetId: string | null } | null>(null);
  const [dragging, setDragging] = useState<DraggedNavigatorItem | null>(null);
  const [dropTarget, setDropTarget] = useState<string | "root" | null>(null);
  const [notice, setNotice] = useState("");
  const [, startTransition] = useTransition();
  const treeScrollRef = useRef<HTMLDivElement>(null);
  const dragPointerYRef = useRef<number | null>(null);
  const dragScrollFrameRef = useRef<number | null>(null);

  const stopDragAutoScroll = () => {
    dragPointerYRef.current = null;
    if (dragScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(dragScrollFrameRef.current);
      dragScrollFrameRef.current = null;
    }
  };
  const updateDragAutoScroll = (pointerY: number) => {
    dragPointerYRef.current = pointerY;
    if (dragScrollFrameRef.current !== null) return;
    const scroll = () => {
      const container = treeScrollRef.current;
      const currentPointerY = dragPointerYRef.current;
      if (!container || currentPointerY === null) { stopDragAutoScroll(); return; }
      const bounds = container.getBoundingClientRect();
      const delta = notesDragAutoScrollDelta(currentPointerY, bounds.top, bounds.bottom);
      if (!delta) { dragScrollFrameRef.current = null; return; }
      const before = container.scrollTop;
      container.scrollTop += delta;
      if (container.scrollTop === before) { dragScrollFrameRef.current = null; return; }
      dragScrollFrameRef.current = window.requestAnimationFrame(scroll);
    };
    dragScrollFrameRef.current = window.requestAnimationFrame(scroll);
  };
  useEffect(() => () => stopDragAutoScroll(), []);

  const navigatorFolders = useMemo(() => optimisticMove?.item.kind === "folder"
    ? folders.map((folder) => folder.id === optimisticMove.item.id ? { ...folder, parent_id: optimisticMove.targetId } : folder)
    : folders, [folders, optimisticMove]);
  const navigatorNotes = useMemo(() => optimisticMove?.item.kind === "note"
    ? notes.map((note) => note.id === optimisticMove.item.id ? { ...note, folder_id: optimisticMove.targetId } : note)
    : notes, [notes, optimisticMove]);

  const children = useMemo(() => {
    const map = new Map<string | null, NotesNavigatorFolder[]>();
    navigatorFolders.forEach((folder) => {
      const siblings = map.get(folder.parent_id);
      if (siblings) siblings.push(folder);
      else map.set(folder.parent_id, [folder]);
    });
    return map;
  }, [navigatorFolders]);

  const notesByFolder = useMemo(() => {
    const map = new Map<string | null, NotesNavigatorNote[]>();
    navigatorNotes.forEach((note) => {
      const siblings = map.get(note.folder_id);
      if (siblings) siblings.push(note);
      else map.set(note.folder_id, [note]);
    });
    return map;
  }, [navigatorNotes]);

  // Compute live recursive folder counts from the loaded navigator snapshot.
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const visit = (folderId: string, seen: Set<string>): number => {
      if (counts.has(folderId)) return counts.get(folderId)!;
      if (seen.has(folderId)) return 0;
      seen.add(folderId);
      let total = notesByFolder.get(folderId)?.length ?? 0;
      for (const child of children.get(folderId) ?? []) {
        total += visit(child.id, seen);
      }
      counts.set(folderId, total);
      return total;
    };
    for (const folder of navigatorFolders) visit(folder.id, new Set());
    return counts;
  }, [children, navigatorFolders, notesByFolder]);

  const openFolders = useMemo(
    () => visibleExpandedFolders(navigatorFolders, expanded, selectedFolderId, collapsed),
    [collapsed, expanded, navigatorFolders, selectedFolderId],
  );

  const toggle = (id: string) => setExpanded((current) => {
    const next = new Set(current);
    if (openFolders.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleFolder = (id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (openFolders.has(id)) next.add(id); else next.delete(id);
      return next;
    });
    toggle(id);
  };
  const createFolderInline = () => {
    const name = folderName.trim();
    if (!name) { setCreatingIn(undefined); return; }
    const form = new FormData();
    form.set("name", name);
    if (creatingIn) form.set("parent_id", creatingIn);
    startTransition(async () => {
      await createFolder(form);
      setExpanded((current) => new Set(creatingIn ? [...current, creatingIn] : current));
      setCreatingIn(undefined);
      setFolderName("");
      router.refresh();
    });
  };
  const commitRename = (folder: NotesNavigatorFolder) => {
    const name = renameValue.trim();
    if (!name || name === folder.name) { setRenaming(null); return; }
    const form = new FormData();
    form.set("folder_id", folder.id);
    form.set("name", name);
    startTransition(async () => { await renameFolder(form); setRenaming(null); router.refresh(); });
  };
  const createNoteForFolder = (folder: NotesNavigatorFolder) => {
    const form = new FormData();
    form.set("folder_id", folder.id);
    form.set("client_note_id", crypto.randomUUID());
    setNotice(`正在在文件夹“${folder.name}”中新建文档`);
    startTransition(async () => { await createNoteInFolder(form); });
  };
  const beginDrag = (event: React.DragEvent<HTMLElement>, item: DraggedNavigatorItem) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", item.id);
    if (item.kind === "note") event.dataTransfer.setData(workbenchDragMime, JSON.stringify({ kind: "note", id: item.id }));
    setDragging(item);
    setNotice(`正在移动${item.kind === "note" ? "文档" : "文件夹"}“${item.title}”`);
  };
  const canDropOn = (targetId: string | null) => {
    if (!dragging) return false;
    if (dragging.kind === "note") return dragging.parentId !== targetId;
    return targetId ? canMoveFolderTo(navigatorFolders, dragging.id, targetId) : dragging.parentId !== null;
  };
  const clearDrag = () => { stopDragAutoScroll(); setDragging(null); setDropTarget(null); };
  const moveDraggedTo = (targetId: string | null, targetName: string) => {
    const item = dragging;
    if (!item || !canDropOn(targetId)) { clearDrag(); return; }
    setOptimisticMove({ item, targetId });
    if (targetId) setExpanded((current) => new Set([...current, targetId]));
    clearDrag();
    setNotice(`正在将“${item.title}”移至${targetName}…`);
    const form = new FormData();
    form.set(item.kind === "note" ? "note_id" : "folder_id", item.id);
    form.set(item.kind === "note" ? "folder_id" : "parent_id", targetId ?? "");
    if (item.kind === "note") form.set("expected_revision", String(item.mutation_revision ?? ""));
    const current = captureWorkspaceScope();
    startTransition(async () => {
      let committed = false;
      try {
        if (item.kind === "note") {
          const result = await moveNote(form);
          if (current() && result.receiptId) publishOperationReceipt({ receiptId: result.receiptId, message: "笔记归属已更新" });
        } else {
          await moveFolder(form);
        }
        committed = true;
        if (!current()) return;
        notesResource.invalidate();
        await notesResource.revalidate({ force: true });
        if (!current()) return;
        setOptimisticMove(null);
        setNotice(`已将“${item.title}”移至${targetName}`);
      } catch {
        if (!current()) return;
        if (committed) { setNotice(`已将“${item.title}”移至${targetName}；列表暂未重新读取，请稍后重试。`); return; }
        setOptimisticMove(null);
        setNotice(`未能移动“${item.title}”，已恢复原位置。`);
      }
    });
  };

  const createFolderRow = (parentId: string | null, depth: number) => creatingIn === parentId ? (
    <form
      onSubmit={(event) => { event.preventDefault(); createFolderInline(); }}
      className="flex h-11 items-center gap-1.5 px-2 md:h-[32px]"
      style={{ paddingLeft: `${12 + depth * 14}px` }}
    >
      <Folder className="size-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
      <input
        aria-label="文件夹名称"
        autoFocus
        value={folderName}
        onChange={(event) => setFolderName(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") { setCreatingIn(undefined); setFolderName(""); } }}
        placeholder="输入文件夹名…"
        className="h-6 min-w-0 flex-1 border-b border-[var(--accent)] bg-transparent px-0 text-[13px] text-[var(--text-primary)] outline-none"
      />
    </form>
  ) : null;

  const renderFolderTree = (parentId: string | null, depth = 0): React.ReactNode => (
    <>
      {(children.get(parentId) ?? []).map((folder) => {
        const childFolders = children.get(folder.id) ?? [];
        const hasChildren = childFolders.length > 0;
        const isOpen = openFolders.has(folder.id);
        const count = folderCounts.get(folder.id) ?? 0;
        const active = selectedFolderId === folder.id;
        return (
          <div key={folder.id}>
            <div
              draggable={renaming !== folder.id}
              onDragStart={(event) => beginDrag(event, { kind: "folder", id: folder.id, title: folder.name, parentId: folder.parent_id })}
              onDragEnd={clearDrag}
              onDragOver={(event) => {
                if (!dragging) return;
                updateDragAutoScroll(event.clientY);
                if (!canDropOn(folder.id)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDropTarget(folder.id);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node) && dropTarget === folder.id) setDropTarget(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                event.stopPropagation();
                moveDraggedTo(folder.id, `文件夹“${folder.name}”`);
              }}
              className={`group flex h-11 items-center rounded-[9px] pr-1 transition-colors md:h-[32px] ${
                dropTarget === folder.id
                  ? "bg-[color-mix(in_srgb,var(--accent)_9%,transparent)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--accent)_36%,transparent)]"
                  : ""
              }`}
              style={{ paddingLeft: `${depth * 14}px` }}
            >
              <button
                type="button"
                onClick={() => hasChildren && toggleFolder(folder.id)}
                aria-label={hasChildren ? `${isOpen ? "收起" : "展开"} ${folder.name}` : undefined}
                aria-expanded={hasChildren ? isOpen : undefined}
                tabIndex={hasChildren ? 0 : -1}
                className={`pressable flex size-11 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] md:size-5 ${
                  hasChildren ? "hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]" : "pointer-events-none opacity-0"
                }`}
              >
                {hasChildren ? (isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />) : null}
              </button>
              {renaming === folder.id ? (
                <input
                  aria-label="文件夹名称"
                  autoFocus
                  value={renameValue}
                  onChange={(event) => setRenameValue(event.target.value)}
                  onBlur={() => commitRename(folder)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitRename(folder);
                    if (event.key === "Escape") setRenaming(null);
                  }}
                  className="h-6 min-w-0 flex-1 border-b border-[var(--accent)] bg-transparent px-1 text-[13px] text-[var(--text-primary)] outline-none"
                />
              ) : (
                <Link
                  onNavigate={() => closeForNavigation(`/notes?folder=${folder.id}`)}
                  href={`/notes?folder=${folder.id}`}
                  className={`flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[8px] px-1.5 text-[13px] transition-colors ui-transition md:h-8 ${
                    active
                      ? "bg-[var(--notes-nav-active)] font-medium text-[var(--text-primary)] [&>svg]:text-[var(--accent)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--notes-nav-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Folder className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                  <span className="notes-folder-count shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">{count}</span>
                </Link>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="pressable flex size-11 shrink-0 items-center justify-center rounded-[7px] text-[var(--text-tertiary)] opacity-100 hover:bg-[var(--notes-nav-hover)] hover:text-[var(--text-primary)] focus-visible:opacity-100 md:size-6 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                    aria-label={`管理文件夹 ${folder.name}`}
                  >
                    <MoreHorizontal className="size-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => { setRenaming(folder.id); setRenameValue(folder.name); }}>重命名</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { setCreatingIn(folder.id); setFolderName(""); setExpanded((current) => new Set([...current, folder.id])); }}>新建子文件夹</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => createNoteForFolder(folder)}>在此新建文档</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {isOpen ? (
              <>
                {renderFolderTree(folder.id, depth + 1)}
                {createFolderRow(folder.id, depth + 1)}
              </>
            ) : null}
          </div>
        );
      })}
      {parentId === null ? createFolderRow(null, 0) : null}
    </>
  );

  const navLinkClass = (active: boolean) =>
    `pressable flex h-11 md:h-[34px] items-center gap-2.5 rounded-[9px] px-2.5 text-[13px] transition-colors ui-transition focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)] ${
      active
        ? "bg-[var(--notes-nav-active)] font-medium text-[var(--text-primary)] [&>svg]:text-[var(--accent)]"
        : "text-[var(--text-secondary)] hover:bg-[var(--notes-nav-hover)] hover:text-[var(--text-primary)]"
    }`;

  return (
    <div className="notes-navigator flex h-full min-h-0 flex-col px-3 pb-3 pt-[calc(env(safe-area-inset-top)+0.875rem)]">
      <div className="mb-3 flex items-center gap-2">
        <form action={createNoteInFolder} className={onNavigate ? "mr-[56px] min-w-0 flex-1" : "min-w-0 flex-1"}>
          <input type="hidden" name="folder_id" value={selectedFolderId ?? ""} />
          <NewNoteSubmitButton
            labelText="新建文档"
            className={`notes-sidebar-create-btn w-full justify-center rounded-[10px] font-medium ${onNavigate ? "size-11 w-full" : "h-[38px]"}`}
          />
        </form>
      </div>

      <nav className="space-y-0.5" aria-label="笔记视图">
        <Link onNavigate={() => closeForNavigation("/notes")} href="/notes" className={navLinkClass(pathname === "/notes" && !selectedFolderId && !activeView)}>
          <FileText className="size-4 shrink-0 opacity-80" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">全部文档</span>
          <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">{navigatorNotes.length}</span>
        </Link>
        <Link onNavigate={() => closeForNavigation("/notes?view=recent")} href="/notes?view=recent" className={navLinkClass(activeView === "recent")}>
          <Clock3 className="size-4 shrink-0 opacity-80" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">最近编辑</span>
        </Link>
        <Link onNavigate={() => closeForNavigation("/notes?view=favorites")} href="/notes?view=favorites" className={navLinkClass(activeView === "favorites")}>
          <Star className="size-4 shrink-0 opacity-80" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">置顶与星标</span>
        </Link>
        <form action={openDailyNote}>
          <button type="submit" className={`${navLinkClass(false)} w-full text-left`}>
            <CalendarDays className="size-4 shrink-0 opacity-80" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">今日日记</span>
          </button>
        </form>
      </nav>

      <div className="mt-5 flex min-h-0 flex-1 flex-col">
        <div className="mb-1.5 flex h-7 items-center justify-between px-2">
          <span className="text-[12px] font-medium text-[var(--text-tertiary)]">文件夹</span>
          <button
            type="button"
            onClick={() => { setCreatingIn(null); setFolderName(""); }}
            className="pressable inline-flex size-11 items-center justify-center rounded-[7px] text-[var(--text-tertiary)] hover:bg-[var(--notes-nav-hover)] hover:text-[var(--text-primary)] md:size-7"
            aria-label="新建根文件夹"
            title="新建文件夹"
          >
            <FolderPlus className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <div
          ref={treeScrollRef}
          onDragOver={(event) => {
            if (!dragging) return;
            updateDragAutoScroll(event.clientY);
            if (event.target !== event.currentTarget || !canDropOn(null)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropTarget("root");
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              stopDragAutoScroll();
              if (dropTarget === "root") setDropTarget(null);
            }
          }}
          onDrop={(event) => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            moveDraggedTo(null, "根目录");
          }}
          className={`workspace-scroll min-h-0 flex-1 overflow-y-auto rounded-[9px] ${
            dropTarget === "root"
              ? "bg-[color-mix(in_srgb,var(--accent)_6%,transparent)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--accent)_28%,transparent)]"
              : ""
          }`}
        >
          {navigatorFolders.length || creatingIn !== undefined ? (
            renderFolderTree(null)
          ) : (
            <p className="px-2.5 py-2 text-[12px] leading-5 text-[var(--text-tertiary)]">暂无文件夹，点击右上角新建。</p>
          )}
          {documentView && navigatorNotes.length > 0 ? (
            <div className="mt-4 border-t border-[var(--notes-sidebar-sep)] pt-3">
              <p className="mb-1 px-2 text-[12px] font-medium text-[var(--text-tertiary)]">最近文档</p>
              <div className="space-y-0.5">
                {(() => {
                  const activeItem = activeNoteId ? navigatorNotes.find((item) => item.id === activeNoteId) : undefined;
                  const recentList = activeItem
                    ? [activeItem, ...navigatorNotes.filter((item) => item.id !== activeItem.id).slice(0, 4)]
                    : navigatorNotes.slice(0, 5);
                  return recentList.map((item) => (
                    <Link
                      key={item.id}
                      href={`/notes/${item.id}`}
                      onNavigate={() => closeForNavigation(`/notes/${item.id}`)}
                      className={navLinkClass(activeNoteId === item.id)}
                    >
                      <FileText className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{item.title || "无标题笔记"}</span>
                    </Link>
                  ));
                })()}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-3 border-t border-[var(--notes-sidebar-sep)] pt-2">
        <Link onNavigate={() => closeForNavigation("/notes/trash")} href="/notes/trash" className={navLinkClass(pathname === "/notes/trash")}>
          <Trash2 className="size-4 shrink-0 opacity-75" aria-hidden="true" />
          <span>回收站</span>
        </Link>
      </div>
      <p aria-live="polite" className="sr-only">{notice}</p>
    </div>
  );
}

export function NotesWorkspaceShell({ folders, notes, children, documentView }: { folders: NotesNavigatorFolder[]; notes: NotesNavigatorNote[]; children: React.ReactNode; documentView?: boolean }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navigatorWidth, setNavigatorWidth] = useState(252);
  const navigatorWidthRef = useRef(252);
  const pathname = usePathname();
  const isEditorRoute = documentView ?? /^\/notes\/[0-9a-f-]{36}$/i.test(pathname);
  const router = useRouter();
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (!isNotesSearchShortcut(event) || document.querySelector('[role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      const input = document.getElementById("notes-library-search");
      if (input instanceof HTMLInputElement) { input.focus(); return; }
      const href = notesListHref(loadWorkspaceSession(lastNotesListSessionKey));
      const url = new URL(href, window.location.origin);
      url.searchParams.set("focusSearch", "1");
      router.push(`${url.pathname}${url.search}`);
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [router]);
  useEffect(() => {
    const restore = window.setTimeout(() => {
      try {
        const saved = localStorage.getItem("personal-os:notes-navigator-width:v1");
        const stored = saved?.trim() ? Number(saved) : NaN;
        if (Number.isFinite(stored) && stored > 0) {
          const next = Math.max(220, Math.min(340, stored));
          navigatorWidthRef.current = next;
          setNavigatorWidth(next);
        }
      } catch { /* Keep the useful default when storage is unavailable. */ }
    }, 0);
    return () => window.clearTimeout(restore);
  }, []);
  const resizeNavigator = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = navigatorWidthRef.current;
    const onMove = (move: PointerEvent) => {
      const next = Math.max(220, Math.min(340, startWidth + move.clientX - startX));
      navigatorWidthRef.current = next;
      setNavigatorWidth(next);
    };
    const onEnd = () => {
      try { localStorage.setItem("personal-os:notes-navigator-width:v1", String(Math.round(navigatorWidthRef.current))); } catch { /* no-op */ }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd, { once: true });
  };
  const resetNavigator = () => {
    navigatorWidthRef.current = 252;
    setNavigatorWidth(252);
    try { localStorage.removeItem("personal-os:notes-navigator-width:v1"); } catch { /* no-op */ }
  };

  return (
    <NotesNavigationContext value={() => setMobileOpen(true)}>
      <section className="notes-workspace-shell flex h-[calc(var(--app-viewport-height)-var(--toolbar-height)-var(--tab-bar-height))] min-h-0 overflow-hidden">
        <aside style={{ width: navigatorWidth }} className="notes-navigator-panel relative hidden h-full shrink-0 md:block">
          <NotesNavigator folders={folders} notes={notes} documentView={isEditorRoute} />
          <button
            type="button"
            onPointerDown={resizeNavigator}
            onDoubleClick={resetNavigator}
            className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none"
            aria-label="调整笔记导航宽度，双击恢复默认"
          />
        </aside>
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" showCloseButton className="notes-navigation-sheet w-[min(88vw,320px)] p-0">
            <SheetTitle className="sr-only">笔记文件</SheetTitle>
            <NotesNavigator folders={folders} notes={notes} documentView={isEditorRoute} onNavigate={() => setMobileOpen(false)} />
          </SheetContent>
        </Sheet>
        <div className="notes-workspace-stage relative min-w-0 flex-1">
          {isEditorRoute ? null : (
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="notes-folder-trigger pressable absolute left-3 top-2.5 z-10 flex h-11 items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--separator)] bg-[var(--note-paper-warm,#FAF8F3)] px-3 text-[13px] font-medium text-[var(--text-secondary)] md:hidden"
              aria-label="打开笔记文件"
            >
              <Menu className="size-4" aria-hidden="true" />文件夹
            </button>
          )}
          <div className="notes-workspace-paper h-full min-h-0 overflow-hidden">
            {children}
          </div>
        </div>
      </section>
    </NotesNavigationContext>
  );
}
