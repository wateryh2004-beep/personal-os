export type PaperMood = "warm" | "cream" | "ink";

export const PAPER_MOOD_STORAGE_KEY = "personal-os:notes-paper-mood:v1";

export const PAPER_MOODS: ReadonlyArray<{
  id: PaperMood;
  label: string;
  swatch: string;
  ring: string;
}> = [
  { id: "warm", label: "暖白棉纸", swatch: "#FAF8F3", ring: "#D4CFC4" },
  { id: "cream", label: "柔米纸感", swatch: "#F5EFE4", ring: "#CBBFA9" },
  { id: "ink", label: "深夜墨纸", swatch: "#171B19", ring: "#3B4A43" },
] as const;

export function isPaperMood(value: unknown): value is PaperMood {
  return value === "warm" || value === "cream" || value === "ink";
}

export function readStoredPaperMood(): PaperMood {
  if (typeof window === "undefined") return "warm";
  try {
    const raw = window.localStorage.getItem(PAPER_MOOD_STORAGE_KEY);
    return isPaperMood(raw) ? raw : "warm";
  } catch {
    return "warm";
  }
}

export function storePaperMood(mood: PaperMood): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PAPER_MOOD_STORAGE_KEY, mood);
  } catch {
    /* Keep the live preference even if storage is restricted. */
  }
}
