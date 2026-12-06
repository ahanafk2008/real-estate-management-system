# Google OAuth on localhost (RMES)

## Symptom

Clicking **Continue with Google** ends on Google's error page:

```
Error 400: redirect_uri_mismatch
```

The browser URL contains a `redirect_uri` such as:

```
http://localhost:25421/auth/v1/callback
```

## Root cause

This is a Google OAuth client configuration mismatch, not an application bug.

- Supabase GoTrue (the local auth server) sends Google the callback URL
  configured for the Google provider.
- The Google OAuth **Web application** client only accepts redirect URIs that
  are registered exactly in **Authorized redirect URIs**.
- The local Supabase API gateway runs on port `25421` (see
  `supabase/config.toml`), so GoTrue sends
  `http://localhost:25421/auth/v1/callback`.
- The Google client currently has `http://localhost:54321/auth/v1/callback`
  registered, which is the Supabase CLI default port and does not match.

Unlike a **Desktop app** OAuth client, a **Web application** client does not
accept arbitrary loopback ports. The URI must match exactly.

## Fix (one-time, in Google Cloud Console)

1. Open <https://console.cloud.google.com/apis/credentials>.
2. Select the Google Cloud project that owns the OAuth client ID
   `326980527483-nudpo2qhearagau24tg8ar6f0r214nms.apps.googleusercontent.com`.
3. Under **OAuth 2.0 Client IDs**, open the **Web application** client.
4. Under **Authorized redirect URIs**, add exactly:

   ```
   http://localhost:25421/auth/v1/callback
   ```

5. Keep the existing `http://localhost:54321/auth/v1/callback` entry if other
   tooling still uses it.
6. Save. Google usually applies changes within a few minutes.

No application restart is required, and no new OAuth credentials are needed.

> Do **not** move the Supabase API to `54321` just to satisfy the old entry.
> `54321` sits inside Windows' dynamic TCP port range (49152-65535), where
> WinNAT can reserve it across reboots. The project uses `25421` precisely to
> stay outside that range.

## Local configuration that must stay aligned

| Setting | Value |
| --- | --- |
| `supabase/config.toml` `[api].port` | `25421` |
| `supabase/config.toml` `[auth].site_url` | `http://localhost:3001` |
| `supabase/config.toml` `[auth.external.google].redirect_uri` | `http://localhost:25421/auth/v1/callback` |
| Google Console **Authorized redirect URI** | `http://localhost:25421/auth/v1/callback` |
| `.env.local` `NEXT_PUBLIC_APP_URL` | `http://localhost:3001` |
| `.env.local` `NEXT_PUBLIC_SUPABASE_URL` | `http://127.0.0.1:25421` |
| Email/OAuth redirect allowlist | `http://localhost:3001/**` (plus the exact routes) |

`NEXT_PUBLIC_APP_URL` must be the Next.js origin, never the Supabase API
origin. Supabase redirects the browser to that origin after the OAuth callback;
pointing it at Kong produces `no Route matched with those values`.

## Verification

Start the stack through the wrapper (it injects the Google client secret from
the git-ignored `supabase/.env`):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\supabase-dev.ps1 start
npm run dev
```

Then:

1. Open <http://localhost:3001/login>.
2. Click **Continue with Google**.
3. The browser should reach Google's account chooser / consent screen instead
   of `redirect_uri_mismatch`.
4. After choosing an account, Google returns to
   `http://localhost:25421/auth/v1/callback`, Supabase redirects to
   `http://localhost:3001/auth/callback?code=...`, and RMES signs the user in.

You can also inspect the URL Supabase sends without completing consent:

```powershell
$authorize = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:25421/auth/v1/authorize?provider=google&redirect_to=http%3A%2F%2Flocalhost%3A3001%2Fauth%2Fcallback"
$authorize.BaseResponse.RequestMessage.RequestUri
```

The `redirect_uri` query parameter on the resulting Google URL must be
`http://localhost:25421/auth/v1/callback`.

## If Google still reports a mismatch

- Confirm the entry was saved on the **same** client ID (the console project can
  contain several OAuth clients).
- Confirm the scheme/host/port are exactly `http://localhost:25421` — no
  trailing slash, no `127.0.0.1` unless that exact URI was registered.
- Check that the running Supabase stack uses the expected config:

  ```powershell
  docker inspect supabase_auth_real-estate-management-system --format "{{json .Config.Env}}" |
    Select-String "GOTRUE_EXTERNAL_GOOGLE_REDIRECT_URI|GOTRUE_API_EXTERNAL_URL"
  ```

- If the stack was started without the wrapper, the Google secret may be
  missing; restart it with `scripts\supabase-dev.ps1 start`.
