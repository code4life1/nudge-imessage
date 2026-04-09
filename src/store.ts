import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";

export interface Goal {
  id: number;
  text: string;
  created: string;
  checkins: { date: string; note: string }[];
  currentStreak: number;
  lastCheckinDate: string | null;
  active: boolean;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

interface StoreData {
  goals: Goal[];
  conversations: ConversationMessage[];
  nextGoalId: number;
}

const DATA_PATH = join(dirname(new URL(import.meta.url).pathname), "..", "data", "nudge.json");
const CONVERSATION_WINDOW = 20;

function defaultData(): StoreData {
  return { goals: [], conversations: [], nextGoalId: 1 };
}

function load(): StoreData {
  try {
    if (!existsSync(DATA_PATH)) return defaultData();
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return defaultData();
  }
}

// Simple write lock to prevent concurrent read-modify-write races
let writeLock = false;
const lockQueue: Array<() => void> = [];

async function acquireLock(): Promise<void> {
  if (!writeLock) {
    writeLock = true;
    return;
  }
  return new Promise((resolve) => {
    lockQueue.push(() => {
      writeLock = true;
      resolve();
    });
  });
}

function releaseLock(): void {
  if (lockQueue.length > 0) {
    const next = lockQueue.shift()!;
    next();
  } else {
    writeLock = false;
  }
}

function save(data: StoreData): void {
  const dir = dirname(DATA_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export async function addGoal(text: string): Promise<Goal> {
  await acquireLock();
  try {
    const data = load();
    const goal: Goal = {
      id: data.nextGoalId++,
      text,
      created: new Date().toISOString().split("T")[0],
      checkins: [],
      currentStreak: 0,
      lastCheckinDate: null,
      active: true,
    };
    data.goals.push(goal);
    save(data);
    return goal;
  } finally {
    releaseLock();
  }
}

export async function removeGoal(id: number): Promise<boolean> {
  await acquireLock();
  try {
    const data = load();
    const goal = data.goals.find((g) => g.id === id);
    if (!goal) return false;
    goal.active = false;
    save(data);
    return true;
  } finally {
    releaseLock();
  }
}

export async function checkin(goalId: number, note: string): Promise<Goal | null> {
  await acquireLock();
  try {
    const data = load();
    const goal = data.goals.find((g) => g.id === goalId && g.active);
    if (!goal) return null;

    const today = new Date().toISOString().split("T")[0];
    goal.checkins.push({ date: today, note });

    // Update streak
    if (goal.lastCheckinDate) {
      const last = new Date(goal.lastCheckinDate);
      const now = new Date(today);
      const diffDays = Math.floor((now.getTime() - last.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays <= 1) {
        goal.currentStreak++;
      } else {
        goal.currentStreak = 1;
      }
    } else {
      goal.currentStreak = 1;
    }
    goal.lastCheckinDate = today;

    save(data);
    return goal;
  } finally {
    releaseLock();
  }
}

export function getActiveGoals(): Goal[] {
  return load().goals.filter((g) => g.active);
}

export function getAllGoals(): Goal[] {
  return load().goals;
}

export function getGoalById(id: number): Goal | null {
  return load().goals.find((g) => g.id === id) ?? null;
}

export async function addConversation(role: "user" | "assistant", content: string): Promise<void> {
  await acquireLock();
  try {
    const data = load();
    data.conversations.push({
      role,
      content,
      timestamp: new Date().toISOString(),
    });
    // Keep only last N messages to avoid unbounded growth
    if (data.conversations.length > CONVERSATION_WINDOW * 3) {
      data.conversations = data.conversations.slice(-CONVERSATION_WINDOW * 2);
    }
    save(data);
  } finally {
    releaseLock();
  }
}

export function getRecentConversations(): ConversationMessage[] {
  return load().conversations.slice(-CONVERSATION_WINDOW);
}

export function getGoalsSummary(): string {
  const goals = getActiveGoals();
  if (goals.length === 0) return "No active goals yet.";

  return goals
    .map((g) => {
      const streak = g.currentStreak > 0 ? ` (${g.currentStreak}-day streak)` : "";
      const lastCheckin = g.lastCheckinDate ? ` — last check-in: ${g.lastCheckinDate}` : " — no check-ins yet";
      return `#${g.id}: ${g.text}${streak}${lastCheckin}`;
    })
    .join("\n");
}
