const db = require("./db");
const { sendJson, requireAdmin } = require("./helpers");

async function getStatistics(req, res) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const [[{ total: totalCustomers }]] = await db.query("SELECT COUNT(*) AS total FROM users WHERE role = 'customer'");
  const [[{ total: totalMedicines }]] = await db.query("SELECT COUNT(*) AS total FROM medicines");
  const [[{ total: totalOrders }]] = await db.query("SELECT COUNT(*) AS total FROM orders");

  sendJson(res, 200, {
    total_customers: totalCustomers,
    total_medicines: totalMedicines,
    total_orders: totalOrders,
  });
}

// ---- Dispatcher ----
async function handleStatistics(req, res) {
  if (req.method === "GET") {
    await getStatistics(req, res);
  } else {
    sendJson(res, 405, { error: "Method not allowed" });
  }
}

module.exports = { handleStatistics };
