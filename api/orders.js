const pool = require("./db");
const { sendJson, getBody, requireAuth, requireAdmin } = require("./helpers");

const ADMIN_SETTABLE_STATUSES = ["processing", "shipped", "delivered", "cancelled"];
const CUSTOMER_CANCELLABLE_STATUSES = ["pending", "pending_verification"];

// GET orders — a customer sees only their own; an admin sees every order.
async function listOrders(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  let sql = `SELECT orders.*, users.username AS customer_username FROM orders
             JOIN users ON orders.user_id = users.user_id`;
  const params = [];

  if (user.role !== "admin") {
    sql += " WHERE orders.user_id = ?";
    params.push(user.user_id);
  }
  sql += " ORDER BY orders.order_date DESC";

  const [rows] = await pool.query(sql, params);
  sendJson(res, 200, rows);
}

// GET orders?id=1 — a customer may only view their own; an admin may view any.
async function getOrder(req, res, id) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const [orderRows] = await pool.query(
    `SELECT orders.*, users.username AS customer_username FROM orders
     JOIN users ON orders.user_id = users.user_id
     WHERE orders.order_id = ?`,
    [id]
  );
  const order = orderRows[0];
  if (!order) {
    return sendJson(res, 404, { error: "Order not found" });
  }
  if (user.role !== "admin" && order.user_id !== user.user_id) {
    return sendJson(res, 403, { error: "You can only view your own orders" });
  }

  const [items] = await pool.query(
    `SELECT order_items.medicine_id, medicines.medicine_name, order_items.quantity, order_items.unit_price
     FROM order_items
     JOIN medicines ON order_items.medicine_id = medicines.medicine_id
     WHERE order_items.order_id = ?`,
    [id]
  );
  order.items = items;

  sendJson(res, 200, order);
}

// POST orders — body: { items: [{ medicine_id, quantity }, ...] }
//
// Same transactional shape as the E-Commerce and Restaurant projects: every
// medicine's stock is checked and locked before anything is written, so a
// multi-item order either succeeds completely or fails completely. The one
// thing genuinely new here is business rule 11 — if any medicine in the order
// requires a prescription, the order starts as "pending_verification" instead
// of "pending".
async function createOrder(req, res) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const data = await getBody(req);
  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    return sendJson(res, 400, { error: "items is required and must be a non-empty array of { medicine_id, quantity }" });
  }
  for (const item of data.items) {
    if (!item.medicine_id || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1) {
      return sendJson(res, 400, { error: "Each item needs a medicine_id and a whole-number quantity of at least 1" });
    }
  }

  // Merge a product listed more than once into a single line, so stock is checked
  // against the COMBINED quantity (otherwise two lines of 1 against stock 1 would both
  // pass and stock would go negative). Lines are also sorted by id so every order locks
  // rows in the same order — two orders that listed the same medicines in opposite orders
  // could otherwise each hold one row and wait on the other (a deadlock).
  const merged = new Map();
  for (const item of data.items) {
    const id = Number(item.medicine_id);
    merged.set(id, (merged.get(id) || 0) + Number(item.quantity));
  }
  const lines = [...merged.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([medicine_id, quantity]) => ({ medicine_id, quantity }));

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const lineItems = [];
    let totalAmount = 0;
    let needsPrescriptionVerification = false;

    for (const item of lines) {
      const [medicineRows] = await connection.query(
        "SELECT medicine_id, price, stock_quantity, requires_prescription FROM medicines WHERE medicine_id = ? FOR UPDATE",
        [item.medicine_id]
      );
      const medicine = medicineRows[0];
      if (!medicine) {
        await connection.rollback();
        return sendJson(res, 404, { error: `Medicine ${item.medicine_id} not found` });
      }
      if (medicine.stock_quantity < item.quantity) {
        await connection.rollback();
        return sendJson(res, 400, { error: `Not enough stock for medicine ${item.medicine_id}` });
      }
      if (medicine.requires_prescription) {
        needsPrescriptionVerification = true;
      }

      // unit_price is captured now, not looked up again later — business rule 10.
      const unitPrice = Number(medicine.price);
      lineItems.push({ medicine_id: medicine.medicine_id, quantity: item.quantity, unit_price: unitPrice });
      totalAmount += unitPrice * item.quantity;
    }

    const initialStatus = needsPrescriptionVerification ? "pending_verification" : "pending";

    const [orderResult] = await connection.query(
      "INSERT INTO orders (user_id, status, total_amount) VALUES (?, ?, ?)",
      [user.user_id, initialStatus, totalAmount.toFixed(2)]
    );
    const orderId = orderResult.insertId;

    for (const line of lineItems) {
      await connection.query(
        "INSERT INTO order_items (order_id, medicine_id, quantity, unit_price) VALUES (?, ?, ?, ?)",
        [orderId, line.medicine_id, line.quantity, line.unit_price]
      );
      // Stock is decremented at order time regardless of prescription status
      // (business rule 9) — verification gates progressing to "processing", not
      // whether the stock gets reserved.
      await connection.query(
        "UPDATE medicines SET stock_quantity = stock_quantity - ? WHERE medicine_id = ?",
        [line.quantity, line.medicine_id]
      );
    }

    await connection.commit();
    sendJson(res, 201, {
      id: orderId,
      status: initialStatus,
      total_amount: Number(totalAmount.toFixed(2)),
      message: needsPrescriptionVerification ? "Order placed — awaiting prescription verification" : "Order placed",
    });
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

