const db = require("./db");

// Small wrapper so every response is consistent JSON.
function sendJson(res, statusCode, data) {
  res.writeHead(statusCode);
  res.end(JSON.stringify(data));
}

// Express gives you req.body automatically. Without Express, the request body
// arrives as a stream of chunks, so we collect it ourselves and parse it as JSON.
function getBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      if (!raw) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(null);
      }
    });
  });
}

// Reads the token from "Authorization: Bearer <token>"
function getBearerToken(req) {
  const auth = req.headers["authorization"] || "";
  if (auth.startsWith("Bearer ")) {
    return auth.slice("Bearer ".length).trim();
  }
  return null;
}

// Returns the logged-in user's row (joined via the sessions table), or null if not authenticated.
async function currentUser(req) {
  const token = getBearerToken(req);
  if (!token) {
    return null;
  }

  const [rows] = await db.query(
    `SELECT users.* FROM sessions
     JOIN users ON sessions.user_id = users.user_id
     WHERE sessions.token = ? AND sessions.expires_at > NOW()`,
    [token]
  );
  return rows[0] || null;
}

// Call at the top of any endpoint that requires a logged-in user.
// Writes a 401/403 response itself and returns null if the request should stop there —
// the caller must check the return value and `return` immediately if it's null.
async function requireAuth(req, res) {
  const user = await currentUser(req);
  if (!user) {
    sendJson(res, 401, { error: "Authentication required" });
    return null;
  }
  if (user.status === "suspended") {
    sendJson(res, 403, { error: "Account is suspended" });
    return null;
  }
  return user;
}

// Call at the top of any admin-only endpoint. Same null-means-stop pattern as requireAuth.
async function requireAdmin(req, res) {
  const user = await requireAuth(req, res);
  if (!user) {
    return null; // requireAuth already sent the response
  }
  if (user.role !== "admin") {
    sendJson(res, 403, { error: "Admin access required" });
    return null;
  }
  return user;
}

module.exports = { sendJson, getBody, getBearerToken, currentUser, requireAuth, requireAdmin };
