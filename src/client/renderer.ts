import { MAZE_HEIGHT, MAZE_WIDTH, SUB_TILE } from "../shared/constants";
import {
  MAZES,
  getMazeForLevel,
  getMazeIndexForLevel,
  getTile,
  type MazeDefinition,
} from "../shared/maze";
import type { GameState, GhostState } from "../shared/types";
import type { GameAssets } from "./assets";

export const TILE_PX = 16;
export const SPRITE_PX = 32;
export const CANVAS_W = MAZE_WIDTH * TILE_PX; // 448
export const CANVAS_H = MAZE_HEIGHT * TILE_PX; // 496

const CHOMP_SEQUENCE = [0, 1, 2, 1] as const;

// Exact Galih palette colors used in procedural map accents & overlays
const PALETTE = {
  ink: "#1a1328",
  night: "#2b2147",
  dusk: "#4a3d73",
  umberDeep: "#2b1910",
  umber: "#3a2418",
  woodDark: "#52331f",
  oakDark: "#a06a3c",
  lamplight: "#ffd98a",
  lantern: "#e8a94d",
  brass: "#b88a2e",
  paper: "#f2e8cf",
  blossom: "#f7c6d3",
  sakura: "#f299bc",
  sakuraDeep: "#bd5683",
  ember: "#fe682b",
  copper: "#da623d",
  ironDark: "#332c30",
  iron: "#51484a",
  gemDark: "#2f0267",
  gemBlue: "#8fe0ff",
  gemMagenta: "#e0399a",
} as const;

interface AmbientParticle {
  baseX: number;
  baseY: number;
  vx: number;
  vy: number;
  phase: number;
  size: number;
  colorIndex: number;
}

const AMBIENT_PARTICLES: readonly AmbientParticle[] = Array.from({ length: 16 }, (_, i) => ({
  baseX: (i * 89 + 23) % CANVAS_W,
  baseY: (i * 67 + 11) % CANVAS_H,
  vx: 7 + (i % 4) * 2.2,
  vy: 11 + (i % 3) * 3.5,
  phase: i * 1.17,
  size: i % 3 === 0 ? 2 : 1,
  colorIndex: i % 3,
}));

const RYOKAN_PETAL_COLORS = [PALETTE.blossom, PALETTE.sakura, PALETTE.sakuraDeep] as const;
const STEAMPUNK_SPARK_COLORS = [PALETTE.ember, PALETTE.gemBlue, PALETTE.lantern] as const;

function isWallAt(maze: MazeDefinition, tx: number, ty: number): boolean {
  if (tx < 0 || tx >= MAZE_WIDTH || ty < 0 || ty >= MAZE_HEIGHT) return false;
  return getTile(maze, tx, ty) === "wall";
}

function drawSakuraCluster(ctx: CanvasRenderingContext2D, px: number, py: number, variant: number): void {
  if (variant === 0) {
    ctx.fillStyle = PALETTE.sakuraDeep;
    ctx.fillRect(px + 2, py + 2, 3, 2);
    ctx.fillStyle = PALETTE.sakura;
    ctx.fillRect(px + 3, py + 1, 2, 2);
    ctx.fillStyle = PALETTE.blossom;
    ctx.fillRect(px + 4, py + 2, 1, 1);
  } else if (variant === 1) {
    ctx.fillStyle = PALETTE.sakuraDeep;
    ctx.fillRect(px + 10, py + 10, 3, 2);
    ctx.fillStyle = PALETTE.sakura;
    ctx.fillRect(px + 11, py + 9, 2, 2);
    ctx.fillStyle = PALETTE.blossom;
    ctx.fillRect(px + 11, py + 10, 1, 1);
  } else {
    ctx.fillStyle = PALETTE.sakura;
    ctx.fillRect(px + 11, py + 2, 2, 2);
    ctx.fillStyle = PALETTE.blossom;
    ctx.fillRect(px + 12, py + 2, 1, 1);
    ctx.fillStyle = PALETTE.sakuraDeep;
    ctx.fillRect(px + 3, py + 11, 2, 1);
  }
}

