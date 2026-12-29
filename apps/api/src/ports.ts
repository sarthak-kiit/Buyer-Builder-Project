import type { AuthResult, PhotoKind, Role, SearchFilters, UploadForm } from "@homefinder/core";

/** Everything outside our own code sits behind one of these, with a local version and an AWS version. */

export interface Queryable {
  /** Plain SQL with $1, $2 parameters. bigint and numeric columns come back as JavaScript numbers. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  /** Runs `fn` in one transaction. Rolls back if it throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** DynamoDB in AWS (one table), memory plus a JSON file on your computer. */
export interface Kv {
  save(userId: string, flatId: string, at: string): Promise<void>;
  unsave(userId: string, flatId: string): Promise<void>;
  savedBy(userId: string): Promise<{ flatId: string; at: string }[]>;
  saversOf(flatId: string): Promise<string[]>;
  addView(flatId: string): Promise<void>;
  viewCounts(flatIds: string[]): Promise<Record<string, number>>;
  /** True only the first time this key is used. Lets a repeated message be ignored. */
  claimOnce(key: string, ttlSeconds: number): Promise<boolean>;
  releaseClaim(key: string): Promise<void>;
}

/** S3 in AWS, a folder on your computer. Links are private and expire. */
export interface Files {
  uploadForm(key: string, contentType: string, maxBytes: number): Promise<UploadForm>;
  link(key: string): Promise<string>;
  remove(key: string): Promise<void>;
  /** False when the browser asked for an upload form but never sent the file. */
  exists(key: string): Promise<boolean>;
  copy(from: string, to: string): Promise<void>;
}

export interface Mail { id: string; to: string; subject: string; text: string }
export interface Mailer { send(mail: Mail): Promise<void> }

export interface AuthProvider {
  start(input: { email: string; role: Exclude<Role, "admin"> }): Promise<{ session: string }>;
  /** Throws HttpError(401, "bad_code") for a wrong or expired code. */
  verify(input: { email: string; code: string; session: string; role: Exclude<Role, "admin"> }): Promise<AuthResult>;
}

export interface Assistant {
  /** Returns null when the AI service is off or fails, and the caller falls back to parseQuestion(). */
  understand(question: string): Promise<SearchFilters | null>;
}

/** What the functions inside the VPC can use. They need no internet access. */
export interface Services { db: Db; kv: Kv; files: Files; now(): Date }

export const photoTypes: Record<PhotoKind, readonly string[]> = {
  photo: ["image/jpeg", "image/png", "image/webp"],
  floor_plan: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  brochure: ["application/pdf"],
};
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
