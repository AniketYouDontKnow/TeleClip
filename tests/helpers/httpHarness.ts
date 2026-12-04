import http from 'node:http';
import type { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';

export interface TestHttpRequest {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
}

export interface TestHttpResponse<T = unknown> {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly rawBody: Buffer;
  readonly body: T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function invokeApp<T = Record<string, any>>(
  app: Express,
  options: TestHttpRequest,
): Promise<TestHttpResponse<T>> {
  return new Promise((resolve, reject) => {
    const method = options.method ?? 'GET';
    const serializedBody =
      options.body !== undefined ? Buffer.from(JSON.stringify(options.body), 'utf8') : null;

    const reqSocket = new PassThrough() as PassThrough & { remoteAddress?: string };
    reqSocket.remoteAddress = '127.0.0.1';

    const req = new http.IncomingMessage(reqSocket as unknown as Socket);
    req.method = method;
    req.url = options.path;
    req.httpVersion = '1.1';
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;

    const lowerHeaders: Record<string, string> = {
      host: '127.0.0.1:3001',
    };
    if (serializedBody) {
      lowerHeaders['content-type'] = 'application/json';
      lowerHeaders['content-length'] = String(serializedBody.length);
    }
    for (const [k, v] of Object.entries(options.headers ?? {})) {
      lowerHeaders[k.toLowerCase()] = v;
    }
    req.headers = lowerHeaders;

    const res = new http.ServerResponse(req);
    const outChunks: Buffer[] = [];
    const resSocket = new PassThrough();
    resSocket.on('data', (chunk: Buffer) => {
      outChunks.push(Buffer.from(chunk));
    });
    res.assignSocket(resSocket as unknown as Socket);

    res.on('error', reject);
    res.on('finish', () => {
      const wire = Buffer.concat(outChunks);
      const separatorIdx = wire.indexOf('\r\n\r\n');
      const rawBody = separatorIdx >= 0 ? wire.subarray(separatorIdx + 4) : Buffer.alloc(0);

      const responseHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.getHeaders())) {
        if (Array.isArray(v)) {
          responseHeaders[k.toLowerCase()] = v.join(', ');
        } else if (v !== undefined) {
          responseHeaders[k.toLowerCase()] = String(v);
        }
      }

      let decodedBody = rawBody;
      if (responseHeaders['transfer-encoding']?.toLowerCase().includes('chunked')) {
        const parts: Buffer[] = [];
        let cursor = 0;
        while (cursor < rawBody.length) {
          const lineEnd = rawBody.indexOf('\r\n', cursor);
          if (lineEnd < 0) break;
          const sizeHex = rawBody.subarray(cursor, lineEnd).toString('ascii').trim();
          const chunkLen = Number.parseInt(sizeHex, 16);
          if (!Number.isFinite(chunkLen) || chunkLen === 0) break;
          const chunkStart = lineEnd + 2;
          parts.push(rawBody.subarray(chunkStart, chunkStart + chunkLen));
          cursor = chunkStart + chunkLen + 2;
        }
        decodedBody = Buffer.concat(parts);
      }

      let parsedJson: unknown = decodedBody;
      if (responseHeaders['content-type']?.includes('application/json') && decodedBody.length > 0) {
        try {
          parsedJson = JSON.parse(decodedBody.toString('utf8'));
        } catch {
          parsedJson = decodedBody;
        }
      }

      resolve({
        status: res.statusCode,
        headers: responseHeaders,
        rawBody: decodedBody,
        body: parsedJson as T,
      });
    });

    app(req, res);

    queueMicrotask(() => {
      if (serializedBody) {
        req.push(serializedBody);
      }
      req.push(null);
    });
  });
}