function drawLanternAccent(ctx: CanvasRenderingContext2D, px: number, py: number): void {
  ctx.fillStyle = PALETTE.umberDeep;
  ctx.fillRect(px + 5, py + 5, 6, 6);
  ctx.fillStyle = PALETTE.lantern;
  ctx.fillRect(px + 6, py + 6, 4, 4);
  ctx.fillStyle = PALETTE.lamplight;
  ctx.fillRect(px + 7, py + 7, 2, 2);
}

function drawVaultGem(ctx: CanvasRenderingContext2D, px: number, py: number, isMagenta: boolean): void {
  // Cut pixel jewel embedded in brass vault wall framing
  ctx.fillStyle = PALETTE.ironDark;
  ctx.fillRect(px + 5, py + 5, 6, 6);
  ctx.fillStyle = isMagenta ? PALETTE.gemDark : PALETTE.dusk;
  ctx.fillRect(px + 6, py + 6, 4, 4);
  ctx.fillStyle = isMagenta ? PALETTE.gemMagenta : PALETTE.gemBlue;
  ctx.fillRect(px + 6, py + 6, 3, 3);
  ctx.fillStyle = PALETTE.paper;
  ctx.fillRect(px + 7, py + 6, 1, 1);
}

function drawSteampunkValve(ctx: CanvasRenderingContext2D, px: number, py: number): void {
  // Tiny brass pressure gauge / ember indicator on steampunk vault corners
  ctx.fillStyle = PALETTE.ironDark;
  ctx.fillRect(px + 4, py + 4, 8, 8);
  ctx.fillStyle = PALETTE.brass;
  ctx.fillRect(px + 5, py + 5, 6, 6);
  ctx.fillStyle = PALETTE.ember;
  ctx.fillRect(px + 6, py + 6, 4, 4);
  ctx.fillStyle = PALETTE.lamplight;
  ctx.fillRect(px + 7, py + 7, 2, 2);
}

