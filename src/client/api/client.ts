import type {
  ApiEnvelope,
  AuthStatus,
  ChatSummary,
  ClipRequest,
  ClipResult,
  SendClipRequest,
  SendClipResult,
  VideoPage,
} from '../../shared/types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const payload = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok || !payload.success || payload.data === null) {
    throw new Error(payload.error || `Request failed (${response.status})`);
  }
  return payload.data;
}

export const apiClient = {
  getAuthStatus(): Promise<AuthStatus> {
    return requestJson<AuthStatus>('/api/auth/status');
  },

  sendCode(input: {
    readonly apiId?: number;
    readonly apiHash?: string;
    readonly phoneNumber: string;
  }): Promise<AuthStatus> {
    return requestJson<AuthStatus>('/api/auth/send-code', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  verifyCode(code: string): Promise<AuthStatus> {
    return requestJson<AuthStatus>('/api/auth/verify-code', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  verifyPassword(password: string): Promise<AuthStatus> {
    return requestJson<AuthStatus>('/api/auth/verify-password', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  logout(): Promise<AuthStatus> {
    return requestJson<AuthStatus>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  listChats(): Promise<readonly ChatSummary[]> {
    return requestJson<readonly ChatSummary[]>('/api/chats');
  },

  listVideos(
    chatId: string,
    options: { readonly offsetId?: number; readonly includeFiles?: boolean; readonly limit?: number } = {},
  ): Promise<VideoPage> {
    const params = new URLSearchParams();
    if (options.limit) params.set('limit', String(options.limit));
    if (options.offsetId) params.set('offsetId', String(options.offsetId));
    if (options.includeFiles) params.set('includeFiles', 'true');
    const qs = params.toString();
    return requestJson<VideoPage>(
      `/api/chats/${encodeURIComponent(chatId)}/videos${qs ? `?${qs}` : ''}`,
    );
  },

  createClip(input: ClipRequest): Promise<ClipResult> {
    return requestJson<ClipResult>('/api/clips', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  sendClip(clipId: string, input: SendClipRequest): Promise<SendClipResult> {
    return requestJson<SendClipResult>(`/api/clips/${encodeURIComponent(clipId)}/send`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
};
