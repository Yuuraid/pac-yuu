import {
  DIR_PRIORITY,
  DIR_VEC,
  DYING_TICKS,
  EXTRA_LIFE_SCORE,
  FRUIT_DURATION_TICKS,
  GHOST_HOUSE_CENTER_X,
  GHOST_HOUSE_DOOR_OUT,
  GHOST_HOUSE_EXIT_Y,
  GHOST_HOUSE_HOME_Y,
  HALF_TILE,
  INITIAL_LIVES,
  LEVEL_CLEAR_TICKS,
  MAX_REPLAY_INPUTS,
  MAX_REPLAY_TICKS,
  MAZE_WIDTH,
  OPPOSITE_DIR,
  POINTS_GHOST_BASE,
  POINTS_PELLET,
  POINTS_POWER,
  READY_TICKS,
  SCATTER_TARGETS,
  SUB_TILE,
  getLevelConfig,
} from "./constants";
import {
  createInitialPellets,
  getMazeForLevel,
  isTunnelTile,
  isWalkableForGhost,
  isWalkableForPlayer,
  tileIndex,
  type MazeDefinition,
} from "./maze";
import { nextInt, normalizeSeed } from "./prng";
import type { Direction, GameState, GhostState, InputEvent, PlayerState, ReplayResult } from "./types";

const WORLD_WIDTH = MAZE_WIDTH * SUB_TILE;
const CORNER_TOLERANCE = 28; // sub-units (~0.23 tile) for snappy turns
const COLLISION_DIST_SQ = 68 * 68;
const PELLET_PICKUP_DIST_SQ = 70 * 70;
const FRUIT_COLLISION_DIST_SQ = 84 * 84;
const FRUIT_X = 14 * SUB_TILE;
const FRUIT_Y = 17 * SUB_TILE + HALF_TILE;

function wrapX(x: number): number {
  let wx = x % WORLD_WIDTH;
  if (wx < 0) wx += WORLD_WIDTH;
  return wx;
}

function wrapTileX(tx: number): number {
  let w = tx % MAZE_WIDTH;
  if (w < 0) w += MAZE_WIDTH;
  return w;
}

function posToTile(coord: number): number {
  return Math.floor(coord / SUB_TILE);
}

function tileCenter(t: number): number {
  return t * SUB_TILE + HALF_TILE;
}

function isPerpendicular(a: Direction, b: Direction): boolean {
  return a !== b && OPPOSITE_DIR[a] !== b;
}

function createInitialPlayer(): PlayerState {
  const x = 14 * SUB_TILE;
  const y = 23 * SUB_TILE + HALF_TILE;
  return {
    x,
    y,
    prevX: x,
    prevY: y,
    dir: "L",
    queuedDir: "L",
    moving: true,
    eatFreezeTicks: 0,
  };
}

function createInitialGhosts(level: number, globalMode: "scatter" | "chase"): GhostState[] {
  const inkyDots = level === 1 ? 30 : level === 2 ? 10 : 0;
  const clydeDots = level === 1 ? 60 : level === 2 ? 30 : 10;
  const inkyTimer = level === 1 ? 210 : 90;
  const clydeTimer = level === 1 ? 360 : 150;

  return [
    {
      id: "blinky",
      x: GHOST_HOUSE_CENTER_X,
      y: GHOST_HOUSE_EXIT_Y,
      prevX: GHOST_HOUSE_CENTER_X,
      prevY: GHOST_HOUSE_EXIT_Y,
      dir: "L",
      mode: globalMode,
      pendingReverse: false,
      frightenedOnExit: false,
      houseTimer: 0,
      releaseDots: 0,
    },
    {
      id: "pinky",
      x: GHOST_HOUSE_CENTER_X,
      y: GHOST_HOUSE_HOME_Y,
      prevX: GHOST_HOUSE_CENTER_X,
      prevY: GHOST_HOUSE_HOME_Y,
      dir: "U",
      mode: "house",
      pendingReverse: false,
      frightenedOnExit: false,
      houseTimer: 15,
      releaseDots: 0,
    },
    {
      id: "inky",
      x: 12 * SUB_TILE,
      y: GHOST_HOUSE_HOME_Y,
      prevX: 12 * SUB_TILE,
      prevY: GHOST_HOUSE_HOME_Y,
      dir: "U",
      mode: "house",
      pendingReverse: false,
      frightenedOnExit: false,
      houseTimer: inkyTimer,
      releaseDots: inkyDots,
    },
    {
      id: "clyde",
      x: 16 * SUB_TILE,
      y: GHOST_HOUSE_HOME_Y,
      prevX: 16 * SUB_TILE,
      prevY: GHOST_HOUSE_HOME_Y,
      dir: "U",
      mode: "house",
      pendingReverse: false,
      frightenedOnExit: false,
      houseTimer: clydeTimer,
      releaseDots: clydeDots,
    },
  ];
}

