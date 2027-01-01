/**
 * خط وكرة persistence — IndexedDB save with schema validation and atomic
 * replacement (Astra), plus the single-active-session guard (Claude).
 *
 * Saved: cash (as a decimal string), upgrade levels, lifetime stats,
 * coach progress and settings. The ball and the lines are NEVER saved —
 * a cold launch always starts with a fresh ball and an empty field.
 * There are no offline earnings: play is arranging temporary geometry.
 */
import {
  MAX_BOUNCINESS_LEVEL,
  MAX_BOUNCE_VALUE_LEVEL,
  MAX_LINES_LEVEL,
  type UpgradeLevels,
} from './economy.ts';
import {
  defaultProgress,
  emptyStats,
  type BounceProgress,
  type BounceSettings,
  type BounceStats,
  type GameSpeed,
} from './state.ts';

export interface BounceSaveData {
  version: 1;
  cash: string;
  levels: UpgradeLevels;
  lifetime: BounceStats;
  progress: BounceProgress;
  settings: BounceSettings & { sound: boolean };
  savedAt: number;
}

const DB_NAME = 'naqla-bounce';
const STORE_NAME = 'save';
const RECORD_KEY = 'main';
const HEARTBEAT_KEY = 'naqla-bounce-session';
const HEARTBEAT_MS = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampLevel(value: unknown, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 0;
  return Math.min(Math.max(n, 0), max);
}

function parseStats(value: unknown): BounceStats {
  const base = emptyStats();
  if (!isRecord(value)) return base;
  for (const key of Object.keys(base) as (keyof BounceStats)[]) {
    const v = value[key];
    base[key] = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
  }
  return base;
}

function parseProgress(value: unknown): BounceProgress {
  const base = defaultProgress();
  if (!isRecord(value)) return base;
  base.ballsReleased = clampLevel(value.ballsReleased, 9999);
  base.purchases = clampLevel(value.purchases, 999999);
  base.tutorialDone = value.tutorialDone === true;
  base.upgradesRevealed = value.upgradesRevealed === true;
  base.sawAffordable = value.sawAffordable === true;
  return base;
}

function parseSettings(value: unknown): BounceSettings & { sound: boolean } {
  const base: BounceSettings & { sound: boolean } = {
    speed: 1,
    offsetLine: false,
    twoTap: false,
    sound: true,
  };
  if (!isRecord(value)) return base;
  if (value.speed === 0.75 || value.speed === 0.5 || value.speed === 1)
    base.speed = value.speed as GameSpeed;
  base.offsetLine = value.offsetLine === true;
  base.twoTap = value.twoTap === true;
  base.sound = value.sound !== false;
  return base;
}

/** Validate an untrusted record into a BounceSaveData, or null if unusable. */
export function validateSave(value: unknown): BounceSaveData | null {
  if (!isRecord(value) || value.version !== 1) return null;
  if (typeof value.cash !== 'string' || !/^\d+$/.test(value.cash)) return null;
  if (!isRecord(value.levels)) return null;
  const levels: UpgradeLevels = {
    bounceValue: clampLevel(value.levels.bounceValue, MAX_BOUNCE_VALUE_LEVEL),
    maxLines: clampLevel(value.levels.maxLines, MAX_LINES_LEVEL),
    bounciness: clampLevel(value.levels.bounciness, MAX_BOUNCINESS_LEVEL),
  };
  return {
    version: 1,
    cash: value.cash,
    levels,
    lifetime: parseStats(value.lifetime),
    progress: parseProgress(value.progress),
    settings: parseSettings(value.settings),
    savedAt:
      typeof value.savedAt === 'number' && Number.isFinite(value.savedAt) ? value.savedAt : 0,
  };
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME))
        request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

export async function loadSave(): Promise<BounceSaveData | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      request.onsuccess = () => {
        db.close();
        resolve(validateSave(request.result));
      };
      request.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Atomic replacement: the whole record is written in a single put inside
 * one transaction, so a crash mid-save can never leave a torn state.
 */
export async function storeSave(data: BounceSaveData): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(data, RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

// ---------------------------------------------------- single-session guard

export interface SessionGuard {
  /** True while this window is the one allowed to play. */
  readonly active: boolean;
  dispose(): void;
}

interface Heartbeat {
  id: string;
  at: number;
}

/**
 * Claim the single active session. The newest window wins: claiming
 * overwrites the heartbeat, and the older window notices on its next
 * beat and pauses itself (Claude's second-window rule). Implemented with
 * a localStorage heartbeat + BroadcastChannel for instant takeover.
 */
export function claimSession(onTakeover: () => void): SessionGuard {
  const id = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
  let active = true;
  let disposed = false;
  let channel: BroadcastChannel | null = null;

  const beat = () => {
    try {
      localStorage.setItem(HEARTBEAT_KEY, JSON.stringify({ id, at: Date.now() } satisfies Heartbeat));
    } catch {
      /* storage unavailable: play on without the guard */
    }
  };
  const check = () => {
    if (disposed || !active) return;
    try {
      const raw = localStorage.getItem(HEARTBEAT_KEY);
      if (!raw) return;
      const other = JSON.parse(raw) as Heartbeat;
      if (other.id !== id && other.at > Date.now() - HEARTBEAT_MS * 3) {
        active = false;
        onTakeover();
      }
    } catch {
      /* ignore malformed heartbeats */
    }
  };

  beat();
  const timer = setInterval(() => {
    // Check BEFORE beating: a superseded tab must notice the newer
    // heartbeat and stop — beating first overwrote the claim with its
    // own id, so the check read its own id back and two tabs both
    // stayed active, writing competing saves.
    check();
    if (active) beat();
  }, HEARTBEAT_MS);
  try {
    channel = new BroadcastChannel('naqla-bounce-session');
    channel.onmessage = (event: MessageEvent) => {
      if (disposed || !active) return;
      const data = event.data as { type?: string; id?: string } | null;
      if (data?.type === 'claim' && data.id && data.id !== id) {
        active = false;
        onTakeover();
      }
    };
    channel.postMessage({ type: 'claim', id });
  } catch {
    channel = null;
  }

  return {
    get active() {
      return active;
    },
    dispose() {
      disposed = true;
      clearInterval(timer);
      try {
        channel?.close();
      } catch {
        /* already closed */
      }
    },
  };
}
