# Authenticator privacy policy

Authenticator stores OTP accounts in browser extension storage. Browser sync
is optional. When a master password is set, the vault uses authenticated
encryption for newly written records. Search, domain matching, and QR decoding
run locally. The optional clock check contacts `www.google.com`.

If you connect Google Drive, the browser authorizes the `drive.file` scope.
Authenticator uploads encrypted backup files to your Google Drive account.
Cloud backup requires an unlocked master password. OAuth access tokens are
held by the browser or in extension session storage. Google processes the
authorization and storage. Account data is available for local export and
import without enabling cloud backup.

Disconnect Google Drive from the backup screen to stop future uploads. You
can also revoke the app's access in your Google Account and delete existing
backup files directly in Drive.