export function createInitialState(seed: number): GameState {
  const normSeed = normalizeSeed(seed);
  const maze = getMazeForLevel(1);
  const { pellets, count } = createInitialPellets(maze);
  const cfg = getLevelConfig(1);
  return {
    tick: 0,
    seed: normSeed,
    rngState: normSeed,
    phase: "ready",
    phaseTimer: READY_TICKS,
    score: 0,
    lives: INITIAL_LIVES,
    level: 1,
    extraLifeAwarded: false,
    pellets,
    pelletsRemaining: count,
    pelletsEatenThisLevel: 0,
    globalMode: "scatter",
    modePhaseIndex: 0,
    modeTimer: cfg.modeSchedule[0],
    frightenedTimer: 0,
    frightenedDuration: cfg.frightTicks,
    ghostCombo: 0,
    fruitSpawnCount: 0,
    fruit: {
      active: false,
      x: FRUIT_X,
      y: FRUIT_Y,
      timer: 0,
      points: cfg.fruitPoints,
      kind: cfg.fruitKind,
    },
    player: createInitialPlayer(),
    ghosts: createInitialGhosts(1, "scatter"),
    popups: [],
    ghostsEatenTotal: 0,
    fruitsEatenTotal: 0,
  };
}

function addScore(state: GameState, points: number): void {
  state.score += points;
  if (!state.extraLifeAwarded && state.score >= EXTRA_LIFE_SCORE) {
    state.extraLifeAwarded = true;
    state.lives += 1;
  }
}

function resetPositionsForLife(state: GameState): void {
  const cfg = getLevelConfig(state.level);
  state.globalMode = "scatter";
  state.modePhaseIndex = 0;
  state.modeTimer = cfg.modeSchedule[0];
  state.frightenedTimer = 0;
  state.ghostCombo = 0;
  state.fruit.active = false;
  state.fruit.timer = 0;
  state.player = createInitialPlayer();
  state.ghosts = createInitialGhosts(state.level, "scatter");
  state.phase = "ready";
  state.phaseTimer = READY_TICKS;
}

function advanceLevel(state: GameState): void {
  state.level += 1;
  const maze = getMazeForLevel(state.level);
  const { pellets, count } = createInitialPellets(maze);
  const cfg = getLevelConfig(state.level);
  state.pellets = pellets;
  state.pelletsRemaining = count;
  state.pelletsEatenThisLevel = 0;
  state.fruitSpawnCount = 0;
  state.fruit = {
    active: false,
    x: FRUIT_X,
    y: FRUIT_Y,
    timer: 0,
    points: cfg.fruitPoints,
    kind: cfg.fruitKind,
  };
  resetPositionsForLife(state);
}

function updateModeTimers(state: GameState): void {
  if (state.frightenedTimer > 0) {
    state.frightenedTimer -= 1;
    if (state.frightenedTimer === 0) {
      state.ghostCombo = 0;
      for (const ghost of state.ghosts) {
        ghost.frightenedOnExit = false;
        if (ghost.mode === "frightened") {
          ghost.mode = state.globalMode;
        }
      }
    }
    return;
  }

  // Scatter/Chase timer pauses during frightened mode (classic rule)
  if (state.modeTimer < Number.MAX_SAFE_INTEGER) {
    state.modeTimer -= 1;
    if (state.modeTimer <= 0) {
      const cfg = getLevelConfig(state.level);
      state.modePhaseIndex = Math.min(state.modePhaseIndex + 1, cfg.modeSchedule.length - 1);
      state.globalMode = state.modePhaseIndex % 2 === 0 ? "scatter" : "chase";
      state.modeTimer = cfg.modeSchedule[state.modePhaseIndex];

      for (const ghost of state.ghosts) {
        if (ghost.mode === "scatter" || ghost.mode === "chase") {
          ghost.mode = state.globalMode;
          ghost.pendingReverse = true;
        }
      }
    }
  }
}

