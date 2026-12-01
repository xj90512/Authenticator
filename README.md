# Authenticator

Authenticator generates two-factor authentication codes in your browser. This
version builds on [Hank076/Authenticator](https://github.com/Hank076/Authenticator)
and retains its search, redesigned import, background QR
decoding, and AES-GCM storage with legacy backup support.

With autofill enabled, clicking an entry fills its code on the current page,
even if the entry has no website set or is bound to a different website.
The autofill keyboard shortcut requires exactly one entry matching the site's domain.

Desktop Chrome and Firefox can save an encrypted backup to iCloud Drive using
the browser's file picker. Chrome and Edge also support Google Drive. A master
password is required for both backup methods. Local import and export are
available without a cloud account.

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

On a computer with iCloud Drive set up, unlock the vault and open **Backup →
iCloud Drive → Download encrypted backup**. Grant the browser's downloads
permission when prompted, then choose the iCloud Drive folder in the Save dialog.
On another device, open **Import backup**, select the synced file and enter the
backup password. Save a new backup after you change your accounts.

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
