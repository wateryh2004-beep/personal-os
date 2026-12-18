"use client";

import { captureWorkspaceScope, useWorkspaceResourceLease } from "@/lib/workspace-resource-cache";
import Link from "next/link";
import { WorkbenchRecord, useWorkbench } from "@/components/workbench/workbench-record";
import { publishOperationReceipt } from "@/features/workbench/operation-contracts";
import { applyMetadataOperation, readMetadataOperationTargets } from "@/features/workbench/operation-actions";
import { workbenchComparable, workbenchRefSchema } from "@/features/workbench/contracts";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { unstable_rethrow, useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  Eye,
  Folder,
  FolderInput,
  LayoutGrid,
  List,
  LoaderCircle,
  MoreHorizontal,
  Pin,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { NewNoteSubmitButton } from "@/components/notes/new-note-submit-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FolderPicker } from "@/components/notes/folder-picker";
import {
  createNoteInFolder,
  moveNote,
  renameNote,
  toggleNotePinned,
  trashNote,
} from "@/features/notes/actions";
import type { NoteListItem } from "@/features/notes/types";
import { formatNoteTimestamp } from "@/features/notes/utils";
import { filterNotesByMetadata, mergeNoteSearchResults, noteFolderPath, splitNoteSearchHighlights } from "@/features/notes/local-search";
import { useWorkspaceScrollRestoration } from "@/components/shared/use-workspace-scroll-restoration";
import { notesWorkspaceResource as notesResource } from "@/features/notes/workspace-resource";
import { useActionFeedback } from "@/components/shared/action-feedback";
import { useNotesSearch } from "@/features/notes/use-notes-search";
import { lastNotesListSessionKey, lastNotesListTtlMs } from "@/features/notes/navigation";
import { saveWorkspaceSession } from "@/lib/workspace-session";
import { useNotesListing } from "@/features/notes/use-notes-listing";
import { NotesChildFolders, NotesFolderBreadcrumbs } from "@/components/notes/notes-folder-navigation";
import { VaultHideButton, VaultHideMenuItem } from "@/components/vault/vault-provider";
import { NoteTitleMotion, NotePaperMotion, NotesSurfaceMotion } from "./notes-motion";

type FolderItem = { id: string; name: string; parent_id: string | null };
type WorkspaceState = "ready" | "base" | "unavailable";
type ViewLayout = "list" | "cards";

function folderPath(note: NoteListItem, folders: FolderItem[]) {
  return noteFolderPath(note.folder_id, folders);
}

function folderLabel(folderId: string | null, folders: FolderItem[]) {
  if (!folderId) return "根目录";
  return noteFolderPath(folderId, folders);
}

function SearchText({ text, query }: { text: string; query: string }) {
  return splitNoteSearchHighlights(text, query).map((part, index) => part.matched
    ? <mark key={index} className="rounded-[3px] bg-[var(--accent-soft)] text-inherit">{part.text}</mark>
    : part.text);
}

function AskNotesButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="notes-topbar-action pressable inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium max-md:h-11"
    >
      <Sparkles className="size-3.5 text-[var(--accent)]" aria-hidden="true" />
      <span>问笔记库</span>
    </button>
  );
}

