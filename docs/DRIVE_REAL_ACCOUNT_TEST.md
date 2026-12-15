# Google Drive: real two-account test

This test runs a local copy of Chat-Dock on your PC with a throwaway database. Production and its data are never touched. You need about 30 minutes, two Google accounts (**A** = uploader, **B** = recipient) and one more Chat-Dock member who is not given access (**C**). Member C does not need Google.

## 1. Google Cloud (one time)

Do this in your Google Cloud project, the same one used for "Continue with Google".

1. **APIs & Services → Library → Google Drive API → Enable.**
2. **OAuth consent screen → Data access → Add scopes:** `openid`, `.../auth/userinfo.email` and `.../auth/drive.file`. Add nothing broader: `drive.file` only lets Chat-Dock see files it created.
3. **Audience:** while the app is in *Testing*, add Google accounts A and B as **test users**.
   - Testing mode allows at most 100 test users.
   - Each user's access expires 7 days after they consent.
4. **Credentials → your OAuth client (Web application) → Authorized redirect URIs.** Add:
   - `http://localhost:3000/auth/drive/callback` (local test)
   - `http://localhost:3000/auth/google/callback` (local test of Google sign-in, optional)
   - `https://chat-hub.opscloud.eu.cc/auth/drive/callback` (production, used later)
5. Copy the **Client ID** and **Client secret**. Keep them out of chat, Git and screenshots.

## 2. Start a local test copy (Windows PowerShell 5.1 or 7, in the project folder)

This needs Node.js 22.13 or newer from nodejs.org. Run `npm install` once in the project folder.

```powershell
$env:PORT = "3000"; $env:DATA_DIR = "$env:TEMP\chatdock-drive-test"; $env:SEED_DEMO = "0"
$env:PUBLIC_URL = "http://localhost:3000"
$env:GOOGLE_CLIENT_ID = Read-Host "Client ID"
$sec = Read-Host "Client secret" -AsSecureString
$env:GOOGLE_CLIENT_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$k = New-Object byte[] 48; (New-Object Security.Cryptography.RNGCryptoServiceProvider).GetBytes($k)
$env:TOKEN_ENC_KEY = [Convert]::ToBase64String($k)
node server/server.js
```

The variables last only for this PowerShell window. Nothing is written to disk except the test database in `%TEMP%`.

Open http://localhost:3000.
1. Create the first account. It becomes **owner**; call it `TestOwner`.
2. Create `TestA`, `TestB` and `TestC` in three **separate browser profiles**, or one normal window plus incognito windows.

## 3. Account A: uploader (signed in as TestA, using Google account A)

| # | Do | Expect |
|---|---|---|
| A1 | Notes → My Notes → Add private note, pick a PDF, Publish | A pop-up asks you to "Connect Google Drive". Google's screen lists only "see, edit, create and delete only the specific Google Drive files you use with this app". |
| A2 | Allow | The pop-up closes and the upload **continues by itself**. The note shows a "☁️ Drive" tag. |
| A3 | Open drive.google.com as account A | A folder `Chat-Dock` with `Personal Notes`, `Shared Files` and `Academic Materials`. The PDF is in `Personal Notes`, owned by A. |
| A4 | Upload a second note | No pop-up this time. |
| A5 | Settings → Google Drive storage | Shows "Connected · A's email", the file count and when it was last used. |
| A6 | As TestOwner: add subject `Java`, then Settings → Notes authorities → tick **add** for TestA. As TestA: Notes → Academic → Practical → Java → Add material | The file is in `Chat-Dock/Academic Materials/Java/Practicals` in A's Drive. |
| A7 | Upload the **same** note twice quickly (double-click Publish) | Only one file in Drive. |
| A8 | Upload a file near the limit (`MAX_UPLOAD_MB`, default 50 MB) | Progress shows, then "Saving to Google Drive…", then success. |
| A9 | As TestOwner: rename `Java` to `Java Programming`, then as TestA add another Java practical | The same Drive folder is now called `Java Programming`. There is no second folder. |
| A10 | Upload an empty (0-byte) file | "…is empty (0 bytes)". Nothing appears in Drive. |
| A11 | As TestC: Settings → Connect Google Drive, choosing **Google account A** | "That Google account is already connected to another Chat-Dock member." |

## 4. Account B: recipient (signed in as TestB; never connects Google)

| # | Do | Expect |
|---|---|---|
| B1 | Notes → My Notes | A's private note is **not** there. |
| B2 | As TestA: open the note's ⋮ menu → Share with members → `@TestB` | |
| B3 | As TestB: My Notes | The note appears with "👥 Shared with you by @TestA". Open and download it: it works **without connecting Google**. |
| B4 | Check B's Google Drive (account B) | Nothing new. The file was never shared through Google and is never public. |
| B5 | As TestC: try the file link copied from B | "File unavailable". |
| B6 | As TestA: Share → Remove TestB; then as TestB, reload the download link | "File unavailable" straight away. |
| B7 | As TestB: open any Academic material | Opens and downloads. No Edit or Delete options. |

## 5. Failure cases

| # | Do | Expect |
|---|---|---|
| F1 | As TestA: Settings → Disconnect Google Drive | Files stay in A's Drive. TestB opening a shared file gets "uploader's Google Drive is disconnected". |
| F2 | Reconnect with **the same** Google account | Everything opens again. The folders are reused, not duplicated. |
| F3 | At https://myaccount.google.com/permissions (account A), remove Chat-Dock's access, then open one of A's files in Chat-Dock: first as TestA (the owner), then as TestB (a file shared with B) | Every open, not only the first, shows the same wording. **TestA (owner):** "Chat-Dock's access to your Google Drive expired or was removed, so this file can't be opened. Reconnect Google Drive to restore access…" with a **Reconnect Google Drive** link. **TestB:** "The uploader's Google Drive access expired or was removed. They need to reconnect…", with no reconnect link. TestA's Settings shows "Access expired or was removed". Reconnecting with **the same** account fixes it, and the folders are reused. |
| F4 | Delete one uploaded file directly in A's Google Drive (and empty the Trash), then open it in Chat-Dock | "This file is no longer in its owner's Google Drive". The note itself stays. |
| F5 | Turn Wi-Fi off during an upload | A clear error. Publish again: one file in Drive, no duplicate. |
| F7 | In A's Drive, delete the `Personal Notes` folder (and empty the Trash), then upload a private note | It works. One new `Personal Notes` folder is created. |
| F8 | Any error | The message ends with `(ref XXXXXXXX)`. The same code is in the PowerShell window running the server. |
| F6 | Wait 7+ days (Testing mode only) | Access expires, so you are asked to reconnect. This doesn't happen after the app is published. |

## 6. What to send back

For each row: ✅ or ❌, plus the exact message shown for any ❌. As owner, also check **Settings → Google Drive health & security log**. Do **not** send tokens, the client secret or screenshots of the credentials page.

## 7. Afterwards

- Stop the local copy (Ctrl+C). Delete `%TEMP%\chatdock-drive-test` if you like: it holds only test data.
- To turn Drive on in production, follow DEPLOY.md section 3E. That needs the production redirect URI, the credentials and `TOKEN_ENC_KEY` in the server's compose file, and it is a separate, approved deployment.
