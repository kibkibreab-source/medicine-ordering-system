## Group Members

1. kibreab gebremedhine – rcd/0605/2017
2. Amina hayatadin    -Red/0592/2017
3.tewodros biruk     -rcd/0636/2017
4.sofoniyas birhan    -rcd/0635/2017
5.Anes nurahmed       -rcd/0048/2018

# Online Medicine Ordering and Pharmacy Management System — API (vanilla Node.js, no Express)

Plain Node.js (no framework) REST-style API using the built-in `http` module
and `mysql2`. Built the same way as the other Node.js APIs in this course —
no PHP anywhere in this project.

## Setup

1. **Install Node.js** (v18 or newer) from https://nodejs.org if you don't have it.
2. **Start MySQL only** from the XAMPP Control Panel.
3. **Import the database:** phpMyAdmin → Import → `database.sql` → Go. Creates `medicine_db`, all 6 tables, and seeds categories + sample medicines (including one prescription-required item, Amoxicillin).
4. **Install dependencies:** `npm install`
5. **Create the admin account:** `npm run seed-admin` (prints `admin` / `Admin@12345`)
6. **Start the server:** `npm start`
7. **Test it:** `http://localhost:3000/api/medicines`

## Authentication

Bearer token, same pattern as every other project in this set. Login returns a `token` — send it back as `Authorization: Bearer <token>`.

## Endpoints

### Authentication & Account — `/api/auth`
| Method | URL | Purpose |
|---|---|---|
| POST | `auth?action=register` | Create a customer account |
| POST | `auth?action=login` | Authenticate customer/admin, returns a token |
| POST | `auth?action=logout` | Log out |
| GET | `auth?action=profile` | View authenticated user's profile |
| PUT | `auth?action=change-password` | Change password |

### Categories — `/api/categories`
| Method | URL | Purpose |
|---|---|---|
| GET | `categories` | List categories |
| POST | `categories` | Add category — admin only |

No edit/delete for categories, matching the requirements doc.

### Medicines — `/api/medicines`
| Method | URL | Purpose |
|---|---|---|
| GET | `medicines` | List medicines. Query params: name, category, page, limit, sort_by (medicine_name \| price). |
| GET | `medicines?id=1` | View medicine details, including price, stock, and `requires_prescription` |
| POST | `medicines` | Add medicine — admin only |
| PUT | `medicines?id=1` | Edit medicine — admin only |
| DELETE | `medicines?id=1` | Delete medicine — admin only |

`requires_prescription` (`true`/`false` in the request body, stored as 0/1) is what drives the order-status behavior below.

### Orders — `/api/orders`
| Method | URL | Purpose |
|---|---|---|
| GET | `orders` | Your own orders if you're a customer; every order if you're an admin |
| GET | `orders?id=1` | One order's details, including its line items — yours, or any if you're an admin |
| POST | `orders` | Body: `{ items: [{ medicine_id, quantity }, ...] }`. Places an order. |
| PUT | `orders?id=1&action=cancel` | Cancel your own order — while `pending` or `pending_verification` |
| PUT | `orders?id=1&action=verify-prescription` | Admin only — clears an order out of `pending_verification` |
| PUT | `orders?id=1&action=update-status` | Admin only. Body: `{ status }` — one of `processing`, `shipped`, `delivered`, `cancelled` |

**This is the one genuinely new piece of logic in this project, compared to E-Commerce and Restaurant.** If any medicine in the order has `requires_prescription = true`, the order is created with status `pending_verification` instead of `pending` (business rule 11) — stock is still decremented immediately either way (business rule 9), only the order's ability to *progress* is gated.

**What "verifying" actually does — a design decision worth knowing about, since the requirements doc doesn't spell out the mechanics:** business rule 12 only says a `pending_verification` order "must be verified... before its status may be changed to processing." This implementation's choice: `verify-prescription` moves the order from `pending_verification` back to `pending`, which then unlocks the normal `update-status` flow — it does *not* jump the order straight to `processing`. An admin still takes that as a separate, deliberate step. If your instructor or you would rather verification move directly to `processing`, that's a one-line change in `verifyPrescription()` in `api/orders.js`.