function QuickMoveMenu({
  note,
  folders,
  pending,
  onQuickMove,
}: {
  note: NoteListItem;
  folders: FolderItem[];
  pending: boolean;
  onQuickMove: (note: NoteListItem, folderId: string | null) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={pending}
          aria-label={`快速移动 ${note.title || "无标题笔记"}`}
          title="移动到文件夹"
          className="notes-row-icon-btn pressable inline-flex size-8 items-center justify-center rounded-[8px] max-md:size-10"
        >
          <FolderInput className="size-3.5" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-64 w-52 overflow-y-auto">
        <p className="px-2 py-1 text-[12px] font-medium text-[var(--text-tertiary)]">移动到文件夹</p>
        <DropdownMenuItem
          disabled={note.folder_id === null}
          onSelect={() => onQuickMove(note, null)}
        >
          <Folder className="size-3.5 opacity-70" aria-hidden="true" />
          <span className="flex-1 truncate">根目录</span>
          {note.folder_id === null ? <Check className="size-3.5 text-[var(--accent)]" aria-hidden="true" /> : null}
        </DropdownMenuItem>
        {folders.length ? <DropdownMenuSeparator /> : null}
        {folders.map((folder) => (
          <DropdownMenuItem
            key={folder.id}
            disabled={note.folder_id === folder.id}
            onSelect={() => onQuickMove(note, folder.id)}
          >
            <Folder className="size-3.5 opacity-70" aria-hidden="true" />
            <span className="flex-1 truncate">{folderLabel(folder.id, folders)}</span>
            {note.folder_id === folder.id ? <Check className="size-3.5 text-[var(--accent)]" aria-hidden="true" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type NoteItemActionsProps = {
  note: NoteListItem;
  folders: FolderItem[];
  group: string;
  selected: boolean;
  onToggleSelect: (note: NoteListItem) => void;
  onQuickMove: (note: NoteListItem, folderId: string | null) => void;
  onRename: (note: NoteListItem) => void;
  onMoveDialog: (note: NoteListItem) => void;
  onTogglePinned: (note: NoteListItem) => void;
  onTrash: (note: NoteListItem) => void;
  pending: boolean;
  compact?: boolean;
};

function NoteItemActions({
  note,
  folders,
  group,
  selected,
  onToggleSelect,
  onQuickMove,
  onRename,
  onMoveDialog,
  onTogglePinned,
  onTrash,
  pending,
  compact = false,
}: NoteItemActionsProps) {
  const workbench = useWorkbench();
  const entity = useMemo(() => ({ kind: "note" as const, id: note.id }), [note.id]);
  const titleText = note.title || "无标题笔记";

  return (
    <div className={`notes-row-actions relative z-10 flex shrink-0 items-center gap-0.5 ${compact ? "" : ""}`}>
      <div className="notes-row-hover-tools flex items-center gap-0.5">
        {workbench ? (
          <button
            type="button"
            disabled={pending}
            aria-label={`速览 ${titleText}`}
            title="速览"
            onClick={(event) => workbench.openPreview(entity, group, event.currentTarget)}
            className="notes-row-icon-btn pressable inline-flex size-8 items-center justify-center rounded-[8px] max-md:hidden"
          >
            <Eye className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
        <QuickMoveMenu note={note} folders={folders} pending={pending} onQuickMove={onQuickMove} />
        <button
          type="button"
          disabled={pending}
          aria-label={note.pinned_at ? `取消置顶 ${titleText}` : `置顶与星标 ${titleText}`}
          aria-pressed={Boolean(note.pinned_at)}
          title={note.pinned_at ? "取消置顶" : "置顶与星标"}
          onClick={() => onTogglePinned(note)}
          className={`notes-row-icon-btn pressable inline-flex size-8 items-center justify-center rounded-[8px] max-md:hidden ${note.pinned_at ? "text-[var(--accent)]" : ""}`}
        >
          <Star className={`size-3.5 ${note.pinned_at ? "fill-current" : ""}`} aria-hidden="true" />
        </button>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="notes-row-more-btn ui-more-action max-md:size-11"
            aria-label={`管理 ${titleText}`}
            disabled={pending}
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onSelect={() => onToggleSelect(note)}>
            {selected ? "取消选中" : "选择以批量整理"}
          </DropdownMenuItem>
          {workbench ? (
            <DropdownMenuItem onSelect={() => workbench.openPreview(entity, group)}>速览</DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => onRename(note)}>重命名</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onMoveDialog(note)}>移动到…</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onTogglePinned(note)}>
            {note.pinned_at ? "取消置顶" : "置顶与星标"}
          </DropdownMenuItem>
          {workbench ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => workbench.openReference(entity)}>放到参考区</DropdownMenuItem>
              {workbenchComparable(entity) ? (
                <DropdownMenuItem onSelect={() => { if (!selected) workbench.toggleSelection(entity, group); else workbench.compare(); }}>
                  {selected ? "比较已选记录" : "加入比较选择"}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent("personal-os:workbench-operation", { detail: { kind: "link", ref: entity } }))}>
                建立关联…
              </DropdownMenuItem>
            </>
          ) : null}
          <VaultHideMenuItem kind="note" id={note.id} />
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => onTrash(note)}>
            移到回收站
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function NoteRow({
  note,
  folders,
  timezone,
  group,
  selected,
  selectionMode,
  onToggleSelect,
  renaming,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onRename,
  onMoveDialog,
  onQuickMove,
  onTogglePinned,
  onTrash,
  searchQuery,
  onOpen,
  pending,
}: {
  note: NoteListItem;
  folders: FolderItem[];
  timezone: string;
  group: string;
  selected: boolean;
  selectionMode: boolean;
  onToggleSelect: (note: NoteListItem) => void;
  renaming: boolean;
  renameValue: string;
  onRenameChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onRename: (note: NoteListItem) => void;
  onMoveDialog: (note: NoteListItem) => void;
  onQuickMove: (note: NoteListItem, folderId: string | null) => void;
  onTogglePinned: (note: NoteListItem) => void;
  onTrash: (note: NoteListItem) => void;
  searchQuery: string;
  onOpen: () => void;
  pending: boolean;
}) {
  const titleText = note.title || "无标题笔记";
  const pathText = folderPath(note, folders);

  return (
    <article
      data-note-paper={note.id}
      data-selected={selected || undefined}
      className={`notes-list-row group relative transition-colors ui-transition ${selected ? "is-selected" : ""}`}
    >
      <NotePaperMotion noteId={note.id} />
      <label
        className={`notes-row-checkbox-gutter ${selectionMode || selected ? "is-visible" : ""}`}
        aria-label={`选择 ${titleText}`}
      >
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(note)}
          className="notes-row-checkbox"
        />
      </label>
      <div className="notes-list-row-content relative flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
        <div className="min-w-[min(100%,180px)] flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            {renaming ? (
              <input
                autoFocus
                disabled={pending}
                maxLength={240}
                value={renameValue}
                onChange={(event) => onRenameChange(event.target.value)}
                onBlur={onRenameCommit}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onRenameCommit();
                  if (event.key === "Escape") onRenameCancel();
                }}
                className="relative z-10 h-7 min-w-0 flex-1 border-b border-[var(--accent)] bg-transparent px-0 text-[15px] font-medium leading-[22px] text-[var(--text-primary)] outline-none"
                aria-label="笔记标题"
              />
            ) : (
              <Link
                href={`/notes/${note.id}`}
                transitionTypes={["note-open"]}
                scroll={false}
                data-note-result
                onClick={onOpen}
                className="notes-row-title-link line-clamp-1 break-words text-[15.5px] font-medium leading-[1.5] text-[var(--text-primary)] transition-colors ui-transition hover:text-[var(--accent)] focus-visible:outline-none focus-visible:after:rounded-[10px] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--accent)] after:absolute after:inset-0 after:content-['']"
              >
                <NoteTitleMotion noteId={note.id}>
                  <SearchText text={titleText} query={searchQuery} />
                </NoteTitleMotion>
              </Link>
            )}
            {note.pinned_at ? (
              <Pin className="size-3 shrink-0 text-[var(--accent)] opacity-80" aria-label="已置顶" />
            ) : null}
            {note.content_origin === "ai_generated" ? (
              <Sparkles className="size-3 shrink-0 text-[var(--ai-accent)]" aria-label="AI 生成" />
            ) : null}
          </div>
          {note.excerpt ? (
            <p className="notes-row-excerpt mt-1 line-clamp-1 max-w-[64ch] text-[13px] leading-[1.55] text-[var(--text-secondary)]">
              <SearchText text={note.excerpt} query={searchQuery} />
            </p>
          ) : null}
        </div>
        <div className="notes-row-right ml-auto flex shrink-0 items-center gap-3">
          <div className="notes-row-meta hidden items-center gap-2.5 sm:flex">
            {note.folder_id ? (
              <span className="notes-folder-pill max-w-[140px] truncate rounded-[6px] px-2 py-0.5 text-[12px] leading-5">
                <SearchText text={pathText} query={searchQuery} />
              </span>
            ) : null}
            <time dateTime={note.updated_at} className="min-w-[122px] shrink-0 whitespace-nowrap text-right text-[12px] tabular-nums text-[var(--text-tertiary)]">
              {formatNoteTimestamp(note.updated_at, timezone)}
            </time>
          </div>
          <NoteItemActions
            note={note}
            folders={folders}
            group={group}
            selected={selected}
            onToggleSelect={onToggleSelect}
            onQuickMove={onQuickMove}
            onRename={onRename}
            onMoveDialog={onMoveDialog}
            onTogglePinned={onTogglePinned}
            onTrash={onTrash}
            pending={pending}
          />
        </div>
      </div>
      <div className="notes-row-submeta mt-1 flex items-center gap-2 text-[12px] text-[var(--text-tertiary)] sm:hidden">
        {note.folder_id ? <span className="notes-folder-pill truncate rounded-[5px] px-1.5 py-0.5 text-[12px]">{pathText}</span> : null}
        <time dateTime={note.updated_at} className="tabular-nums">{formatNoteTimestamp(note.updated_at, timezone)}</time>
      </div>
    </article>
  );
}

function NoteCard({
  note,
  folders,
  timezone,
  group,
  selected,
  selectionMode,
  onToggleSelect,
  onRename,
  onMoveDialog,
  onQuickMove,
  onTogglePinned,
  onTrash,
  searchQuery,
  onOpen,
  pending,
}: {
  note: NoteListItem;
  folders: FolderItem[];
  timezone: string;
  group: string;
  selected: boolean;
  selectionMode: boolean;
  onToggleSelect: (note: NoteListItem) => void;
  onRename: (note: NoteListItem) => void;
  onMoveDialog: (note: NoteListItem) => void;
  onQuickMove: (note: NoteListItem, folderId: string | null) => void;
  onTogglePinned: (note: NoteListItem) => void;
  onTrash: (note: NoteListItem) => void;
  searchQuery: string;
  onOpen: () => void;
  pending: boolean;
}) {
  const titleText = note.title || "无标题笔记";
  const pathText = folderPath(note, folders);

  return (
    <article
      data-note-paper={note.id}
      data-selected={selected || undefined}
      className={`notes-grid-card group relative flex min-h-[144px] flex-col justify-between rounded-[14px] p-4 transition-[background-color,border-color,box-shadow,transform] ui-transition ${selected ? "is-selected" : ""}`}
    >
      <NotePaperMotion noteId={note.id} />
      <div className="relative flex min-w-0 items-start gap-2">
        <label
          className={`notes-card-checkbox-wrap relative z-10 mt-0.5 flex shrink-0 items-center ${selectionMode || selected ? "is-visible" : ""}`}
          aria-label={`选择 ${titleText}`}
        >
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect(note)}
            className="notes-row-checkbox"
          />
        </label>
        <div className="min-w-0 flex-1">
          <Link
            href={`/notes/${note.id}`}
            transitionTypes={["note-open"]}
            scroll={false}
            data-note-result
            onClick={onOpen}
            className="line-clamp-2 break-words text-[15.5px] font-semibold leading-[1.45] text-[var(--text-primary)] hover:text-[var(--accent)] focus-visible:outline-none focus-visible:after:rounded-[14px] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--accent)] after:absolute after:inset-0 after:content-['']"
          >
            <NoteTitleMotion noteId={note.id}>
              <SearchText text={titleText} query={searchQuery} />
            </NoteTitleMotion>
          </Link>
          {note.excerpt ? (
            <p className="mt-2 line-clamp-3 text-[13px] leading-[1.6] text-[var(--text-secondary)]">
              <SearchText text={note.excerpt} query={searchQuery} />
            </p>
          ) : null}
        </div>
      </div>
      <div className="relative mt-4 flex items-center justify-between gap-2 pt-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-[12px] text-[var(--text-tertiary)]">
          {note.folder_id ? (
            <span className="notes-folder-pill shrink-0 max-w-[116px] truncate rounded-[6px] px-2 py-0.5 text-[12px]">
              <SearchText text={pathText} query={searchQuery} />
            </span>
          ) : null}
          <time dateTime={note.updated_at} className="truncate whitespace-nowrap tabular-nums">
            {formatNoteTimestamp(note.updated_at, timezone)}
          </time>
        </div>
        <NoteItemActions
          note={note}
          folders={folders}
          group={group}
          selected={selected}
          onToggleSelect={onToggleSelect}
          onQuickMove={onQuickMove}
          onRename={onRename}
          onMoveDialog={onMoveDialog}
          onTogglePinned={onTogglePinned}
          onTrash={onTrash}
          pending={pending}
          compact
        />
      </div>
    </article>
  );
}

