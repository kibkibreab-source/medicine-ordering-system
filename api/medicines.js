const db = require("./db");
const { sendJson, getBody, requireAdmin } = require("./helpers");

async function categoryExists(categoryId) {
  const [rows] = await db.query("SELECT category_id FROM categories WHERE category_id = ?", [categoryId]);
  return rows.length > 0;
}

async function listMedicines(req, res, query) {
  let where = "WHERE 1=1";
  const params = [];

  if (query.name) {
    where += " AND medicine_name LIKE ?";
    params.push("%" + query.name + "%");
  }
  if (query.category) {
    where += " AND category_name = ?";
    params.push(query.category);
  }

  let page = parseInt(query.page, 10) || 1;
  let limit = parseInt(query.limit, 10) || 10;
  if (page < 1) page = 1;
  if (limit < 1) limit = 10;
  const offset = (page - 1) * limit;

  // Only two safe sort options — avoids building ORDER BY from raw user input
  let sortColumn = "medicine_name";
  if (query.sort_by === "price") {
    sortColumn = "price";
  }

  const [countRows] = await db.query(
    `SELECT COUNT(*) AS total FROM medicines JOIN categories ON medicines.category_id = categories.category_id ${where}`,
    params
  );
  const total = countRows[0].total;

  const sql = `SELECT medicines.*, categories.category_name FROM medicines
               JOIN categories ON medicines.category_id = categories.category_id
               ${where}
               ORDER BY ${sortColumn} ASC
               LIMIT ${limit} OFFSET ${offset}`;
  const [rows] = await db.query(sql, params);

  sendJson(res, 200, { data: rows, page, limit, total });
}

async function getMedicine(req, res, id) {
  const [rows] = await db.query(
    `SELECT medicines.*, categories.category_name FROM medicines
     JOIN categories ON medicines.category_id = categories.category_id
     WHERE medicines.medicine_id = ?`,
    [id]
  );
  if (!rows[0]) {
    return sendJson(res, 404, { error: "Medicine not found" });
  }
  sendJson(res, 200, rows[0]);
}

function validateMedicineBody(data) {
  if (!data || !data.medicine_name || data.price === undefined || data.stock_quantity === undefined || !data.category_id) {
    return "medicine_name, price, stock_quantity, and category_id are required";
  }
  if (Number(data.price) < 0) {
    return "price must not be negative";
  }
  if (Number(data.stock_quantity) < 0) {
    return "stock_quantity must not be negative";
  }
  return null;
}

async function createMedicine(req, res) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const data = await getBody(req);
  const error = validateMedicineBody(data);
  if (error) {
    return sendJson(res, 400, { error });
  }
  if (!(await categoryExists(data.category_id))) {
    return sendJson(res, 400, { error: "category_id does not reference an existing category" });
  }

  const [result] = await db.query(
    `INSERT INTO medicines (medicine_name, description, price, stock_quantity, requires_prescription, category_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [data.medicine_name, data.description || null, data.price, data.stock_quantity, data.requires_prescription ? 1 : 0, data.category_id]
  );
  sendJson(res, 201, { id: result.insertId, message: "Medicine created" });
}

async function updateMedicine(req, res, id) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const data = await getBody(req);
  const error = validateMedicineBody(data);
  if (error) {
    return sendJson(res, 400, { error });
  }
  if (!(await categoryExists(data.category_id))) {
    return sendJson(res, 400, { error: "category_id does not reference an existing category" });
  }

  await db.query(
    `UPDATE medicines SET medicine_name = ?, description = ?, price = ?, stock_quantity = ?,
     requires_prescription = ?, category_id = ? WHERE medicine_id = ?`,
    [data.medicine_name, data.description || null, data.price, data.stock_quantity, data.requires_prescription ? 1 : 0, data.category_id, id]
  );
  sendJson(res, 200, { message: "Medicine updated" });
}

async function deleteMedicine(req, res, id) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  await db.query("DELETE FROM medicines WHERE medicine_id = ?", [id]);
  sendJson(res, 200, { message: "Medicine deleted" });
}

// ---- Dispatcher ----
async function handleMedicines(req, res, query) {
  const method = req.method;
  const id = query.id;

  if (method === "GET" && id) {
    await getMedicine(req, res, id);
  } else if (method === "GET") {
    await listMedicines(req, res, query);
  } else if (method === "POST") {
    await createMedicine(req, res);
  } else if (method === "PUT" && id) {
    await updateMedicine(req, res, id);
  } else if (method === "DELETE" && id) {
    await deleteMedicine(req, res, id);
  } else if (method === "PUT" || method === "DELETE") {
    sendJson(res, 400, { error: "id parameter is required, e.g. ?id=1" });
  } else {
    sendJson(res, 405, { error: "Method not allowed" });
  }
}

module.exports = { handleMedicines, categoryExists };
