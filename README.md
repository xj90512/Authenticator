# Authenticator

Authenticator generates two-factor authentication codes in your browser. This
version builds on [Hank076/Authenticator](https://github.com/Hank076/Authenticator)
and retains its search, redesigned import, background QR
decoding, and AES-GCM storage with legacy backup support.

With autofill enabled, clicking an entry fills its code on the current page,
even if the entry has no website set or is bound to a different website.
The autofill keyboard shortcut requires exactly one entry matching the site's domain.

Desktop browsers with the File System Access API, including Chrome and Edge,
can link an encrypted backup file on iCloud Drive. Chrome and Edge also support
Google Drive. Writing a cloud backup requires an unlocked master password.
Local import and export are available without a cloud account.

## Build Setup

```bash
# install dependencies (requires pnpm; version pinned in package.json "packageManager")
pnpm install

# build for a target
pnpm run chrome
pnpm run firefox
# Other targets: edge, prod
```

Notes:

- Build output goes to `chrome/` / `firefox/` / `edge/` (bundles under `<target>/js/`); these directories are gitignored. Build targets can be loaded side by side from their own folders.
- `pnpm install` downloads Chrome for Testing for the test suite: `pnpm-workspace.yaml` allows puppeteer's install script via `allowBuilds`. Set `PUPPETEER_SKIP_DOWNLOAD=true` to skip the download when you only build.
- **Windows**: builds run through `bash scripts/build.sh`, so use a full [Git Bash](https://git-scm.com/download/win) (with complete coreutils). Running `pnpm run test` from plain PowerShell fails with `'bash' is not recognized`.

Run `bash scripts/build.sh firefox-release` to build only the Firefox
distribution package in `firefox/`, without development tools or source maps.

## Local installation and Google Drive setup

- Chrome: use **Load unpacked** at `chrome://extensions` and select `chrome/`.
- Firefox: use **Load Temporary Add-on** at
  `about:debugging#/runtime/this-firefox` and select `firefox/manifest.json`.
  Firefox removes temporary add-ons on restart.

Enable the Google Drive API and configure an OAuth consent screen in your
Google Cloud project. This build uses the limited `drive.file` scope.

- **Chrome:** load the unpacked build once to obtain its extension ID. Create a
  [Chrome Extension OAuth client](https://developer.chrome.com/docs/extensions/how-to/integrate/oauth)
  for that ID, then rebuild with `GOOGLE_DRIVE_CHROME_CLIENT_ID` set to the
  public client ID. Keep the folder path stable, or set
  `AUTHENTICATOR_CHROME_PUBLIC_KEY` to a stable base64 SPKI public key when
  building, and register the resulting ID.
  Local Chrome builds can also read an ignored `chrome-oauth.local.json`
  containing `clientId` and `publicKey`. Production and test builds skip
  that file.
- **Edge:** set `GOOGLE_DRIVE_EDGE_CLIENT_ID` to a Web application client
  configured for the exact URL returned by `chrome.identity.getRedirectURL()`.

A normal build without configuration still supports OTP, local import and export.

## Back up with iCloud Drive

With iCloud Drive available locally, open **Backup → iCloud Drive → Manage
backup file**. Choose an existing encrypted Authenticator JSON backup, or an
empty JSON file you created in iCloud Drive. Restore an existing backup with its
backup password, then allow read and write access to that file.

**Update backup** writes encrypted data to the linked file, and **Restore from
file** reads that file. The link survives browser restarts. If the browser asks
for access again, authorize the linked file from this screen. If another device
changed the file, restore the latest backup before writing to it. Link the same
synced file once in each browser profile you use.

If an account cannot be decrypted with the current master password, the
existing backup stays untouched. When restoring a matching HOTP account, the
higher counter is kept so an already used code is not generated again.

Scheduled backups also use the linked file when the vault is unlocked and the
browser already allows writes. Firefox can still import and export backups
manually.

## Development (Chrome)

```bash
# watch build
pnpm run dev:chrome
# then load the unpacked extension from the `chrome/` directory
```

There is no auto-reload: reload the extension manually after each rebuild. The test suite runs automatically after every rebuild.

## Testing

```bash
pnpm run test
```

Runs the extension in a real browser via puppeteer with in-browser mocha (`headless: false`, so a GUI is required).

To run the same suite in Firefox, install puppeteer's Firefox once, then run the Firefox runner:

```bash
pnpm exec puppeteer browsers install firefox
```

```bash
pnpm run test:firefox
```

Set `FIREFOX_BIN` to use another Firefox binary.

## i18n

`_locales/en/messages.json` is the source of truth for keys. Crowdin is no longer used; other locales are maintained by hand. All locales must have the exact same key set as `en`, enforced by:

```bash
node scripts/check-i18n.js
```

## Acknowledgment

We would like to extend our heartfelt thanks to Laurent, the Chief Information Security Officer (CISO) of the University of Luxembourg, and the university's information security team for their invaluable security recommendations to the upstream project.
