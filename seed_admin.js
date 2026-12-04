// Run this once from your terminal after importing database.sql:
//   npm run seed-admin

const bcrypt = require("bcryptjs");
const db = require("./api/db");

async function seedAdmin() {
  const username = "admin";
  const email = "admin@example.com";
  const password = "Admin@12345";

  const [existing] = await db.query("SELECT user_id FROM users WHERE username = ?", [username]);
  if (existing.length > 0) {
    console.log(`Admin account already exists. Username: ${username}`);
    process.exit(0);
  }

  const hash = await bcrypt.hash(password, 10);
  await db.query(
    "INSERT INTO users (username, email, password_hash, role, status) VALUES (?, ?, ?, 'admin', 'active')",
    [username, email, hash]
  );

  console.log("Admin account created.");
  console.log(`Username: ${username}`);
  console.log(`Password: ${password}`);
  console.log("(Change this password after first login.)");
  process.exit(0);
}

seedAdmin().catch((err) => {
  console.error("Failed to seed admin:", err.message);
  process.exit(1);
});
