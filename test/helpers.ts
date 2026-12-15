import type { HttpClient, HttpRequest, HttpResponse } from '../src/index.js';

export function buildRequestUrl(request: HttpRequest): URL {
  const url = new URL(request.url);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, item);
    } else {
      url.searchParams.append(key, String(value));
    }
  }
  return url;
}

export function jsonBody(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
): HttpResponse<unknown> {
  return { status, headers, data };
}

type MockHandler = (request: HttpRequest, url: URL) => HttpResponse<unknown>;

/** Records every request and returns scripted responses. No network access. */
export class MockHttpClient implements HttpClient {
  readonly requests: HttpRequest[] = [];

  constructor(private readonly handler: MockHandler) {}

  async request<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>> {
    this.requests.push({
      ...request,
      headers: request.headers === undefined ? undefined : { ...request.headers },
      query: request.query === undefined ? undefined : { ...request.query },
    });
    return this.handler(request, buildRequestUrl(request)) as HttpResponse<T>;
  }
}
