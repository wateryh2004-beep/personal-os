"use client";

import { useFixtureTextScale } from "./use-fixture-text-scale";
import { ProjectsWorkspace } from "@/components/projects/projects-workspace";
import { CalendarEventEditForm } from "@/components/calendar/calendar-event-edit-form";
import { CareerHomeView, type CareerHomeData } from "@/components/career/career-home-view";
import { TargetLibrary } from "@/components/career/target-library";
import type { CareerTarget } from "@/features/career/next-actions";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { DashboardLayout } from "@/components/layout/page-layouts";
import { AppShell } from "@/components/layout/app-shell";
import { NowWorkspaceView } from "@/components/today/now-workspace";
import { TaskWorkspace } from "@/components/tasks/task-workspace";
import { CalendarWorkspace } from "@/components/calendar/calendar-workspace";
import { NotesWorkspaceShell } from "@/components/notes/notes-workspace-shell";
import { NotesWorkspace } from "@/components/notes/notes-workspace";
import { TasksShell } from "@/components/tasks/tasks-workspace-skeleton";
import { CalendarShell } from "@/components/calendar/calendar-workspace-skeleton";
import TodayLoading from "@/app/(app)/today/loading";
import type { NowWorkspace } from "@/features/today/types";
import type { TodoTask } from "@/features/tasks/types";
import { FilesCachedCoversFixture, FilesPolishFixture } from "./files-polish-fixture";
import { NoteEditorPolishFixture } from "./note-editor-polish-fixture";

export type PolishScene = "projects" | "calendar-edit" | "heading" | "career" | "career-filled" | "career-scenarios" | "today" | "today-filled" | "tasks" | "calendar" | "notes" | "note-editor" | "note-pdf" | "files" | "files-cached-covers" | "today-loading" | "tasks-loading" | "calendar-loading";

