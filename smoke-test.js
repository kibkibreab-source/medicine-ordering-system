// Smoke test for the Online Medicine Ordering API.
//
// Checks every endpoint and the main business rules against a RUNNING server
// (start it first with `npm start`, in another terminal). It creates its own test
// accounts and data, so run it against a freshly imported database; to reset
// afterwards, re-import database.sql and run `npm run seed-admin` again.
//
//   npm run smoke-test

const BASE = process.env.API_BASE || "http://localhost:3000/api";
const ADMIN = { username: "admin", password: "Admin@12345" };
const run = Date.now().toString(36); // keeps test usernames unique between runs

let passed = 0;
let failed = 0;
const samples = {};

async function call(method, path, { token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}

function check(label, condition, detail) {
  if (condition) {
    passed++;
    console.log("  PASS  " + label);
  } else {
    failed++;
    console.log("  FAIL  " + label + (detail ? "  ->  " + detail : ""));
  }
}

function expectStatus(label, res, status) {
  check(label, res.status === status, "expected " + status + ", got " + res.status + " " + JSON.stringify(res.data));
}

// Remembers a real response so the documentation can show genuine sample output.
function sample(name, res) {
  samples[name] = { status: res.status, body: res.data };
}

function login(username, password) {
  return call("POST", "/auth?action=login", { body: { username, password } });
}

// Registers a fresh account and logs it in; returns { token, user, username }.
async function newAccount(prefix) {
  const username = prefix + "_" + run;
  const reg = await call("POST", "/auth?action=register", {
    body: { username, email: username + "@test.com", password: "password123" },
  });
  expectStatus("register " + username, reg, 201);
  const res = await login(username, "password123");
  return { token: res.data.token, user: res.data.user, username };
}

// ---- Checks shared by every project: accounts, admin user management, password, logout ----

async function checkAuthBasics(expectedRole) {
  const acct = await newAccount("viewer");
  expectStatus("duplicate username rejected", await call("POST", "/auth?action=register", { body: { username: acct.username, email: "dup" + run + "@test.com", password: "password123" } }), 409);
  expectStatus("duplicate email rejected", await call("POST", "/auth?action=register", { body: { username: "other" + run, email: acct.username + "@test.com", password: "password123" } }), 409);
  expectStatus("short password rejected", await call("POST", "/auth?action=register", { body: { username: "s" + run, email: "s" + run + "@t.com", password: "short" } }), 400);
  expectStatus("bad email rejected", await call("POST", "/auth?action=register", { body: { username: "b" + run, email: "nope", password: "password123" } }), 400);
  expectStatus("missing fields rejected", await call("POST", "/auth?action=register", { body: { username: "m" + run } }), 400);
  expectStatus("wrong password is 401", await login(acct.username, "wrongpass"), 401);
  const lg = await login(acct.username, "password123");
  sample("login", lg);
  check("login returns a token and the user's role (" + expectedRole + ")", lg.status === 200 && typeof lg.data.token === "string" && lg.data.user.role === expectedRole, JSON.stringify(lg.data));
  const prof = await call("GET", "/auth?action=profile", { token: acct.token });
  expectStatus("profile with token", prof, 200);
  sample("profile", prof);
  expectStatus("profile without token is 401", await call("GET", "/auth?action=profile"), 401);
  expectStatus("a made-up token is 401", await call("GET", "/auth?action=profile", { token: "not-a-real-token" }), 401);
  return acct;
}

// users list/detail/suspend/activate — and the admin account staying out of reach
async function checkAdminUsers(adminToken, adminId, acct) {
  const users = await call("GET", "/users", { token: adminToken });
  expectStatus("GET /users", users, 200);
  sample("users_list", users);
  check("admin account is not in the user list", Array.isArray(users.data) && users.data.every((u) => u.role !== "admin"));
  check("list contains the test account", users.data.some((u) => u.username === acct.username));
  expectStatus("non-admin cannot list users (403)", await call("GET", "/users", { token: acct.token }), 403);
  expectStatus("no token cannot list users (401)", await call("GET", "/users"), 401);
  expectStatus("GET /users?id=", await call("GET", "/users?id=" + acct.user.id, { token: adminToken }), 200);
  expectStatus("viewing the admin through /users is 404", await call("GET", "/users?id=" + adminId, { token: adminToken }), 404);
  expectStatus("suspending the admin is 404", await call("PUT", "/users?id=" + adminId + "&action=suspend", { token: adminToken }), 404);
  expectStatus("suspend user", await call("PUT", "/users?id=" + acct.user.id + "&action=suspend", { token: adminToken }), 200);
  expectStatus("suspended user cannot log in (403)", await login(acct.username, "password123"), 403);
  expectStatus("suspended user's existing token is rejected (403)", await call("GET", "/auth?action=profile", { token: acct.token }), 403);
  expectStatus("activate user", await call("PUT", "/users?id=" + acct.user.id + "&action=activate", { token: adminToken }), 200);
  const back = await login(acct.username, "password123");
  expectStatus("activated user can log in again", back, 200);
  acct.token = back.data.token;
  expectStatus("suspending a missing user is 404", await call("PUT", "/users?id=999999&action=suspend", { token: adminToken }), 404);
}

async function checkPasswordAndLogout() {
  const fresh = await newAccount("pw");
  expectStatus("wrong current password is 401", await call("PUT", "/auth?action=change-password", { token: fresh.token, body: { current_password: "nope", new_password: "newpassword1" } }), 401);
  expectStatus("short new password is 400", await call("PUT", "/auth?action=change-password", { token: fresh.token, body: { current_password: "password123", new_password: "short" } }), 400);
  expectStatus("change password", await call("PUT", "/auth?action=change-password", { token: fresh.token, body: { current_password: "password123", new_password: "newpassword1" } }), 200);
  expectStatus("login with the new password", await login(fresh.username, "newpassword1"), 200);
  expectStatus("the old password no longer works", await login(fresh.username, "password123"), 401);
  expectStatus("logout", await call("POST", "/auth?action=logout", { token: fresh.token }), 200);
  expectStatus("the token is dead after logout (401)", await call("GET", "/auth?action=profile", { token: fresh.token }), 401);
}

async function adminLoginToken() {
  const res = await login(ADMIN.username, ADMIN.password);
  expectStatus("admin login", res, 200);
  return { token: res.data.token, id: res.data.user.id };
}

async function main() {
  console.log("Online Medicine Ordering and Pharmacy API smoke test\n");
  const admin = await adminLoginToken();
  const at = admin.token;

  console.log("Public endpoints");
  const cats = await call("GET", "/categories");
  expectStatus("GET /categories", cats, 200);
  sample("categories", cats);
  const list = await call("GET", "/medicines");
  expectStatus("GET /medicines", list, 200);
  check("list has data/page/limit/total", Array.isArray(list.data.data) && list.data.total > 0 && list.data.limit === 10);
  check("price and stock_quantity are numbers; category_name is included", typeof list.data.data[0].price === "number" && typeof list.data.data[0].stock_quantity === "number" && list.data.data[0].category_name);
  check("requires_prescription is present (1 or 0) and the seed data has both kinds", list.data.data.some((m) => m.requires_prescription === 1) && list.data.data.some((m) => m.requires_prescription === 0), JSON.stringify(list.data.data.map((m) => m.requires_prescription)));
  sample("medicines_list", list);
  const m0 = list.data.data[0];
  const detail = await call("GET", "/medicines?id=" + m0.medicine_id);
  expectStatus("GET /medicines?id=", detail, 200);
  sample("medicine_detail", detail);
  expectStatus("missing medicine is 404", await call("GET", "/medicines?id=999999"), 404);
  const found = await call("GET", "/medicines?name=" + encodeURIComponent(m0.medicine_name.split(" ")[0]));
  check("name search finds the medicine", found.status === 200 && found.data.data.some((m) => m.medicine_id === m0.medicine_id));
  const byCat = await call("GET", "/medicines?category=" + encodeURIComponent(m0.category_name));
  check("category filter works", byCat.status === 200 && byCat.data.data.length > 0 && byCat.data.data.every((m) => m.category_name === m0.category_name));
  const byPrice = await call("GET", "/medicines?sort_by=price");
  check("sort_by=price is ascending", byPrice.status === 200 && byPrice.data.data.every((m, i, a) => i === 0 || a[i - 1].price <= m.price));
  check("pagination limit respected", (await call("GET", "/medicines?page=1&limit=2")).data.data.length <= 2);

  console.log("\nAccounts");
  const c1 = await checkAuthBasics("customer");
  const c2 = await newAccount("cust2");

  console.log("\nAdmin: categories and medicines");
  expectStatus("customer cannot add a category (403)", await call("POST", "/categories", { token: c1.token, body: { category_name: "X" } }), 403);
  const cat = await call("POST", "/categories", { token: at, body: { category_name: "Smoke Cat " + run } });
  expectStatus("POST /categories", cat, 201);
  expectStatus("duplicate category is 409", await call("POST", "/categories", { token: at, body: { category_name: "Smoke Cat " + run } }), 409);
  const mb = (name, price, stock, rx) => ({ medicine_name: name, description: "Smoke", price, stock_quantity: stock, requires_prescription: rx, category_id: cat.data.id });
  expectStatus("customer cannot create a medicine (403)", await call("POST", "/medicines", { token: c1.token, body: mb("X", 1, 1, false) }), 403);
  expectStatus("missing fields is 400", await call("POST", "/medicines", { token: at, body: { medicine_name: "X" } }), 400);
  expectStatus("negative price is 400", await call("POST", "/medicines", { token: at, body: mb("X", -1, 1, false) }), 400);
  expectStatus("negative stock is 400", await call("POST", "/medicines", { token: at, body: mb("X", 1, -1, false) }), 400);
  expectStatus("bad category_id is 400", await call("POST", "/medicines", { token: at, body: { ...mb("X", 1, 1, false), category_id: 99999 } }), 400);
  const OTC = await call("POST", "/medicines", { token: at, body: mb("Smoke OTC " + run, 3, 10, false) });
  const RX = await call("POST", "/medicines", { token: at, body: mb("Smoke Rx " + run, 8, 10, true) });
  expectStatus("POST /medicines (over the counter)", OTC, 201);
  expectStatus("POST /medicines (prescription required)", RX, 201);
  sample("medicine_create", RX);
  const rxView = await call("GET", "/medicines?id=" + RX.data.id);
  const otcView = await call("GET", "/medicines?id=" + OTC.data.id);
  check("requires_prescription true is stored and returned as 1; false as 0", rxView.data.requires_prescription === 1 && otcView.data.requires_prescription === 0, rxView.data.requires_prescription + " / " + otcView.data.requires_prescription);
  expectStatus("PUT /medicines?id=", await call("PUT", "/medicines?id=" + OTC.data.id, { token: at, body: mb("Smoke OTC " + run, 3, 10, false) }), 200);
  const stock = async (id) => (await call("GET", "/medicines?id=" + id)).data.stock_quantity;

  console.log("\nPlacing orders (OTC: price 3, Rx: price 8, both stock 10)");
  const items = (...pairs) => ({ items: pairs.map(([medicine_id, quantity]) => ({ medicine_id, quantity })) });
  expectStatus("ordering without login is 401", await call("POST", "/orders", { body: items([OTC.data.id, 1]) }), 401);
  expectStatus("empty items is 400", await call("POST", "/orders", { token: c1.token, body: { items: [] } }), 400);
  expectStatus("quantity 0 is 400", await call("POST", "/orders", { token: c1.token, body: items([OTC.data.id, 0]) }), 400);
  expectStatus("a missing medicine is 404", await call("POST", "/orders", { token: c1.token, body: items([999999, 1]) }), 404);
  const plain = await call("POST", "/orders", { token: c1.token, body: items([OTC.data.id, 2]) });
  expectStatus("an over-the-counter-only order", plain, 201);
  sample("order_create_otc", plain);
  check("it starts as 'pending' with a numeric total of 6", plain.data.status === "pending" && plain.data.total_amount === 6, JSON.stringify(plain.data));
  const rx = await call("POST", "/orders", { token: c1.token, body: items([OTC.data.id, 1], [RX.data.id, 2]) });
  expectStatus("an order containing a prescription medicine", rx, 201);
  sample("order_create_rx", rx);
  check("it starts as 'pending_verification' with total 19", rx.data.status === "pending_verification" && rx.data.total_amount === 19, JSON.stringify(rx.data));
  check("stock is reserved immediately, even before verification (OTC 10->7, Rx 10->8)", (await stock(OTC.data.id)) === 7 && (await stock(RX.data.id)) === 8);

  console.log("\nPrescription verification workflow");
  const rid = rx.data.id;
  const us = (id, status, token = at) => call("PUT", "/orders?id=" + id + "&action=update-status", { token, body: { status } });
  const verify = (id, token = at) => call("PUT", "/orders?id=" + id + "&action=verify-prescription", { token });
  expectStatus("a customer cannot verify (403)", await verify(rid, c1.token), 403);
  expectStatus("verifying a missing order is 404", await verify(999999), 404);
  expectStatus("verifying an order that doesn't need it is 400", await verify(plain.data.id), 400);
  expectStatus("processing is blocked before verification (400)", await us(rid, "processing"), 400);
  expectStatus("shipped is blocked before verification (400)", await us(rid, "shipped"), 400);
  expectStatus("delivered is blocked before verification (400)", await us(rid, "delivered"), 400);
  const stillPV = await call("GET", "/orders?id=" + rid, { token: c1.token });
  check("the order is still pending_verification", stillPV.data.status === "pending_verification");
  expectStatus("admin verifies the prescription", await verify(rid), 200);
  const verified = await call("GET", "/orders?id=" + rid, { token: c1.token });
  check("the order is now 'pending'", verified.data.status === "pending", verified.data.status);
  expectStatus("verifying twice is 400", await verify(rid), 400);
  expectStatus("admin: processing", await us(rid, "processing"), 200);
  expectStatus("admin: shipped", await us(rid, "shipped"), 200);
  expectStatus("admin: delivered", await us(rid, "delivered"), 200);
  expectStatus("an invalid status is 400", await us(rid, "teleported"), 400);
  expectStatus("'pending_verification' is not an allowed admin status (400)", await us(rid, "pending_verification"), 400);
  expectStatus("a customer cannot update status (403)", await us(rid, "shipped", c1.token), 403);

  console.log("\nCancelling (wider here: pending OR pending_verification)");
  const rx2 = await call("POST", "/orders", { token: c1.token, body: items([RX.data.id, 1]) });
  expectStatus("another prescription order", rx2, 201);
  expectStatus("another customer cannot cancel it (403)", await call("PUT", "/orders?id=" + rx2.data.id + "&action=cancel", { token: c2.token }), 403);
  const before = await stock(RX.data.id);
  expectStatus("the customer cancels it while still pending_verification", await call("PUT", "/orders?id=" + rx2.data.id + "&action=cancel", { token: c1.token }), 200);
  check("stock restored (+1)", (await stock(RX.data.id)) === before + 1);
  expectStatus("cancelling twice is 400", await call("PUT", "/orders?id=" + rx2.data.id + "&action=cancel", { token: c1.token }), 400);
  check("stock was not restored a second time", (await stock(RX.data.id)) === before + 1);
  const rx3 = await call("POST", "/orders", { token: c1.token, body: items([RX.data.id, 2]) });
  const b3 = await stock(RX.data.id);
  expectStatus("admin cancels a pending_verification order WITHOUT verifying it first", await us(rx3.data.id, "cancelled"), 200);
  check("stock restored (+2)", (await stock(RX.data.id)) === b3 + 2);
  expectStatus("a second cancel by admin is 400", await us(rx3.data.id, "cancelled"), 400);
  const otc2 = await call("POST", "/orders", { token: c2.token, body: items([OTC.data.id, 1]) });
  expectStatus("a plain pending order can be cancelled by its owner", await call("PUT", "/orders?id=" + otc2.data.id + "&action=cancel", { token: c2.token }), 200);
  expectStatus("admin moves the plain order to processing", await call("PUT", "/orders?id=" + plain.data.id + "&action=update-status", { token: at, body: { status: "processing" } }), 200);
  expectStatus("the customer can no longer cancel a processing order (400)", await call("PUT", "/orders?id=" + plain.data.id + "&action=cancel", { token: c1.token }), 400);

  console.log("\nAtomic rollback, overselling, concurrency");
  const sBefore = await stock(OTC.data.id);
  expectStatus("an order where the 2nd item lacks stock is rejected (400)", await call("POST", "/orders", { token: c1.token, body: items([OTC.data.id, 1], [RX.data.id, 9999]) }), 400);
  check("...and the 1st item's stock was NOT deducted", (await stock(OTC.data.id)) === sBefore);
  const D = await call("POST", "/medicines", { token: at, body: mb("Smoke D " + run, 5, 1, false) });
  expectStatus("the same medicine listed twice (1+1) against stock 1 is rejected (400)", await call("POST", "/orders", { token: c1.token, body: items([D.data.id, 1], [D.data.id, 1]) }), 400);
  check("...and stock never goes negative", (await stock(D.data.id)) >= 0);
  const last = await call("POST", "/medicines", { token: at, body: mb("Smoke LAST " + run, 7, 1, true) });
  const racers = await Promise.all([c1, c2, { token: at }].map((u) => call("POST", "/orders", { token: u.token, body: items([last.data.id, 1]) })));
  check("3 customers racing for the last unit: exactly ONE succeeds, the rest get 400", racers.filter((r) => r.status === 201).length === 1 && racers.filter((r) => r.status === 400).length === 2, racers.map((r) => r.status).join(","));
  check("...and stock is exactly 0", (await stock(last.data.id)) === 0);
  const X = await call("POST", "/medicines", { token: at, body: mb("Smoke X " + run, 3, 1000, false) });
  const Y = await call("POST", "/medicines", { token: at, body: mb("Smoke Y " + run, 4, 1000, true) });
  const tasks = [];
  for (let i = 0; i < 12; i++) {
    tasks.push(call("POST", "/orders", { token: [c1.token, c2.token, at][i % 3], body: i % 2 === 0 ? items([X.data.id, 1], [Y.data.id, 1]) : items([Y.data.id, 1], [X.data.id, 1]) }));
  }
  const codes = (await Promise.all(tasks)).map((r) => r.status);
  check("12 concurrent orders locking X and Y in opposite orders: none fail (no deadlocks)", codes.every((c) => c === 201), codes.join(","));
  check("...and stock dropped by exactly the number of orders", (await stock(X.data.id)) === 1000 - 12 && (await stock(Y.data.id)) === 1000 - 12);

  console.log("\nOrder history and detail");
  const mine = await call("GET", "/orders", { token: c1.token });
  expectStatus("GET /orders as customer", mine, 200);
  sample("orders_list", mine);
  check("customer sees only their own", mine.data.every((o) => o.user_id === c1.user.id));
  const one = await call("GET", "/orders?id=" + rid, { token: c1.token });
  expectStatus("GET /orders?id=", one, 200);
  sample("order_detail", one);
  check("detail has 2 line items with medicine_name, quantity, numeric unit_price", one.data.items.length === 2 && one.data.items.every((i) => i.medicine_name && typeof i.quantity === "number" && typeof i.unit_price === "number"), JSON.stringify(one.data.items));
  expectStatus("another customer cannot view it (403)", await call("GET", "/orders?id=" + rid, { token: c2.token }), 403);
  expectStatus("a missing order is 404", await call("GET", "/orders?id=999999", { token: c1.token }), 404);
  check("admin sees all orders", (await call("GET", "/orders", { token: at })).data.length > mine.data.length);

  console.log("\nAdmin: users and statistics");
  await checkAdminUsers(at, admin.id, c1);
  const stats = await call("GET", "/statistics", { token: at });
  expectStatus("GET /statistics", stats, 200);
  sample("statistics", stats);
  check("statistics has exactly the three counts (no revenue here)", ["total_customers", "total_medicines", "total_orders"].every((k) => typeof stats.data[k] === "number") && !("total_revenue" in stats.data), JSON.stringify(stats.data));
  expectStatus("customer cannot read statistics (403)", await call("GET", "/statistics", { token: c1.token }), 403);

  console.log("\nPassword change and logout");
  await checkPasswordAndLogout();
}

main()
  .then(() => {
    console.log("\n" + passed + " passed, " + failed + " failed");
    if (process.env.SAVE_SAMPLES) require("fs").writeFileSync(process.env.SAVE_SAMPLES, JSON.stringify(samples, null, 2));
    process.exit(failed ? 1 : 0);
  })
  .catch((err) => {
    console.error("Test run crashed:", err.message);
    process.exit(1);
  });
