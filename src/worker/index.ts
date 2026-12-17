import { createWorkerApp } from './app';
import type { WorkerEnv } from './env';

const app = createWorkerApp();

export default {
  fetch(request: Request, env: WorkerEnv, ctx?: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<WorkerEnv>;
