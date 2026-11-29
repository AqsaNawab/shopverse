# Shopverse

A small full-stack online store. Users register and log in, add products to a cart that is saved in the database, pay through a test checkout, and the stock goes down after each paid order.

Built with Node.js, Express, MySQL and plain HTML/CSS/JavaScript.

## Demo

**Shop page** (stock goes down after an order)

![Shop](screenshots/shop-stock.png)

**Register**

![Register](screenshots/register.png)

**Cart**

![Cart](screenshots/cart.png)

**Payment page**

![Payment](screenshots/payment-page.png)

**Order confirmed**

![Order confirmed](screenshots/order-confirmed.png)

**Database: hashed passwords**

![Users table](screenshots/users-table.png)

**Database: orders**

![Orders table](screenshots/orders-table.png)

**Database: order items**

![Order items table](screenshots/order-items-table.png)

## Run it
To let others on the same Wi-Fi try it,
Others on your Wi-Fi can open: http://192.168.56.1:3000
Others on your Wi-Fi can open: http://192.168.100.10:3000

1. Start MySQL in XAMPP.
2. Copy `.env.example` to `.env` and fill it in.
3. Run:

```
npm install
node server.js
```

4. Open http://localhost:3000

The server creates the `shopverse` database, the tables and 5 sample products the first time it starts.

## How it works

- **Auth:** passwords are hashed with bcrypt. Login returns a JWT (valid for 2 hours) that the browser sends with each request. Protected routes check it.
- **Cart:** saved in the `cart_items` table, so it survives logout and refresh.
- **Checkout:** the server starts a payment session, the user pays, and the server then confirms the payment before touching inventory.
- **Inventory:** after a successful payment, one database transaction reduces stock, creates the order and its items, and empties the cart. Each order is tied to a unique payment session id, so refreshing the confirmation page cannot deduct stock twice.

## Features

- Register and log in with hashed passwords and JWT sessions
- Product catalogue with photos and live stock counts
- Cart saved in the database, so it survives logout
- Payment sandbox, with Stripe test mode when a key is set
- Stock reduced and order saved after a successful payment

## API

| Method | Path | Login needed | What it does |
|---|---|---|---|
| POST | /api/register | No | Create an account |
| POST | /api/login | No | Log in and get a token |
| GET | /api/products | No | List products |
| GET | /api/cart | Yes | View your cart |
| POST | /api/cart | Yes | Add an item |
| DELETE | /api/cart/:productId | Yes | Remove an item |
| POST | /api/checkout | Yes | Start a payment |
| POST | /api/checkout/confirm | Yes | Confirm payment and update stock |

## Author

Aqsa Nawab · [LinkedIn](your-linkedin-link) · [GitHub](https://github.com/AqsaNawab)

## Payment

- With a Stripe test key (`sk_test_...`) in `.env`, checkout uses the real Stripe Checkout page in test mode. Card details go to Stripe and never reach this server.
- Without a key, the app falls back to a built-in simulated payment page. It is a simulation only, and it should not be used with real cards.
- Test card: `4242 4242 4242 4242`, any future date, any CVC.

## Security

- bcrypt password hashing
- JWT auth with expiry
- Parameterised SQL queries
- `helmet` security headers
- Rate limiting on login and register (15 attempts per 15 minutes per IP)
- A user can only confirm their own payment session
- Secrets stay in `.env`, which is git-ignored

## Limitations

- Stock is checked at checkout and reduced after payment. If two people pay for the last item at the same moment, the second order fails after payment and would need a refund.
- The JWT is kept in `localStorage`, so a script injected into the page could read it. Product text is escaped, but httpOnly cookies would be safer.
- Payment is confirmed when the user returns to the success page. If they close the tab after paying, the order is not recorded until they come back. A Stripe webhook would fix this.
- The cart quantity can only go up by adding again or be removed; there is no quantity stepper.

## Future improvements

- Stripe webhook (`checkout.session.completed`) to confirm orders
- httpOnly cookie sessions instead of `localStorage`
- Order history page
- Quantity controls in the cart
- Deploy with a hosted database