function movePlayer(state: GameState, maze: MazeDefinition, speed: number): void {
  const p = state.player;
  p.prevX = p.x;
  p.prevY = p.y;

  if (p.eatFreezeTicks > 0) {
    p.eatFreezeTicks -= 1;
    return;
  }

  let remaining = speed;
  let guard = 0;

  while (remaining > 0 && guard < 8) {
    guard++;

    const tx = wrapTileX(posToTile(p.x));
    const ty = posToTile(p.y);
    const cx = tileCenter(tx);
    const cy = tileCenter(ty);

    // Immediate 180-degree reversal is always allowed mid-tile
    if (p.queuedDir === OPPOSITE_DIR[p.dir]) {
      const vec = DIR_VEC[p.queuedDir];
      const nextWalkable =
        (p.x !== cx || p.y !== cy) ||
        isWalkableForPlayer(maze, wrapTileX(tx + vec.dx), ty + vec.dy);
      if (nextWalkable) {
        p.dir = p.queuedDir;
        p.moving = true;
      }
    }

    // Cornering tolerance: snap to tile center when slightly off-center and turning perpendicularly
    if (isPerpendicular(p.dir, p.queuedDir)) {
      const qv = DIR_VEC[p.queuedDir];
      const distFromCenter = Math.abs(p.x - cx) + Math.abs(p.y - cy);
      if (
        distFromCenter > 0 &&
        distFromCenter <= CORNER_TOLERANCE &&
        isWalkableForPlayer(maze, wrapTileX(tx + qv.dx), ty + qv.dy)
      ) {
        p.x = cx;
        p.y = cy;
        p.dir = p.queuedDir;
        p.moving = true;
      }
    }

    // Exact tile center decision
    if (p.x === cx && p.y === cy) {
      if (p.queuedDir !== p.dir) {
        const qv = DIR_VEC[p.queuedDir];
        if (isWalkableForPlayer(maze, wrapTileX(tx + qv.dx), ty + qv.dy)) {
          p.dir = p.queuedDir;
          p.moving = true;
        }
      }
      const dv = DIR_VEC[p.dir];
      if (!isWalkableForPlayer(maze, wrapTileX(tx + dv.dx), ty + dv.dy)) {
        p.moving = false;
        break;
      }
      p.moving = true;
    }

    // Distance to next tile center along p.dir
    let distToCenter: number;
    if (p.dir === "R") {
      const offset = p.x - cx;
      distToCenter = offset < 0 ? -offset : SUB_TILE - offset;
    } else if (p.dir === "L") {
      const offset = p.x - cx;
      distToCenter = offset > 0 ? offset : SUB_TILE + offset;
    } else if (p.dir === "D") {
      const offset = p.y - cy;
      distToCenter = offset < 0 ? -offset : SUB_TILE - offset;
    } else {
      const offset = p.y - cy;
      distToCenter = offset > 0 ? offset : SUB_TILE + offset;
    }

    const step = Math.min(remaining, distToCenter);
    const dv = DIR_VEC[p.dir];
    const nextX = p.x + dv.dx * step;
    const nextY = p.y + dv.dy * step;

    if (nextX < 0) {
      p.x = wrapX(nextX);
      p.prevX += WORLD_WIDTH;
    } else if (nextX >= WORLD_WIDTH) {
      p.x = wrapX(nextX);
      p.prevX -= WORLD_WIDTH;
    } else {
      p.x = nextX;
    }
    p.y = nextY;
    remaining -= step;
  }
}