// Shared by both cancellation paths below — restores stock for every item on the
// order (business rule 14), inside its own transaction for the same all-or-nothing
// reason createOrder needs one.
async function restoreStockAndCancel(orderId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [items] = await connection.query(
      "SELECT medicine_id, quantity FROM order_items WHERE order_id = ? ORDER BY medicine_id",
      [orderId]
    );
    for (const item of items) {
      await connection.query(
        "UPDATE medicines SET stock_quantity = stock_quantity + ? WHERE medicine_id = ?",
        [item.quantity, item.medicine_id]
      );
    }
    await connection.query("UPDATE orders SET status = 'cancelled' WHERE order_id = ?", [orderId]);

    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

// PUT orders?id=1&action=cancel — customer cancels their own, while "pending" or
// "pending_verification" (business rule 13 — wider than the other order-based
// projects in this course's set, which only allow cancelling a plain "pending" order).
async function cancelOrder(req, res, id) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const [rows] = await pool.query("SELECT order_id, user_id, status FROM orders WHERE order_id = ?", [id]);
  const order = rows[0];
  if (!order) {
    return sendJson(res, 404, { error: "Order not found" });
  }
  if (user.role !== "admin" && order.user_id !== user.user_id) {
    return sendJson(res, 403, { error: "You can only cancel your own order" });
  }
  if (!CUSTOMER_CANCELLABLE_STATUSES.includes(order.status)) {
    return sendJson(res, 400, { error: "Only a 'pending' or 'pending_verification' order can be cancelled this way" });
  }

  await restoreStockAndCancel(id);
  sendJson(res, 200, { message: "Order cancelled" });
}

// PUT orders?id=1&action=verify-prescription — admin only.
//
// Business rule 12 says a "pending_verification" order must be verified before it
// can move to "processing" — but doesn't say what verifying actually sets the
// status to. This implementation's choice: verifying moves the order from
// "pending_verification" back to "pending", which then unlocks the normal
// update-status flow below. It does NOT jump straight to "processing" — an admin
// still makes that a separate, deliberate action.
async function verifyPrescription(req, res, id) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const [rows] = await pool.query("SELECT order_id, status FROM orders WHERE order_id = ?", [id]);
  const order = rows[0];
  if (!order) {
    return sendJson(res, 404, { error: "Order not found" });
  }
  if (order.status !== "pending_verification") {
    return sendJson(res, 400, { error: "Only an order awaiting prescription verification can be verified" });
  }

  await pool.query("UPDATE orders SET status = 'pending' WHERE order_id = ?", [id]);
  sendJson(res, 200, { message: "Prescription verified — order is now pending processing" });
}

// PUT orders?id=1&action=update-status — admin only. Body: { status }
async function updateOrderStatus(req, res, id) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const data = await getBody(req);
  if (!data || !ADMIN_SETTABLE_STATUSES.includes(data.status)) {
    return sendJson(res, 400, { error: "status must be one of: " + ADMIN_SETTABLE_STATUSES.join(", ") });
  }

  const [rows] = await pool.query("SELECT order_id, status FROM orders WHERE order_id = ?", [id]);
  const order = rows[0];
  if (!order) {
    return sendJson(res, 404, { error: "Order not found" });
  }
  if (order.status === "cancelled") {
    return sendJson(res, 400, { error: "This order is already cancelled" });
  }
  // Business rule 12: can't skip straight past verification into processing/shipped/delivered.
  // Cancelling is still allowed from pending_verification — there's no reason to force a
  // pharmacist to verify a prescription just to turn around and cancel the order.
  if (order.status === "pending_verification" && data.status !== "cancelled") {
    return sendJson(res, 400, { error: "This order's prescription must be verified before its status can be changed to " + data.status });
  }

  if (data.status === "cancelled") {
    // Reuses the same stock-restoring path a customer's own cancellation uses.
    await restoreStockAndCancel(id);
  } else {
    await pool.query("UPDATE orders SET status = ? WHERE order_id = ?", [data.status, id]);
  }

  sendJson(res, 200, { message: "Order status updated" });
}

// ---- Dispatcher ----
async function handleOrders(req, res, query) {
  const method = req.method;
  const id = query.id;
  const action = query.action;

  if (method === "GET" && id) {
    await getOrder(req, res, id);
  } else if (method === "GET") {
    await listOrders(req, res);
  } else if (method === "POST") {
    await createOrder(req, res);
  } else if (method === "PUT" && id && action === "cancel") {
    await cancelOrder(req, res, id);
  } else if (method === "PUT" && id && action === "verify-prescription") {
    await verifyPrescription(req, res, id);
  } else if (method === "PUT" && id && action === "update-status") {
    await updateOrderStatus(req, res, id);
  } else {
    sendJson(res, 400, { error: "Invalid request" });
  }
}

module.exports = { handleOrders };
