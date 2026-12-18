import { describe, expect, it } from "vitest";
import { MAZE_HEIGHT, MAZE_WIDTH } from "../src/shared/constants";
import { createInitialState, replayInputs, stepGame, validateInputEvents } from "../src/shared/engine";
import {
  MAZES,
  createInitialPellets,
  getMazeForLevel,
  getTile,
  isWalkableForPlayer,
} from "../src/shared/maze";
import type { Direction, InputEvent } from "../src/shared/types";

describe("4 Rotating 28x31 Mazes", () => {
  it("rotates cleanly through 4 maps alternating ryokan and steampunk themes", () => {
    expect(MAZES).toHaveLength(4);
    expect(getMazeForLevel(1).theme).toBe("ryokan");
    expect(getMazeForLevel(2).theme).toBe("steampunk");
    expect(getMazeForLevel(3).theme).toBe("ryokan");
    expect(getMazeForLevel(4).theme).toBe("steampunk");
    expect(getMazeForLevel(5).id).toBe(getMazeForLevel(1).id);
  });

  it("preserves exact classic arcade pellet count on Map 1 (240 regular + 4 power = 244)", () => {
    const { pellets, count } = createInitialPellets(MAZES[0]);
    let regular = 0;
    let power = 0;
    for (const v of pellets) {
      if (v === 1) regular++;
      if (v === 2) power++;
    }
    expect(regular).toBe(240);
    expect(power).toBe(4);
    expect(count).toBe(244);
  });

  it("ensures every map has 4 power pellets, zero dead ends, and 100% reachable pellets", () => {
    for (const maze of MAZES) {
      const { pellets, count } = createInitialPellets(maze);
      let powerCount = 0;
      for (const v of pellets) {
        if (v === 2) powerCount++;
      }
      expect(powerCount, `${maze.id}: power pellet count`).toBe(4);
      expect(count, `${maze.id}: total pellets`).toBeGreaterThan(180);

      // Zero dead ends on all player-walkable corridors
      for (let ty = 0; ty < MAZE_HEIGHT; ty++) {
        for (let tx = 0; tx < MAZE_WIDTH; tx++) {
          if (!isWalkableForPlayer(maze, tx, ty)) continue;
          if (maze.tunnelRows.includes(ty) && (tx === 0 || tx === MAZE_WIDTH - 1)) continue;
          let openNeighbors = 0;
          if (isWalkableForPlayer(maze, tx, ty - 1)) openNeighbors++;
          if (isWalkableForPlayer(maze, tx, ty + 1)) openNeighbors++;
          if (isWalkableForPlayer(maze, tx - 1, ty)) openNeighbors++;
          if (isWalkableForPlayer(maze, tx + 1, ty)) openNeighbors++;
          expect(
            openNeighbors,
            `${maze.id} dead end at (${tx},${ty}) [${getTile(maze, tx, ty)}]`
          ).toBeGreaterThanOrEqual(2);
        }
      }

      // BFS reachability from player spawn (13, 23) to every pellet
      const visited = new Uint8Array(MAZE_WIDTH * MAZE_HEIGHT);
      const queue: Array<[number, number]> = [[13, 23]];
      visited[23 * MAZE_WIDTH + 13] = 1;
      let reachedPellets = 0;

      while (queue.length > 0) {
        const [cx, cy] = queue.shift()!;
        if (pellets[cy * MAZE_WIDTH + cx] > 0) reachedPellets++;

        const dirs: Array<[number, number]> = [
          [0, -1],
          [0, 1],
          [-1, 0],
          [1, 0],
        ];
        for (const [dx, dy] of dirs) {
          let nx = cx + dx;
          const ny = cy + dy;
          if (ny < 0 || ny >= MAZE_HEIGHT) continue;
          if (maze.tunnelRows.includes(ny)) {
            nx = ((nx % MAZE_WIDTH) + MAZE_WIDTH) % MAZE_WIDTH;
          } else if (nx < 0 || nx >= MAZE_WIDTH) {
            continue;
          }
          if (!isWalkableForPlayer(maze, nx, ny)) continue;
          const idx = ny * MAZE_WIDTH + nx;
          if (!visited[idx]) {
            visited[idx] = 1;
            queue.push([nx, ny]);
          }
        }
      }

      expect(reachedPellets, `${maze.id}: unreachable pellets`).toBe(count);
    }
  });
});

describe("Deterministic Engine & Replay", () => {
  it("replays recorded client inputs identically on the server", () => {
    const seed = 0x12345678;
    const live = createInitialState(seed);
    const inputs: InputEvent[] = [];
    const scriptedTurns: Record<number, Direction> = {
      50: "L",
      85: "U",
      120: "R",
      170: "D",
      220: "L",
      300: "U",
    };

    let lastDir: Direction | null = null;
    while (live.phase !== "game_over" && live.tick < 20_000) {
      const upcomingTick = live.tick + 1;
      const wanted = scriptedTurns[upcomingTick];
      let dirForTick: Direction | undefined;
      if (wanted && wanted !== lastDir) {
        lastDir = wanted;
        dirForTick = wanted;
        inputs.push([upcomingTick, wanted]);
      }
      stepGame(live, dirForTick);
    }

    expect(live.phase).toBe("game_over");
    expect(live.score).toBeGreaterThan(0);

    const verified = replayInputs(seed, inputs);
    expect(verified.valid).toBe(true);
    expect(verified.score).toBe(live.score);
    expect(verified.level).toBe(live.level);
    expect(verified.totalTicks).toBe(live.tick);
    expect(verified.ghostsEaten).toBe(live.ghostsEatenTotal);
  });

  it("clears the stage instead of dying when touching the last pellet next to a ghost", () => {
    const state = createInitialState(123);
    state.phase = "playing";
    // Leave only 1 pellet at (15, 23) (center x = 1860, y = 2820)
    state.pellets.fill(0);
    state.pellets[23 * MAZE_WIDTH + 15] = 1;
    state.pelletsRemaining = 1;
    state.pelletsEatenThisLevel = 243;

    // Position Yuura approaching from tile 14 toward tile 15, overlapping edge of tile 15
    state.player.x = 15 * 120 - 6; // distance to pellet center (1860) is 66 <= 70
    state.player.y = 23 * 120 + 60;
    state.player.dir = "R";
    state.player.queuedDir = "R";

    // Place Blinky right on the pellet center (within ghost collision distance 66 < 68)
    state.ghosts[0].mode = "chase";
    state.ghosts[0].x = 15 * 120 + 60;
    state.ghosts[0].y = 23 * 120 + 60;
    state.ghosts[0].dir = "L";

    stepGame(state);
    expect(state.pelletsRemaining).toBe(0);
    expect(state.phase).toBe("level_clear");
  });

  it("rejects tampered input logs that continue well past real death", () => {
    const seed = 42;
    const natural = replayInputs(seed, []);
    expect(natural.valid).toBe(true);

    const tampered: InputEvent[] = [[natural.totalTicks + 500, "R"]];
    const res = replayInputs(seed, tampered);
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/diverges/i);
  });

  it("rejects malformed or non-monotonic input arrays", () => {
    expect(validateInputEvents("not-array").ok).toBe(false);
    expect(validateInputEvents([[10, "U"], [5, "L"]]).ok).toBe(false);
    expect(validateInputEvents([[10, "X"]]).ok).toBe(false);
    expect(validateInputEvents([[10, "U"], [15, "R"]]).ok).toBe(true);
  });
});