`update-status` will reject moving a `pending_verification` order to `processing`, `shipped`, or `delivered` with a 400 — **except cancelling**, which is allowed from `pending_verification` without verifying first, since there's no reason to force a pharmacist to verify a prescription just to turn around and cancel the order.

**Cancelling is wider here than in E-Commerce or Restaurant:** a customer can cancel their own order while it's `pending` *or* `pending_verification` (business rule 13) — those other two projects only allow cancelling a plain `pending` order, since neither has anything like a verification stage.

Like the other two order-based projects, placing an order runs inside a real database transaction with `SELECT ... FOR UPDATE` locking each medicine row, so a multi-item order either succeeds completely or fails completely. Cancellation (by either path) restores stock through the same shared, transactional function, and an already-cancelled order can't be cancelled again.

**Details worth knowing about `items`:** if the same item appears more than once, the quantities are added together and checked against stock as one line; every quantity must be a whole number of at least 1; and rows are always locked in a fixed order, so many customers ordering at the same moment can never deadlock each other.

### Customers — Admin — `/api/users`
| Method | URL | Purpose |
|---|---|---|
| GET | `users` | List customers — admin only |
| GET | `users?id=1` | View customer details — admin only |
| PUT | `users?id=1&action=suspend` | Suspend customer — admin only |
| PUT | `users?id=1&action=activate` | Activate customer — admin only |

The admin account is never listed here, and can't be viewed, suspended, or reactivated through this endpoint — so the only admin can never be locked out.

**A gap closed from the original requirements doc:** the endpoint plan there only listed viewing customers, not suspending them — but business rule 6 says a suspended customer must be blocked from customer operations, and there was no way to ever actually suspend one. The suspend/activate endpoints above were added so that rule has a real mechanism, the same way most other projects in this course's set already have it.

### Statistics — Admin — `/api/statistics`
| Method | URL | Purpose |
|---|---|---|
| GET | `statistics` | Returns `{ total_customers, total_medicines, total_orders }`. |

No revenue figure here — this requirements doc's FR-A13 only asks for the three counts.

## Trying the API

- **`requests.http`** — ready-made requests for the VS Code **REST Client** extension. Install the extension, open the file, and click **Send Request** above any request. Run the login request(s) near the top first: every later request reuses their tokens automatically. Requests marked `expect: 4xx` are examples that are *supposed* to be refused (they show what a 401, 403, 404, or 409 looks like).
- **`npm run smoke-test`** — an instructor check. With the server running, it exercises every endpoint and the main business rules and prints PASS or FAIL for each. It creates its own test data, so run it against a freshly imported database; to reset afterwards, re-import `database.sql` and run `npm run seed-admin` again.

### Data formats

- Prices, totals, and counts are JSON **numbers** (`240`, `15.99`), never strings.
- Dates are plain `"YYYY-MM-DD"` strings and date-times are `"YYYY-MM-DD HH:MM:SS"` strings, exactly as stored — no timezone conversion, so a date never shifts by a day. Times are `"HH:MM:SS"`.
- Every error is `{ "error": "message" }` with an appropriate status code (400 invalid input, 401 not logged in, 403 not allowed, 404 not found, 409 conflict).

## Validation implemented

| Area | Validation |
|---|---|
| Registration | Required username/email/password; unique username and email; valid email format; password ≥ 8 characters |
| Login | Required credentials; rejects invalid credentials; rejects suspended accounts |
| Medicine | Required medicine_name, price, stock_quantity, category_id; category_id must reference an existing category; price and stock_quantity must not be negative |
| Order | Authenticated customer; items must be a non-empty array; each item needs a quantity of at least 1; each medicine must exist and have enough stock — checked and reserved atomically; progression past pending_verification requires admin verification first |
| Administration | Every admin endpoint checks authentication, account status, and admin role before proceeding |

## Project structure
```
medicine-api-node/
├── package.json
├── server.js
├── seed_admin.js
├── database.sql
├── README.md
└── api/
    ├── db.js
    ├── cors.js
    ├── helpers.js
    ├── auth.js
    ├── categories.js
    ├── medicines.js
    ├── orders.js
    ├── users.js
    └── statistics.js
```
