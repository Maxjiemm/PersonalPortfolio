import { onRequest, type Env as ApiEnv } from './functions/api/[[route]]';

interface WorkerEnv extends ApiEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: { waitUntil(promise: Promise<unknown>): void }
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return onRequest({
        request,
        env,
        params: {},
        waitUntil: ctx ? (promise) => ctx.waitUntil(promise) : undefined,
      });
    }
    return env.ASSETS.fetch(request);
  },
};