export function NotesWorkspace({
  notes,
  folders,
  timezone,
  state,
  selectedFolder,
  initialView,
  dailyError,
  initialHasMore,
}: {
  notes: NoteListItem[];
  folders: FolderItem[];
  timezone: string;
  state: WorkspaceState;
  selectedFolder: FolderItem | null;
  initialView: "all" | "favorites" | "recent";
  dailyError: boolean;
  initialHasMore: boolean;
}) {
  const notesWorkspaceResource = useWorkspaceResourceLease(notesResource);
  const workbench = useWorkbench();
  const router = useRouter();
  const feedback = useActionFeedback();
  const params = useSearchParams();
  const routeQuery = params.get("q") ?? "";
  const [searchDraft, setSearchDraft] = useState({ routeQuery, value: routeQuery });
  if (searchDraft.routeQuery !== routeQuery) setSearchDraft({ routeQuery, value: routeQuery });
  const query = searchDraft.routeQuery === routeQuery ? searchDraft.value : routeQuery;
  const scope = params.get("scope") === "all" ? "all" : "context";
  const searchInput = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [viewLayout, setViewLayout] = useState<ViewLayout>("list");
  const [localSelectedIds, setLocalSelectedIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const mutationInFlight = useRef(false);

  useEffect(() => {
    const listener = () => {
      const current = captureWorkspaceScope();
      notesWorkspaceResource.invalidate();
      void notesWorkspaceResource.revalidate({ force: true }).catch(() => {
        if (current()) { /* Existing stale/error read model remains visible. */ }
      });
    };
    window.addEventListener("personal-os:operation-undone", listener);
    return () => window.removeEventListener("personal-os:operation-undone", listener);
  }, [notesWorkspaceResource]);

  const metadataRequest = useRef<{ key: string; id: string } | null>(null);
  const [renaming, setRenaming] = useState<NoteListItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [moving, setMoving] = useState<NoteListItem | null>(null);
  const [pending, startTransition] = useTransition();
  const listing = useNotesListing({ notes, hasMore: initialHasMore, folderId: selectedFolder?.id, view: initialView });
  const normalizedQuery = query.trim();
  const activeFolderId = scope === "context" ? selectedFolder?.id ?? null : null;
  const { results, state: searchState, retry: retrySearch } = useNotesSearch(normalizedQuery, activeFolderId);
  const listScrollRef = useWorkspaceScrollRestoration("notes:list", normalizedQuery ? searchState !== "loading" : listing.loaded);

  const allNotes = listing.notes;

  const localSearchResults = useMemo(() => {
    if (!normalizedQuery) return [];
    const candidates = activeFolderId ? allNotes.filter((note) => note.folder_id === activeFolderId) : allNotes;
    return filterNotesByMetadata(candidates, folders, normalizedQuery, 30);
  }, [activeFolderId, allNotes, folders, normalizedQuery]);
  const combinedSearchResults = useMemo(
    () => mergeNoteSearchResults(localSearchResults, results ?? [], 50, normalizedQuery, folders),
    [localSearchResults, results, normalizedQuery, folders],
  );

  const visible = useMemo(() => {
    if (normalizedQuery) return combinedSearchResults;
    return allNotes;
  }, [allNotes, combinedSearchResults, normalizedQuery]);

  const pinnedCards = useMemo(() => {
    if (normalizedQuery || selectedFolder || initialView !== "all") return [];
    return visible.filter((item) => Boolean(item.pinned_at)).slice(0, 3);
  }, [initialView, normalizedQuery, selectedFolder, visible]);

  const title = selectedFolder?.name ?? (initialView === "favorites" ? "置顶与星标" : initialView === "recent" ? "最近编辑" : "全部文档");
  const childFolders = selectedFolder ? folders.filter((folder) => folder.parent_id === selectedFolder.id) : [];
  const listGroup = `notes:${selectedFolder?.id ?? initialView}:${normalizedQuery}`;

  const selectedIds = useMemo(() => {
    const wbIds = workbench ? workbench.selected.filter((ref) => ref.kind === "note").map((ref) => ref.id) : [];
    if (!localSelectedIds.length) return wbIds;
    if (!wbIds.length) return localSelectedIds;
    return [...new Set([...wbIds, ...localSelectedIds])];
  }, [localSelectedIds, workbench]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectionMode = selectedIds.length > 0;

  const toggleNoteSelected = (item: NoteListItem) => {
    const ref = { kind: "note" as const, id: item.id };
    if (workbench && workbenchRefSchema.safeParse(ref).success) {
      workbench.toggleSelection(ref, listGroup);
      return;
    }
    setLocalSelectedIds((current) =>
      current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id],
    );
  };

  const clearSelection = () => {
    if (workbench) workbench.clearSelection();
    setLocalSelectedIds([]);
  };

  useEffect(() => {
    if (params.get("focusSearch") !== "1") return;
    searchInput.current?.focus({ preventScroll: true });
    const url = new URL(window.location.href);
    url.searchParams.delete("focusSearch");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [params]);

  const resultLinks = () => Array.from(resultsRef.current?.querySelectorAll<HTMLAnchorElement>("a[data-note-result]") ?? []);
  const rememberList = () => {
    const href = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    saveWorkspaceSession(lastNotesListSessionKey, { href }, lastNotesListTtlMs);
    saveWorkspaceSession(`scroll:notes:list:${window.location.pathname}${window.location.search}`, { scrollTop: listScrollRef.current?.scrollTop ?? 0 });
  };

  const syncSearchUrl = (nextQuery: string, nextScope: "context" | "all") => {
    const url = new URL(window.location.href);
    if (nextQuery.trim()) url.searchParams.set("q", nextQuery);
    else url.searchParams.delete("q");
    if (nextScope === "all") url.searchParams.set("scope", "all");
    else url.searchParams.delete("scope");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  };
  const updateQuery = (value: string) => {
    setSearchDraft({ routeQuery, value });
    syncSearchUrl(value, scope);
  };

  const mutate = (action: (form: FormData) => Promise<void | { receiptId?: string }>, form: FormData, message: string, onSuccess?: () => void) => {
    const scopeCurrent = captureWorkspaceScope();
    if (mutationInFlight.current) return;
    const key = JSON.stringify([...form.entries()]);
    if (metadataRequest.current?.key !== key) metadataRequest.current = { key, id: crypto.randomUUID() };
    form.set("request_id", metadataRequest.current.id);
    mutationInFlight.current = true;
    setMutationError(null);
    startTransition(async () => {
      try {
        const result = await action(form);
        if (!scopeCurrent()) return;
        if (result?.receiptId) publishOperationReceipt({ receiptId: result.receiptId, message });
        onSuccess?.();
        if (!result?.receiptId) feedback.show({ message, tone: "success" });
        notesWorkspaceResource.invalidate();
        void notesWorkspaceResource.revalidate().catch(() => {
          setMutationError("操作已保存，列表暂时未能更新。请重新读取列表。");
        });
      } catch (error) {
        unstable_rethrow(error);
        setMutationError("操作未能确认。请重新读取列表核对结果，再重试；重命名和移动中的输入会保留。");
      } finally {
        mutationInFlight.current = false;
      }
    });
  };

  const handleQuickMove = (item: NoteListItem, targetFolderId: string | null) => {
    const form = new FormData();
    form.set("note_id", item.id);
    form.set("folder_id", targetFolderId ?? "");
    form.set("expected_revision", String(item.mutation_revision ?? ""));
    mutate(moveNote, form, "笔记位置已更新");
  };

  const runBatchOperation = async (operation: "note_move" | "note_trash", targetFolderId?: string | null) => {
    if (!selectedIds.length || batchBusy) return;
    if (selectedIds.length > 20) {
      feedback.show({ message: "单次批量整理最多支持 20 篇文档。", tone: "error" });
      return;
    }
    const scopeCurrent = captureWorkspaceScope();
    setBatchBusy(true);
    setMutationError(null);
    try {
      const targets = await readMetadataOperationTargets("note", selectedIds);
      if (!scopeCurrent()) return;
      const result = await applyMetadataOperation({
        requestId: crypto.randomUUID(),
        operation,
        items: targets.map((row) => ({
          id: row.id,
          expectedRevision: row.mutation_revision,
          ...(operation === "note_move" ? { folderId: targetFolderId ?? null } : {}),
        })),
      });
      if (!scopeCurrent()) return;
      if (result.status === "success") {
        const msg = operation === "note_move" ? `已移动 ${targets.length} 篇文档` : `已将 ${targets.length} 篇文档移入回收站`;
        if (result.receiptId) publishOperationReceipt({ receiptId: result.receiptId, message: msg });
        else feedback.show({ message: msg, tone: "success" });
        clearSelection();
        notesWorkspaceResource.invalidate();
        void notesWorkspaceResource.revalidate({ force: true }).catch(() => {
          setMutationError("批量操作已保存，列表暂时未能刷新。请重新读取列表。");
        });
      } else {
        setMutationError(result.message);
      }
    } catch {
      if (scopeCurrent()) setMutationError("批量整理未能完成，请刷新列表后重试。");
    } finally {
      if (scopeCurrent()) setBatchBusy(false);
    }
  };

  const refreshList = () => {
    startTransition(async () => {
      try {
        await notesWorkspaceResource.revalidate({ force: true });
        setMutationError(null);
      } catch {
        setMutationError("列表暂时无法读取。请检查网络后重试，已有笔记仍保留。");
      }
    });
  };

  const newNoteForm = (className?: string, compact = false) => (
    <form action={createNoteInFolder} className={className}>
      <input type="hidden" name="folder_id" value={selectedFolder?.id ?? ""} />
      <NewNoteSubmitButton
        compact={compact}
        labelText="新建文档"
        className={compact ? "max-md:size-11 max-md:px-0" : undefined}
      />
    </form>
  );

  const countLabel = normalizedQuery
    ? `${visible.length} 个搜索结果`
    : (
      <>
        {childFolders.length ? `${childFolders.length} 个子文件夹 · ` : ""}
        {!listing.loaded
          ? "正在读取…"
          : `${selectedFolder ? "当前层级 " : ""}${listing.hasMore ? "已加载 " : ""}${visible.length} 篇文档`}
      </>
    );

  return (
    <NotesSurfaceMotion>
      <main
        ref={listScrollRef}
        data-searching={Boolean(normalizedQuery)}
        data-previews={viewLayout === "list" ? "true" : "false"}
        data-view-layout={viewLayout}
        className="notes-library notes-list-workspace workspace-scroll relative h-full overflow-y-auto"
      >
        <div className="notes-library-content mx-auto">
          {state === "base" ? (
            <p role="status" className="mb-4 rounded-[10px] bg-amber-50 px-3.5 py-2 text-[12px] leading-5 text-amber-800">
              笔记基础功能正在使用兼容模式；文件夹与链接功能会在迁移启用后完整可用。
            </p>
          ) : null}
          {state === "unavailable" ? (
            <p role="alert" className="mb-4 rounded-[10px] bg-red-50 px-3.5 py-2 text-[12px] leading-5 text-[var(--danger)]">
              暂时无法读取笔记库。请检查 Supabase 环境变量、登录状态和数据库连接。
            </p>
          ) : null}
          {dailyError ? (
            <p role="alert" className="mb-5 border-l-2 border-[var(--danger)] px-3 py-1.5 text-[12px] leading-5 text-[var(--danger)]">
              今日日记暂时未能创建。刷新后重试；已有日记不会被删除。
            </p>
          ) : null}

          {mutationError ? (
            <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--danger-soft)] px-3.5 py-2 text-[12px] leading-5 text-[var(--danger)]">
              <p>{mutationError}</p>
              <Button variant="ghost" size="sm" disabled={pending} onClick={refreshList}>重新读取列表</Button>
            </div>
          ) : null}

          {selectedFolder ? <NotesFolderBreadcrumbs folder={selectedFolder} folders={folders} /> : null}

          <header className="notes-library-topbar flex flex-wrap items-center gap-3">
            <div className="mr-auto flex min-w-0 items-baseline gap-2.5">
              <h1 className="page-title notes-library-title break-words">{title}</h1>
              <span className="shrink-0 text-[12.5px] tabular-nums text-[var(--text-tertiary)]">{countLabel}</span>
            </div>

            <div className="notes-topbar-controls flex w-full flex-wrap items-center gap-2 md:w-auto md:flex-nowrap">
              <label className="notes-search-wrap relative min-w-0 basis-full md:w-[250px] md:basis-auto md:flex-none lg:w-[280px]">
                <span className="sr-only">搜索内容</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--text-tertiary)]" aria-hidden="true" />
                <input
                  id="notes-library-search"
                  ref={searchInput}
                  autoComplete="off"
                  maxLength={200}
                  title="搜索笔记（/）"
                  aria-keyshortcuts="/"
                  value={query}
                  onChange={(event) => updateQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                    if (event.key === "Escape" && query) { event.preventDefault(); updateQuery(""); }
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      const links = resultLinks();
                      if (links.length) { event.preventDefault(); links[event.key === "ArrowDown" ? 0 : links.length - 1].focus(); }
                    }
                    if (event.key === "Enter" && normalizedQuery) { event.preventDefault(); resultLinks()[0]?.click(); }
                  }}
                  placeholder={selectedFolder && scope === "context" ? `搜索 ${selectedFolder.name}…` : "搜索标题、正文…"}
                  className="notes-search-input h-11 w-full rounded-[10px] pl-8.5 pr-12 text-[16px] outline-none transition-[background-color,border-color,box-shadow] ui-transition md:h-9 md:text-[13px]"
                />
                <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                  {!query ? <kbd aria-hidden="true" className="notes-search-kbd mr-1 hidden rounded-[5px] px-1.5 py-0.5 text-[12px] md:inline">/</kbd> : null}
                  {searchState === "loading" ? <LoaderCircle className="size-3.5 animate-spin text-[var(--text-tertiary)]" aria-label="正在补充全文搜索结果" /> : null}
                  {query ? (
                    <button
                      type="button"
                      onClick={() => { updateQuery(""); searchInput.current?.focus(); }}
                      className="pressable inline-flex size-11 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] md:size-6"
                      aria-label="清空搜索"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </span>
              </label>

              {selectedFolder ? (
                <button
                  type="button"
                  onClick={() => {
                    const next = scope === "context" ? "all" : "context";
                    syncSearchUrl(query, next);
                  }}
                  className="notes-topbar-action pressable h-11 shrink-0 rounded-[10px] px-2.5 text-[12px] font-medium md:h-9"
                >
                  {scope === "context" ? "当前文件夹" : "全部笔记"}
                </button>
              ) : null}

              {selectedFolder ? <VaultHideButton kind="note_folder" id={selectedFolder.id} /> : null}

              <AskNotesButton onClick={() => router.push("/notes/ask")} />

              <div role="group" aria-label="视图切换" className="notes-view-switcher inline-flex shrink-0 items-center rounded-[10px] p-0.5">
                <button
                  type="button"
                  aria-label="列表视图"
                  aria-pressed={viewLayout === "list"}
                  title="列表视图"
                  onClick={() => setViewLayout("list")}
                  className="notes-view-switch-btn pressable inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[12px] font-medium max-md:h-10"
                  data-active={viewLayout === "list" || undefined}
                >
                  <List className="size-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">列表</span>
                </button>
                <button
                  type="button"
                  aria-label="卡片视图"
                  aria-pressed={viewLayout === "cards"}
                  title="卡片视图"
                  onClick={() => setViewLayout("cards")}
                  className="notes-view-switch-btn pressable inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[12px] font-medium max-md:h-10"
                  data-active={viewLayout === "cards" || undefined}
                >
                  <LayoutGrid className="size-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">卡片</span>
                </button>
              </div>

              {newNoteForm("shrink-0 md:hidden", true)}
            </div>
          </header>

          <div aria-live="polite" className="notes-list-status mt-1 text-[12px] leading-5 text-[var(--text-secondary)]">
            {pending ? "正在处理，请稍候…" : !normalizedQuery && listing.loaded && listing.error ? (
              <>列表暂未更新，保留上次内容。<button type="button" onClick={listing.retry} className="ml-2 rounded-[var(--radius-sm)] text-[var(--accent)] underline underline-offset-2">重试更新</button></>
            ) : !normalizedQuery && listing.refreshing ? "正在更新列表…" : null}
          </div>

          {normalizedQuery ? (
            <p role={searchState === "error" ? "status" : undefined} className={`mt-2 min-h-4 text-[12px] leading-4 ${searchState === "error" ? "text-[var(--danger)]" : "text-[var(--text-tertiary)]"}`}>
              {searchState === "error"
                ? "搜索暂未更新，已保留可用结果。"
                : searchState === "loading"
                  ? "已先显示本地匹配，正在补充正文全文结果…"
                  : null}
              {searchState === "error" ? <button type="button" onClick={retrySearch} className="pressable ml-2 min-h-8 rounded-[6px] px-1 text-[var(--accent)] underline underline-offset-2">重试全文搜索</button> : null}
            </p>
          ) : null}

          {!normalizedQuery ? <NotesChildFolders folders={childFolders} /> : null}

          {pinnedCards.length > 0 ? (
            <section aria-label="置顶文档" className="notes-pinned-section mt-6">
              <div className="mb-2.5 flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
                <Pin className="size-3 text-[var(--accent)]" aria-hidden="true" />
                <span>置顶</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {pinnedCards.map((note) => (
                  <Link
                    key={note.id}
                    href={`/notes/${note.id}`}
                    transitionTypes={["note-open"]}
                    scroll={false}
                    onClick={rememberList}
                    className="notes-pinned-card pressable group flex min-h-[96px] flex-col justify-between rounded-[12px] p-3.5 transition-[background-color,border-color,box-shadow,transform] ui-transition"
                  >
                    <div className="min-w-0">
                      <p className="line-clamp-1 text-[14.5px] font-semibold leading-[1.45] text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                        {note.title || "无标题笔记"}
                      </p>
                      {note.excerpt ? (
                        <p className="mt-1 line-clamp-1 text-[12.5px] leading-[1.5] text-[var(--text-secondary)]">
                          {note.excerpt}
                        </p>
                      ) : null}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-tertiary)]">
                      <span className="truncate">{note.folder_id ? folderPath(note, folders) : "根目录"}</span>
                      <time dateTime={note.updated_at} className="shrink-0 tabular-nums">
                        {formatNoteTimestamp(note.updated_at, timezone)}
                      </time>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {visible.length ? (
            <section
              ref={resultsRef}
              aria-label={normalizedQuery ? "搜索结果" : "笔记列表"}
              className={viewLayout === "cards" ? "mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3" : "notes-list-rows mt-6"}
              onKeyDown={(event) => {
                if ((event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) || !(event.target instanceof HTMLAnchorElement) || !event.target.hasAttribute("data-note-result")) return;
                const links = resultLinks();
                const current = links.indexOf(event.target);
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const next = current + (event.key === "ArrowDown" ? 1 : -1);
                  if (next < 0) searchInput.current?.focus();
                  else links[Math.min(next, links.length - 1)]?.focus();
                }
                if (event.key === "Escape") { event.preventDefault(); searchInput.current?.focus(); }
              }}
            >
              {visible.map((note) => (
                <WorkbenchRecord
                  key={note.id}
                  entity={{ kind: "note", id: note.id }}
                  title={note.title || "无标题笔记"}
                  group={listGroup}
                  hideInlineActions
                >
                  {viewLayout === "cards" ? (
                    <NoteCard
                      note={note}
                      folders={folders}
                      timezone={timezone}
                      group={listGroup}
                      selected={selectedSet.has(note.id)}
                      selectionMode={selectionMode}
                      onToggleSelect={toggleNoteSelected}
                      onRename={(item) => {
                        setViewLayout("list");
                        setRenaming(item);
                        setRenameValue(item.title);
                      }}
                      onMoveDialog={setMoving}
                      onQuickMove={handleQuickMove}
                      onTogglePinned={(item) => {
                        const form = new FormData();
                        form.set("note_id", item.id);
                        mutate(toggleNotePinned, form, item.pinned_at ? "已取消置顶" : "已置顶与星标");
                      }}
                      onTrash={(item) => {
                        const form = new FormData();
                        form.set("note_id", item.id);
                        form.set("expected_revision", String(item.mutation_revision ?? ""));
                        mutate(trashNote, form, "已移到回收站");
                      }}
                      searchQuery={normalizedQuery}
                      onOpen={rememberList}
                      pending={pending}
                    />
                  ) : (
                    <NoteRow
                      note={note}
                      folders={folders}
                      timezone={timezone}
                      group={listGroup}
                      selected={selectedSet.has(note.id)}
                      selectionMode={selectionMode}
                      onToggleSelect={toggleNoteSelected}
                      renaming={renaming?.id === note.id}
                      renameValue={renaming?.id === note.id ? renameValue : note.title}
                      onRenameChange={setRenameValue}
                      onRenameCommit={() => {
                        if (renaming?.id !== note.id) return;
                        const nextTitle = renameValue.trim();
                        if (nextTitle && nextTitle !== note.title) {
                          const form = new FormData();
                          form.set("note_id", note.id);
                          form.set("title", nextTitle);
                          form.set("expected_revision", String(renaming.mutation_revision ?? ""));
                          mutate(renameNote, form, "笔记标题已保存", () => setRenaming(null));
                        } else {
                          setRenaming(null);
                        }
                      }}
                      onRenameCancel={() => setRenaming(null)}
                      onRename={(item) => {
                        setRenaming(item);
                        setRenameValue(item.title);
                      }}
                      onMoveDialog={setMoving}
                      onQuickMove={handleQuickMove}
                      onTogglePinned={(item) => {
                        const form = new FormData();
                        form.set("note_id", item.id);
                        mutate(toggleNotePinned, form, item.pinned_at ? "已取消置顶" : "已置顶与星标");
                      }}
                      onTrash={(item) => {
                        const form = new FormData();
                        form.set("note_id", item.id);
                        form.set("expected_revision", String(item.mutation_revision ?? ""));
                        mutate(trashNote, form, "已移到回收站");
                      }}
                      searchQuery={normalizedQuery}
                      onOpen={rememberList}
                      pending={pending}
                    />
                  )}
                </WorkbenchRecord>
              ))}
            </section>
          ) : !normalizedQuery && !listing.loaded ? (
            <div role={listing.error ? "alert" : "status"} className="py-12 text-center text-[13px] leading-6 text-[var(--text-secondary)]">
              {listing.error ? (
                <>当前范围暂时无法读取，已有笔记仍保留。<div className="mt-2"><Button variant="outline" onClick={listing.retry}>重试读取</Button></div></>
              ) : "正在读取文档…"}
            </div>
          ) : (
            <div className={childFolders.length && !normalizedQuery ? "py-8 text-left" : "py-16 text-center"}>
              <p className="text-[14px] font-medium tracking-[-0.01em] text-[var(--text-primary)]">
                {normalizedQuery ? "没有找到匹配的笔记" : childFolders.length ? "当前层级没有直接存放的笔记" : "这里还没有笔记"}
              </p>
              <p className={`${childFolders.length && !normalizedQuery ? "" : "mx-auto "}mt-1.5 max-w-sm text-[12.5px] leading-5 text-[var(--text-secondary)]`}>
                {normalizedQuery ? "换一个关键词，或切换搜索范围。" : childFolders.length ? "打开上方子文件夹继续浏览，也可以在此新建文档。" : "新建一篇文档，开始记录思考。"}
              </p>
              <div className={`mt-4 flex ${childFolders.length && !normalizedQuery ? "" : "justify-center"}`}>
                {normalizedQuery ? <Button variant="outline" size="sm" onClick={() => updateQuery("")}>清空搜索</Button> : newNoteForm()}
              </div>
            </div>
          )}

          {!normalizedQuery && listing.hasMore ? (
            <div className="py-6 text-center">
              {listing.error ? <p role="alert" className="mb-1 text-[12px] text-[var(--danger)]">加载失败，已显示的笔记仍保留。</p> : null}
              <Button variant="ghost" disabled={listing.loadingMore} onClick={() => void listing.loadMore()}>
                {listing.loadingMore ? <LoaderCircle className="animate-spin" /> : null}
                {listing.loadingMore ? "正在加载…" : listing.error ? "重试加载更多" : "加载更多"}
              </Button>
            </div>
          ) : null}
        </div>

        {selectedIds.length > 0 ? (
          <div role="region" aria-label="选中记录批量操作" className="notes-batch-capsule-anchor pointer-events-none sticky bottom-5 z-30 flex justify-center px-4">
            <div className="notes-batch-capsule pointer-events-auto flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px]">
              <span className="px-1.5 font-medium tabular-nums">已选 {selectedIds.length} 篇</span>
              <span className="notes-batch-sep h-3.5 w-px" aria-hidden="true" />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    disabled={batchBusy}
                    className="notes-batch-btn pressable inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium disabled:opacity-45"
                  >
                    <FolderInput className="size-3.5" aria-hidden="true" />
                    <span>移动到…</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="center" className="max-h-64 w-52 overflow-y-auto">
                  <p className="px-2 py-1 text-[12px] font-medium text-[var(--text-tertiary)]">批量移动到</p>
                  <DropdownMenuItem onSelect={() => void runBatchOperation("note_move", null)}>
                    <Folder className="size-3.5 opacity-70" aria-hidden="true" />
                    <span>根目录</span>
                  </DropdownMenuItem>
                  {folders.length ? <DropdownMenuSeparator /> : null}
                  {folders.map((folder) => (
                    <DropdownMenuItem key={folder.id} onSelect={() => void runBatchOperation("note_move", folder.id)}>
                      <Folder className="size-3.5 opacity-70" aria-hidden="true" />
                      <span className="truncate">{folderLabel(folder.id, folders)}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => void runBatchOperation("note_trash")}
                className="notes-batch-btn notes-batch-btn-danger pressable inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium disabled:opacity-45"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>移入回收站</span>
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={clearSelection}
                className="notes-batch-btn pressable inline-flex h-8 items-center rounded-full px-2.5 text-[12.5px] opacity-80 hover:opacity-100"
              >
                取消
              </button>
            </div>
          </div>
        ) : null}

        <Dialog open={Boolean(moving)} onOpenChange={(open) => { if (!open && !pending) setMoving(null); }}>
          {moving ? (
            <DialogContent showCloseButton={!pending} onEscapeKeyDown={(event) => { if (pending) event.preventDefault(); }} onPointerDownOutside={(event) => { if (pending) event.preventDefault(); }}>
              <DialogHeader>
                <DialogTitle>移动笔记</DialogTitle>
                <DialogDescription>为“{moving.title || "无标题笔记"}”选择文件夹。</DialogDescription>
              </DialogHeader>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  mutate(moveNote, form, "笔记位置已更新", () => setMoving(null));
                }}
                className="grid gap-2"
              >
                <input type="hidden" name="note_id" value={moving.id} />
                <input type="hidden" name="expected_revision" value={moving.mutation_revision ?? ""} />
                {mutationError ? (
                  <div role="alert" className="mb-3 text-[12px] leading-5 text-[var(--danger)]">
                    <p>{mutationError}</p>
                    <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={refreshList}>重新读取列表</Button>
                  </div>
                ) : null}
                <FolderPicker folders={folders} initialFolderId={moving.folder_id} idPrefix={`move-${moving.id}`} label="移动到" />
                <div className="mt-4 flex justify-end gap-2">
                  <Button type="button" variant="ghost" disabled={pending} onClick={() => setMoving(null)}>取消</Button>
                  <Button type="submit" disabled={pending}>{pending ? "正在移动…" : "移动"}</Button>
                </div>
              </form>
            </DialogContent>
          ) : null}
        </Dialog>
      </main>
    </NotesSurfaceMotion>
  );
}
