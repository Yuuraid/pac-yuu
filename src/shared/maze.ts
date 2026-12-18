import { MAZE_HEIGHT, MAZE_WIDTH } from "./constants";
import type { TileType } from "./types";

export type MapTheme = "ryokan" | "steampunk";

export interface MazeDefinition {
  id: string;
  name: string;
  theme: MapTheme;
  rows: readonly string[];
  grid: readonly TileType[];
  tunnelRows: readonly number[];
  noUpTiles: ReadonlySet<string>;
  totalPellets: number;
}

function mirrorRows(leftHalves: readonly string[]): string[] {
  return leftHalves.map((left) => {
    if (left.length !== MAZE_WIDTH / 2) {
      throw new Error(`Expected half-row length ${MAZE_WIDTH / 2}, got ${left.length}: "${left}"`);
    }
    return left + left.split("").reverse().join("");
  });
}

const CHAR_TO_TILE: Record<string, TileType> = {
  "#": "wall",
  X: "void",
  ".": "pellet",
  o: "power",
  " ": "empty",
  "-": "door",
  H: "house",
};

function buildMaze(config: {
  id: string;
  name: string;
  theme: MapTheme;
  rows: readonly string[];
  tunnelRows: readonly number[];
  noUpTiles: readonly string[];
}): MazeDefinition {
  if (config.rows.length !== MAZE_HEIGHT) {
    throw new Error(`Maze ${config.id}: expected ${MAZE_HEIGHT} rows, got ${config.rows.length}`);
  }
  const grid: TileType[] = [];
  let totalPellets = 0;

  for (let y = 0; y < MAZE_HEIGHT; y++) {
    const row = config.rows[y];
    if (row.length !== MAZE_WIDTH) {
      throw new Error(`Maze ${config.id} row ${y}: length ${row.length} !== ${MAZE_WIDTH}`);
    }
    for (let x = 0; x < MAZE_WIDTH; x++) {
      const ch = row[x];
      const tile = CHAR_TO_TILE[ch];
      if (!tile) {
        throw new Error(`Maze ${config.id}: unknown char '${ch}' at (${x}, ${y})`);
      }
      grid.push(tile);
      if (tile === "pellet" || tile === "power") totalPellets++;
    }
  }

  return {
    id: config.id,
    name: config.name,
    theme: config.theme,
    rows: config.rows,
    grid,
    tunnelRows: config.tunnelRows,
    noUpTiles: new Set(config.noUpTiles),
    totalPellets,
  };
}

/**
 * Map 1 — Sakura Courtyard (Yozakura Ryokan)
 * Classic 28x31 arcade layout: 240 dots + 4 power pellets = 244, tunnel on row 14.
 */
const MAP_1_ROWS: readonly string[] = [
  "############################",
  "#............##............#",
  "#.####.#####.##.#####.####.#",
  "#o####.#####.##.#####.####o#",
  "#.####.#####.##.#####.####.#",
  "#..........................#",
  "#.####.##.########.##.####.#",
  "#.####.##.########.##.####.#",
  "#......##....##....##......#",
  "######.##### ## #####.######",
  "XXXXX#.##### ## #####.#XXXXX",
  "XXXXX#.##          ##.#XXXXX",
  "XXXXX#.## ###--### ##.#XXXXX",
  "######.## #HHHHHH# ##.######",
  "      .   #HHHHHH#   .      ",
  "######.## #HHHHHH# ##.######",
  "XXXXX#.## ######## ##.#XXXXX",
  "XXXXX#.##          ##.#XXXXX",
  "XXXXX#.## ######## ##.#XXXXX",
  "######.## ######## ##.######",
  "#............##............#",
  "#.####.#####.##.#####.####.#",
  "#.####.#####.##.#####.####.#",
  "#o..##.......  .......##..o#",
  "###.##.##.########.##.##.###",
  "###.##.##.########.##.##.###",
  "#......##....##....##......#",
  "#.##########.##.##########.#",
  "#.##########.##.##########.#",
  "#..........................#",
  "############################",
];

/**
 * Map 2 — Clockwork Vault (Yozakura Kouboou)
 * Dual side tunnels on rows 8 and 20 with long vault corridors.
 */
const MAP_2_ROWS = mirrorRows([
  "##############", // 00
  "#............#", // 01
  "#.####.#####.#", // 02
  "#o####.#####.#", // 03
  "#.............", // 04
  "#.####.##.####", // 05
  "#......##....#", // 06
  "######.##.##.#", // 07
  "      ....##.#", // 08 (tunnel)
  "######.##.##.#", // 09
  "XXXXX#.##.##.#", // 10
  "XXXXX#.##     ", // 11
  "XXXXX#.## ###-", // 12
  "######.## #HHH", // 13
  "#......   #HHH", // 14
  "#.####.## #HHH", // 15
  "#.####.## ####", // 16
  "#......##     ", // 17
  "######.## ####", // 18
  "XXXXX#.## ####", // 19
  "      ....####", // 20 (tunnel)
  "######.##.####", // 21
  "#......##....#", // 22
  "#o####.##.##. ", // 23 (spawn at 13/14)
  "#.####.##.##.#", // 24
  "#......##....#", // 25
  "#.####.##.##.#", // 26
  "#.####....##.#", // 27
  "#.#######.##.#", // 28
  "#.............", // 29
  "##############", // 30
]);

/**
 * Map 3 — Lantern Pavilion (Yozakura Ryokan)
 * Open upper/lower veranda loops with a central tunnel on row 14.
 */