function getGhostChaseTarget(state: GameState, ghost: GhostState): { tx: number; ty: number } {
  const ptx = wrapTileX(posToTile(state.player.x));
  const pty = posToTile(state.player.y);
  const pvec = DIR_VEC[state.player.dir];

  switch (ghost.id) {
    case "blinky":
      return { tx: ptx, ty: pty };

    case "pinky":
      return {
        tx: ptx + pvec.dx * 4,
        ty: pty + pvec.dy * 4,
      };

    case "inky": {
      const aheadX = ptx + pvec.dx * 2;
      const aheadY = pty + pvec.dy * 2;
      const blinky = state.ghosts[0];
      const btx = wrapTileX(posToTile(blinky.x));
      const bty = posToTile(blinky.y);
      return {
        tx: 2 * aheadX - btx,
        ty: 2 * aheadY - bty,
      };
    }

    case "clyde": {
      const gtx = wrapTileX(posToTile(ghost.x));
      const gty = posToTile(ghost.y);
      const dx = gtx - ptx;
      const dy = gty - pty;
      if (dx * dx + dy * dy > 64) {
        return { tx: ptx, ty: pty };
      }
      return SCATTER_TARGETS.clyde;
    }
  }
}

function chooseGhostDirection(
  state: GameState,
  maze: MazeDefinition,
  ghost: GhostState,
  tx: number,
  ty: number
): Direction {
  const opposite = OPPOSITE_DIR[ghost.dir];

  if (ghost.pendingReverse) {
    ghost.pendingReverse = false;
    const rv = DIR_VEC[opposite];
    if (isWalkableForGhost(maze, wrapTileX(tx + rv.dx), ty + rv.dy, false)) {
      return opposite;
    }
  }

  const blockUp = ghost.mode !== "frightened" && ghost.mode !== "eaten" && maze.noUpTiles.has(`${tx},${ty}`);
  const candidates: Direction[] = [];

  for (const dir of DIR_PRIORITY) {
    if (dir === opposite) continue;
    if (dir === "U" && blockUp) continue;
    const dv = DIR_VEC[dir];
    if (isWalkableForGhost(maze, wrapTileX(tx + dv.dx), ty + dv.dy, false)) {
      candidates.push(dir);
    }
  }

  if (candidates.length === 0) {
    return opposite;
  }
  if (candidates.length === 1) {
    return candidates[0];
  }

  if (ghost.mode === "frightened") {
    const { state: nextRng, int } = nextInt(state.rngState, candidates.length);
    state.rngState = nextRng;
    return candidates[int];
  }

  let target: { tx: number; ty: number };
  if (ghost.mode === "eaten") {
    target = GHOST_HOUSE_DOOR_OUT;
  } else if (ghost.mode === "scatter") {
    // Blinky Cruise Elroy stays chasing even during scatter
    const cfg = getLevelConfig(state.level);
    if (ghost.id === "blinky" && state.pelletsRemaining <= cfg.elroy1Dots) {
      target = getGhostChaseTarget(state, ghost);
    } else {
      target = SCATTER_TARGETS[ghost.id];
    }
  } else {
    target = getGhostChaseTarget(state, ghost);
  }

  let bestDir = candidates[0];
  let bestDistSq = Number.MAX_SAFE_INTEGER;

  for (const dir of candidates) {
    const dv = DIR_VEC[dir];
    const nx = tx + dv.dx;
    const ny = ty + dv.dy;
    const dx = nx - target.tx;
    const dy = ny - target.ty;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestDir = dir;
    }
  }

  return bestDir;
}

function getGhostSpeed(state: GameState, maze: MazeDefinition, ghost: GhostState): number {
  const cfg = getLevelConfig(state.level);
  if (ghost.mode === "eaten") return cfg.eatenSpeed;
  if (ghost.mode === "house" || ghost.mode === "leaving") return cfg.frightSpeed;

  const tx = wrapTileX(posToTile(ghost.x));
  const ty = posToTile(ghost.y);
  if (isTunnelTile(maze, tx, ty)) return cfg.ghostTunnelSpeed;
  if (ghost.mode === "frightened") return cfg.frightSpeed;

  if (ghost.id === "blinky") {
    if (state.pelletsRemaining <= cfg.elroy2Dots) return cfg.elroy2Speed;
    if (state.pelletsRemaining <= cfg.elroy1Dots) return cfg.elroy1Speed;
  }
  return cfg.ghostSpeed;
}

