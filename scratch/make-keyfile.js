/**
 * Create a Forta-compatible keyfile (keythereum JSON keystore) in ~/.forta.
 *
 * Forta's CLI reads the keystore via keythereum.recover(password, keyObject) and
 * lists files in ~/.forta that start with "UTC". This script produces exactly that
 * file, then ROUND-TRIP verifies it (recover -> derive address -> must match),
 * so a wrong password or malformed file is caught immediately.
 *
 * Usage:
 *   1) new random wallet:      node scratch/make-keyfile.js --new
 *   2) import existing key:    FORTA_PK=0x<64 hex> node scratch/make-keyfile.js --import
 *      (pass the key via env so it never lands in shell history/argv)
 *
 * The password is read interactively (hidden) if not provided via FORTA_KEYFILE_PASSWORD.
 * Nothing is printed except the derived address and the file path.
 *
 * SECURITY: never commit the keyfile or the password. The keyfile is written to
 * ~/.forta (outside the repo). The private key is never written to disk in plaintext.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const keythereum = require("keythereum");

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const onData = (char) => {
      // Mute echo of typed characters.
      if (["\n", "\r", "\u0004"].includes(char.toString())) return;
      process.stdout.clearLine?.(0);
      process.stdout.cursorTo?.(0);
      process.stdout.write(question);
    };
    process.stdin.on("data", onData);
    rl.question(question, (answer) => {
      process.stdin.removeListener("data", onData);
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function main() {
  const mode = process.argv.includes("--import") ? "import" : process.argv.includes("--new") ? "new" : null;
  if (!mode) {
    console.error("Usage: node scratch/make-keyfile.js --new | (FORTA_PK=0x... node scratch/make-keyfile.js --import)");
    process.exit(1);
  }

  let password = process.env.FORTA_KEYFILE_PASSWORD;
  if (!password) {
    password = await promptHidden("Enter password to encrypt the keyfile: ");
    const confirm = await promptHidden("Confirm password: ");
    if (password !== confirm) {
      console.error("passwords do not match");
      process.exit(1);
    }
  }
  if (!password) {
    console.error("empty password not allowed");
    process.exit(1);
  }

  const fortaKeystore = path.join(os.homedir(), ".forta");
  if (!fs.existsSync(fortaKeystore)) fs.mkdirSync(fortaKeystore, { recursive: true });

  let privateKey;
  if (mode === "new") {
    privateKey = keythereum.create().privateKey; // Buffer
  } else {
    const pk = (process.env.FORTA_PK || "").trim();
    if (!/^(0x)?[0-9a-fA-F]{64}$/.test(pk)) {
      console.error("FORTA_PK must be a 32-byte hex private key (0x + 64 hex chars)");
      process.exit(1);
    }
    privateKey = Buffer.from(pk.replace(/^0x/, ""), "hex");
  }

  const created = keythereum.create(); // for salt+iv
  const keyObject = keythereum.dump(password, privateKey, created.salt, created.iv);
  keythereum.exportToFile(keyObject, fortaKeystore);
  const address = "0x" + keyObject.address;

  // ROUND-TRIP: recover from the written file and confirm the address matches.
  const written = fs
    .readdirSync(fortaKeystore)
    .filter((f) => f.startsWith("UTC"))
    .map((f) => path.join(fortaKeystore, f))
    .sort()
    .pop();
  const reloaded = JSON.parse(fs.readFileSync(written, "utf8"));
  const recovered = keythereum.recover(password, reloaded);
  const recoveredAddr = "0x" + keythereum.privateKeyToAddress(recovered).slice(2);
  if (recoveredAddr.toLowerCase() !== address.toLowerCase()) {
    console.error(`ROUND-TRIP FAILED: wrote ${address} but recovered ${recoveredAddr}`);
    process.exit(1);
  }

  console.log("keyfile created and verified");
  console.log("  path:    " + written);
  console.log("  address: " + address);
  console.log("");
  console.log("Next: fund this address with FORT + MATIC on Polygon, then set");
  console.log('  "keyfile": "' + written + '",');
  console.log('  "keyfilePassword": "<your password>"');
  console.log("in a gitignored forta.config.local.json and publish with --config.");
}

main().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