const MAP_3_ROWS = mirrorRows([
  "##############", // 00
  "#.............", // 01
  "#.####.#####.#", // 02
  "#o####.#####.#", // 03
  "#......##....#", // 04
  "#.####.##.##.#", // 05
  "#......##.....", // 06
  "#.####.#####.#", // 07
  "#............#", // 08
  "######.####.##", // 09
  "XXXXX#.####.##", // 10
  "XXXXX#.##     ", // 11
  "XXXXX#.## ###-", // 12
  "######.## #HHH", // 13
  "      .   #HHH", // 14 (tunnel)
  "######.## #HHH", // 15
  "XXXXX#.## ####", // 16
  "XXXXX#.##     ", // 17
  "######.## ####", // 18
  "#......## ####", // 19
  "#.####.##.....", // 20
  "#.####.#####.#", // 21
  "#............#", // 22
  "#o####.##.##. ", // 23 (spawn at 13/14)
  "#.####.##.##.#", // 24
  "#......##....#", // 25
  "###.##.##.##.#", // 26
  "#......##....#", // 27
  "#.####.##.##.#", // 28
  "#.............", // 29
  "##############", // 30
]);

/**
 * Map 4 — Obsidian Reliquary (Yozakura Kouboou)
 * High & low escape tunnels on rows 5 and 21 with tight central chambers.
 */
const MAP_4_ROWS = mirrorRows([
  "##############", // 00
  "#............#", // 01
  "#.###.###.##.#", // 02
  "#o###.###.##.#", // 03
  "#......##....#", // 04
  "      ....##.#", // 05 (tunnel)
  "######.##.##.#", // 06
  "#......##.....", // 07
  "#.####.##.####", // 08
  "#......##....#", // 09
  "######.##.##.#", // 10
  "XXXXX#.##     ", // 11
  "XXXXX#.## ###-", // 12
  "######.## #HHH", // 13
  "#......   #HHH", // 14
  "#.####.## #HHH", // 15
  "#......## ####", // 16
  "######.##     ", // 17
  "XXXXX#.## ####", // 18
  "######.##....#", // 19
  "XXXXX#.##.##.#", // 20
  "      ....##.#", // 21 (tunnel)
  "######.##.##.#", // 22
  "#.........##. ", // 23 (spawn at 13/14)
  "#.####.##.##.#", // 24
  "#o####.##....#", // 25
  "#......##.##.#", // 26
  "#.#######.##.#", // 27
  "#.#######.##.#", // 28
  "#.............", // 29
  "##############", // 30
]);

export const MAZES: readonly MazeDefinition[] = [
  buildMaze({
    id: "sakura-courtyard",
    name: "SAKURA COURTYARD",
    theme: "ryokan",
    rows: MAP_1_ROWS,
    tunnelRows: [14],
    noUpTiles: ["12,11", "15,11", "12,23", "15,23"],
  }),
  buildMaze({
    id: "clockwork-vault",
    name: "CLOCKWORK VAULT",
    theme: "steampunk",
    rows: MAP_2_ROWS,
    tunnelRows: [8, 20],
    noUpTiles: ["12,11", "15,11", "12,23", "15,23"],
  }),
  buildMaze({
    id: "lantern-pavilion",
    name: "LANTERN PAVILION",
    theme: "ryokan",
    rows: MAP_3_ROWS,
    tunnelRows: [14],
    noUpTiles: ["11,11", "16,11", "12,23", "15,23"],
  }),
  buildMaze({
    id: "obsidian-reliquary",
    name: "OBSIDIAN RELIQUARY",
    theme: "steampunk",
    rows: MAP_4_ROWS,
    tunnelRows: [5, 21],
    noUpTiles: ["12,11", "15,11", "12,23", "15,23"],
  }),
];

/** Rotates through all 4 maps every stage (alternating Ryokan -> Steampunk -> Ryokan -> Steampunk). */
export function getMazeIndexForLevel(level: number): number {
  return (Math.max(1, level) - 1) % MAZES.length;
}

export function getMazeForLevel(level: number): MazeDefinition {
  return MAZES[getMazeIndexForLevel(level)];
}

export function tileIndex(tx: number, ty: number): number {
  return ty * MAZE_WIDTH + tx;
}

export function getTile(maze: MazeDefinition, tx: number, ty: number): TileType {
  if (ty < 0 || ty >= MAZE_HEIGHT) return "wall";
  if (maze.tunnelRows.includes(ty) && (tx < 0 || tx >= MAZE_WIDTH)) return "empty";
  if (tx < 0 || tx >= MAZE_WIDTH) return "wall";
  return maze.grid[ty * MAZE_WIDTH + tx];
}

export function isTunnelTile(maze: MazeDefinition, tx: number, ty: number): boolean {
  return maze.tunnelRows.includes(ty) && (tx <= 5 || tx >= 22);
}

export function isWalkableForPlayer(maze: MazeDefinition, tx: number, ty: number): boolean {
  const t = getTile(maze, tx, ty);
  return t === "empty" || t === "pellet" || t === "power";
}

export function isWalkableForGhost(
  maze: MazeDefinition,
  tx: number,
  ty: number,
  allowDoor: boolean
): boolean {
  const t = getTile(maze, tx, ty);
  if (t === "empty" || t === "pellet" || t === "power") return true;
  if (allowDoor && (t === "door" || t === "house")) return true;
  return false;
}

export function createInitialPellets(maze: MazeDefinition): { pellets: Uint8Array; count: number } {
  const pellets = new Uint8Array(MAZE_WIDTH * MAZE_HEIGHT);
  let count = 0;
  for (let i = 0; i < maze.grid.length; i++) {
    if (maze.grid[i] === "pellet") {
      pellets[i] = 1;
      count++;
    } else if (maze.grid[i] === "power") {
      pellets[i] = 2;
      count++;
    }
  }
  return { pellets, count };
}