function moveGhost(state: GameState, maze: MazeDefinition, ghost: GhostState): void {
  ghost.prevX = ghost.x;
  ghost.prevY = ghost.y;

  const speed = getGhostSpeed(state, maze, ghost);

  if (ghost.mode === "house") {
    if (ghost.houseTimer > 0) ghost.houseTimer -= 1;

    // Gentle vertical bob inside ghost house
    const minY = 13 * SUB_TILE + HALF_TILE + 30;
    const maxY = 14 * SUB_TILE + HALF_TILE + 30;
    const bobSpeed = 10;
    if (ghost.dir === "U") {
      ghost.y -= bobSpeed;
      if (ghost.y <= minY) {
        ghost.y = minY;
        ghost.dir = "D";
      }
    } else {
      ghost.y += bobSpeed;
      if (ghost.y >= maxY) {
        ghost.y = maxY;
        ghost.dir = "U";
      }
    }

    if (state.pelletsEatenThisLevel >= ghost.releaseDots || ghost.houseTimer <= 0) {
      ghost.mode = "leaving";
    }
    return;
  }

  if (ghost.mode === "leaving") {
    // First align horizontally to center of ghost house, then glide up out the door
    if (ghost.x !== GHOST_HOUSE_CENTER_X) {
      const diff = GHOST_HOUSE_CENTER_X - ghost.x;
      const step = Math.min(Math.abs(diff), speed);
      ghost.x += Math.sign(diff) * step;
      ghost.dir = diff > 0 ? "R" : "L";
      return;
    }
    if (ghost.y > GHOST_HOUSE_EXIT_Y) {
      ghost.y = Math.max(GHOST_HOUSE_EXIT_Y, ghost.y - speed);
      ghost.dir = "U";
      // Inside `if (ghost.mode === "leaving")` when reaching the door:
      if (ghost.y === GHOST_HOUSE_EXIT_Y) {
        ghost.mode =
          ghost.frightenedOnExit && state.frightenedTimer > 0
            ? "frightened"
            : state.globalMode;
        ghost.frightenedOnExit = false;
        ghost.dir = "L";
        ghost.pendingReverse = false;
      }
    }
    return;
  }

  // If eaten and already above/inside the ghost house door column, glide straight home
  if (
    ghost.mode === "eaten" &&
    ghost.y >= GHOST_HOUSE_EXIT_Y &&
    ghost.y < GHOST_HOUSE_HOME_Y &&
    Math.abs(ghost.x - GHOST_HOUSE_CENTER_X) <= speed
  ) {
    ghost.x = GHOST_HOUSE_CENTER_X;
    ghost.dir = "D";
    ghost.y = Math.min(GHOST_HOUSE_HOME_Y, ghost.y + speed);
    if (ghost.y === GHOST_HOUSE_HOME_Y) {
      ghost.mode = "leaving";
      ghost.dir = "U";
      ghost.pendingReverse = false;
      ghost.frightenedOnExit = false;
    }
    return;
  }

  let remaining = speed;
  let guard = 0;

  while (remaining > 0 && guard < 8) {
    guard++;

    // Check if eaten ghost reached the door entry point
    if (
      ghost.mode === "eaten" &&
      ghost.y === GHOST_HOUSE_EXIT_Y &&
      Math.abs(ghost.x - GHOST_HOUSE_CENTER_X) <= remaining
    ) {
      const dist = Math.abs(ghost.x - GHOST_HOUSE_CENTER_X);
      ghost.x = GHOST_HOUSE_CENTER_X;
      remaining -= dist;
      ghost.dir = "D";
      ghost.y = Math.min(GHOST_HOUSE_HOME_Y, ghost.y + remaining);
      remaining = 0;
      if (ghost.y === GHOST_HOUSE_HOME_Y) {
        ghost.mode = "leaving";
        ghost.dir = "U";
        ghost.pendingReverse = false;
        ghost.frightenedOnExit = false;
      }
      break;
    }

    const tx = wrapTileX(posToTile(ghost.x));
    const ty = posToTile(ghost.y);
    const cx = tileCenter(tx);
    const cy = tileCenter(ty);

    if (ghost.x === cx && ghost.y === cy) {
      ghost.dir = chooseGhostDirection(state, maze, ghost, tx, ty);
    }

    let distToCenter: number;
    if (ghost.dir === "R") {
      const offset = ghost.x - cx;
      distToCenter = offset < 0 ? -offset : SUB_TILE - offset;
    } else if (ghost.dir === "L") {
      const offset = ghost.x - cx;
      distToCenter = offset > 0 ? offset : SUB_TILE + offset;
    } else if (ghost.dir === "D") {
      const offset = ghost.y - cy;
      distToCenter = offset < 0 ? -offset : SUB_TILE - offset;
    } else {
      const offset = ghost.y - cy;
      distToCenter = offset > 0 ? offset : SUB_TILE + offset;
    }

    const step = Math.min(remaining, distToCenter);
    const dv = DIR_VEC[ghost.dir];
    const nextX = ghost.x + dv.dx * step;
    const nextY = ghost.y + dv.dy * step;

    if (nextX < 0) {
      ghost.x = wrapX(nextX);
      ghost.prevX += WORLD_WIDTH;
    } else if (nextX >= WORLD_WIDTH) {
      ghost.x = wrapX(nextX);
      ghost.prevX -= WORLD_WIDTH;
    } else {
      ghost.x = nextX;
    }
    ghost.y = nextY;
    remaining -= step;
  }
}

