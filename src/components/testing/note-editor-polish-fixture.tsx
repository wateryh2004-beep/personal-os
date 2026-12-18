"use client";

import { NoteDocumentShell } from "@/components/notes/note-document-shell";
import { NoteEditor } from "@/components/notes/note-editor";
import { NotesWorkspaceShell } from "@/components/notes/notes-workspace-shell";

const note = {
  id: "e2e-note-editor",
  title: "把思考写进纸里：写作器排版与专注体验",
  body_markdown: [
    "这是用于真实渲染验收的合成文档，用来验证暖白棉纸、无衬线字重节奏、段落呼吸感与列表悬挂缩进。",
    "",
    "## 一、长行列表悬挂缩进与列表插图",
    "",
    "1. 有序列表长行折行后应当严格对齐正文首字边缘，而不是顶回数字编号下方，这样在连续记录复杂论点与分析框架时，视线可以沿着同一条左轴自然向下流动。",
    "2. 无序列表与有序列表保持克制的编号色阶与呼吸间距，让内容本身而不是符号成为画面主角。",
    "5. ![示例插图](/pwa/icon-192.png \"列表内插图顶部自然对齐，无灰框与底部常驻按钮条\")",
    "",
    "- 选中文字时会浮出深墨绿格式气泡，支持粗体、斜体、行内代码、文字色与 AI 润色。",
    "- 悬停图片右上角时才会浮现半透明操作条，平时保持纯净落纸。",
    "",
    "> 好的写作工具应当像一张有温度的纸：在敲字时悄然退后，只在你需要时轻轻出现。",
    "",
    "## 二、现代极简细横线表格",
    "",
    "| 维度 | 旧版后台样式 | 思想录入机 |",
    "| --- | --- | --- |",
    "| 画布质感 | 灰栏 + 断裂双横线 | 暖白/柔米/深夜墨纸三档 |",
    "| 聚焦方式 | 视口遮罩 | 真·全屏 + 三档景深 + 心流光丝 |",
    "| 列表与插图 | 折行顶左、编号居中飘 | 悬挂缩进 + 独立块级落纸 |",
    "",
    "## 三、接下来的思考",
    "",
    "把相关材料整理在一起，进入段焦或全屏专注，连续把想法写完。",
  ].join("\n"),
  revision: 1,
  last_saved_at: "2026-10-02T08:00:00Z",
  content_origin: "human" as const,
};

const folders = [
  { id: "e2e-folder-study", name: "研究与阅读", parent_id: null },
  { id: "e2e-folder-review", name: "周复盘", parent_id: null },
];

// The gated fixture is for geometry, menus, focus and fullscreen only.
// Browser checks must not edit text or submit forms / Server Actions.
export function NoteEditorPolishFixture({ pdf = false }: { pdf?: boolean } = {}) {
  return <NotesWorkspaceShell documentView folders={folders} notes={[{ ...note, folder_id: "e2e-folder-study", updated_at: note.last_saved_at }]}>
    <NoteDocumentShell location={{ href: "/notes", label: "研究与阅读" }} attachments={pdf ? [{ id: "10000000-0000-4000-8000-000000000002", title: "示例 PDF", original_filename: "synthetic-fixture.pdf", mime_type: "application/pdf", file_size: 1024, role: "pdf_snapshot" }] : []} noteId={note.id} editor={<NoteEditor note={note} noteAiDefaultModel="deepseek-v4-flash" />} inspector={<p className="text-[13px] leading-6">Synthetic fixture · 示例笔记详情与双向关联，仅用于布局验证。</p>} />
  </NotesWorkspaceShell>;
}
