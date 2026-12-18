"use client";

import { memo, type Ref } from "react";
import { EntityMarkdown } from "@/components/links/entity-markdown";

/** Renders the current draft; switching views never writes or replaces it. */
export const NoteReadingView = memo(function NoteReadingView({ body, paneRef, onScroll }: { body: string; paneRef?: Ref<HTMLElement>; onScroll?: () => void }) {
  return <article ref={paneRef} onScroll={onScroll} aria-label="笔记正文" tabIndex={0} className="note-reading-pane workspace-scroll h-full overflow-y-auto px-5 py-4 outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-[var(--note-paper-accent,var(--accent))] md:px-8">
    <div className="mx-auto">
      {body.trim() ? <EntityMarkdown noteColors sourcePositions body={body} className="note-reading-prose min-w-0 [overflow-wrap:anywhere] [&_img]:h-auto [&_img]:max-w-full" /> : <p className="notes-paper-muted py-10 text-[15px]">这篇笔记还没有正文。</p>}
    </div>
  </article>;
});
