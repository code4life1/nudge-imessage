import { getDb } from "./db";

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

const CONVERSATION_WINDOW = 20;

interface GoalRow {
  id: number;
  text: string;
  created: string;
  current_streak: number;
  last_checkin_date: string | null;
  active: number;
}

function rowToGoal(row: GoalRow): Goal {
  const db = getDb();
  const checkins = db
    .prepare("SELECT date, note FROM checkins WHERE goal_id = ? ORDER BY id")
    .all(row.id) as { date: string; note: string }[];

  return {
    id: row.id,
    text: row.text,
    created: row.created,
    checkins,
    currentStreak: row.current_streak,
    lastCheckinDate: row.last_checkin_date,
    active: row.active === 1,
  };
}

export function addGoal(text: string): Goal {
  const db = getDb();
  const created = new Date().toISOString().split("T")[0];

  const result = db
    .prepare(
      "INSERT INTO goals (text, created, current_streak, last_checkin_date, active) VALUES (?, ?, 0, NULL, 1)"
    )
    .run(text, created);

  return {
    id: Number(result.lastInsertRowid),
    text,
    created,
    checkins: [],
    currentStreak: 0,
    lastCheckinDate: null,
    active: true,
  };
}

export function removeGoal(id: number): boolean {
  const db = getDb();
  const result = db
    .prepare("UPDATE goals SET active = 0 WHERE id = ? AND active = 1")
    .run(id);
  return result.changes > 0;
}

export function checkin(goalId: number, note: string): Goal | null {
  const db = getDb();
  const today = new Date().toISOString().split("T")[0];

  const row = db
    .prepare("SELECT * FROM goals WHERE id = ? AND active = 1")
    .get(goalId) as GoalRow | undefined;

  if (!row) return null;

  // Insert check-in record
  db.prepare("INSERT INTO checkins (goal_id, date, note) VALUES (?, ?, ?)").run(
    goalId,
    today,
    note
  );

  // Update streak
  let newStreak: number;
  if (row.last_checkin_date) {
    const last = new Date(row.last_checkin_date);
    const now = new Date(today);
    const diffDays = Math.floor(
      (now.getTime() - last.getTime()) / (1000 * 60 * 60 * 24)
    );
    newStreak = diffDays <= 1 ? row.current_streak + 1 : 1;
  } else {
    newStreak = 1;
  }

  db.prepare(
    "UPDATE goals SET current_streak = ?, last_checkin_date = ? WHERE id = ?"
  ).run(newStreak, today, goalId);

  // Return the updated goal with checkins
  const checkins = db
    .prepare("SELECT date, note FROM checkins WHERE goal_id = ? ORDER BY id")
    .all(goalId) as { date: string; note: string }[];

  return {
    id: row.id,
    text: row.text,
    created: row.created,
    checkins,
    currentStreak: newStreak,
    lastCheckinDate: today,
    active: true,
  };
}

export function getActiveGoals(): Goal[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM goals WHERE active = 1")
    .all() as GoalRow[];
  return rows.map(rowToGoal);
}

export function getAllGoals(): Goal[] {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM goals").all() as GoalRow[];
  return rows.map(rowToGoal);
}

export function getGoalById(id: number): Goal | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM goals WHERE id = ?")
    .get(id) as GoalRow | undefined;
  if (!row) return null;
  return rowToGoal(row);
}

export function addConversation(
  role: "user" | "assistant",
  content: string
): void {
  const db = getDb();
  const timestamp = new Date().toISOString();
  db.prepare(
    "INSERT INTO conversations (role, content, timestamp) VALUES (?, ?, ?)"
  ).run(role, content, timestamp);

  // Keep only the last N*3 messages to avoid unbounded growth
  const maxRows = CONVERSATION_WINDOW * 3;
  const count = (
    db.prepare("SELECT COUNT(*) as cnt FROM conversations").get() as {
      cnt: number;
    }
  ).cnt;
  if (count > maxRows) {
    const excess = count - CONVERSATION_WINDOW * 2;
    db.prepare(
      "DELETE FROM conversations WHERE id IN (SELECT id FROM conversations ORDER BY id LIMIT ?)"
    ).run(excess);
  }
}

export function getRecentConversations(): ConversationMessage[] {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT role, content, timestamp FROM conversations ORDER BY id DESC LIMIT ?"
    )
    .all(CONVERSATION_WINDOW) as ConversationMessage[];
  return rows.reverse();
}

export function getGoalsSummary(): string {
  const goals = getActiveGoals();
  if (goals.length === 0) return "No active goals yet.";

  return goals
    .map((g) => {
      const streak =
        g.currentStreak > 0 ? ` (${g.currentStreak}-day streak)` : "";
      const lastCheckin = g.lastCheckinDate
        ? ` — last check-in: ${g.lastCheckinDate}`
        : " — no check-ins yet";
      return `#${g.id}: ${g.text}${streak}${lastCheckin}`;
    })
    .join("\n");
}
