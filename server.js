require('dotenv').config();
const cors = require('cors');
const requireAuth = require('./authMiddleware');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const express = require('express');
const pool = require('./db');
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(cors());

// Create a short link
// Create a short link (now requires login)
app.post('/api/links', requireAuth, async (req, res) => {
  const { originalUrl } = req.body;

  if (!originalUrl) {
    return res.status(400).json({ error: 'originalUrl is required' });
  }

  const shortCode = Math.random().toString(36).substring(2, 8);

  try {
    await pool.query(
      'INSERT INTO links (short_code, original_url, user_id) VALUES ($1, $2, $3)',
      [shortCode, originalUrl, req.userId]
    );
    res.json({ shortUrl: `http://localhost:3000/${shortCode}` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// Sign up a new user
app.post('/api/auth/signup', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
      [email, passwordHash]
    );

    const user = result.rows[0];
    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });

    res.json({ token, user: { id: user.id, email: user.email } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// Log in an existing user
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = result.rows[0];
    const passwordMatches = await bcrypt.compare(password, user.password_hash);

    if (!passwordMatches) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });

    res.json({ token, user: { id: user.id, email: user.email } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// Redirect using the short code + log the click
app.get('/:code', async (req, res) => {
  try {
    // 1. Find the link (need id + original_url now, not just the URL)
    const linkResult = await pool.query(
      'SELECT id, original_url FROM links WHERE short_code = $1',
      [req.params.code]
    );

    if (linkResult.rows.length === 0) {
      return res.status(404).send('Link not found');
    }

    const link = linkResult.rows[0];

    // 2. Redirect immediately (don't make the user wait for logging)
    res.redirect(link.original_url);

    // 3. Log the click AFTER responding (fire-and-forget)
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'];
    const referrer = req.headers['referer'] || null;

    pool.query(
      'INSERT INTO clicks (link_id, ip_address, user_agent, referrer) VALUES ($1, $2, $3, $4)',
      [link.id, ip, userAgent, referrer]
    ).catch(err => console.error('Failed to log click:', err));

  } catch (err) {
    console.error(err);
    res.status(500).send('Something went wrong');
  }
});

app.get('/api/links', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, short_code, original_url, created_at FROM links WHERE user_id = $1 ORDER BY created_at DESC',
      [req.userId]
    );
    res.json({ links: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// Get analytics for a specific short link
app.get('/api/links/:code/analytics', requireAuth, async (req, res) => {
  try {
    // 1. Find the link
    const linkResult = await pool.query(
  'SELECT id, original_url, short_code, created_at FROM links WHERE short_code = $1 AND user_id = $2',
  [req.params.code, req.userId]
);

    if (linkResult.rows.length === 0) {
      return res.status(404).json({ error: 'Link not found' });
    }

    const link = linkResult.rows[0];

    // 2. Total click count
    const totalResult = await pool.query(
      'SELECT COUNT(*) FROM clicks WHERE link_id = $1',
      [link.id]
    );
    const totalClicks = parseInt(totalResult.rows[0].count);

    // 3. Clicks over time (grouped by day)
    const overTimeResult = await pool.query(
      `SELECT DATE(clicked_at) as day, COUNT(*) as clicks
       FROM clicks
       WHERE link_id = $1
       GROUP BY day
       ORDER BY day`,
      [link.id]
    );

    // 4. Send it all back as one JSON response
    res.json({
      link: {
        shortCode: link.short_code,
        originalUrl: link.original_url,
        createdAt: link.created_at,
      },
      totalClicks,
      clicksOverTime: overTimeResult.rows,
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});