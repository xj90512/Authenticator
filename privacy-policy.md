# Authenticator privacy policy

Authenticator stores OTP accounts in browser extension storage. Browser sync
is optional. When a master password is set, the vault uses authenticated
encryption for newly written records. Search, domain matching, and QR decoding
run locally. The optional clock check contacts `www.google.com`.

Chrome and Edge can connect to Google Drive with the `drive.file` scope.
Authenticator uploads encrypted backup files to your Google Drive account.
Cloud backup requires an unlocked master password. OAuth access tokens are
held by the browser or in extension session storage. Google processes the
authorization and storage.

In desktop Chrome and Firefox, the iCloud Drive option opens a save dialog for
an encrypted backup. The extension uses the optional downloads permission to
open the dialog. If you choose an iCloud Drive folder, your operating system
syncs the file using your Apple Account. To restore, open a backup file manually
and enter its backup password. Local import and export are also available.

Disconnect Google Drive from the backup screen to stop future uploads. You
can also revoke the app's access in your Google Account and delete existing
backup files directly in Drive.
