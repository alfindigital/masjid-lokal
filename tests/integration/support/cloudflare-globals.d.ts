import type {
  D1Database as WorkersD1Database,
  D1DatabaseSession as WorkersD1DatabaseSession,
  D1ExecResult as WorkersD1ExecResult,
  D1Meta as WorkersD1Meta,
  D1PreparedStatement as WorkersD1PreparedStatement,
  D1Response as WorkersD1Response,
  D1Result as WorkersD1Result,
  ExecutionContext as WorkersExecutionContext,
} from '@cloudflare/workers-types';

type Structural<T> = { [K in keyof T]: T[K] };

declare global {
  type D1Database = Structural<WorkersD1Database>;
  type D1DatabaseSession = Structural<WorkersD1DatabaseSession>;
  type D1PreparedStatement = Structural<WorkersD1PreparedStatement>;
  type D1Result<T = unknown> = WorkersD1Result<T>;
  type D1Response = WorkersD1Response;
  type D1Meta = WorkersD1Meta;
  type D1ExecResult = WorkersD1ExecResult;
  interface Fetcher {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  }
  type ExecutionContext = WorkersExecutionContext;
  interface ExportedHandler<Env = unknown> {
    fetch?: (request: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response>;
  }
}
