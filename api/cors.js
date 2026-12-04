// Auth uses a bearer token (not cookies), so a wildcard origin is safe here —
// no need to reflect the origin or allow credentials.
function applyCors(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json; charset=UTF-8");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");

  if (req.method === "OPTIONS") {
    res.writeHead(200);
    res.end();
    return true; // caller should stop, this request is already handled
  }
  return false;
}

module.exports = { applyCors };