// Fixture-only, reached through the existing explicitly gated E2E route. Never
// populated from an account, and the browser test never submits these forms.
const now: NowWorkspace = {
  timezone: "Asia/Shanghai", calendar: { today: [], upcoming: [], connection: null },
  tasks: { overdue: [], today: [], upcoming: [] }, career: { upcomingMilestones: [] },
  briefing: { entries: [], date: null }, inboxCount: 0, commitments: [],
  nextAction: { kind: "none", reason: "测试工作区" }, todayBrief: [], attention: [], upcoming: [],
  availability: { calendar: "ready", tasks: "ready", career: "ready", inbox: "ready", briefing: "ready" },
  summary: { todayEventCount: 0, todayTaskCount: 0, attentionCount: 0 },
  focus: { date: "2026-10-02", selectedIds: [], selectedTasks: [], candidates: [], available: true },
};
const filledTask = { id: "e2e-today-task", title: "整理项目复盘：把问题、判断与下一步写清楚", due_at: "2026-10-02T09:00:00Z", importance: "high", status: "notStarted" };
const filledNow: NowWorkspace = {
  ...now,
  summary: { todayEventCount: 2, todayTaskCount: 1, attentionCount: 0 },
  calendar: { ...now.calendar, today: [
    { id: "e2e-all-day", subject: "阅读与学习 · Synthetic fixture", starts_at: "2026-10-01T16:00:00Z", ends_at: "2026-10-02T16:00:00Z", is_all_day: true, location_name: null },
    { id: "e2e-meeting", subject: "项目复盘 / Project review", starts_at: "2026-10-02T06:00:00Z", ends_at: "2026-10-02T07:00:00Z", is_all_day: false, location_name: "测试工作区" },
  ] },
  tasks: { overdue: [], today: [filledTask], upcoming: [] },
  focus: { date: "2026-10-02", selectedIds: [filledTask.id], selectedTasks: [filledTask], candidates: [], available: true },
  commitments: [{ id: "e2e-commitment", kind: "task", title: filledTask.title, whyNow: "今天到期", constraint: "17:00 前完成复盘记录", href: "/tasks?task=e2e-today-task", source: { domain: "tasks", entityId: filledTask.id, label: "Microsoft To Do · 测试清单" }, task: filledTask }],
  todayBrief: [{ id: "e2e-brief", title: "复盘前先核对记录，再组织表达", reason: "这是用于中英文排版与长行换行验证的虚构内容。", priority: 1, sourceRefs: [{ id: "e2e-note", domain: "notes", title: "项目学习记录", href: "/notes/e2e-note" }] }],
  upcoming: [{ id: "e2e-future", kind: "event", title: "每周回顾 / Weekly review", at: "2026-10-03T06:00:00Z", href: "/calendar?event=e2e-future", detail: "核对待办、日程与下一周的学习安排" }],
};
const tasks: TodoTask[] = ["核对本周计划", "整理学习笔记", "准备下一次复盘"].map((title, index) => ({
  id: `e2e-polish-task-${index}`, providerTaskId: `e2e-${index}`, todoListId: "e2e-list", title,
  bodyText: "仅用于布局与交互验证的虚构条目", status: "notStarted", importance: index === 0 ? "high" : "normal",
  dueAt: "2026-10-02T09:00:00Z", completedAt: null, lastModifiedAt: null,
}));
const notes = [
  {
    id: "10000000-0000-4000-8000-000000000010",
    title: "2026 Q4 商业地产与 REITs 估值笔记",
    excerpt: "梳理核心商圈写字楼租金弹性、资本化率假设与现金流折现敏感性区间。",
    updated_at: "2026-10-02T09:10:00Z",
    pinned_at: "2026-10-02T09:10:00Z",
    folder_id: "e2e-folder",
    content_origin: "human",
  },
  {
    id: "10000000-0000-4000-8000-000000000011",
    title: "每周复盘 · 写作心流与精力分配",
    excerpt: "记录本周深度工作时段产出、碎片信息干扰源与下周优先级收口方案。",
    updated_at: "2026-10-01T14:20:00Z",
    pinned_at: "2026-10-01T14:20:00Z",
    folder_id: "e2e-folder-work",
    content_origin: "human",
  },
  {
    id: "10000000-0000-4000-8000-000000000012",
    title: "想法与灵感：极简思想录入机设计准则",
    excerpt: "去除工具条噪音与多余边框，用字体、间距、暖纸与柔和光丝建立安静秩序。",
    updated_at: "2026-09-29T18:05:00Z",
    pinned_at: null,
    folder_id: "e2e-folder",
    content_origin: "human",
  },
  {
    id: "10000000-0000-4000-8000-000000000013",
    title: "阅读摘录 · 结构化写作与表达",
    excerpt: "先结论后证据，用自然节奏和清晰层级取代密不透风的文字墙。",
    updated_at: "2026-09-26T11:30:00Z",
    pinned_at: null,
    folder_id: null,
    content_origin: "human",
  },
];
const folders = [
  { id: "e2e-folder", name: "研究与阅读", parent_id: null },
  { id: "e2e-folder-work", name: "复盘与计划", parent_id: null },
  { id: "e2e-folder-sub", name: "行业案例", parent_id: "e2e-folder" },
];
const lists = [{ id: "e2e-list", displayName: "日常", isDefault: true }];
const events: [] = [];
const categories: [] = [];

const career: CareerHomeData = {
  ownerId: "synthetic-owner",
  now: Date.parse("2026-10-03T08:00:00Z"), timezone: "Asia/Shanghai", pastMilestoneCount: 0, profile: null, directions: [], experienceCount: 0,
  skillCount: 0, resumeCount: 0, opportunities: [], applications: [], milestones: [], unavailable: false,
};
const scenarioTargets: CareerTarget[] = [
  { id: "e2e-historical", title: "历史项目训练", organization_snapshot: "测试组织", role_title_snapshot: "旧岗位参考", status: "paused", next_interview_at: null },
  { id: "e2e-focused", title: "近期英语训练", organization_snapshot: "模拟银行", role_title_snapshot: "实习项目练习", status: "active", next_interview_at: null },
];
const scenarioPreparations = [
  { context_id: "e2e-historical", status: "developing", next_practice_at: null },
  { context_id: "e2e-focused", status: "developing", next_practice_at: null },
];

const filledCareer: CareerHomeData = {
  ...career,
  pastMilestoneCount: 3,
  profile: { professional_headline: "Synthetic fixture · 仅用于职业工作台布局验证", current_stage: null },
  directions: [{ id: "e2e-direction", name: "Synthetic career direction", status: "active", current_decision: "这是长期职业方向，不是招聘岗位。" }],
  opportunities: [{ id: "e2e-job", organization: "Synthetic org", role_title: "示例2027暑期实习", source_url: "https://example.test/jobs/synthetic", recruitment_cycle: "2027暑期", status: "watching", deadline_at: "2026-10-10T12:00:00Z" }],
  milestones: [{ id: "e2e-milestone", title: "示例事项：核对准备材料与接下来的计划", target_date: "2026-10-03", status: "planned" }],
};