function consumePelletAt(state: GameState, maze: MazeDefinition, tx: number, ty: number): boolean {
  const idx = tileIndex(tx, ty);
  const cell = state.pellets[idx];
  if (cell !== 1 && cell !== 2) return false;

  state.pellets[idx] = 0;
  state.pelletsRemaining -= 1;
  state.pelletsEatenThisLevel += 1;

  if (cell === 1) {
    addScore(state, POINTS_PELLET);
  } else {
    addScore(state, POINTS_POWER);
    const cfg = getLevelConfig(state.level);
    state.ghostCombo = 0;
    if (cfg.frightTicks > 0) {
      state.frightenedTimer = cfg.frightTicks;
      state.frightenedDuration = cfg.frightTicks;
      for (const ghost of state.ghosts) {
        if (ghost.mode === "scatter" || ghost.mode === "chase") {
          ghost.mode = "frightened";
          ghost.pendingReverse = true;
        } else if (ghost.mode === "frightened") {
          ghost.pendingReverse = true;
        } else if (ghost.mode === "house" || ghost.mode === "leaving") {
          ghost.frightenedOnExit = true;
  }
      }
    } else {
      // Classic high-level rule: power pellet reverses ghosts without making them edible
      for (const ghost of state.ghosts) {
        if (ghost.mode === "scatter" || ghost.mode === "chase") {
          ghost.pendingReverse = true;
        }
      }
    }
  }

  // Spawn bonus item at ~29% and ~70% of map pellets eaten (70 and 170 on classic 244-dot map)
  const fruitFirst = Math.floor(maze.totalPellets * 0.29);
  const fruitSecond = Math.floor(maze.totalPellets * 0.7);
  if (
    (state.pelletsEatenThisLevel === fruitFirst && state.fruitSpawnCount === 0) ||
    (state.pelletsEatenThisLevel === fruitSecond && state.fruitSpawnCount === 1)
  ) {
    const cfg = getLevelConfig(state.level);
    state.fruitSpawnCount += 1;
    state.fruit = {
      active: true,
      x: FRUIT_X,
      y: FRUIT_Y,
      timer: FRUIT_DURATION_TICKS,
      points: cfg.fruitPoints,
      kind: cfg.fruitKind,
    };
  }

  if (state.pelletsRemaining === 0) {
    state.phase = "level_clear";
    state.phaseTimer = LEVEL_CLEAR_TICKS;
    return true;
  }

  return false;
}

