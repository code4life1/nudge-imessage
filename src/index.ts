import "dotenv/config";
import { IMessageSDK, MessageScheduler, definePlugin } from "@photon-ai/imessage-kit";
import { handleMessage, generateCheckinPrompt } from "./agent";
import { initDatabase, closeDatabase } from "./db";

// ── Database initialization ────────────────────────────────────────
initDatabase();
console.log("Database initialized (SQLite with WAL mode).");

// ── Config ──────────────────────────────────────────────────────────
const MY_PHONE = process.env.MY_PHONE_NUMBER;
if (!MY_PHONE) {
  console.error("Set MY_PHONE_NUMBER in .env");
  process.exit(1);
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Set ANTHROPIC_API_KEY in .env");
  process.exit(1);
}

const LAT = parseFloat(process.env.LATITUDE ?? "37.7749");
const LON = parseFloat(process.env.LONGITUDE ?? "-122.4194");
const ENABLE_SCHEDULED = process.env.ENABLE_SCHEDULED_CHECKINS === "true";
const MORNING_HOUR = parseInt(process.env.MORNING_CHECKIN_HOUR ?? "8", 10);
const EVENING_HOUR = parseInt(process.env.EVENING_CHECKIN_HOUR ?? "21", 10);

// ── Plugin: conversation logger ─────────────────────────────────────
const nudgeLogger = definePlugin({
  name: "nudge-logger",
  onNewMessage: (msg) => {
    if (!msg.isFromMe) {
      console.log(`[${new Date().toLocaleTimeString()}] ${msg.sender}: ${msg.text}`);
    }
  },
  onAfterSend: (to) => {
    console.log(`[${new Date().toLocaleTimeString()}] Nudge → ${to}`);
  },
  onError: (err) => {
    console.error(`[error] ${err.message}`);
  },
});

// ── SDK setup ───────────────────────────────────────────────────────
const sdk = new IMessageSDK({
  debug: false,
  plugins: [nudgeLogger],
});

console.log("Nudge is online. Listening for messages...");
console.log(`Responding to: ${MY_PHONE}`);

// ── Message watcher ─────────────────────────────────────────────────
let processing = false;

await sdk.startWatching({
  onDirectMessage: async (msg) => {
    // Only respond to messages from the configured user
    if (msg.isFromMe) return;
    if (!msg.sender.includes(MY_PHONE.replace("+", "")) && msg.sender !== MY_PHONE) return;
    if (!msg.text || msg.text.trim().length === 0) return;

    // Prevent overlapping responses
    if (processing) return;
    processing = true;

    try {
      const reply = await handleMessage(msg.text, LAT, LON);
      await sdk.send(msg.sender, reply);
    } catch (err) {
      console.error("Failed to handle message:", err);
      await sdk.send(msg.sender, "Sorry, hit a snag. Try again in a sec.");
    } finally {
      processing = false;
    }
  },
});

// ── Scheduled check-ins (optional) ──────────────────────────────────
if (ENABLE_SCHEDULED) {
  const scheduler = new MessageScheduler(sdk, { debug: false }, {
    onSent: (msg) => console.log(`[scheduled] Sent: ${msg.id}`),
    onError: (msg, err) => console.error(`[scheduled] Failed ${msg.id}: ${err.message}`),
  });

  // Morning check-in
  const tomorrowMorning = new Date();
  tomorrowMorning.setDate(tomorrowMorning.getDate() + 1);
  tomorrowMorning.setHours(MORNING_HOUR, 0, 0, 0);

  // We use a recurring interval that fires daily.
  // On each fire, we generate a fresh AI-powered message.
  const morningInterval = 24 * 60 * 60 * 1000;

  // For the scheduler, we need static content. So we set up a manual interval instead.
  const scheduleMorning = async () => {
    try {
      const msg = await generateCheckinPrompt("morning", LAT, LON);
      await sdk.send(MY_PHONE, msg);
    } catch (err) {
      console.error("[morning check-in] Failed:", err);
    }
  };

  const scheduleEvening = async () => {
    try {
      const msg = await generateCheckinPrompt("evening", LAT, LON);
      await sdk.send(MY_PHONE, msg);
    } catch (err) {
      console.error("[evening check-in] Failed:", err);
    }
  };

  // Calculate ms until next morning/evening
  function msUntilHour(hour: number): number {
    const now = new Date();
    const target = new Date();
    target.setHours(hour, 0, 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);
    return target.getTime() - now.getTime();
  }

  // Start morning schedule
  setTimeout(() => {
    scheduleMorning();
    setInterval(scheduleMorning, morningInterval);
  }, msUntilHour(MORNING_HOUR));

  // Start evening schedule
  setTimeout(() => {
    scheduleEvening();
    setInterval(scheduleEvening, morningInterval);
  }, msUntilHour(EVENING_HOUR));

  console.log(`Scheduled check-ins: morning at ${MORNING_HOUR}:00, evening at ${EVENING_HOUR}:00`);

  process.on("SIGINT", () => {
    scheduler.destroy();
  });
}

// ── Graceful shutdown ───────────────────────────────────────────────
process.on("SIGINT", async () => {
  console.log("\nNudge signing off.");
  sdk.stopWatching();
  closeDatabase();
  await sdk.close();
  process.exit(0);
});
