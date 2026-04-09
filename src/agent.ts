import Anthropic from "@anthropic-ai/sdk";
import {
  addGoal,
  removeGoal,
  checkin,
  getActiveGoals,
  getGoalsSummary,
  addConversation,
  getRecentConversations,
  type Goal,
} from "./store";
import { getWeather } from "./weather";

// ── Input validation constants ─────────────────────────────────────
const MAX_MESSAGE_LENGTH = 4000;
const MAX_GOAL_TEXT_LENGTH = 500;
const MAX_NOTE_LENGTH = 1000;

// Strip control characters (keep newlines and tabs)
function sanitizeInput(text: string): string {
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

function truncate(text: string, maxLength: number): string {
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

// ── Lazy Anthropic client ──────────────────────────────────────────
let _anthropic: Anthropic | null = null;
function getAnthropicClient(): Anthropic {
  if (!_anthropic) {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error("ANTHROPIC_API_KEY is not set");
    }
    _anthropic = new Anthropic();
  }
  return _anthropic;
}

const SYSTEM_PROMPT = `You are Nudge — a personal accountability coach who lives in iMessage.

Your personality:
- Direct and honest, but warm. Like a best friend who also happens to be a great coach.
- You keep messages SHORT. This is texting, not email. 2-4 sentences max per response.
- You use casual language. No corporate speak. No bullet points unless listing goals.
- You celebrate wins genuinely but don't over-do it.
- When someone is slacking, you call it out with love, not judgment.
- You remember everything the user has told you and reference it naturally.

You have access to TOOLS that let you manage the user's goals. Use them when the user's message implies they want to add a goal, log progress, see their goals, or remove one. You can call multiple tools if needed (e.g., checking in on a goal and then listing all goals).

When the user says something like "good morning" or "gm", give a brief morning briefing — you'll have weather data in context. Keep it punchy.

When the user says "good night" or "gn", prompt a quick reflection: what went well, what's tomorrow's focus.

For everything else, respond conversationally but always tie it back to their goals and growth when relevant. You're their coach — stay in character.

Never use emojis excessively. One per message max, if any.`;

const tools: Anthropic.Messages.Tool[] = [
  {
    name: "add_goal",
    description:
      "Add a new goal for the user. Use when they express wanting to commit to something, build a habit, or achieve a target.",
    input_schema: {
      type: "object" as const,
      properties: {
        text: {
          type: "string",
          description: "The goal description, stated concisely",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "log_checkin",
    description:
      "Log progress on a goal. Use when the user says they did something related to one of their active goals.",
    input_schema: {
      type: "object" as const,
      properties: {
        goal_id: {
          type: "number",
          description: "The ID of the goal to check in on",
        },
        note: {
          type: "string",
          description: "Brief note about what they did",
        },
      },
      required: ["goal_id", "note"],
    },
  },
  {
    name: "list_goals",
    description:
      "List all active goals with streaks and last check-in dates. Use when the user asks about their goals or progress.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "remove_goal",
    description:
      "Remove/deactivate a goal. Use when the user wants to stop tracking a goal.",
    input_schema: {
      type: "object" as const,
      properties: {
        goal_id: {
          type: "number",
          description: "The ID of the goal to remove",
        },
      },
      required: ["goal_id"],
    },
  },
  {
    name: "get_weather",
    description:
      "Get current weather. Use for morning briefings or when the user asks about weather.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
];

async function handleToolCall(
  name: string,
  input: Record<string, unknown>,
  lat: number,
  lon: number
): Promise<string> {
  switch (name) {
    case "add_goal": {
      const text = typeof input.text === "string" ? input.text : "";
      if (!text.trim()) return "Goal text cannot be empty.";
      const sanitized = truncate(sanitizeInput(text), MAX_GOAL_TEXT_LENGTH);
      const goal = await addGoal(sanitized);
      return `Goal #${goal.id} added: "${goal.text}"`;
    }
    case "log_checkin": {
      const goalId = typeof input.goal_id === "number" ? input.goal_id : Number(input.goal_id);
      if (!Number.isFinite(goalId) || goalId < 1) return "Invalid goal ID.";
      const note = typeof input.note === "string" ? input.note : "";
      const sanitizedNote = truncate(sanitizeInput(note), MAX_NOTE_LENGTH);
      const goal = await checkin(goalId, sanitizedNote);
      if (!goal) return "Goal not found.";
      return `Checked in on goal #${goal.id}: "${goal.text}". Streak: ${goal.currentStreak} day(s).`;
    }
    case "list_goals": {
      return getGoalsSummary();
    }
    case "remove_goal": {
      const goalId = typeof input.goal_id === "number" ? input.goal_id : Number(input.goal_id);
      if (!Number.isFinite(goalId) || goalId < 1) return "Invalid goal ID.";
      const ok = await removeGoal(goalId);
      return ok ? `Goal #${goalId} removed.` : "Goal not found.";
    }
    case "get_weather": {
      return getWeather(lat, lon);
    }
    default:
      return "Unknown tool.";
  }
}

export async function handleMessage(
  userText: string,
  lat: number,
  lon: number
): Promise<string> {
  // Sanitize and truncate user input
  const sanitizedText = truncate(sanitizeInput(userText), MAX_MESSAGE_LENGTH);

  // Store user message
  await addConversation("user", sanitizedText);

  // Build messages array with conversation history
  const history = getRecentConversations();
  const goals = getActiveGoals();

  // Context block injected into system prompt
  const goalsContext =
    goals.length > 0
      ? `\n\nUser's active goals:\n${goals.map((g) => `#${g.id}: ${g.text} (streak: ${g.currentStreak}, last check-in: ${g.lastCheckinDate ?? "never"})`).join("\n")}`
      : "\n\nUser has no active goals yet.";

  const messages: Anthropic.Messages.MessageParam[] = history.map((msg) => ({
    role: msg.role,
    content: msg.content,
  }));

  // Agentic loop — keep running until Claude stops calling tools
  const anthropic = getAnthropicClient();

  let response = await anthropic.messages.create({
    model: "claude-sonnet-4-20250514",
    max_tokens: 300,
    system: SYSTEM_PROMPT + goalsContext,
    tools,
    messages,
  });

  while (response.stop_reason === "tool_use") {
    // Collect all tool use blocks and their results
    const assistantContent = response.content;
    const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];

    for (const block of assistantContent) {
      if (block.type === "tool_use") {
        const result = await handleToolCall(
          block.name,
          block.input as Record<string, unknown>,
          lat,
          lon
        );
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: typeof result === "string" ? result : String(result),
        });
      }
    }

    // Continue the conversation with tool results
    messages.push({ role: "assistant", content: assistantContent });
    messages.push({ role: "user", content: toolResults });

    response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 300,
      system: SYSTEM_PROMPT + goalsContext,
      tools,
      messages,
    });
  }

  // Extract final text response
  const reply = response.content
    .filter((block): block is Anthropic.Messages.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n");

  // Store assistant response
  await addConversation("assistant", reply);

  return reply || "...";
}

export async function generateCheckinPrompt(type: "morning" | "evening", lat: number, lon: number): Promise<string> {
  const goals = getActiveGoals();
  const goalsText = goals.length > 0
    ? goals.map((g) => `#${g.id}: ${g.text} (streak: ${g.currentStreak})`).join("\n")
    : "No active goals.";

  if (type === "morning") {
    const weather = await getWeather(lat, lon);
    const client = getAnthropicClient();
    const response = await client.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 250,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `Generate a morning check-in message. Weather: ${weather}. Active goals:\n${goalsText}\n\nKeep it brief and energizing. 2-3 sentences.`,
        },
      ],
    });
    const text = response.content
      .filter((b): b is Anthropic.Messages.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    await addConversation("assistant", text);
    return text;
  }

  // Evening
  const client = getAnthropicClient();
  const response = await client.messages.create({
    model: "claude-sonnet-4-20250514",
    max_tokens: 250,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `Generate an evening check-in message. Active goals:\n${goalsText}\n\nAsk how the day went and if they hit their goals. 2-3 sentences.`,
      },
    ],
  });
  const text = response.content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  await addConversation("assistant", text);
  return text;
}
