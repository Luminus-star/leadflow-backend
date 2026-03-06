import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
};

function withCors(response: NextResponse): NextResponse {
  Object.entries(CORS_HEADERS).forEach(([key, value]) => {
    response.headers.set(key, value);
  });
  return response;
}

export function ok<T>(data: T, status = 200): NextResponse {
  return withCors(NextResponse.json(data, { status }));
}

export function created<T>(data: T): NextResponse {
  return withCors(NextResponse.json(data, { status: 201 }));
}

export function noContent(): NextResponse {
  return withCors(new NextResponse(null, { status: 204 }));
}

export function badRequest(details?: unknown): NextResponse {
  const body: Record<string, unknown> = { error: 'Validation failed' };
  if (details instanceof ZodError) {
    body.details = details.flatten();
  } else if (details) {
    body.details = details;
  }
  return withCors(NextResponse.json(body, { status: 400 }));
}

export function unauthorized(): NextResponse {
  return withCors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }));
}

export function forbidden(message?: string): NextResponse {
  const body: Record<string, unknown> = { error: 'Forbidden' };
  if (message) body.message = message;
  return withCors(NextResponse.json(body, { status: 403 }));
}

export function notFound(): NextResponse {
  return withCors(NextResponse.json({ error: 'Not found' }, { status: 404 }));
}

export function conflict(message: string): NextResponse {
  return withCors(NextResponse.json({ error: 'Conflict', message }, { status: 409 }));
}

export function internalError(context?: string, err?: unknown): NextResponse {
  console.error(`[error]${context ? ` ${context}:` : ''}`, err ?? '');
  return withCors(NextResponse.json({ error: 'Internal server error' }, { status: 500 }));
}

/** Handle OPTIONS preflight for CORS */
export function preflight(): NextResponse {
  return withCors(new NextResponse(null, { status: 204 }));
}

/** Pagination wrapper */
export function paginated<T>(
  data: T[],
  total: number,
  page: number,
  limit: number
): NextResponse {
  return ok({
    data,
    total,
    page,
    limit,
    has_more: page * limit < total,
  });
}
