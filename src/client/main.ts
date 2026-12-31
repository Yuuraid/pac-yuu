import "./styles.css";
import { LOGIC_TPS } from "../shared/constants";
import { createInitialState, stepGame } from "../shared/engine";
import { getMazeForLevel } from "../shared/maze";
import type { Direction, GameState, InputEvent } from "../shared/types";
import {
  ApiError,
  deleteAdminRun,
  deleteAdminUser,
  fetchAdminRuns,
  fetchLeaderboard,
  fetchReplay,
  startServerSession,
  submitVerifiedRun,
  type AdminRunEntry,
  type LeaderboardEntry,
  type ReplayPayload,
} from "./api";
import { loadAssets, type GameAssets } from "./assets";
import { AudioManager } from "./audio";
import { GameRenderer } from "./renderer";

const TICK_MS = 1000 / LOGIC_TPS;
const LS_USER_KEY = "pacyuu_last_username";
const LS_LB_OPEN = "pacyuu_lb_open";
const LS_PENDING_RUN = "pacyuu_pending_run";
const SS_ADMIN_KEY = "pacyuu_admin_key";

const KEY_TO_DIR: Record<string, Direction> = {
  ArrowUp: "U",
  KeyW: "U",
  ArrowLeft: "L",
  KeyA: "L",
  ArrowDown: "D",
  KeyS: "D",
  ArrowRight: "R",
  KeyD: "R",
};

type AppMode = "idle" | "playing" | "gameover" | "replay";

interface LiveRunContext {
  token: string;
  seed: number;
  inputs: InputEvent[];
  lastRecordedDir: Direction | null;
  pendingDir: Direction | null;
  submitted: boolean;
}

interface PendingRunSnapshot {
  token: string;
  seed: number;
  inputs: InputEvent[];
  score: number;
  level: number;
  ghostsEaten: number;
}

interface ReplayContext {
  payload: ReplayPayload;
  inputIdx: number;
  paused: boolean;
  speed: number;
}

interface CardData {
  username: string;
  publicTag: string;
  score: number;
  level: number;
  rank: number;
  date: string;
}

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing DOM element #${id}`);
  return found as T;
}