function bakeMazeCanvas(
  maze: MazeDefinition,
  assets: GameAssets,
  customMap: HTMLImageElement | null
): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = CANVAS_W;
  off.height = CANVAS_H;
  const ctx = off.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;

  if (customMap) {
    ctx.drawImage(customMap, 0, 0, CANVAS_W, CANVAS_H);
    return off;
  }

  const isSteampunk = maze.theme === "steampunk";
  const wallSheet = isSteampunk ? assets.wallTilesSteampunk : assets.wallTilesRyokan;
  const floorTile = isSteampunk ? assets.floorSteampunk : assets.floorRyokan;

  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Outer void texture (stars for ryokan night, faint gear/rivet grid for steampunk vault)
  for (let ty = 0; ty < MAZE_HEIGHT; ty++) {
    for (let tx = 0; tx < MAZE_WIDTH; tx++) {
      if (getTile(maze, tx, ty) !== "void") continue;
      if (isSteampunk) {
        ctx.fillStyle = PALETTE.ironDark;
        if ((tx + ty) % 3 === 0) {
          ctx.fillRect(tx * TILE_PX + 7, ty * TILE_PX + 7, 2, 2);
        }
      } else {
        const hash = (tx * 73 + ty * 151) % 29;
        if (hash === 0 || hash === 11) {
          ctx.fillStyle = hash === 0 ? PALETTE.dusk : PALETTE.night;
          ctx.fillRect(
            tx * TILE_PX + ((tx * 5) % 12) + 2,
            ty * TILE_PX + ((ty * 7) % 12) + 2,
            1,
            1
          );
        }
      }
    }
  }

  for (let ty = 0; ty < MAZE_HEIGHT; ty++) {
    for (let tx = 0; tx < MAZE_WIDTH; tx++) {
      const tile = getTile(maze, tx, ty);
      const px = tx * TILE_PX;
      const py = ty * TILE_PX;

      if (tile === "void") continue;

      if (tile === "house") {
        if (isSteampunk) {
          // Reinforced clockwork steel vault sanctuary
          ctx.fillStyle = PALETTE.ironDark;
          ctx.fillRect(px, py, TILE_PX, TILE_PX);
          ctx.fillStyle = PALETTE.iron;
          ctx.fillRect(px + 1, py + 1, TILE_PX - 2, TILE_PX - 2);
          ctx.fillStyle = PALETTE.ironDark;
          ctx.fillRect(px + 2, py + 2, TILE_PX - 4, TILE_PX - 4);
          // Corner brass bolts
          ctx.fillStyle = PALETTE.brass;
          ctx.fillRect(px + 3, py + 3, 1, 1);
          ctx.fillRect(px + 12, py + 3, 1, 1);
          ctx.fillRect(px + 3, py + 12, 1, 1);
          ctx.fillRect(px + 12, py + 12, 1, 1);
        } else {
          // Warm woven tatami sanctuary
          ctx.fillStyle = PALETTE.umber;
          ctx.fillRect(px, py, TILE_PX, TILE_PX);
          ctx.fillStyle = PALETTE.woodDark;
          ctx.fillRect(px + 1, py + 1, TILE_PX - 2, TILE_PX - 2);
          ctx.fillStyle = PALETTE.umberDeep;
          for (let line = 3; line < TILE_PX - 2; line += 3) {
            ctx.fillRect(px + 2, py + line, TILE_PX - 4, 1);
          }
          if (ty === 13) {
            ctx.fillStyle = PALETTE.oakDark;
            ctx.fillRect(px, py, TILE_PX, 1);
          }
          if (ty === 15) {
            ctx.fillStyle = PALETTE.oakDark;
            ctx.fillRect(px, py + TILE_PX - 1, TILE_PX, 1);
          }
        }
        continue;
      }

      ctx.drawImage(floorTile, px, py, TILE_PX, TILE_PX);

      if (tile === "wall") {
        let mask = 0;
        if (isWallAt(maze, tx, ty - 1)) mask |= 1;
        if (isWallAt(maze, tx + 1, ty)) mask |= 2;
        if (isWallAt(maze, tx, ty + 1)) mask |= 4;
        if (isWallAt(maze, tx - 1, ty)) mask |= 8;

        ctx.drawImage(wallSheet, mask * TILE_PX, 0, TILE_PX, TILE_PX, px, py, TILE_PX, TILE_PX);

        const isFeaturePost =
          (ty === 12 && (tx === 10 || tx === 17)) ||
          (ty === 16 && (tx === 10 || tx === 17)) ||
          (ty === 0 && (tx === 0 || tx === 27)) ||
          (ty === 30 && (tx === 0 || tx === 27));

        if (isSteampunk) {
          if (isFeaturePost) {
            drawSteampunkValve(ctx, px, py);
          } else {
            const gemHash = (tx * 43 + ty * 83) % 23;
            if (gemHash === 0 || gemHash === 9) {
              drawVaultGem(ctx, px, py, gemHash === 9);
            }
          }
        } else {
          if (isFeaturePost) {
            drawLanternAccent(ctx, px, py);
          } else {
            const bloomHash = (tx * 37 + ty * 91) % 19;
            if (bloomHash === 0 || bloomHash === 7 || bloomHash === 13) {
              drawSakuraCluster(ctx, px, py, bloomHash % 3);
            }
          }
        }
      }
    }
  }

  return off;
}