export function WorkspacePolishHarness({ scene, textScale }: { scene: PolishScene; textScale?: "200" }) {
  useFixtureTextScale(textScale);
  const pathname = scene === "career-scenarios" ? "/career/interview/targets" : scene === "files-cached-covers" ? "/files" : scene === "heading" ? "/today" : (scene === "note-editor" || scene === "note-pdf") ? "/notes/10000000-0000-4000-8000-000000000001" : `/${scene.replace(/-(loading|filled)$/, "")}`;
  return <div data-testid="workspace-polish-harness" data-scene={scene}>
    <AppShell presentationPathname={pathname}>
      {scene === "projects" ? <ProjectsWorkspace projects={[]} /> : null}
      {scene === "calendar-edit" ? <div className="mx-auto max-w-md p-5"><CalendarEventEditForm event={{ provider_event_id: "fixture-event", subject: "示例定时日程", body_text: "只用于取消和布局验证", starts_at: "2026-10-06T07:00:00Z", ends_at: "2026-10-06T08:00:00Z", is_all_day: false, location_name: null, categories: [], importance: "normal", show_as: "busy", last_synced_at: "2026-10-06T00:00:00Z" }} timezone="Asia/Shanghai" calendarCategories={[]} /></div> : null}
      {scene === "heading" ? <DashboardLayout><PageHeader eyebrow="Collection · 排版验证" title="项目与长期计划 / Projects and long-term plans" description="中英文标题、说明和操作保持清晰层级。This synthetic fixture checks wrapping without hiding long titles." action={<Button>新建项目</Button>} secondaryActions={<Button variant="ghost">查看全部</Button>} /><div className="mt-8 border-t border-[var(--separator)] pt-4 text-[14px] leading-6 text-[var(--text-secondary)]">仅用于共享标题组件的布局验证，不包含个人资料。</div></DashboardLayout> : null}
      {scene === "career" || scene === "career-filled" ? <div><p className="mb-4 text-[12px] text-[var(--text-secondary)]">Synthetic fixture · 以下仅为布局验证，不包含个人经历或业务数据。</p><CareerHomeView data={scene === "career-filled" ? filledCareer : career} showContinue={false}/></div> : null}
      {scene === "career-scenarios" ? <div className="mx-auto max-w-5xl px-4 pt-7"><p className="mb-5 text-xs text-[var(--text-secondary)]">Synthetic Interview Lab fixture · 仅测试本地近期准备选择</p><TargetLibrary ownerId="synthetic-owner" targets={scenarioTargets} preparations={scenarioPreparations} now={Date.parse("2026-10-03T08:00:00Z")} timezone="Asia/Shanghai" unavailable={false}/></div> : null}
      {scene === "today" || scene === "today-filled" ? <NowWorkspaceView workspace={scene === "today-filled" ? filledNow : now} /> : null}
      {scene === "tasks" ? <TaskWorkspace tasks={tasks} lists={lists} initialDayBounds={{ startMs: 0, endMs: 8_640_000_000_000_000 }} /> : null}
      {scene === "calendar" ? <CalendarWorkspace events={events} categories={categories} timezone="Asia/Shanghai" syncStatus={null} scopeReady /> : null}
      {scene === "notes" ? <NotesWorkspaceShell folders={folders} notes={notes}><NotesWorkspace notes={notes} folders={folders} timezone="Asia/Shanghai" state="ready" selectedFolder={null} initialView="all" dailyError={false} initialHasMore={false} /></NotesWorkspaceShell> : null}
      {scene === "note-editor" || scene === "note-pdf" ? <NoteEditorPolishFixture pdf={scene === "note-pdf"} /> : null}
      {scene === "files" ? <FilesPolishFixture /> : null}
      {scene === "files-cached-covers" ? <FilesCachedCoversFixture /> : null}
      {scene === "today-loading" ? <TodayLoading /> : null}
      {scene === "tasks-loading" ? <TasksShell /> : null}
      {scene === "calendar-loading" ? <CalendarShell /> : null}
    </AppShell>
  </div>;
}