async function bootstrap(): Promise<void> {
  const appShell = el<HTMLDivElement>("app");
  const canvas = el<HTMLCanvasElement>("game-canvas");
  const hudScore = el<HTMLSpanElement>("hud-score");
  const hudBest = el<HTMLSpanElement>("hud-best");
  const hudLevel = el<HTMLSpanElement>("hud-level");
  const hudLives = el<HTMLDivElement>("hud-lives");
  const modeBadge = el<HTMLSpanElement>("mode-badge");

  const overlayStart = el<HTMLDivElement>("overlay-start");
  const overlayGameOver = el<HTMLDivElement>("overlay-gameover");
  const gameoverCard = el<HTMLDivElement>("gameover-card");
  const scorecardView = el<HTMLDivElement>("scorecard-view");
  const startError = el<HTMLParagraphElement>("start-error");
  const btnStart = el<HTMLButtonElement>("btn-start");
  const btnMyCard = el<HTMLButtonElement>("btn-my-card");
  const pendingRunBox = el<HTMLDivElement>("pending-run-box");
  const pendingRunText = el<HTMLParagraphElement>("pending-run-text");
  const btnRecoverSubmit = el<HTMLButtonElement>("btn-recover-submit");

  const goScore = el<HTMLSpanElement>("go-score");
  const goLevel = el<HTMLSpanElement>("go-level");
  const goGhosts = el<HTMLSpanElement>("go-ghosts");
  const submitForm = el<HTMLFormElement>("submit-form");
  const inputUsername = el<HTMLInputElement>("input-username");
  const btnSubmitScore = el<HTMLButtonElement>("btn-submit-score");
  const btnRetry = el<HTMLButtonElement>("btn-retry");
  const submitStatus = el<HTMLParagraphElement>("submit-status");

  const cardName = el<HTMLDivElement>("card-name");
  const cardScore = el<HTMLSpanElement>("card-score");
  const cardRank = el<HTMLSpanElement>("card-rank");
  const cardLevel = el<HTMLSpanElement>("card-level");
  const cardDate = el<HTMLParagraphElement>("card-date");
  const btnSaveCard = el<HTMLButtonElement>("btn-save-card");
  const btnCardPlayAgain = el<HTMLButtonElement>("btn-card-play-again");
  const cardStatus = el<HTMLParagraphElement>("card-status");

  const lbPanel = el<HTMLElement>("leaderboard-panel");
  const lbBody = el<HTMLDivElement>("leaderboard-body");
  const btnToggleBgm = el<HTMLButtonElement>("btn-toggle-bgm");
  const btnToggleSfx = el<HTMLButtonElement>("btn-toggle-sfx");
  const btnToggleLb = el<HTMLButtonElement>("btn-toggle-lb");
  const btnHideLb = el<HTMLButtonElement>("btn-hide-lb");
  const btnRefreshLb = el<HTMLButtonElement>("btn-refresh-lb");

  const adminPanel = el<HTMLElement>("admin-panel");
  const inputAdminKey = el<HTMLInputElement>("input-admin-key");
  const btnAdminLogin = el<HTMLButtonElement>("btn-admin-login");
  const btnAdminRefresh = el<HTMLButtonElement>("btn-admin-refresh");
  const adminStatus = el<HTMLParagraphElement>("admin-status");
  const adminRunsList = el<HTMLDivElement>("admin-runs-list");

  const replayBar = el<HTMLDivElement>("replay-bar");
  const replayInfo = el<HTMLSpanElement>("replay-info");
  const replayTick = el<HTMLSpanElement>("replay-tick");
  const btnReplayPlay = el<HTMLButtonElement>("btn-replay-play");
  const btnReplaySpeed = el<HTMLButtonElement>("btn-replay-speed");
  const btnReplayRestart = el<HTMLButtonElement>("btn-replay-restart");
  const btnReplayExit = el<HTMLButtonElement>("btn-replay-exit");

  const assets: GameAssets = await loadAssets();
  const audio = new AudioManager();
  const renderer = new GameRenderer(canvas, assets);

  function syncSfxButton(): void {
    btnToggleSfx.textContent = audio.isMuted() ? "SFX: OFF [M]" : "SFX: ON [M]";
  }
  function syncBgmButton(): void {
    btnToggleBgm.textContent = audio.isBgmMuted() ? "BGM: OFF [B]" : "BGM: ON [B]";
  }
  syncSfxButton();
  syncBgmButton();

  function stepWithAudio(dirForTick?: Direction): void {
    const prevPhase = state.phase;
    const prevScore = state.score;
    const prevPellets = state.pelletsRemaining;
    const prevFright = state.frightenedTimer;
    const prevGhostsEaten = state.ghostsEatenTotal;
    const prevFruitsEaten = state.fruitsEatenTotal;
    const prevExtraLife = state.extraLifeAwarded;

    stepGame(state, dirForTick);

    if (prevPhase !== "ready" && state.phase === "ready" && liveRun) {
      // Engine resets player.dir/queuedDir to "L" on new life / new stage, so sync input tracker.
      liveRun.pendingDir = null;
      liveRun.lastRecordedDir = "L";
    }

    if (state.pelletsRemaining < prevPellets) {
      const atePower =
        state.frightenedTimer > prevFright ||
        (state.ghostsEatenTotal === prevGhostsEaten &&
          state.fruitsEatenTotal === prevFruitsEaten &&
          state.score - prevScore >= 50);
      if (atePower) {
        audio.play("eat-power");
      } else {
        audio.playEatYoyu();
      }
    }

    if (state.ghostsEatenTotal > prevGhostsEaten) {
      audio.playEatPanda(state.ghostCombo);
    }
    if (state.fruitsEatenTotal > prevFruitsEaten) {
      audio.play("eat-super");
    }
    if (!prevExtraLife && state.extraLifeAwarded) {
      audio.play("extra-life");
    }
    if (prevPhase !== "dying" && state.phase === "dying") {
      audio.play("death");
    }
    if (prevPhase !== "game_over" && state.phase === "game_over") {
      audio.play("game-over");
    }
    if (prevPhase !== "level_clear" && state.phase === "level_clear") {
      audio.play("stage-clear");
    }
  }

  let mode: AppMode = "idle";
  let state: GameState = createInitialState(1337);
  let liveRun: LiveRunContext | null = null;
  let replayCtx: ReplayContext | null = null;
  let myEntry: LeaderboardEntry | null = null;
  let lastCardData: CardData | null = null;
  let lastRenderedLives = -1;
  let lastAppliedTheme = "";
  let gameOverOpenedAt = 0;
  let cardOpen = false;
  let cardReturnMode: "idle" | "gameover" | "playing" = "idle";

  inputUsername.value = localStorage.getItem(LS_USER_KEY) || "";
  hudBest.textContent = "0";

  function loadPendingRun(): PendingRunSnapshot | null {
    try {
      const raw = localStorage.getItem(LS_PENDING_RUN);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PendingRunSnapshot>;
      if (
        typeof parsed.token !== "string" ||
        typeof parsed.seed !== "number" ||
        !Array.isArray(parsed.inputs) ||
        typeof parsed.score !== "number"
      ) {
        return null;
      }
      return parsed as PendingRunSnapshot;
    } catch {
      return null;
    }
  }

  function savePendingRun(snap: PendingRunSnapshot | null): void {
    if (!snap) {
      localStorage.removeItem(LS_PENDING_RUN);
      pendingRunBox.classList.add("hidden");
      return;
    }
    try {
      localStorage.setItem(LS_PENDING_RUN, JSON.stringify(snap));
    } catch {
      // Ignore quota errors
    }
  }

  function refreshPendingRunBanner(): void {
    const snap = loadPendingRun();
    if (!snap || snap.score <= 0) {
      pendingRunBox.classList.add("hidden");
      return;
    }
    pendingRunText.textContent = `UNSUBMITTED RUN: ${snap.score.toLocaleString()} PTS (LV ${snap.level})`;
    pendingRunBox.classList.remove("hidden");
  }

  // Build reusable life icon data URL from frame 0 (clean closed profile) of player sprite
  const lifeIconUrl = (() => {
    const c = document.createElement("canvas");
    c.width = 32;
    c.height = 32;
    const cctx = c.getContext("2d")!;
    cctx.imageSmoothingEnabled = false;
    cctx.drawImage(assets.player, 0, 0, 32, 32, 0, 0, 32, 32);
    return c.toDataURL();
  })();

  function updateHud(): void {
    const maze = getMazeForLevel(state.level);
    hudScore.textContent = String(state.score);
    hudLevel.textContent = `${state.level} · ${maze.theme === "steampunk" ? "KOUBOU" : "RYOKAN"}`;
    if (maze.theme !== lastAppliedTheme) {
      lastAppliedTheme = maze.theme;
      appShell.dataset.theme = maze.theme;
    }
    const liveScore = mode === "playing" ? state.score : 0;
    hudBest.textContent = String(Math.max(myEntry?.score ?? 0, liveScore));

    if (state.lives !== lastRenderedLives) {
      lastRenderedLives = state.lives;
      hudLives.innerHTML = "";
      const shown = Math.max(0, Math.min(state.lives, 6));
      for (let i = 0; i < shown; i++) {
        const img = document.createElement("img");
        img.src = lifeIconUrl;
        img.alt = "life";
        img.className = "life-icon";
        hudLives.appendChild(img);
      }
    }
  }

  // Toggleable leaderboard panel
  const isAdminUrl = new URLSearchParams(window.location.search).has("admin") ||
    new URLSearchParams(window.location.search).has("replay");

  let lbVisible = !isAdminUrl && localStorage.getItem(LS_LB_OPEN) !== "false";

  function applyLbVisibility(): void {
    lbPanel.classList.toggle("hidden", !lbVisible);
    btnToggleLb.textContent = lbVisible ? "HIDE RANKS [L]" : "SHOW RANKS [L]";
    localStorage.setItem(LS_LB_OPEN, String(lbVisible));
  }

  function renderLeaderboard(entries: LeaderboardEntry[], me: LeaderboardEntry | null): void {
    if (entries.length === 0) {
      lbBody.innerHTML = '<div class="lb-empty">NO VERIFIED SCORES YET</div>';
      return;
    }
    lbBody.innerHTML = "";
    for (const entry of entries) {
      const isMine =
        me !== null && entry.username === me.username && entry.publicTag === me.publicTag;
      const row = document.createElement("div");
      row.className = entry.rank === 1 ? "lb-row top1" : "lb-row";
      if (isMine) row.classList.add("mine");

      const rankEl = document.createElement("span");
      rankEl.className = "lb-rank";
      rankEl.textContent = `#${entry.rank}`;

      const userEl = document.createElement("span");
      userEl.className = "lb-user";
      const displayName = entry.publicTag ? `${entry.username}#${entry.publicTag}` : entry.username;
      userEl.title = displayName;
      userEl.textContent = entry.username;
      if (entry.publicTag) {
        const tagEl = document.createElement("span");
        tagEl.className = "lb-tag";
        tagEl.textContent = `#${entry.publicTag}`;
        userEl.appendChild(tagEl);
      }
      if (isMine) {
        const youEl = document.createElement("span");
        youEl.className = "lb-you";
        youEl.textContent = "YOU";
        userEl.appendChild(youEl);
      }

      const scoreCol = document.createElement("div");
      scoreCol.className = "lb-score-col";

      const scoreEl = document.createElement("span");
      scoreEl.className = "lb-score";
      scoreEl.textContent = entry.score.toLocaleString();

      const lvlEl = document.createElement("span");
      lvlEl.className = "lb-lvl";
      lvlEl.textContent = `LV ${entry.level}`;

      scoreCol.append(scoreEl, lvlEl);

      if (isMine && entry.rank <= 5) {
        const cardBtn = document.createElement("button");
        cardBtn.type = "button";
        cardBtn.className = "px-btn px-btn-sm lb-card-btn";
        cardBtn.textContent = cardOpen ? "CLOSE" : "CARD";
        cardBtn.title = "Toggle your score card";
        cardBtn.addEventListener("click", () => {
          audio.unlock();
          audio.play("ui-click");
          if (cardOpen) {
            closeScoreCard();
          } else {
            showScoreCard(toCardData(entry));
          }
        });
        scoreCol.appendChild(cardBtn);
      }

      row.append(rankEl, userEl, scoreCol);
      lbBody.appendChild(row);
    }
  }

  async function refreshLeaderboard(): Promise<void> {
    try {
      const data = await fetchLeaderboard();
      myEntry = data.me;
      renderLeaderboard(data.entries, data.me);
      btnMyCard.classList.toggle("hidden", !myEntry);
      updateHud();
    } catch {
      lbBody.innerHTML = '<div class="lb-empty">LEADERBOARD OFFLINE</div>';
    }
  }

  function formatCardDate(ts?: number): string {
    const d = ts ? new Date(ts) : new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function toCardData(entry: {
    username: string;
    publicTag: string;
    score: number;
    level: number;
    rank: number;
    updatedAt?: number;
  }): CardData {
    return {
      username: entry.username,
      publicTag: entry.publicTag,
      score: entry.score,
      level: entry.level,
      rank: entry.rank,
      date: formatCardDate(entry.updatedAt),
    };
  }

  function syncCardButtons(): void {
    for (const btn of lbBody.querySelectorAll<HTMLButtonElement>(".lb-card-btn")) {
      btn.textContent = cardOpen ? "CLOSE" : "CARD";
    }
  }

  function showScoreCard(data: CardData): void {
    cardReturnMode = mode === "playing" ? "playing" : mode === "idle" ? "idle" : "gameover";
    cardOpen = true;
    // Mid-run the game keeps running behind the card (no pause)
    if (cardReturnMode !== "playing") {
      mode = "gameover";
      audio.setBgmPlaying(false);
    }
    gameOverOpenedAt = performance.now();
    lastCardData = data;
    cardName.textContent = data.publicTag ? `${data.username}#${data.publicTag}` : data.username;
    cardScore.textContent = data.score.toLocaleString();
    cardRank.textContent = `#${data.rank}`;
    cardLevel.textContent = String(data.level);
    cardDate.textContent = `VERIFIED ${data.date}`;
    cardStatus.className = "form-status hidden";
    cardStatus.textContent = "";
    btnSaveCard.disabled = false;
    btnCardPlayAgain.textContent = "PLAY AGAIN";
    overlayStart.classList.add("hidden");
    overlayGameOver.classList.remove("hidden");
    gameoverCard.classList.add("hidden");
    scorecardView.classList.remove("hidden");
    syncCardButtons();
  }

  function closeScoreCard(): void {
    if (!cardOpen) return;
    cardOpen = false;
    scorecardView.classList.add("hidden");
    gameoverCard.classList.remove("hidden");
    if (cardReturnMode === "playing") {
      overlayGameOver.classList.add("hidden");
    } else if (cardReturnMode === "idle") {
      overlayGameOver.classList.add("hidden");
      overlayStart.classList.remove("hidden");
      mode = "idle";
    }
    syncCardButtons();
  }

  overlayGameOver.addEventListener("click", (e) => {
    if (cardOpen && e.target === overlayGameOver) {
      closeScoreCard();
    }
  });

  function drawFittedText(
    ctx: CanvasRenderingContext2D,
    text: string,
    cx: number,
    y: number,
    maxWidth: number,
    startSize: number,
    family: string,
    color: string
  ): void {
    let size = startSize;
    ctx.fillStyle = color;
    ctx.font = `${size}px ${family}`;
    while (ctx.measureText(text).width > maxWidth && size > 12) {
      size -= 2;
      ctx.font = `${size}px ${family}`;
    }
    ctx.fillText(text, cx, y);
  }

  async function saveCardImage(data: CardData): Promise<void> {
    if (document.fonts?.ready) {
      await document.fonts.ready.catch(() => undefined);
    }
    const w = 720;
    const h = 1000;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not supported");
    const px = '"Press Start 2P", "DotGothic16", monospace';
    const center = w / 2;
    const displayName = data.publicTag ? `${data.username}#${data.publicTag}` : data.username;

    ctx.fillStyle = "#1a1328";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#211838";
    for (let y = 0; y < h; y += 40) ctx.fillRect(0, y, w, 20);

    ctx.fillStyle = "#2b1910";
    ctx.fillRect(40, 40, w - 80, h - 80);
    ctx.strokeStyle = "#fe682b";
    ctx.lineWidth = 10;
    ctx.strokeRect(40, 40, w - 80, h - 80);
    ctx.strokeStyle = "#6b4328";
    ctx.lineWidth = 3;
    ctx.strokeRect(60, 60, w - 120, h - 120);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.fillStyle = "#fe682b";
    ctx.font = `48px ${px}`;
    ctx.fillText("PACYUU", center, 140);

    ctx.fillStyle = "#f299bc";
    ctx.font = `18px ${px}`;
    ctx.fillText("HIGH SCORE CARD", center, 205);

    ctx.strokeStyle = "#6b4328";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(100, 240);
    ctx.lineTo(w - 100, 240);
    ctx.stroke();

    drawFittedText(ctx, displayName, center, 320, w - 160, 34, px, "#ffd98a");

    ctx.fillStyle = "#e5d396";
    ctx.font = `16px ${px}`;
    ctx.fillText("SCORE", center, 410);

    drawFittedText(ctx, data.score.toLocaleString(), center, 500, w - 160, 72, px, "#ffd98a");

    ctx.fillStyle = "#f2e8cf";
    ctx.font = `22px ${px}`;
    ctx.fillText(`RANK #${data.rank}  //  LV ${data.level}`, center, 600);

    ctx.fillStyle = "#7466a3";
    ctx.font = `14px ${px}`;
    ctx.fillText(`VERIFIED ${data.date}`, center, 660);

    ctx.fillStyle = "#1a1328";
    ctx.fillRect(90, 710, w - 180, 190);
    ctx.strokeStyle = "#fe682b";
    ctx.lineWidth = 3;
    ctx.strokeRect(90, 710, w - 180, 190);

    ctx.fillStyle = "#f299bc";
    ctx.font = `16px ${px}`;
    ctx.fillText("PAC-YUU GIVEAWAY", center, 750);

    ctx.fillStyle = "#f2e8cf";
    ctx.font = `12px ${px}`;
    ctx.fillText("TOP SCORE AT 1 JAN 2027 18:00 WIB WINS", center, 800);
    ctx.fillText("CLAIM VIA DM: X @YuuraidFanClub", center, 840);
    ctx.fillText("OR DISCORD @nanafi WITH THIS CARD", center, 872);

    ctx.fillStyle = "#7466a3";
    ctx.font = `11px ${px}`;
    ctx.fillText("yuuraid.github.io/socials", center, 940);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Failed to encode card image");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName =
      displayName.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "card";
    a.href = url;
    a.download = `pacyuu-${safeName}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  btnToggleBgm.addEventListener("click", () => {
    audio.toggleBgmMute();
    syncBgmButton();
  });
  btnToggleSfx.addEventListener("click", () => {
    audio.toggleMute();
    syncSfxButton();
  });
  btnToggleLb.addEventListener("click", () => {
    audio.unlock();
    audio.play("ui-click");
    lbVisible = !lbVisible;
    applyLbVisibility();
  });
  btnHideLb.addEventListener("click", () => {
    audio.unlock();
    audio.play("ui-click");
    lbVisible = false;
    applyLbVisibility();
  });
  btnRefreshLb.addEventListener("click", () => {
    audio.unlock();
    audio.play("ui-click");
    void refreshLeaderboard();
  });

  // Start a new verified run
  async function startNewRun(): Promise<void> {
    audio.unlock();
    btnStart.disabled = true;
    btnRetry.disabled = true;
    startError.classList.add("hidden");

    try {
      const session = await startServerSession();
      savePendingRun(null);
      state = createInitialState(session.seed);
      liveRun = {
        token: session.token,
        seed: session.seed,
        inputs: [],
        lastRecordedDir: "L",
        pendingDir: null,
        submitted: false,
      };
      replayCtx = null;
      mode = "playing";
      cardOpen = false;
      syncCardButtons();
      overlayStart.classList.add("hidden");
      overlayGameOver.classList.add("hidden");
      replayBar.classList.add("hidden");
      audio.setBgmPlaying(true);
      audio.play("start");
      updateHud();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not connect to server";
      startError.textContent = `SESSION ERROR: ${msg}`;
      startError.classList.remove("hidden");
      overlayStart.classList.remove("hidden");
      mode = "idle";
    } finally {
      btnStart.disabled = false;
      btnRetry.disabled = false;
    }
  }

  function showGameOver(overrideSummary?: { score: number; level: number; ghosts: number }): void {
    cardOpen = false;
    mode = "gameover";
    audio.setBgmPlaying(false);
    gameOverOpenedAt = performance.now();
    const score = overrideSummary ? overrideSummary.score : state.score;
    const level = overrideSummary ? overrideSummary.level : state.level;
    const ghosts = overrideSummary ? overrideSummary.ghosts : state.ghostsEatenTotal;

    if (!overrideSummary && liveRun && !liveRun.submitted && score > 0) {
      savePendingRun({
        token: liveRun.token,
        seed: liveRun.seed,
        inputs: liveRun.inputs,
        score,
        level,
        ghostsEaten: ghosts,
      });
    }

    goScore.textContent = score.toLocaleString();
    goLevel.textContent = String(level);
    goGhosts.textContent = String(ghosts);
    submitStatus.classList.add("hidden");
    submitStatus.className = "form-status hidden";
    btnSubmitScore.disabled = false;
    overlayStart.classList.add("hidden");
    overlayGameOver.classList.remove("hidden");
    gameoverCard.classList.remove("hidden");
    scorecardView.classList.add("hidden");
    syncCardButtons();
    updateHud();
    // Delay focus slightly so held movement keys (WASD) don't type into username at death
    window.setTimeout(() => {
      if (mode === "gameover") {
        inputUsername.focus();
      }
    }, 250);
  }

  submitForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!liveRun || liveRun.submitted) return;
    if (performance.now() - gameOverOpenedAt < 350) return;

    const username = inputUsername.value.trim();
    if (!username) return;

    btnSubmitScore.disabled = true;
    submitStatus.textContent = "VERIFYING REPLAY ON SERVER...";
    submitStatus.className = "form-status";

    try {
      let res;
      try {
        res = await submitVerifiedRun(liveRun.token, username, liveRun.inputs);
      } catch (err) {
        if (err instanceof ApiError && err.code === "NAME_CHANGE_REQUIRED") {
          const accepted = window.confirm(err.message);
          if (!accepted) {
            submitStatus.textContent = "NAME CHANGE CANCELLED. EDIT USERNAME OR KEEP YOUR OLD NAME.";
            submitStatus.className = "form-status err";
            btnSubmitScore.disabled = false;
            return;
          }
          submitStatus.textContent = "RENAMING ENTRY ON SERVER...";
          submitStatus.className = "form-status";
          res = await submitVerifiedRun(liveRun.token, username, liveRun.inputs, true);
        } else {
          throw err;
        }
      }
      liveRun.submitted = true;
      savePendingRun(null);
      localStorage.setItem(LS_USER_KEY, res.username);

      await refreshLeaderboard();
      const cardData: CardData = myEntry
        ? toCardData(myEntry)
        : {
            username: res.username,
            publicTag: res.publicTag,
            score: res.bestScore,
            level: res.bestLevel,
            rank: res.rank,
            date: formatCardDate(),
          };
      showScoreCard(cardData);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Submission failed";
      if (msg.toLowerCase().includes("already been submitted")) {
        savePendingRun(null);
      }
      submitStatus.textContent = msg.toUpperCase();
      submitStatus.className = "form-status err";
      btnSubmitScore.disabled = false;
    }
  });

  btnMyCard.addEventListener("click", () => {
    if (!myEntry) return;
    audio.unlock();
    audio.play("ui-click");
    showScoreCard(toCardData(myEntry));
  });

  btnCardPlayAgain.addEventListener("click", () => {
    audio.unlock();
    audio.play("ui-click");
    void startNewRun();
  });

  btnSaveCard.addEventListener("click", () => {
    if (!lastCardData) return;
    audio.unlock();
    audio.play("ui-click");
    btnSaveCard.disabled = true;
    cardStatus.textContent = "RENDERING CARD...";
    cardStatus.className = "form-status";
    void saveCardImage(lastCardData)
      .then(() => {
        cardStatus.textContent = "CARD SAVED";
        cardStatus.className = "form-status ok";
      })
      .catch((err) => {
        cardStatus.textContent = err instanceof Error ? err.message.toUpperCase() : "SAVE FAILED";
        cardStatus.className = "form-status err";
      })
      .finally(() => {
        btnSaveCard.disabled = false;
      });
  });

  btnRecoverSubmit.addEventListener("click", () => {
    const snap = loadPendingRun();
    if (!snap) return;
    liveRun = {
      token: snap.token,
      seed: snap.seed,
      inputs: snap.inputs,
      lastRecordedDir: "L",
      pendingDir: null,
      submitted: false,
    };
    showGameOver({ score: snap.score, level: snap.level, ghosts: snap.ghostsEaten });
  });

  btnStart.addEventListener("click", () => {
    void startNewRun();
  });
  btnRetry.addEventListener("click", () => {
    void startNewRun();
  });

  // Keyboard controls
  window.addEventListener("keydown", (e) => {
    const activeTag = document.activeElement?.tagName;
    if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;

    if (e.code === "KeyB") {
      e.preventDefault();
      audio.toggleBgmMute();
      syncBgmButton();
      return;
    }

    if (e.code === "KeyM") {
      e.preventDefault();
      audio.toggleMute();
      syncSfxButton();
      return;
    }

    if (e.code === "KeyL") {
      e.preventDefault();
      audio.unlock();
      audio.play("ui-click");
      lbVisible = !lbVisible;
      applyLbVisibility();
      return;
    }

    if (mode === "idle" && (e.code === "Enter" || e.code === "Space")) {
      e.preventDefault();
      void startNewRun();
      return;
    }

    const dir = KEY_TO_DIR[e.code];
    if (dir && mode === "playing" && liveRun) {
      e.preventDefault();
      liveRun.pendingDir = dir;
    }
  });

  // --- Admin Audit & Replay Viewer ---
  function startReplayPlayback(payload: ReplayPayload): void {
    mode = "replay";
    liveRun = null;
    state = createInitialState(payload.seed);
    replayCtx = {
      payload,
      inputIdx: 0,
      paused: false,
      speed: 1,
    };
    overlayStart.classList.add("hidden");
    overlayGameOver.classList.add("hidden");
    replayBar.classList.remove("hidden");
    modeBadge.classList.remove("hidden");
    btnReplayPlay.textContent = "PAUSE";
    btnReplaySpeed.textContent = "1X";
    replayInfo.textContent = `${payload.username} // VERIFIED ${payload.score.toLocaleString()} (LV ${payload.level})`;
    audio.unlock();
    audio.setBgmPlaying(true);
    updateHud();
  }

  function renderAdminRuns(entries: AdminRunEntry[], adminKey: string): void {
    const ipCounts = new Map<string, number>();
    for (const row of entries) {
      ipCounts.set(row.ipHash, (ipCounts.get(row.ipHash) ?? 0) + 1);
    }

    adminRunsList.innerHTML = "";
    if (entries.length === 0) {
      adminRunsList.innerHTML = '<div class="lb-empty">NO RUNS RECORDED</div>';
      return;
    }

    for (const row of entries) {
      const isDupIp = (ipCounts.get(row.ipHash) ?? 0) > 1;
      const card = document.createElement("div");
      card.className = isDupIp ? "admin-row dup-ip" : "admin-row";

      const top = document.createElement("div");
      top.className = "admin-row-top";

      const title = document.createElement("span");
      const adminName = row.publicTag ? `${row.username}#${row.publicTag}` : row.username;
      title.textContent = `#${row.rank} ${adminName} - ${row.score.toLocaleString()}`;

      const actions = document.createElement("div");
      actions.className = "admin-row-actions";

      const watchBtn = document.createElement("button");
      watchBtn.className = "px-btn px-btn-sm";
      watchBtn.type = "button";
      watchBtn.textContent = "WATCH";
      watchBtn.addEventListener("click", async () => {
        adminStatus.textContent = `LOADING REPLAY ${row.username}...`;
        adminStatus.className = "form-status";
        try {
          const payload = await fetchReplay(row.runId, adminKey);
          adminStatus.classList.add("hidden");
          startReplayPlayback(payload);
        } catch (err) {
          adminStatus.textContent = err instanceof Error ? err.message : "Failed to load replay";
          adminStatus.className = "form-status err";
        }
      });

      const delRunBtn = document.createElement("button");
      delRunBtn.className = "px-btn px-btn-sm px-btn-danger";
      delRunBtn.type = "button";
      delRunBtn.textContent = "DEL RUN";
      delRunBtn.addEventListener("click", async () => {
        if (!window.confirm(`Delete this run (${row.score.toLocaleString()}) for ${row.username}?`)) {
          return;
        }
        adminStatus.textContent = `DELETING RUN FOR ${row.username}...`;
        adminStatus.className = "form-status";
        try {
          const res = await deleteAdminRun(row.runId, adminKey);
          const note =
            res.revertedToScore !== null
              ? `DELETED RUN // REVERTED TO ${res.revertedToScore.toLocaleString()}`
              : `DELETED RUN // REMOVED ${row.username} FROM BOARD`;
          adminStatus.textContent = note;
          adminStatus.className = "form-status ok";
          await Promise.all([loadAdminDashboard(), refreshLeaderboard()]);
        } catch (err) {
          adminStatus.textContent = err instanceof Error ? err.message : "Delete failed";
          adminStatus.className = "form-status err";
        }
      });

      const delUserBtn = document.createElement("button");
      delUserBtn.className = "px-btn px-btn-sm px-btn-danger";
      delUserBtn.type = "button";
      delUserBtn.textContent = "DEL USER";
      delUserBtn.addEventListener("click", async () => {
        if (!window.confirm(`Delete ALL runs and leaderboard entry for ${row.username}?`)) {
          return;
        }
        adminStatus.textContent = `DELETING USER ${row.username}...`;
        adminStatus.className = "form-status";
        try {
          const res = await deleteAdminUser(row.username, adminKey);
          adminStatus.textContent = `DELETED ${row.username} (${res.deletedRuns} RUNS)`;
          adminStatus.className = "form-status ok";
          await Promise.all([loadAdminDashboard(), refreshLeaderboard()]);
        } catch (err) {
          adminStatus.textContent = err instanceof Error ? err.message : "Delete failed";
          adminStatus.className = "form-status err";
        }
      });

      actions.append(watchBtn, delRunBtn, delUserBtn);
      top.append(title);

      const simSec = (row.totalTicks / LOGIC_TPS).toFixed(1);
      const wallSec = (row.elapsedMs / 1000).toFixed(1);
      const meta = document.createElement("div");
      meta.className = "admin-row-meta";
      meta.textContent = `SIM ${simSec}s / WALL ${wallSec}s | IP:${row.ipHash}${isDupIp ? " (SHARED!)" : ""}`;

      card.append(top, meta, actions);
      adminRunsList.appendChild(card);
    }
  }

  const directReplayId = new URLSearchParams(window.location.search).get("replay");
  let directReplayOpened = false;

  async function openDirectReplayIfNeeded(adminKey: string): Promise<void> {
    if (!directReplayId || directReplayOpened) return;
    directReplayOpened = true;
    try {
      const payload = await fetchReplay(directReplayId, adminKey);
      adminStatus.classList.add("hidden");
      startReplayPlayback(payload);
    } catch (err) {
      adminStatus.textContent = err instanceof Error ? err.message : "Replay load failed";
      adminStatus.className = "form-status err";
    }
  }

  async function loadAdminDashboard(): Promise<void> {
    const key = inputAdminKey.value.trim();
    if (!key) return;
    sessionStorage.setItem(SS_ADMIN_KEY, key);
    adminStatus.textContent = "LOADING AUDIT DATA...";
    adminStatus.className = "form-status";
    try {
      const entries = await fetchAdminRuns(key);
      adminStatus.textContent = `LOADED ${entries.length} VERIFIED RUNS`;
      adminStatus.className = "form-status ok";
      renderAdminRuns(entries, key);
      void openDirectReplayIfNeeded(key);
    } catch (err) {
      adminStatus.textContent = err instanceof Error ? err.message : "Auth failed";
      adminStatus.className = "form-status err";
    }
  }

  btnReplayPlay.addEventListener("click", () => {
    if (!replayCtx) return;
    replayCtx.paused = !replayCtx.paused;
    btnReplayPlay.textContent = replayCtx.paused ? "PLAY" : "PAUSE";
    audio.setBgmPlaying(!replayCtx.paused);
  });

  const SPEED_STEPS = [1, 2, 4, 8];
  btnReplaySpeed.addEventListener("click", () => {
    if (!replayCtx) return;
    const idx = SPEED_STEPS.indexOf(replayCtx.speed);
    replayCtx.speed = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    btnReplaySpeed.textContent = `${replayCtx.speed}X`;
  });

  btnReplayRestart.addEventListener("click", () => {
    if (!replayCtx) return;
    startReplayPlayback(replayCtx.payload);
  });

  btnReplayExit.addEventListener("click", () => {
    replayCtx = null;
    mode = "idle";
    audio.setBgmPlaying(false);
    replayBar.classList.add("hidden");
    overlayStart.classList.remove("hidden");
    state = createInitialState(1337);
    updateHud();
  });

  if (isAdminUrl) {
    modeBadge.classList.remove("hidden");
    adminPanel.classList.remove("hidden");
    const savedKey = sessionStorage.getItem(SS_ADMIN_KEY) || "";
    if (savedKey) {
      inputAdminKey.value = savedKey;
      void loadAdminDashboard();
    }

    btnAdminLogin.addEventListener("click", () => {
      void loadAdminDashboard();
    });
    btnAdminRefresh.addEventListener("click", () => {
      void loadAdminDashboard();
    });
  }

  applyLbVisibility();
  refreshPendingRunBanner();
  updateHud();
  void refreshLeaderboard();

  // Fixed-timestep simulation loop (30 Hz logic, 60+ fps interpolated rendering)
  let lastFrame = performance.now();
  let accumulator = 0;

  function frame(now: number): void {
    const dt = Math.min(100, now - lastFrame);
    lastFrame = now;

    if (mode === "playing" && liveRun) {
      accumulator += dt;
      while (accumulator >= TICK_MS && state.phase !== "game_over") {
        accumulator -= TICK_MS;
        const upcomingTick = state.tick + 1;
        let dirForTick: Direction | undefined;

        if (liveRun.pendingDir && liveRun.pendingDir !== liveRun.lastRecordedDir) {
          dirForTick = liveRun.pendingDir;
          liveRun.lastRecordedDir = dirForTick;
          liveRun.inputs.push([upcomingTick, dirForTick]);
        }

        stepWithAudio(dirForTick);
      }

      updateHud();
      if (state.phase === "game_over") {
        accumulator = 0;
        showGameOver();
      }
    } else if (mode === "replay" && replayCtx && !replayCtx.paused) {
      accumulator += dt * replayCtx.speed;
      while (accumulator >= TICK_MS && state.phase !== "game_over") {
        accumulator -= TICK_MS;
        const upcomingTick = state.tick + 1;
        let dirForTick: Direction | undefined;
        const inputs = replayCtx.payload.inputs;

        while (replayCtx.inputIdx < inputs.length && inputs[replayCtx.inputIdx][0] <= upcomingTick) {
          dirForTick = inputs[replayCtx.inputIdx][1];
          replayCtx.inputIdx++;
        }

        stepWithAudio(dirForTick);
      }

      replayTick.textContent = `TICK ${state.tick} / ${replayCtx.payload.totalTicks}`;
      updateHud();
      if (state.phase === "game_over") {
        replayCtx.paused = true;
        audio.setBgmPlaying(false);
        btnReplayPlay.textContent = "DONE";
      }
    } else {
      accumulator = 0;
    }

    const alpha = mode === "playing" || (mode === "replay" && replayCtx && !replayCtx.paused)
      ? Math.min(1, accumulator / TICK_MS)
      : 1;
    renderer.render(state, alpha);
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

bootstrap().catch((err) => {
  console.error("Failed to initialize Pacyuu:", err);
});
