const db = require("./db");
const { sendJson, requireAdmin } = require("./helpers");

async function listUsers(req, res) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const [rows] = await db.query(
    "SELECT user_id, username, email, role, status, created_at FROM users WHERE role != 'admin' ORDER BY user_id"
  );
  sendJson(res, 200, rows);
}

async function getUser(req, res, id) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const [rows] = await db.query(
    "SELECT user_id, username, email, role, status, created_at FROM users WHERE user_id = ? AND role != 'admin'",
    [id]
  );
  if (!rows[0]) {
    return sendJson(res, 404, { error: "User not found" });
  }
  sendJson(res, 200, rows[0]);
}

// Not in the original endpoint plan, but business rule 6 ("a suspended customer must
// not be allowed to perform authenticated customer operations") has no way to ever
// take effect without these — see the README for this note in full.
async function suspendUser(req, res, id) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  // The admin account is deliberately out of reach here: it can't be suspended, so the
  // only admin can never be locked out. A missing or admin id simply matches no row.
  const [result] = await db.query("UPDATE users SET status = 'suspended' WHERE user_id = ? AND role != 'admin'", [id]);
  if (result.affectedRows === 0) {
    return sendJson(res, 404, { error: "User not found" });
  }
  sendJson(res, 200, { message: "Customer suspended" });
}

async function activateUser(req, res, id) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  // The admin account is deliberately out of reach here: it can't be suspended, so the
  // only admin can never be locked out. A missing or admin id simply matches no row.
  const [result] = await db.query("UPDATE users SET status = 'active' WHERE user_id = ? AND role != 'admin'", [id]);
  if (result.affectedRows === 0) {
    return sendJson(res, 404, { error: "User not found" });
  }
  sendJson(res, 200, { message: "Customer activated" });
}

// ---- Dispatcher ----
async function handleUsers(req, res, query) {
  const method = req.method;
  const id = query.id;
  const action = query.action;

  if (method === "GET" && !id) {
    await listUsers(req, res);
  } else if (method === "GET" && id) {
    await getUser(req, res, id);
  } else if (method === "PUT" && id && action === "suspend") {
    await suspendUser(req, res, id);
  } else if (method === "PUT" && id && action === "activate") {
    await activateUser(req, res, id);
  } else {
    sendJson(res, 400, { error: "Invalid request. Use ?id= with GET, or ?id=&action=suspend|activate with PUT" });
  }
}

module.exports = { handleUsers };
