export interface WorkerEnv {
  ENABLE_FOREIGN_CURRENCY?: string;
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ENV?: string;
}
