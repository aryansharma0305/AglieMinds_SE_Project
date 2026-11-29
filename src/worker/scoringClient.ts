import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { AppError, ErrorCode } from "../core/errors.js";
import { logger } from "../core/logger.js";

export interface ScoringVersion {
  preprocess: string;
  scoring: string;
  profile_scoring?: string;
  comparison_scoring?: string;
  topic_graph?: string;
  sklearn: string;
}

export interface RankScore {
  id: string;
  score: number;
  terms: string[];
}

export interface ProfileSource { id: string; docs: { id: string; text: string }[] }
export interface ProfileScore extends RankScore {
  source_scores: { source: string; score: number; terms: string[] }[];
}

export interface ProfileScorer extends Scorer {
  rankProfile(sources: ProfileSource[], docs: { id: string; text: string }[]): Promise<ProfileScore[]>;
}


/** Interface so tests can substitute a fake scorer. */
export interface Scorer {
  readonly version: ScoringVersion | null;
  rank(query: string, docs: { id: string; text: string }[], topTerms?: number): Promise<RankScore[]>;
  keywords(text: string, top?: number): Promise<string[]>;
  ready(): boolean;
}

export interface ComparisonScore {
  score: number | null;
  unavailable_reason: string | null;
  shared_terms: string[];
  unique_terms_a: string[];
  unique_terms_b: string[];
}
export interface ComparisonScorer {
  readonly version: ScoringVersion | null;
  compare(text_a: string, text_b: string): Promise<ComparisonScore>;
}

export interface TopicLink { from: string; to: string; score: number; terms: string[] }
export interface TopicGraph { edges: TopicLink[] }
export interface TopicGraphScorer {
  readonly version: ScoringVersion | null;
  topicGraph(topic_a: string, topic_b: string, docs: { id: string; text: string }[]): Promise<TopicGraph>;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/** Private Python child process speaking JSON lines over stdio (Section 2.1, DC-02). */
export class PythonScoringClient implements ProfileScorer, ComparisonScorer, TopicGraphScorer {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, Pending>();
  private readyPromise: Promise<void> | null = null;
  private isReady = false;
  version: ScoringVersion | null = null;

  constructor(private pythonBin: string, private script: string, private timeoutMs: number) {}

  start(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      // -I: isolated mode, ignore user site-packages and env vars.
      const proc = spawn(this.pythonBin, ["-I", this.script], { stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" } });
      this.proc = proc;
      const startTimer = setTimeout(() => reject(new Error("scoring worker did not become ready")), 8000);

      createInterface({ input: proc.stdout }).on("line", (line) => {
        let msg: { id: string | null; ok: boolean; result?: unknown; error?: string; version?: ScoringVersion };
        try {
          msg = JSON.parse(line);
        } catch {
          logger.warn("scoring worker emitted non-JSON line");
          return;
        }
        if (msg.id === "ready") {
          clearTimeout(startTimer);
          this.version = msg.version ?? null;
          this.isReady = true;
          logger.info("scoring worker ready", { version: this.version });
          resolve();
          return;
        }
        const p = msg.id ? this.pending.get(msg.id) : undefined;
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(msg.id!);
        if (msg.ok) p.resolve(msg.result);
        else p.reject(new AppError(ErrorCode.INTERNAL, "Scoring failed for this request.", { reason: msg.error }));
      });
      createInterface({ input: proc.stderr }).on("line", (line) => logger.warn("scoring worker stderr", { line: line.slice(0, 500) }));

      proc.on("exit", (code) => {
        logger.warn("scoring worker exited", { code });
        clearTimeout(startTimer);
        this.isReady = false;
        this.readyPromise = null;
        this.proc = null;
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new AppError(ErrorCode.SERVICE_UNAVAILABLE, "The scoring worker stopped. Retry; it restarts automatically."));
        }
        this.pending.clear();
        reject(new Error(`scoring worker exited with code ${code}`));
      });
      proc.on("error", (e) => {
        clearTimeout(startTimer);
        reject(e);
      });
    });
    return this.readyPromise;
  }

  ready() {
    return this.isReady;
  }

  private async send<T>(op: string, params: unknown): Promise<T> {
    try {
      await this.start();
    } catch {
      throw new AppError(ErrorCode.SERVICE_UNAVAILABLE, "The scoring worker is not available. Check PYTHON_BIN and that worker dependencies are installed.");
    }
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AppError(ErrorCode.SERVICE_UNAVAILABLE, "Scoring timed out. Retry with fewer items."));
      }, this.timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.proc!.stdin.write(JSON.stringify({ id, op, params }) + "\n");
    });
  }

  async rank(query: string, docs: { id: string; text: string }[], topTerms = 5): Promise<RankScore[]> {
    const r = await this.send<{ scores: RankScore[] }>("rank", { query, docs, top_terms: topTerms });
    return r.scores;
  }
  async keywords(text: string, top = 6): Promise<string[]> {
    return (await this.send<{ terms: string[] }>("keywords", { text, top })).terms;
  }
  async rankProfile(sources: ProfileSource[], docs: { id: string; text: string }[]): Promise<ProfileScore[]> {
    return (await this.send<{ scores: ProfileScore[] }>("rank_profile", { sources, docs })).scores;
  }
  compare(text_a: string, text_b: string): Promise<ComparisonScore> {
    return this.send<ComparisonScore>("compare", { text_a, text_b });
  }

  topicGraph(topic_a: string, topic_b: string, docs: { id: string; text: string }[]): Promise<TopicGraph> {
    return this.send<TopicGraph>("topic_graph", { topic_a, topic_b, docs });
  }

  stop() {
    this.proc?.stdin.end();
    this.proc?.kill();
  }
}
