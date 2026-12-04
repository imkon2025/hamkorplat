import type { IncomingMessage, ServerResponse } from 'http';

export interface ApiRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[]>;
}

export interface ApiResponse extends ServerResponse {
  status?: (statusCode: number) => ApiResponse;
  json?: (body: unknown) => void;
}

export function sendJson(res: ApiResponse, statusCode: number, body: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const nextRes = res.status(statusCode);
    if (typeof nextRes.json === 'function') {
      nextRes.json(body);
      return;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export function getErrorStatus(err: unknown): number {
  if (typeof err === 'object' && err !== null && 'httpStatus' in err) {
    const code = Number((err as { httpStatus: unknown }).httpStatus);
    if (Number.isInteger(code) && code >= 400 && code < 600) {
      return code;
    }
  }
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const code = Number((err as { status: unknown }).status);
    if (Number.isInteger(code) && code >= 400 && code < 600) {
      return code;
    }
  }
  return 500;
}

export function getErrorMessage(err: unknown): string {
  const status = getErrorStatus(err);
  if (status >= 500) {
    console.error('[HAMKOR Serverless API Error]', err instanceof Error ? err.message : 'Unexpected server error');
    return status === 503 ? 'Service temporarily unavailable.' : 'Internal server error.';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Bad request';
}

function parseJsonSafe<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    const err = new Error('Invalid JSON request payload.') as Error & { httpStatus: number };
    err.httpStatus = 400;
    throw err;
  }
}

export async function readJsonBody<T = Record<string, unknown>>(req: ApiRequest): Promise<T> {
  if (req.body && typeof req.body === 'object') {
    return req.body as T;
  }
  if (typeof req.body === 'string') {
    return req.body.trim() ? parseJsonSafe<T>(req.body) : ({} as T);
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > 1024 * 1024) {
      const err = new Error('Payload too large') as Error & { httpStatus: number };
      err.httpStatus = 413;
      throw err;
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {} as T;
  return parseJsonSafe<T>(raw);
}

export function getAuthorizationHeader(req: ApiRequest): string | undefined {
  const authHeader = req.headers.authorization;
  return Array.isArray(authHeader) ? authHeader[0] : authHeader;
}
