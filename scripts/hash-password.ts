import bcrypt from "bcryptjs";
import { createInterface } from "node:readline";

async function main() {
  const argPassword = process.argv[2];
  let password = argPassword;
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = await new Promise<string>((resolve) => rl.question("Password to hash: ", resolve));
    rl.close();
  }
  if (!password) {
    console.error("No password supplied.");
    process.exit(1);
  }
  const hash = await bcrypt.hash(password, 12);
  console.log("\nADMIN_PASSWORD_HASH=" + hash);
  console.log("Add this line to .env.local (local) or your Vercel environment variables. Do not commit it.");
}

main();
