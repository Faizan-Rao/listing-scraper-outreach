import fs from "node:fs";
import path from "node:path";

interface SendState {
  date: string; // YYYY-MM-DD
  sentToday: number;
  hourBucket: string; // YYYY-MM-DDTHH
  sentThisHour: number;
  totalSentThisRun: number;
  totalBouncedThisRun: number;
}

const STATE_PATH = process.env.SEND_STATE_PATH || "./data/send-state.json";

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function hourKey(): string {
  return new Date().toISOString().slice(0, 13);
}

function loadState(): SendState {
  if (fs.existsSync(STATE_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(STATE_PATH, "utf-8")) as SendState;
      const today = todayKey();
      const hour = hourKey();
      return {
        date: raw.date === today ? raw.date : today,
        sentToday: raw.date === today ? raw.sentToday : 0,
        hourBucket: raw.hourBucket === hour ? raw.hourBucket : hour,
        sentThisHour: raw.hourBucket === hour ? raw.sentThisHour : 0,
        totalSentThisRun: 0,
        totalBouncedThisRun: 0,
      };
    } catch {
      // fall through to fresh state on parse error
    }
  }
  return {
    date: todayKey(),
    sentToday: 0,
    hourBucket: hourKey(),
    sentThisHour: 0,
    totalSentThisRun: 0,
    totalBouncedThisRun: 0,
  };
}

function saveState(state: SendState): void {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

export class SendRateTracker {
  private state: SendState;
  private maxPerDay: number;
  private maxPerHour: number;

  constructor(maxPerDay: number, maxPerHour: number) {
    this.state = loadState();
    this.maxPerDay = maxPerDay;
    this.maxPerHour = maxPerHour;
  }

  /** Refresh day/hour buckets in case the run spans a boundary. */
  private refreshBuckets(): void {
    const today = todayKey();
    const hour = hourKey();
    if (this.state.date !== today) {
      this.state.date = today;
      this.state.sentToday = 0;
    }
    if (this.state.hourBucket !== hour) {
      this.state.hourBucket = hour;
      this.state.sentThisHour = 0;
    }
  }

  canSend(): { allowed: boolean; reason?: string } {
    this.refreshBuckets();
    if (this.state.sentToday >= this.maxPerDay) {
      return { allowed: false, reason: `Daily cap reached (${this.maxPerDay}/day).` };
    }
    if (this.state.sentThisHour >= this.maxPerHour) {
      return { allowed: false, reason: `Hourly cap reached (${this.maxPerHour}/hour).` };
    }
    return { allowed: true };
  }

  recordSent(): void {
    this.refreshBuckets();
    this.state.sentToday++;
    this.state.sentThisHour++;
    this.state.totalSentThisRun++;
    saveState(this.state);
  }

  recordBounce(): void {
    this.state.totalBouncedThisRun++;
    saveState(this.state);
  }

  /** Bounce rate for the current run only (used by the circuit breaker). */
  currentRunBounceRate(): number {
    const total = this.state.totalSentThisRun + this.state.totalBouncedThisRun;
    if (total === 0) return 0;
    return this.state.totalBouncedThisRun / total;
  }

  snapshot(): SendState {
    return { ...this.state };
  }
}