export class GameRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly assets: GameAssets;
  private readonly bakedMazes: HTMLCanvasElement[];

  constructor(canvas: HTMLCanvasElement, assets: GameAssets) {
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.assets = assets;
    this.bakedMazes = MAZES.map((maze, idx) =>
      bakeMazeCanvas(maze, assets, assets.customMaps[idx] ?? null)
    );
  }

  private subToPx(sub: number): number {
    return (sub / SUB_TILE) * TILE_PX;
  }

  private lerpSub(prev: number, curr: number, alpha: number): number {
    return prev + (curr - prev) * alpha;
  }

  render(state: GameState, alpha: number): void {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;

    const mazeIdx = getMazeIndexForLevel(state.level);
    const maze = getMazeForLevel(state.level);
    const isSteampunk = maze.theme === "steampunk";

    // 1. Pre-baked maze background for current stage
    ctx.drawImage(this.bakedMazes[mazeIdx], 0, 0);

    // Subtle themed flash on level clear
    if (state.phase === "level_clear" && Math.floor(state.phaseTimer / 6) % 2 === 0) {
      ctx.fillStyle = isSteampunk ? "rgba(143, 224, 255, 0.2)" : "rgba(247, 198, 211, 0.2)";
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    }

    // 2. Ghost house gate
    const doorImg = isSteampunk ? this.assets.doorSteampunk : this.assets.doorRyokan;
    ctx.drawImage(doorImg, 13 * TILE_PX, 12 * TILE_PX, TILE_PX, TILE_PX);
    ctx.drawImage(doorImg, 14 * TILE_PX, 12 * TILE_PX, TILE_PX, TILE_PX);

    // 3. Pellets & Power Pellets (dim pulse instead of vanishing so last Power YoYu stays visible)
    const powerBright = Math.floor(state.tick / 6) % 2 === 0;
    for (let ty = 0; ty < MAZE_HEIGHT; ty++) {
      for (let tx = 0; tx < MAZE_WIDTH; tx++) {
        const cell = state.pellets[ty * MAZE_WIDTH + tx];
        if (cell === 1) {
          ctx.drawImage(this.assets.pellet, tx * TILE_PX, ty * TILE_PX, TILE_PX, TILE_PX);
        } else if (cell === 2) {
          if (!powerBright) ctx.globalAlpha = 0.4;
          ctx.drawImage(this.assets.powerPellet, tx * TILE_PX, ty * TILE_PX, TILE_PX, TILE_PX);
          ctx.globalAlpha = 1;
        }
      }
    }

    // 4. Super YoYu bonus item (drawn centered at native 1:1 pixel size so 24x24 stays crisp)
    if (state.fruit.active) {
      const bw = this.assets.bonus.width || TILE_PX;
      const bh = this.assets.bonus.height || TILE_PX;
      const fx = Math.round(this.subToPx(state.fruit.x) - bw / 2);
      const bob = Math.floor(state.tick / 8) % 2 === 0 ? 0 : -1;
      const fy = Math.round(this.subToPx(state.fruit.y) - bh / 2 + bob);
      ctx.drawImage(this.assets.bonus, fx, fy, bw, bh);
    }

    // 5. Player (ember orange hero)
    this.drawPlayer(state, alpha);

    // 6. Ghosts
    if (state.phase !== "dying" || state.phaseTimer > 30) {
      for (const ghost of state.ghosts) {
        this.drawGhost(state, ghost, alpha);
      }
    }

    // 7. Ambient theme particles (falling sakura petals vs rising furnace sparks/gem glints)
    this.drawAmbientParticles(isSteampunk);

    // 8. Score popups
    ctx.font = '8px "Press Start 2P", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const pop of state.popups) {
      const px = Math.round(this.subToPx(pop.x));
      const py = Math.round(this.subToPx(pop.y) - (30 - pop.timer) * 0.35);
      ctx.fillStyle = PALETTE.ink;
      ctx.fillText(String(pop.points), px + 1, py + 1);
      ctx.fillStyle = isSteampunk ? PALETTE.gemBlue : PALETTE.blossom;
      ctx.fillText(String(pop.points), px, py);
    }

    // 9. Phase banner
    if (state.phase === "ready") {
      this.drawBanner(`READY! // ${maze.name}`, PALETTE.lamplight);
    } else if (state.phase === "level_clear") {
      this.drawBanner(`STAGE ${state.level} CLEAR!`, isSteampunk ? PALETTE.gemBlue : PALETTE.blossom);
    }
  }

  private drawAmbientParticles(isSteampunk: boolean): void {
    const ctx = this.ctx;
    const t = performance.now() / 1000;
    const colors = isSteampunk ? STEAMPUNK_SPARK_COLORS : RYOKAN_PETAL_COLORS;

    for (const p of AMBIENT_PARTICLES) {
      const sway = Math.sin(t * 1.4 + p.phase) * (isSteampunk ? 4 : 8);
      const dx = isSteampunk ? p.vx * 0.4 : p.vx;
      const dy = isSteampunk ? -p.vy * 0.85 : p.vy;
      const x = Math.floor(((p.baseX + t * dx + sway) % CANVAS_W + CANVAS_W) % CANVAS_W);
      const y = Math.floor(((p.baseY + t * dy) % CANVAS_H + CANVAS_H) % CANVAS_H);
      ctx.fillStyle = colors[p.colorIndex];
      ctx.fillRect(x, y, p.size, p.size);
    }
  }

  private drawBanner(text: string, color: string): void {
    const ctx = this.ctx;
    const cx = CANVAS_W / 2;
    const cy = 17 * TILE_PX + TILE_PX / 2;
    ctx.font = '8px "Press Start 2P", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(text, cx + 2, cy + 2);
    ctx.fillStyle = color;
    ctx.fillText(text, cx, cy);
  }

  private drawPlayer(state: GameState, alpha: number): void {
    const ctx = this.ctx;
    const p = state.player;
    const px = Math.round(this.subToPx(this.lerpSub(p.prevX, p.x, alpha)));
    const py = Math.round(this.subToPx(this.lerpSub(p.prevY, p.y, alpha)));

    const frameIndex = p.moving
      ? CHOMP_SEQUENCE[Math.floor(state.tick / 2) % CHOMP_SEQUENCE.length]
      : 0;

    ctx.save();
    ctx.translate(px, py);

    if (state.phase === "dying") {
      const progress = 1 - state.phaseTimer / 45;
      const scale = Math.max(0.05, 1 - progress);
      ctx.rotate(progress * Math.PI * 2.5);
      ctx.scale(scale, scale);
    } else if (p.dir === "L") {
      ctx.scale(-1, 1);
    } else if (p.dir === "U") {
      ctx.rotate(-Math.PI / 2);
    } else if (p.dir === "D") {
      ctx.rotate(Math.PI / 2);
    }

    ctx.drawImage(
      this.assets.player,
      frameIndex * SPRITE_PX,
      0,
      SPRITE_PX,
      SPRITE_PX,
      -SPRITE_PX / 2,
      -SPRITE_PX / 2,
      SPRITE_PX,
      SPRITE_PX
    );
    ctx.restore();
  }

  private drawGhost(state: GameState, ghost: GhostState, alpha: number): void {
    const ctx = this.ctx;
    const gx = Math.round(this.subToPx(this.lerpSub(ghost.prevX, ghost.x, alpha)));
    const gy = Math.round(this.subToPx(this.lerpSub(ghost.prevY, ghost.y, alpha)));

    const isFrightened =
      ghost.mode === "frightened" ||
      (ghost.frightenedOnExit && state.frightenedTimer > 0);

    let sprite: HTMLImageElement;
    if (ghost.mode === "eaten") {
      sprite = this.assets.eaten;
    } else if (isFrightened) {
      const flashing = state.frightenedTimer <= 60 && Math.floor(state.tick / 4) % 2 === 0;
      sprite = flashing ? this.assets.frightenedFlash : this.assets.frightened;
    } else {
      sprite = this.assets[ghost.id];
    }

    ctx.save();
    ctx.translate(gx, gy);
    if (ghost.dir === "L" && !isFrightened) {
      ctx.scale(-1, 1);
    }
    ctx.drawImage(sprite, -SPRITE_PX / 2, -SPRITE_PX / 2, SPRITE_PX, SPRITE_PX);
    ctx.restore();
  }
}
