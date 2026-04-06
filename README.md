# Nudge

**An AI accountability coach that lives in your iMessage.**

Text Nudge your goals, and it holds you to them — checking in daily, tracking streaks, and never letting you off easy.

## What it does

Nudge is a conversational accountability agent powered by Claude. You text it like a friend, and it:

- **Tracks your goals** — tell it what you're working on, it remembers
- **Logs your progress** — say "went for a run" and it checks you in, tracks your streak
- **Morning briefings** — text "good morning" and get weather + today's priorities
- **Evening reflections** — text "good night" and it prompts you to reflect
- **Coaches you** — it knows your goals, your streaks, your patterns. It keeps you honest.
- **Proactive check-ins** — optionally sends you scheduled morning/evening nudges

No commands to memorize. No UI. Just text.

## Example conversation

```
You:    I want to meditate every day
Nudge:  Locked in — goal #1: meditate daily. Starting fresh, day zero. Text me when you sit.

You:    Just did 10 minutes
Nudge:  Day 1. Solid start. Same time tomorrow?

You:    good morning
Nudge:  Morning. Partly cloudy, 62°F. You've got one goal on the board — meditation.
        Yesterday was day 1. Let's make it 2.

You:    I skipped today
Nudge:  That's real. One skip doesn't kill momentum — but two in a row does.
        What's getting in the way?
```

## Architecture

```
src/
├── index.ts    — Entry point: SDK watcher, scheduler, plugin wiring
├── agent.ts    — Claude-powered brain with tool use for goal management
├── store.ts    — Persistent JSON store for goals, streaks, conversation history
└── weather.ts  — Open-Meteo API (free, no key) for morning briefings
```

**Stack:**
- [Photon imessage-kit](https://github.com/photon-hq/imessage-kit) — iMessage send/receive
- [Anthropic Claude API](https://docs.anthropic.com/) — AI reasoning with tool use
- [Open-Meteo](https://open-meteo.com/) — Free weather data
- Node.js + tsx

**SDK features used:**
- `startWatching` + `onDirectMessage` for real-time message handling
- `sdk.send` for responses
- `MessageScheduler` for proactive daily check-ins
- `definePlugin` for conversation logging
- Chain API (`ifFromOthers()`) pattern for loop prevention

## Setup

### Prerequisites

- macOS with Messages.app configured
- Node.js >= 18 (or [Bun](https://bun.sh/))
- Full Disk Access granted to your terminal (System Settings → Privacy & Security → Full Disk Access)
- An [Anthropic API key](https://console.anthropic.com/)

### Install

```bash
git clone <this-repo>
cd nudge
npm install
```

### Configure

```bash
cp .env.example .env
```

Edit `.env`:

```env
ANTHROPIC_API_KEY=sk-ant-your-key-here
MY_PHONE_NUMBER=+1234567890

# Optional: your location for weather
LATITUDE=37.7749
LONGITUDE=-122.4194

# Optional: proactive daily messages
ENABLE_SCHEDULED_CHECKINS=true
MORNING_CHECKIN_HOUR=8
EVENING_CHECKIN_HOUR=21
```

### Run

```bash
npm start
```

Nudge is now listening. Open Messages.app and text yourself from another device, or have a friend text your number.

## How it works

1. **Message arrives** → Photon SDK's watcher picks it up
2. **Filtered** → only responds to your configured phone number
3. **Sent to Claude** → with your full goal state + recent conversation history as context
4. **Claude uses tools** → `add_goal`, `log_checkin`, `list_goals`, `remove_goal`, `get_weather`
5. **Response sent back** → via `sdk.send` through iMessage
6. **Everything persisted** → goals, streaks, and conversation history saved to local JSON

## Built for the Photon Build Challenge

This project was built for the [Photon iMessage Kit Build Challenge](https://github.com/photon-hq/imessage-kit).
