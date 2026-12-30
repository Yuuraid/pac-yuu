import type { InputEvent } from "../shared/types";

export interface SessionResponse {
  sessionId: string;
  seed: number;
  startedAt: number;
  token: string;
}

export interface SubmitResponse {
  ok: true;
  runId: string;
  username: string;
  publicTag: string;
  verifiedScore: number;
  bestScore: number;
  bestLevel: number;
  improved: boolean;
  level: number;
  rank: number;
}

export interface LeaderboardEntry {
  rank: number;
  username: string;
  publicTag: string;
  score: number;
  level: number;
  updatedAt: number;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | null;
}

export interface AdminRunEntry {
  rank: number;
  runId: string;
  username: string;
  publicTag: string;
  score: number;
  level: number;
  totalTicks: number;
  elapsedMs: number;
  ghostsEaten: number;
  fruitsEaten: number;
  ipHash: string;
  createdAt: number;
}

export interface ReplayPayload {
  id: string;
  username: string;
  score: number;
  level: number;
  seed: number;
  totalTicks: number;
  elapsedMs: number;
  ghostsEaten: number;
  fruitsEaten: number;
  ipHash: string;
  createdAt: number;
  inputs: InputEvent[];
}

export class ApiError extends Error {
  status: number;
  code: string;
  data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = typeof data.code === "string" ? data.code : "";
    this.data = data;
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string } & T;
  if (!res.ok) {
    throw new ApiError(
      data.error || `Request failed (${res.status})`,
      res.status,
      data as Record<string, unknown>
    );
  }
  return data;
}

export async function startServerSession(): Promise<SessionResponse> {
  const res = await fetch("/api/session", { method: "POST" });
  return parseJsonOrThrow<SessionResponse>(res);
}

export async function submitVerifiedRun(
  token: string,
  username: string,
  inputs: InputEvent[],
  confirmRename = false
): Promise<SubmitResponse> {
  const res = await fetch("/api/submit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token,
      username,
      inputs,
      ...(confirmRename ? { confirmRename: true } : {}),
    }),
  });
  return parseJsonOrThrow<SubmitResponse>(res);
}

export async function fetchLeaderboard(): Promise<LeaderboardResponse> {
  const res = await fetch("/api/leaderboard");
  return parseJsonOrThrow<LeaderboardResponse>(res);
}

export async function fetchAdminRuns(adminKey: string): Promise<AdminRunEntry[]> {
  const res = await fetch("/api/admin-runs", {
    headers: { "x-admin-key": adminKey },
  });
  const data = await parseJsonOrThrow<{ entries: AdminRunEntry[] }>(res);
  return data.entries;
}

export interface AdminDeleteResponse {
  ok: true;
  mode: "run" | "user";
  usernameNorm: string;
  deletedRuns: number;
  revertedToScore: number | null;
}

export async function fetchReplay(runId: string, adminKey: string): Promise<ReplayPayload> {
  const res = await fetch(`/api/replay?id=${encodeURIComponent(runId)}`, {
    headers: { "x-admin-key": adminKey },
  });
  return parseJsonOrThrow<ReplayPayload>(res);
}

export async function deleteAdminRun(runId: string, adminKey: string): Promise<AdminDeleteResponse> {
  const res = await fetch(`/api/admin-runs?runId=${encodeURIComponent(runId)}`, {
    method: "DELETE",
    headers: { "x-admin-key": adminKey },
  });
  return parseJsonOrThrow<AdminDeleteResponse>(res);
}

export async function deleteAdminUser(
  username: string,
  adminKey: string
): Promise<AdminDeleteResponse> {
  const res = await fetch(`/api/admin-runs?username=${encodeURIComponent(username)}`, {
    method: "DELETE",
    headers: { "x-admin-key": adminKey },
  });
  return parseJsonOrThrow<AdminDeleteResponse>(res);
}
