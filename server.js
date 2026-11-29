require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const useStripe = (process.env.STRIPE_SECRET_KEY || '').startsWith('sk_');
const stripe = useStripe ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;
const mockSessions = {};

const app = express();
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ['https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      upgradeInsecureRequests: null,
    },
  },
}));
app.use(express.json());
app.use(express.static('public'));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  message: { error: 'Too many attempts. Try again in 15 minutes' },
});

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
let db;

async function initDb() {
  const root = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
  });
  await root.query(`CREATE DATABASE IF NOT EXISTS \`${process.env.DB_NAME || 'shopverse'}\``);
  await root.end();

  db = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'shopverse',
  });

  await db.query(`CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS products (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description VARCHAR(500),
    price DECIMAL(10,2) NOT NULL,
    stock INT NOT NULL DEFAULT 0
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS cart_items (
    user_id INT NOT NULL,
    product_id INT NOT NULL,
    qty INT NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, product_id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS orders (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    total DECIMAL(10,2) NOT NULL,
    stripe_session_id VARCHAR(255) NOT NULL UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS order_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    order_id INT NOT NULL,
    product_id INT NOT NULL,
    qty INT NOT NULL,
    price DECIMAL(10,2) NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id)
  )`);

  const [[{ c }]] = await db.query('SELECT COUNT(*) AS c FROM products');
  if (c === 0) {
    await db.query(
      'INSERT INTO products (name, description, price, stock) VALUES ?',
      [[
        ['Wireless Headphones', 'Over-ear, 30-hour battery', 59.99, 20],
        ['Mechanical Keyboard', 'Hot-swappable, tactile switches', 79.5, 15],
        ['Laptop Backpack', 'Water-resistant, fits 15.6"', 39.0, 25],
        ['USB-C Hub', '7-in-1 with HDMI and SD reader', 29.99, 30],
        ['Desk Lamp', 'Dimmable LED, USB powered', 24.5, 12],
      ]]
    );
  }

  try {
    await db.query('ALTER TABLE products ADD COLUMN image VARCHAR(255)');
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') throw e;
  }
  const images = {
    'Wireless Headphones': 'wireless-headphones.jpg',
    'Mechanical Keyboard': 'mechanical-keyboard.jpg',
    'Laptop Backpack': 'laptop-backpack.jpg',
    'USB-C Hub': 'usb-c-hub.jpg',
    'Desk Lamp': 'desk-lamp.jpg',
  };
  for (const [name, file] of Object.entries(images))
    await db.query('UPDATE products SET image = ? WHERE name = ? AND image IS NULL', [file, name]);
}

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please log in first' });
  try {
    req.userId = jwt.verify(token, process.env.JWT_SECRET).id;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired. Please log in again' });
  }
}
const makeToken = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '2h' });

app.post('/api/register', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password || password.length < 6)
      return res.status(400).json({ error: 'Enter an email and a password of at least 6 characters' });
    const [exists] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (exists.length) return res.status(409).json({ error: 'That email is already registered' });
    const hash = await bcrypt.hash(password, 10);
    const [r] = await db.query('INSERT INTO users (email, password_hash) VALUES (?, ?)', [email, hash]);
    res.json({ token: makeToken(r.insertId), email });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    const [rows] = await db.query('SELECT * FROM users WHERE email = ?', [email]);
    if (!rows.length || !(await bcrypt.compare(password || '', rows[0].password_hash)))
      return res.status(401).json({ error: 'Wrong email or password' });
    res.json({ token: makeToken(rows[0].id), email });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/products', async (req, res) => {
  const [rows] = await db.query('SELECT * FROM products');
  res.json(rows);
});

app.get('/api/cart', auth, async (req, res) => {
  const [rows] = await db.query(
    `SELECT p.id, p.name, p.price, p.stock, c.qty
     FROM cart_items c JOIN products p ON p.id = c.product_id
     WHERE c.user_id = ?`, [req.userId]);
  res.json(rows);
});

app.post('/api/cart', auth, async (req, res) => {
  const productId = Number(req.body.product_id);
  const qty = Math.max(1, Number(req.body.qty) || 1);
  const [p] = await db.query('SELECT id FROM products WHERE id = ?', [productId]);
  if (!p.length) return res.status(404).json({ error: 'Product not found' });
  await db.query(
    `INSERT INTO cart_items (user_id, product_id, qty) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE qty = qty + VALUES(qty)`,
    [req.userId, productId, qty]);
  res.json({ ok: true });
});

app.delete('/api/cart/:productId', auth, async (req, res) => {
  await db.query('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?',
    [req.userId, req.params.productId]);
  res.json({ ok: true });
});

