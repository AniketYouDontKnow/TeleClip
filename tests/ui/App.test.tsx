import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { App } from '../../src/client/App';

describe('App UI workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Stub HTMLMediaElement play/pause in jsdom
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(async () => {});
    vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  });

  it('walks through Telegram login, loads chats and videos, clips a segment, and sends it to Saved Messages', async () => {
    let authenticated = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/status') {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              stage: authenticated ? 'authenticated' : 'unauthenticated',
              hasConfiguredApiCredentials: false,
              defaultApiId: null,
              maskedPhone: authenticated ? '+1******2671' : null,
              user: authenticated
                ? { id: '777', firstName: 'Sam', lastName: 'Lee', username: 'samlee', phone: '+14155552671' }
                : null,
            },
            error: null,
          }),
        );
      }

      if (url === '/api/auth/send-code' && method === 'POST') {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              stage: 'awaiting_code',
              hasConfiguredApiCredentials: true,
              defaultApiId: 123456,
              maskedPhone: '+1******2671',
              user: null,
            },
            error: null,
          }),
        );
      }

      if (url === '/api/auth/verify-code' && method === 'POST') {
        authenticated = true;
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              stage: 'authenticated',
              hasConfiguredApiCredentials: true,
              defaultApiId: 123456,
              maskedPhone: '+1******2671',
              user: { id: '777', firstName: 'Sam', lastName: 'Lee', username: 'samlee', phone: '+14155552671' },
            },
            error: null,
          }),
        );
      }

      if (url === '/api/chats') {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                id: 'me',
                title: 'Saved Messages',
                kind: 'saved',
                unreadCount: 0,
                lastMessageDate: '2026-12-04T00:00:00.000Z',
                username: 'samlee',
              },
              {
                id: '-100888',
                title: 'Cinema Clips HD',
                kind: 'channel',
                unreadCount: 3,
                lastMessageDate: '2026-12-04T02:00:00.000Z',
                username: 'cinemaclips',
              },
            ],
            error: null,
          }),
        );
      }

      if (url.startsWith('/api/chats/-100888/videos')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              items: [
                {
                  id: 303,
                  chatId: '-100888',
                  title: 'Final Chase Scene',
                  caption: 'Final Chase Scene 4K',
                  fileName: 'chase.mp4',
                  mimeType: 'video/mp4',
                  size: 52428800,
                  duration: 120,
                  width: 1920,
                  height: 1080,
                  date: '2026-12-04T02:00:00.000Z',
                  hasThumb: false,
                },
              ],
              hasMore: false,
              nextOffsetId: null,
            },
            error: null,
          }),
        );
      }

      if (url.startsWith('/api/chats/me/videos')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: { items: [], hasMore: false, nextOffsetId: null },
            error: null,
          }),
        );
      }

      if (url === '/api/clips' && method === 'POST') {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              clipId: 'aaaa1111-bbbb-2222-cccc-333344445555',
              fileName: 'Final_Chase_Scene_00m05s-00m20s.mp4',
              duration: 15,
              size: 4194304,
              downloadUrl: '/api/clips/aaaa1111-bbbb-2222-cccc-333344445555/download',
              createdAt: '2026-12-04T02:05:00.000Z',
            },
            error: null,
          }),
          { status: 201 },
        );
      }

      if (url === '/api/clips/aaaa1111-bbbb-2222-cccc-333344445555/send' && method === 'POST') {
        return new Response(
          JSON.stringify({
            success: true,
            data: { sentMessageId: '9009', targetChatId: 'me' },
            error: null,
          }),
        );
      }

      return new Response(JSON.stringify({ success: false, data: null, error: 'Unhandled mock URL' }), {
        status: 404,
      });
    });

    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    // 1. Login screen appears
    await waitFor(() => {
      expect(screen.getByLabelText(/API ID/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/API ID/i), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText(/API Hash/i), {
      target: { value: '0123456789abcdef0123456789abcdef' },
    });
    fireEvent.change(screen.getByLabelText(/Phone Number/i), { target: { value: '+14155552671' } });
    fireEvent.click(screen.getByRole('button', { name: /Send Login Code/i }));

    // 2. OTP verification step
    await waitFor(() => {
      expect(screen.getByLabelText(/Verification Code/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/Verification Code/i), { target: { value: '54321' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify Code/i }));

    // 3. Studio loads chats
    await waitFor(() => {
      expect(screen.getByText('Cinema Clips HD')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Cinema Clips HD'));

    // 4. Video item appears and opens in clipper
    await waitFor(() => {
      expect(screen.getByText('Final Chase Scene')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('Final Chase Scene'));

    // 5. Trim and create clip
    const startInput = await screen.findByLabelText(/Start Time/i);
    const endInput = await screen.findByLabelText(/End Time/i);
    fireEvent.change(startInput, { target: { value: '00:05' } });
    fireEvent.blur(startInput);
    fireEvent.change(endInput, { target: { value: '00:20' } });
    fireEvent.blur(endInput);

    fireEvent.click(screen.getByRole('button', { name: /Create Clip/i }));

    // 6. Download link + Send to Telegram appear
    await waitFor(() => {
      expect(screen.getByRole('link', { name: /Download MP4/i })).toHaveAttribute(
        'href',
        '/api/clips/aaaa1111-bbbb-2222-cccc-333344445555/download',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Send to Telegram/i }));

    await waitFor(() => {
      expect(screen.getByText(/Sent to Telegram/i)).toBeInTheDocument();
    });
  });

  it('supports 2FA password login, chat filtering, file-scan pagination, trimmer sliders/nudges, and sign out', async () => {
    let stage: 'unauthenticated' | 'awaiting_password' | 'authenticated' = 'awaiting_password';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/status') {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              stage,
              hasConfiguredApiCredentials: true,
              defaultApiId: 999888,
              maskedPhone: '+1******2671',
              user:
                stage === 'authenticated'
                  ? { id: '777', firstName: 'Sam', lastName: '', username: null, phone: '+14155552671' }
                  : null,
            },
            error: null,
          }),
        );
      }

      if (url === '/api/auth/verify-password' && method === 'POST') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { password?: string };
        if (parsed.password === 'wrong') {
          return new Response(
            JSON.stringify({ success: false, data: null, error: 'Incorrect 2FA cloud password' }),
            { status: 400 },
          );
        }
        stage = 'authenticated';
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              stage: 'authenticated',
              hasConfiguredApiCredentials: true,
              defaultApiId: 999888,
              maskedPhone: '+1******2671',
              user: { id: '777', firstName: 'Sam', lastName: '', username: null, phone: '+14155552671' },
            },
            error: null,
          }),
        );
      }

      if (url === '/api/auth/logout' && method === 'POST') {
        stage = 'unauthenticated';
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              stage: 'unauthenticated',
              hasConfiguredApiCredentials: true,
              defaultApiId: 999888,
              maskedPhone: null,
              user: null,
            },
            error: null,
          }),
        );
      }

      if (url === '/api/chats') {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              { id: 'me', title: 'Saved Messages', kind: 'saved', unreadCount: 0, lastMessageDate: null, username: null },
              { id: '-500', title: 'Editors Group', kind: 'group', unreadCount: 5, lastMessageDate: null, username: 'editors' },
              { id: '404', title: 'Alice Direct', kind: 'user', unreadCount: 0, lastMessageDate: null, username: 'alice' },
            ],
            error: null,
          }),
        );
      }

      if (url.startsWith('/api/chats/')) {
        const isLoadMore = url.includes('offsetId=50');
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              items: [
                {
                  id: isLoadMore ? 49 : 50,
                  chatId: 'me',
                  title: isLoadMore ? 'Older Clip' : 'Saved Clip With Thumb',
                  caption: 'Saved Clip',
                  fileName: 'saved.mp4',
                  mimeType: 'video/mp4',
                  size: 1048576,
                  duration: 60,
                  width: 1280,
                  height: 720,
                  date: '2026-12-04T03:00:00.000Z',
                  hasThumb: true,
                },
              ],
              hasMore: !isLoadMore,
              nextOffsetId: isLoadMore ? null : 50,
            },
            error: null,
          }),
        );
      }

      return new Response(JSON.stringify({ success: false, data: null, error: 'Clip failed' }), {
        status: 500,
      });
    });

    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    // 1. 2FA screen: test wrong password alert then valid password
    const pwInput = await screen.findByLabelText(/2FA Cloud Password/i);
    fireEvent.change(pwInput, { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: /Unlock Account/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Incorrect 2FA/i);
    });

    fireEvent.change(pwInput, { target: { value: 'correct-pw' } });
    fireEvent.click(screen.getByRole('button', { name: /Unlock Account/i }));

    // 2. Chat sidebar tabs + search
    await waitFor(() => {
      expect(screen.getByText('Editors Group')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Groups' }));
    expect(screen.getByText('Editors Group')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));

    fireEvent.change(screen.getByLabelText(/Search chats/i), { target: { value: 'Saved' } });
    expect(screen.queryByText('Editors Group')).not.toBeInTheDocument();
    expect(screen.getAllByText('Saved Messages').length).toBeGreaterThanOrEqual(1);

    // 3. VideoGrid: toggle includeFiles, Load Older Videos, open video
    await waitFor(() => {
      expect(screen.getByText('Saved Clip With Thumb')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Load Older Videos/i }));
    await waitFor(() => {
      expect(screen.getByText('Older Clip')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText(/Also scan uncompressed video files/i));
    await waitFor(() => {
      expect(screen.getByText('Saved Clip With Thumb')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('Saved Clip With Thumb'));

    // 4. VideoClipper controls: sliders, Set Start/End, Preview, Loop, Accurate mode, nudges
    fireEvent.change(screen.getByLabelText('Start Slider'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('End Slider'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: /\[ Set Start Here/i }));
    fireEvent.click(screen.getByRole('button', { name: /Set End Here \]/i }));
    fireEvent.click(screen.getByRole('button', { name: /Preview Clip/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Loop$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Accurate/i }));
    fireEvent.click(screen.getAllByRole('button', { name: '+1s' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: '-1s' })[1]);

    // Trigger clip error alert cleanly
    fireEvent.click(screen.getByRole('button', { name: /Create Clip/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Clip failed/i);
    });

    // 5. Sign Out returns to login screen with saved API credentials banner
    fireEvent.click(screen.getByLabelText('Sign out'));
    await waitFor(() => {
      expect(screen.getByText(/Saved Telegram API credentials ready/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByLabelText(/API ID/i)).toBeInTheDocument();
  });
});