function handlePelletsAndFruit(state: GameState, maze: MazeDefinition): void {
  const tx = wrapTileX(posToTile(state.player.x));
  const ty = posToTile(state.player.y);

  if (consumePelletAt(state, maze, tx, ty)) return;

  // Also allow pickup when Yuura's sprite overlaps an adjacent walkable tile's pellet center
  // (radius 70 > ghost collision 68 so reaching the last pellet cleanly clears the stage).
  const px = state.player.x;
  const py = state.player.y;
  for (const dir of DIR_PRIORITY) {
    const dv = DIR_VEC[dir];
    const ntx = wrapTileX(tx + dv.dx);
    const nty = ty + dv.dy;
    if (!isWalkableForPlayer(maze, ntx, nty)) continue;
    const cell = state.pellets[tileIndex(ntx, nty)];
    if (cell !== 1 && cell !== 2) continue;

    const cx = tileCenter(ntx);
    const cy = tileCenter(nty);
    let dx = Math.abs(px - cx);
    if (dx > WORLD_WIDTH / 2) dx = WORLD_WIDTH - dx;
    const dy = py - cy;
    if (dx * dx + dy * dy <= PELLET_PICKUP_DIST_SQ) {
      if (consumePelletAt(state, maze, ntx, nty)) return;
    }
  }

  // Update & check bonus fruit
  if (state.fruit.active) {
    state.fruit.timer -= 1;
    const dx = state.player.x - state.fruit.x;
    const dy = state.player.y - state.fruit.y;
    if (dx * dx + dy * dy <= FRUIT_COLLISION_DIST_SQ) {
      addScore(state, state.fruit.points);
      state.fruitsEatenTotal += 1;
      state.popups.push({
        x: state.fruit.x,
        y: state.fruit.y,
        points: state.fruit.points,
        timer: 30,
      });
      state.fruit.active = false;
      state.fruit.timer = 0;
    } else if (state.fruit.timer <= 0) {
      state.fruit.active = false;
    }
  }
}

function handleGhostCollisions(state: GameState): void {
  const px = state.player.x;
  const py = state.player.y;

  for (const ghost of state.ghosts) {
    if (ghost.mode === "eaten" || ghost.mode === "house" || ghost.mode === "leaving") {
      continue;
    }

    let dx = Math.abs(px - ghost.x);
    if (dx > WORLD_WIDTH / 2) dx = WORLD_WIDTH - dx;
    const dy = py - ghost.y;

    if (dx * dx + dy * dy <= COLLISION_DIST_SQ) {
      if (ghost.mode === "frightened") {
        state.ghostCombo += 1;
        const pts = POINTS_GHOST_BASE * (1 << (state.ghostCombo - 1));
        addScore(state, pts);
        state.ghostsEatenTotal += 1;
        state.popups.push({
          x: ghost.x,
          y: ghost.y,
          points: pts,
          timer: 30,
        });
        ghost.mode = "eaten";
        ghost.pendingReverse = false;
        ghost.frightenedOnExit = false;
      } else {
        state.phase = "dying";
        state.phaseTimer = DYING_TICKS;
        return;
      }
    }
  }
}

function updatePopups(state: GameState): void {
  for (let i = state.popups.length - 1; i >= 0; i--) {
    state.popups[i].timer -= 1;
    if (state.popups[i].timer <= 0) {
      state.popups.splice(i, 1);
    }
  }
}

/**
 * Advances the deterministic simulation by exactly 1 logic tick (1/30s).
 * Pass `inputDir` if the player changed desired direction on this tick.
 */
