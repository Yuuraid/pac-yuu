import type { Direction, GhostId } from "./types";

export const MAZE_WIDTH = 28;
export const MAZE_HEIGHT = 31;

/** Integer sub-units per tile (avoids floating-point drift across runtimes). */
export const SUB_TILE = 120;
export const HALF_TILE = SUB_TILE / 2;

/** Deterministic logic simulation rate (Hz). Client interpolates smoothly at 60+ fps. */
export const LOGIC_TPS = 30;

export const INITIAL_LIVES = 3;
export const EXTRA_LIFE_SCORE = 10_000;

export const POINTS_PELLET = 10;
export const POINTS_POWER = 50;
export const POINTS_GHOST_BASE = 200;

export const READY_TICKS = 45; // 1.5s
export const DYING_TICKS = 45; // 1.5s
export const LEVEL_CLEAR_TICKS = 60; // 2.0s
export const FRUIT_DURATION_TICKS = 285; // 9.5s

/** Maximum limits enforced by server replay verification. */
export const MAX_REPLAY_INPUTS = 25_000;
export const MAX_REPLAY_TICKS = 180_000; // 100 minutes at 30 Hz

/** Classic priority order for ghost intersection tie-breaking: Up > Left > Down > Right. */
export const DIR_PRIORITY: readonly Direction[] = ["U", "L", "D", "R"];

export const DIR_VEC: Record<Direction, { dx: number; dy: number }> = {
  U: { dx: 0, dy: -1 },
  L: { dx: -1, dy: 0 },
  D: { dx: 0, dy: 1 },
  R: { dx: 1, dy: 0 },
};

export const OPPOSITE_DIR: Record<Direction, Direction> = {
  U: "D",
  D: "U",
  L: "R",
  R: "L",
};

/** Fixed Scatter targets outside the maze corners (classic arcade coordinates). */
export const SCATTER_TARGETS: Record<GhostId, { tx: number; ty: number }> = {
  blinky: { tx: 25, ty: -3 },
  pinky: { tx: 2, ty: -3 },
  inky: { tx: 27, ty: 31 },
  clyde: { tx: 0, ty: 31 },
};

/** Ghost house reference points (in tile coordinates). */
export const GHOST_HOUSE_DOOR_OUT = { tx: 13, ty: 11 };
export const GHOST_HOUSE_CENTER_X = 14 * SUB_TILE; // between col 13 and 14
export const GHOST_HOUSE_EXIT_Y = 11 * SUB_TILE + HALF_TILE;
export const GHOST_HOUSE_HOME_Y = 14 * SUB_TILE + HALF_TILE;

export interface LevelConfig {
  playerSpeed: number;
  ghostSpeed: number;
  ghostTunnelSpeed: number;
  frightSpeed: number;
  eatenSpeed: number;
  frightTicks: number;
  fruitPoints: number;
  fruitKind: number;
  /** Alternating [scatter, chase, ...] durations in ticks. Last value is Infinity. */
  modeSchedule: readonly number[];
  /** Cruise Elroy (Blinky speed boost) remaining dot thresholds & speeds. */
  elroy1Dots: number;
  elroy1Speed: number;
  elroy2Dots: number;
  elroy2Speed: number;
}

const SCHEDULE_LV1 = [7 * 30, 20 * 30, 7 * 30, 20 * 30, 5 * 30, 20 * 30, 5 * 30, Number.MAX_SAFE_INTEGER] as const;
const SCHEDULE_LV2_4 = [7 * 30, 20 * 30, 7 * 30, 20 * 30, 5 * 30, 1033 * 30, 1, Number.MAX_SAFE_INTEGER] as const;
const SCHEDULE_LV5_PLUS = [5 * 30, 20 * 30, 5 * 30, 20 * 30, 5 * 30, 1037 * 30, 1, Number.MAX_SAFE_INTEGER] as const;

export function getLevelConfig(level: number): LevelConfig {
  const fruitPoints =
    level === 1 ? 100
    : level === 2 ? 300
    : level <= 4 ? 500
    : level <= 6 ? 700
    : level <= 8 ? 1000
    : level <= 10 ? 2000
    : level <= 12 ? 3000
    : 5000;

  const fruitKind =
    level === 1 ? 0
    : level === 2 ? 1
    : level <= 4 ? 2
    : level <= 6 ? 3
    : level <= 8 ? 4
    : level <= 10 ? 5
    : level <= 12 ? 6
    : 7;

  if (level === 1) {
    return {
      playerSpeed: 26,
      ghostSpeed: 24,
      ghostTunnelSpeed: 13,
      frightSpeed: 16,
      eatenSpeed: 48,
      frightTicks: 6 * LOGIC_TPS,
      fruitPoints,
      fruitKind,
      modeSchedule: SCHEDULE_LV1,
      elroy1Dots: 20,
      elroy1Speed: 26,
      elroy2Dots: 10,
      elroy2Speed: 27,
    };
  }

  if (level <= 4) {
    const frightSec = level === 2 ? 5 : level === 3 ? 4 : 3;
    return {
      playerSpeed: 29,
      ghostSpeed: 27,
      ghostTunnelSpeed: 15,
      frightSpeed: 18,
      eatenSpeed: 48,
      frightTicks: frightSec * LOGIC_TPS,
      fruitPoints,
      fruitKind,
      modeSchedule: SCHEDULE_LV2_4,
      elroy1Dots: 30,
      elroy1Speed: 29,
      elroy2Dots: 15,
      elroy2Speed: 30,
    };
  }

  if (level <= 8) {
    const frightSec = level === 5 ? 2 : level <= 7 ? 2 : 1;
    return {
      playerSpeed: 32,
      ghostSpeed: 30,
      ghostTunnelSpeed: 16,
      frightSpeed: 19,
      eatenSpeed: 50,
      frightTicks: frightSec * LOGIC_TPS,
      fruitPoints,
      fruitKind,
      modeSchedule: SCHEDULE_LV5_PLUS,
      elroy1Dots: 40,
      elroy1Speed: 32,
      elroy2Dots: 20,
      elroy2Speed: 33,
    };
  }

  // Level 9+: high pressure escalation so runs have a clear skill ceiling
  const frightTicks = level <= 10 ? 1 * LOGIC_TPS : level <= 14 ? 15 : 0;
  const ghostSpeed = level <= 12 ? 32 : level <= 16 ? 33 : 35;
  return {
    playerSpeed: 32,
    ghostSpeed,
    ghostTunnelSpeed: 17,
    frightSpeed: 20,
    eatenSpeed: 52,
    frightTicks,
    fruitPoints,
    fruitKind,
    modeSchedule: SCHEDULE_LV5_PLUS,
    elroy1Dots: 60,
    elroy1Speed: ghostSpeed + 1,
    elroy2Dots: 30,
    elroy2Speed: ghostSpeed + 2,
  };
}
