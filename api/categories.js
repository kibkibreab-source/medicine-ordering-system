const db = require("./db");
const { sendJson, getBody, requireAdmin } = require("./helpers");

async function listCategories(req, res) {
  const [rows] = await db.query("SELECT category_id, category_name FROM categories ORDER BY category_name ASC");
  sendJson(res, 200, rows);
}

async function createCategory(req, res) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const data = await getBody(req);
  if (!data || !data.category_name) {
    return sendJson(res, 400, { error: "category_name is required" });
  }

  const [existing] = await db.query("SELECT category_id FROM categories WHERE category_name = ?", [data.category_name]);
  if (existing.length > 0) {
    return sendJson(res, 409, { error: "That category already exists" });
  }

  const [result] = await db.query("INSERT INTO categories (category_name) VALUES (?)", [data.category_name]);
  sendJson(res, 201, { id: result.insertId, message: "Category created" });
}

// ---- Dispatcher ----
async function handleCategories(req, res) {
  if (req.method === "GET") {
    await listCategories(req, res);
  } else if (req.method === "POST") {
    await createCategory(req, res);
  } else {
    sendJson(res, 405, { error: "Method not allowed" });
  }
}

module.exports = { handleCategories };
