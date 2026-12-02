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

In desktop browsers with the File System Access API, the iCloud Drive option
reads and updates the backup file you choose. Authenticator stores the browser's
file reference and a content fingerprint in local extension storage. Access to
the file is controlled by the browser. If the file is on iCloud Drive, your
operating system syncs it using your Apple Account. You can unlink the file at
any time. Local import and export are also available.

Disconnect Google Drive from the backup screen to stop future uploads. You
can also revoke the app's access in your Google Account and delete existing
backup files directly in Drive.
