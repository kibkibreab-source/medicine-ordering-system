// Vanilla Node.js server — no Express. Built-in http + url modules only.

const http = require("http");
const url = require("url");
const { applyCors } = require("./api/cors");
const { handleAuth } = require("./api/auth");
const { handleCategories } = require("./api/categories");
const { handleMedicines } = require("./api/medicines");
const { handleOrders } = require("./api/orders");
const { handleUsers } = require("./api/users");
const { handleStatistics } = require("./api/statistics");

const PORT = 3000;

const server = http.createServer(async (req, res) => {
  if (applyCors(req, res)) return;

  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;
  const query = parsedUrl.query;

  try {
    if (pathname === "/api/auth") {
      await handleAuth(req, res, query);
    } else if (pathname === "/api/categories") {
      await handleCategories(req, res);
    } else if (pathname === "/api/medicines") {
      await handleMedicines(req, res, query);
    } else if (pathname === "/api/orders") {
      await handleOrders(req, res, query);
    } else if (pathname === "/api/users") {
      await handleUsers(req, res, query);
    } else if (pathname === "/api/statistics") {
      await handleStatistics(req, res);
    } else {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    }
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json" });
    }
    res.end(JSON.stringify({ error: "Server error: " + err.message }));
  }
});

server.listen(PORT, () => {
  console.log(`Online Medicine Ordering API running at http://localhost:${PORT}`);
  console.log(`Try it: http://localhost:${PORT}/api/medicines`);
});