export function stepGame(state: GameState, inputDir?: Direction): void {
  if (state.phase === "game_over") return;

  if (inputDir) {
    state.player.queuedDir = inputDir;
  }

  state.tick += 1;
  updatePopups(state);

  if (state.phase === "ready") {
    state.player.prevX = state.player.x;
    state.player.prevY = state.player.y;
    for (const g of state.ghosts) {
      g.prevX = g.x;
      g.prevY = g.y;
    }
    state.phaseTimer -= 1;
    if (state.phaseTimer <= 0) {
      state.phase = "playing";
    }
    return;
  }

  if (state.phase === "dying") {
    state.player.prevX = state.player.x;
    state.player.prevY = state.player.y;
    for (const g of state.ghosts) {
      g.prevX = g.x;
      g.prevY = g.y;
    }
    state.phaseTimer -= 1;
    if (state.phaseTimer <= 0) {
      state.lives -= 1;
      if (state.lives <= 0) {
        state.phase = "game_over";
      } else {
        resetPositionsForLife(state);
      }
    }
    return;
  }

  if (state.phase === "level_clear") {
    state.player.prevX = state.player.x;
    state.player.prevY = state.player.y;
    for (const g of state.ghosts) {
      g.prevX = g.x;
      g.prevY = g.y;
    }
    state.phaseTimer -= 1;
    if (state.phaseTimer <= 0) {
      advanceLevel(state);
    }
    return;
  }

  // Active gameplay tick
  const maze = getMazeForLevel(state.level);
  const cfg = getLevelConfig(state.level);
  updateModeTimers(state);
  movePlayer(state, maze, cfg.playerSpeed);
  handlePelletsAndFruit(state, maze);
  if (state.phase !== "playing") return;

  handleGhostCollisions(state);
  if (state.phase !== "playing") return;

  for (const ghost of state.ghosts) {
    moveGhost(state, maze, ghost);
  }
  handleGhostCollisions(state);
}

const VALID_DIRS = new Set<string>(["U", "L", "D", "R"]);

export function validateInputEvents(raw: unknown): { ok: true; inputs: InputEvent[] } | { ok: false; reason: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, reason: "Inputs must be an array" };
  }
  if (raw.length > MAX_REPLAY_INPUTS) {
    return { ok: false, reason: "Too many input events" };
  }

  const inputs: InputEvent[] = [];
  let prevTick = 0;

  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!Array.isArray(entry) || entry.length !== 2) {
      return { ok: false, reason: `Malformed input at index ${i}` };
    }
    const [tick, dir] = entry;
    if (typeof tick !== "number" || !Number.isInteger(tick) || tick < 0 || tick > MAX_REPLAY_TICKS) {
      return { ok: false, reason: `Invalid tick at index ${i}` };
    }
    if (tick < prevTick) {
      return { ok: false, reason: `Non-monotonic tick at index ${i}` };
    }
    if (typeof dir !== "string" || !VALID_DIRS.has(dir)) {
      return { ok: false, reason: `Invalid direction at index ${i}` };
    }
    prevTick = tick;
    inputs.push([tick, dir as Direction]);
  }

  return { ok: true, inputs };
}

/**
 * Headless server-side verifier: replays recorded inputs from scratch using the
 * session seed and returns the authoritative score and validity status.
 */
export function replayInputs(seed: number, inputs: readonly InputEvent[]): ReplayResult {
  const state = createInitialState(seed);
  let inputIdx = 0;

  while (state.phase !== "game_over" && state.tick < MAX_REPLAY_TICKS) {
    const upcomingTick = state.tick + 1;
    let dirForTick: Direction | undefined;

    // Input events recorded at tick T apply on the step that transitions to tick T (or 0 before start)
    while (inputIdx < inputs.length && inputs[inputIdx][0] <= upcomingTick) {
      dirForTick = inputs[inputIdx][1];
      inputIdx++;
    }

    stepGame(state, dirForTick);
  }

  if (state.phase !== "game_over") {
    return {
      valid: false,
      reason: "Replay did not reach game over within maximum tick limit",
      score: 0,
      level: state.level,
      totalTicks: state.tick,
      ghostsEaten: state.ghostsEatenTotal,
      fruitsEaten: state.fruitsEatenTotal,
    };
  }

  // Reject tampered runs that kept sending inputs well after dying in the true simulation
  const lastInputTick = inputs.length > 0 ? inputs[inputs.length - 1][0] : 0;
  if (lastInputTick > state.tick + 30) {
    return {
      valid: false,
      reason: "Input log diverges from authoritative simulation",
      score: 0,
      level: state.level,
      totalTicks: state.tick,
      ghostsEaten: state.ghostsEatenTotal,
      fruitsEaten: state.fruitsEatenTotal,
    };
  }

  return {
    valid: true,
    score: state.score,
    level: state.level,
    totalTicks: state.tick,
    ghostsEaten: state.ghostsEatenTotal,
    fruitsEaten: state.fruitsEatenTotal,
  };
}
