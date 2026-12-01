const fs = require("node:fs");
const path = require("node:path");

const [target, build] = process.argv.slice(2);
const manifestPath = path.join(target, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const localChromeConfigPath = "chrome-oauth.local.json";
const useLocalChromeConfig =
  target === "chrome" &&
  build === "chrome" &&
  !process.env.GOOGLE_DRIVE_CHROME_CLIENT_ID &&
  !process.env.AUTHENTICATOR_CHROME_PUBLIC_KEY &&
  fs.existsSync(localChromeConfigPath);
const localChromeConfig = useLocalChromeConfig
  ? JSON.parse(fs.readFileSync(localChromeConfigPath, "utf8"))
  : {};
const nativeClient =
  target === "chrome"
    ? process.env.GOOGLE_DRIVE_CHROME_CLIENT_ID || localChromeConfig.clientId
    : "";
const publicKey =
  process.env.AUTHENTICATOR_CHROME_PUBLIC_KEY || localChromeConfig.publicKey;
if (
  useLocalChromeConfig &&
  (typeof nativeClient !== "string" ||
    !nativeClient ||
    typeof publicKey !== "string" ||
    !publicKey)
) {
  throw new Error(
    "Local Chrome OAuth configuration needs a client ID and public key",
  );
}
const webClient =
  target === "edge" ? process.env.GOOGLE_DRIVE_EDGE_CLIENT_ID : "";
for (const clientId of [nativeClient, webClient]) {
  if (
    clientId &&
    !/^[a-z\d-]+\.apps\.googleusercontent\.com$/i.test(clientId)
  ) {
    throw new Error("Invalid Google OAuth client ID");
  }
}
if (target === "chrome" && build !== "test" && publicKey) {
  const der = Buffer.from(publicKey, "base64");
  require("node:crypto").createPublicKey({
    key: der,
    type: "spki",
    format: "der",
  });
  manifest.key = der.toString("base64");
}
if (nativeClient) {
  manifest.oauth2 = {
    client_id: nativeClient,
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  };
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
if (webClient) {
  fs.writeFileSync(
    path.join(target, "drive-oauth.json"),
    JSON.stringify({ clientId: webClient }) + "\n",
  );
}