app.post('/api/checkout', auth, async (req, res) => {
  try {
    const [items] = await db.query(
      `SELECT p.name, p.price, p.stock, c.qty
       FROM cart_items c JOIN products p ON p.id = c.product_id
       WHERE c.user_id = ?`, [req.userId]);
    if (!items.length) return res.status(400).json({ error: 'Your cart is empty' });
    for (const i of items)
      if (i.qty > i.stock) return res.status(400).json({ error: `Only ${i.stock} left of ${i.name}` });

    if (!useStripe) {
      const id = 'mock_' + crypto.randomBytes(12).toString('hex');
      mockSessions[id] = { userId: String(req.userId), paid: false };
      return res.json({ url: `/mock-pay.html?session_id=${id}` });
    }
    const base = `${req.protocol}://${req.get('host')}`;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: items.map((i) => ({
        price_data: {
          currency: 'usd',
          product_data: { name: i.name },
          unit_amount: Math.round(Number(i.price) * 100),
        },
        quantity: i.qty,
      })),
      metadata: { user_id: String(req.userId) },
      success_url: `${base}/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/`,
    });
    res.json({ url: session.url });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Could not start checkout. Check your Stripe key' });
  }
});

app.post('/api/checkout/confirm', auth, async (req, res) => {
  const sessionId = req.body.session_id;
  if (!sessionId) return res.status(400).json({ error: 'Missing session id' });

  let conn;
  try {
    let session;
    if (!useStripe) {
      const m = mockSessions[sessionId];
      if (!m) return res.status(404).json({ error: 'Payment session not found' });
      session = { metadata: { user_id: m.userId }, payment_status: m.paid ? 'paid' : 'unpaid' };
    } else {
      session = await stripe.checkout.sessions.retrieve(sessionId);
    }
    if (session.metadata.user_id !== String(req.userId))
      return res.status(403).json({ error: 'This order belongs to another account' });
    if (session.payment_status !== 'paid')
      return res.status(402).json({ error: 'Payment not completed' });

    const [existing] = await db.query('SELECT id, total FROM orders WHERE stripe_session_id = ?', [sessionId]);
    if (existing.length) return res.json({ ok: true, orderId: existing[0].id, total: existing[0].total });

    conn = await db.getConnection();
    await conn.beginTransaction();

    const [items] = await conn.query(
      `SELECT c.product_id, c.qty, p.price
       FROM cart_items c JOIN products p ON p.id = c.product_id
       WHERE c.user_id = ?`, [req.userId]);
    if (!items.length) throw new Error('Cart is empty');

    let total = 0;
    for (const i of items) {
      const [u] = await conn.query(
        'UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?',
        [i.qty, i.product_id, i.qty]);
      if (u.affectedRows === 0) throw new Error('Out of stock');
      total += Number(i.price) * i.qty;
    }

    const [o] = await conn.query(
      'INSERT INTO orders (user_id, total, stripe_session_id) VALUES (?, ?, ?)',
      [req.userId, total.toFixed(2), sessionId]);
    for (const i of items)
      await conn.query('INSERT INTO order_items (order_id, product_id, qty, price) VALUES (?, ?, ?, ?)',
        [o.insertId, i.product_id, i.qty, i.price]);
    await conn.query('DELETE FROM cart_items WHERE user_id = ?', [req.userId]);

    await conn.commit();
    res.json({ ok: true, orderId: o.insertId, total: total.toFixed(2) });
  } catch (e) {
    if (conn) await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') return res.json({ ok: true, already: true });
    console.error(e);
    res.status(500).json({ error: 'Could not finish the order: ' + e.message });
  } finally {
    if (conn) conn.release();
  }
});

app.post('/api/mock-pay', auth, (req, res) => {
  const { session_id, card } = req.body;
  const m = mockSessions[session_id];
  if (useStripe || !m || m.userId !== String(req.userId))
    return res.status(404).json({ error: 'Payment session not found' });
  if (String(card || '').replace(/\s/g, '') !== '4242424242424242')
    return res.status(402).json({ error: 'Card declined. Use the test card 4242 4242 4242 4242' });
  m.paid = true;
  res.json({ ok: true, redirect: `/success.html?session_id=${session_id}` });
});

initDb()
  .then(() => app.listen(PORT, '0.0.0.0', () => {
    console.log(`Shopverse running at ${BASE_URL}`);
    const nets = require('os').networkInterfaces();
    for (const list of Object.values(nets))
      for (const n of list)
        if (n.family === 'IPv4' && !n.internal)
          console.log(`Others on your Wi-Fi can open: http://${n.address}:${PORT}`);
  }))
  .catch((e) => {
    console.error('Startup failed. Is MySQL running in XAMPP?', e.message);
    process.exit(1);
  });