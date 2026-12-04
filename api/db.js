// Default XAMPP MySQL credentials — root with no password.
const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  host: "localhost",
  user: "root",
  password: "",
  database: "medicine_db",
  waitForConnections: true,
  connectionLimit: 10,
  // DECIMAL columns (prices, totals) come back as real numbers, not strings like "240.00".
  decimalNumbers: true,
  // DATE/DATETIME columns come back as plain strings ("2026-10-01"), not JavaScript Date
  // objects — otherwise a date can shift by a day depending on the server's timezone.
  dateStrings: true,
});

module.exports = pool;
