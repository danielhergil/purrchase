// The slice of the D1 API we use. D1 satisfies it as-is; sqliteDb() adapts node:sqlite for self-host and tests.
// Never read run() metadata: D1 and node:sqlite report it differently.
import type { DatabaseSync, SQLInputValue } from "node:sqlite";

export interface Stmt {
  bind(...values: unknown[]): Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface Db {
  prepare(sql: string): Stmt;
  batch(stmts: Stmt[]): Promise<unknown>;
}

export function sqliteDb(db: DatabaseSync): Db {
  const prepare = (sql: string): Stmt => {
    const st = db.prepare(sql);
    const make = (args: SQLInputValue[]): Stmt => ({
      bind: (...a) => make(a as SQLInputValue[]),
      // Sync work wrapped in a resolved promise, so batch() can run statements without yielding mid-transaction.
      first: <T>() => Promise.resolve((st.get(...args) ?? null) as T | null),
      all: <T>() => Promise.resolve({ results: st.all(...args) as T[] }),
      run: () => Promise.resolve(st.run(...args)),
    });
    return make([]);
  };
  return {
    prepare,
    batch: async (stmts) => {
      db.exec("BEGIN");
      try {
        for (const s of stmts) s.run(); // node:sqlite runs synchronously; a throw lands in catch
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
