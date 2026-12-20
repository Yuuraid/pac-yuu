export type Direction = "U" | "L" | "D" | "R";

export type GhostId = "blinky" | "pinky" | "inky" | "clyde";

export type GhostMode = "house" | "leaving" | "scatter" | "chase" | "frightened" | "eaten";

export type GamePhase = "ready" | "playing" | "dying" | "level_clear" | "game_over";

export type TileType = "wall" | "void" | "empty" | "pellet" | "power" | "door" | "house";

/** Compact recorded player input change: [tick, direction]. */
export type InputEvent = [tick: number, dir: Direction];

export interface PlayerState {
  /** Sub-tile coordinates (1 tile = SUB_TILE units). */
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  dir: Direction;
  queuedDir: Direction;
  moving: boolean;
  /** Number of ticks player paused briefly when eating a dot (classic subtle feel). */
  eatFreezeTicks: number;
}

export interface GhostState {
  id: GhostId;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  dir: Direction;
  mode: GhostMode;
  /** True when global mode flip requests a 180-degree reversal at next opportunity. */
  pendingReverse: boolean;
  /** True only if a Power Pellet was eaten while this ghost was already in the house/leaving. */
  frightenedOnExit: boolean;
  /** Ticks remaining before exiting house if dot threshold not yet met. */
  houseTimer: number;
  /** Dot count required in current level for release. */
  releaseDots: number;
}

export interface BonusFruitState {
  active: boolean;
  x: number;
  y: number;
  timer: number;
  points: number;
  kind: number;
}

export interface ScorePopup {
  x: number;
  y: number;
  points: number;
  timer: number;
}

export interface GameState {
  tick: number;
  seed: number;
  rngState: number;
  phase: GamePhase;
  phaseTimer: number;
  score: number;
  lives: number;
  level: number;
  extraLifeAwarded: boolean;
  /** Flat array (MAZE_WIDTH * MAZE_HEIGHT): 0=none, 1=pellet, 2=power */
  pellets: Uint8Array;
  pelletsRemaining: number;
  pelletsEatenThisLevel: number;
  globalMode: "scatter" | "chase";
  modePhaseIndex: number;
  modeTimer: number;
  frightenedTimer: number;
  frightenedDuration: number;
  ghostCombo: number;
  fruitSpawnCount: number;
  fruit: BonusFruitState;
  player: PlayerState;
  ghosts: GhostState[];
  /** Visual-only popups (do not affect simulation determinism). */
  popups: ScorePopup[];
  /** Stats for verification/audit metadata. */
  ghostsEatenTotal: number;
  fruitsEatenTotal: number;
}

export interface ReplayResult {
  valid: boolean;
  reason?: string;
  score: number;
  level: number;
  totalTicks: number;
  ghostsEaten: number;
  fruitsEaten: number;
}
