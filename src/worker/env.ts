export interface WorkerEnv {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ENV?: string;
}
