require("dotenv").config();
console.log("Loaded DB:", process.env.DB_NAME);

const express = require("express");
const app = express();
const cors = require("cors");
const mysql = require("mysql2/promise");
const multer = require("multer");
const nodemailer = require("nodemailer");
const path = require("path");
const fs = require("fs");
const http = require("http");
const { Server } = require("socket.io");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const { OpenAI } = require("openai");
const { GoogleGenerativeAI } = require("@google/generative-ai");

const PORT = process.env.PORT || 5000;
const SALT_ROUNDS = 10;

// Initialize AI Assistants
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || "",
});

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");

// ===============================
// Create uploads folder
// ===============================
if (!fs.existsSync("uploads")) {
  fs.mkdirSync("uploads");
}

// ===============================
// File upload config
// ===============================
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, "uploads/"),
  filename: (req, file, cb) =>
    cb(null, Date.now() + "-" + Math.round(Math.random() * 1e9) + path.extname(file.originalname))
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB
});

// ===============================
// Middleware
// ===============================
app.use(cors({ origin: "*", methods: ["GET", "POST", "PUT", "DELETE"] }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Cache control
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// Expose uploads (images)
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// ===============================
// MySQL Connection Pool
// ===============================
const db = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "auction_db",
  waitForConnections: true,
  connectionLimit: 10,
});

db.getConnection()
  .then(async (c) => {
    const [dbName] = await c.query("SELECT DATABASE()");
    console.log("🚨 Connected to Database:", dbName[0]['DATABASE()']);

    // Auto-update schema for profile and admin privileges
    const profileColumns = [
      "ALTER TABLE users ADD COLUMN is_blocked BOOLEAN DEFAULT FALSE",
      "ALTER TABLE users ADD COLUMN is_verified_seller BOOLEAN DEFAULT FALSE",
      "ALTER TABLE users ADD COLUMN role VARCHAR(20) DEFAULT 'buyer'",
      "ALTER TABLE users ADD COLUMN bio TEXT",
      "ALTER TABLE users ADD COLUMN address TEXT",
      "ALTER TABLE users ADD COLUMN city VARCHAR(100)",
      "ALTER TABLE users ADD COLUMN state VARCHAR(100)",
      "ALTER TABLE users ADD COLUMN zip VARCHAR(20)"
    ];

    for (const sql of profileColumns) {
      try {
        await c.query(sql);
      } catch (err) {
        // Ignore duplicate column errors
      }
    }
    console.log("✅ Schema check completed for users table");

    // One-time cleanup: reset any users stuck with is_blocked=1 from old broken code
    // (New block = permanent delete, so is_blocked=1 in DB is bad leftover data)
    try {
      const [stuck] = await c.query("SELECT COUNT(*) as count FROM users WHERE is_blocked = 1");
      if (stuck[0].count > 0) {
        await c.query("UPDATE users SET is_blocked = 0 WHERE is_blocked = 1");
        console.log(`✅ Reset ${stuck[0].count} stuck-blocked user(s) to Active`);
      }
    } catch (err) {
      console.warn("⚠️ Could not reset blocked users:", err.message);
    }

    try {
      await c.query("ALTER TABLE products ADD COLUMN is_approved BOOLEAN DEFAULT TRUE"); // Existing products approved
      await c.query("ALTER TABLE products ADD COLUMN is_paid BOOLEAN DEFAULT FALSE");
      await c.query("ALTER TABLE products ADD COLUMN brand VARCHAR(100)");
      await c.query("ALTER TABLE products ADD COLUMN product_condition VARCHAR(50) DEFAULT 'New'");
      await c.query("ALTER TABLE products ADD COLUMN mrp DECIMAL(10,2)");
      console.log("✅ Admin, Payment & Brand columns added to products table");
    } catch (err) {
      if (err.code !== 'ER_DUP_COLUMN_NAMES') console.warn("⚠️ Schema update warning:", err.message);
    }

    // System Logs Table
    try {
      await c.query(`
        CREATE TABLE IF NOT EXISTS system_logs (
          id INT AUTO_INCREMENT PRIMARY KEY,
          action VARCHAR(255),
          admin_user VARCHAR(100),
          details TEXT,
          timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      console.log("✅ Table 'system_logs' ready");
    } catch (err) {
      console.warn("⚠️ System logs table warning:", err.message);
    }

    // Announcements Table
    try {
      await c.query(`
        CREATE TABLE IF NOT EXISTS announcements (
          id INT AUTO_INCREMENT PRIMARY KEY,
          message TEXT,
          target_role VARCHAR(50),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      console.log("✅ Table 'announcements' ready");
    } catch (err) {
      console.warn("⚠️ Announcements table warning:", err.message);
    }

    // Product Images Table for Multi-Image Support
    try {
      await c.query(`
        CREATE TABLE IF NOT EXISTS product_images (
          id INT AUTO_INCREMENT PRIMARY KEY,
          product_id VARCHAR(50) NOT NULL,
          image_url TEXT NOT NULL,
          display_order INT DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
          INDEX idx_product_id (product_id)
        )
      `);
      console.log("✅ Table 'product_images' ready");

      // Migrate existing products with single images to the new schema
      const [existingProducts] = await c.query(`
        SELECT id, image FROM products WHERE image IS NOT NULL AND image != ''
      `);

      for (const product of existingProducts) {
        const [existingImages] = await c.query(
          "SELECT id FROM product_images WHERE product_id=? LIMIT 1",
          [product.id]
        );

        // Only migrate if no images exist for this product
        if (existingImages.length === 0) {
          await c.query(
            "INSERT INTO product_images (product_id, image_url, display_order) VALUES (?, ?, 0)",
            [product.id, product.image]
          );
        }
      }

      if (existingProducts.length > 0) {
        console.log(`✅ Migrated ${existingProducts.length} existing product images`);
      }
    } catch (err) {
      console.warn("⚠️ Product images table warning:", err.message);
    }

    // Support Tickets Table
    try {
      await c.query(`
        CREATE TABLE IF NOT EXISTS support_tickets (
          id INT AUTO_INCREMENT PRIMARY KEY,
          user_id INT,
          full_name VARCHAR(100),
          username VARCHAR(100),
          email VARCHAR(100),
          category VARCHAR(100),
          message TEXT,
          status VARCHAR(20) DEFAULT 'Open',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      console.log("✅ Table 'support_tickets' ready");
    } catch (err) {
      console.warn("⚠️ Support tickets table warning:", err.message);
    }

    c.release();
  })
  .catch((e) => console.log("❌ DB Error:", e));


// ... (Email Transporter code remains) ...

// ===============================
// ROUTES: SUPPORT & HELP DESK
// ===============================

// Submit Support Ticket
app.post("/api/support", async (req, res) => {
  const { category, message, username } = req.body;

  try {
    // Fetch user details mostly for email/fullname
    const [users] = await db.query("SELECT * FROM users WHERE username=?", [username]);
    let user = users[0] || {};

    await db.query(
      "INSERT INTO support_tickets (user_id, full_name, username, email, category, message) VALUES (?, ?, ?, ?, ?, ?)",
      [user.id || 0, user.full_name || 'Guest', username || 'Guest', user.email || '', category, message]
    );

    res.json({ success: true, message: "Ticket raised successfully" });
  } catch (err) {
    console.error("Support Ticket Error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: Get All Tickets
app.get("/api/admin/support", async (req, res) => {
  try {
    const [rows] = await db.query("SELECT * FROM support_tickets ORDER BY created_at DESC");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Update Ticket Status
app.put("/api/admin/support/:id", async (req, res) => {
  const { status } = req.body;
  try {
    await db.query("UPDATE support_tickets SET status=? WHERE id=?", [status, req.params.id]);
    res.json({ success: true, message: "Ticket status updated" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===============================
// Email Transporter (nodemailer)
// ===============================
const mail = nodemailer.createTransport({

  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

// verify transporter (optional)
mail.verify().then(() => console.log("✅ Mail transporter ready")).catch((e) => {
  console.warn("⚠️ Mail transporter warning:", e.message);
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

// ⭐ Correct Socket.io code starts here
const onlineUsers = {};

io.on("connection", (socket) => {
  console.log("🔌 Client connected:", socket.id);

  socket.on("userOnline", async (username) => {
    if (!username) return;

    onlineUsers[username] = socket.id;
    await db.query("UPDATE users SET is_online=1, last_activity=NOW() WHERE username=?", [username]);
    console.log(`🟢 ${username} is ONLINE`);
  });

  socket.on("disconnect", async () => {
    const username = Object.keys(onlineUsers).find(
      key => onlineUsers[key] === socket.id
    );

    if (username) {
      delete onlineUsers[username];
      await db.query("UPDATE users SET is_online=0 WHERE username=?", [username]);
      console.log(`🔴 ${username} is OFFLINE`);
    }

    console.log("❌ Client disconnected:", socket.id);
  });
});


// ===============================
// Temporary stores (in-memory)
// ===============================
const signupStore = {};
const otpStore = {};
const paymentOtpStore = {}; // New store for payment OTPs

// ===============================
// Helper: send OTP email
// ===============================
async function sendOtpEmail(email, otp) {
  const text = `Your AuctionHub OTP is ${otp}. It is valid for 10 minutes.`;
  console.log(`\n=========================================`);
  console.log(`🔐 LOCAL DEV OTP FOR ${email}: ${otp} `);
  console.log(`=========================================\n`);
  
  try {
    await mail.sendMail({
      from: `"AuctionHub" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: "AuctionHub OTP Verification",
      text
    });
  } catch (err) {
    console.warn("⚠️ Mail configuration issue:", err.message);
    console.warn("⚠️ Bypassing email sending. Please use the OTP printed above.");
  }
}

// ===============================
// ROUTES: AUTH (Signup / OTP / Login / Set role)
// ===============================

// --- Signup: receive full_name, username, email, phone, password, confirmPassword
app.post("/api/auth/signup", async (req, res) => {
  try {
    const { full_name, username, email, phone, password, confirmPassword } = req.body;

    // Strict backend validation
    if (!full_name || !username || !email || !phone || !password || !confirmPassword) {
      return res.json({ success: false, message: "All fields are required" });
    }

    if (password !== confirmPassword) {
      return res.json({ success: false, message: "Passwords do not match" });
    }

    // Check if username or email already exists in DB
    const [existing] = await db.query("SELECT id FROM users WHERE username=? OR email=?", [username, email]);
    if (existing.length > 0) {
      return res.json({ success: false, message: "Username or email already registered" });
    }

    // Create OTP and store temporary signup data
    const otp = Math.floor(100000 + Math.random() * 900000);
    const createdAt = Date.now();

    signupStore[email] = {
      full_name,
      username,
      email,
      phone: phone || null,
      password,
      otp,
      createdAt
    };
    otpStore[email] = otp;

    // Send OTP email
    try {
      await sendOtpEmail(email, otp);
    } catch (mailErr) {
      console.error("Mail send error:", mailErr);
      return res.json({ success: false, message: "Failed to send OTP. Check mail config." });
    }

    res.json({
      success: true,
      message: "OTP sent to email. Please verify.",
      next: "/verify-otp.html",
      username,
      email
    });
  } catch (err) {
    console.error("Signup error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// --- Resend OTP
app.post("/api/auth/resend-otp", async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !signupStore[email]) {
      return res.json({ success: false, message: "No signup process found for this email" });
    }

    const otp = Math.floor(100000 + Math.random() * 900000);
    signupStore[email].otp = otp;
    signupStore[email].createdAt = Date.now();
    otpStore[email] = otp;

    try {
      await sendOtpEmail(email, otp);
      return res.json({ success: true, message: "OTP resent" });
    } catch (e) {
      console.error("Resend OTP error:", e);
      return res.json({ success: false, message: "Failed to resend OTP" });
    }
  } catch (err) {
    console.error("Resend OTP server error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// --- Verify OTP -> create user in DB
app.post("/api/auth/verify-otp", async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) return res.json({ success: false, message: "Missing data" });

    const entry = signupStore[email];
    if (!entry) return res.json({ success: false, message: "No signup found for this email" });

    // Optional: OTP expiry (10 minutes)
    const age = Date.now() - (entry.createdAt || 0);
    if (age > 10 * 60 * 1000) {
      delete signupStore[email];
      delete otpStore[email];
      return res.json({ success: false, message: "OTP expired. Please signup again." });
    }

    if (String(entry.otp) !== String(otp)) {
      return res.json({ success: false, message: "Invalid OTP" });
    }

    // Hash password and insert into DB
    const passwordHash = await bcrypt.hash(entry.password, SALT_ROUNDS);

    try {
      await db.query(
        "INSERT INTO users (full_name, username, email, phone, password) VALUES (?,?,?,?,?)",
        [entry.full_name, entry.username, entry.email, entry.phone, passwordHash]
      );
    } catch (dbErr) {
      console.error("DB insert user error:", dbErr);
      return res.json({ success: false, message: "Failed to create user (maybe username/email exists)" });
    }

    // cleanup
    delete signupStore[email];
    delete otpStore[email];

    // Fetch the newly created user to return to frontend
    const [[user]] = await db.query(
      "SELECT id, full_name, username, email, phone FROM users WHERE username = ?",
      [entry.username]
    );

    res.json({
      success: true,
      message: "Signup complete",
      user: {
        id: user.id,
        fullName: user.full_name,
        username: user.username,
        email: user.email,
        phone: user.phone
      },
      next: "/role.html"
    });
  } catch (err) {
    console.error("Verify OTP error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ===============================
// LOGIN (username + password)
// ===============================
app.post("/api/auth/login", async (req, res) => {
  try {
    const { username, password } = req.body;

    const [rows] = await db.query(
      "SELECT * FROM users WHERE username=?",
      [username]
    );

    if (rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: "Invalid username or password"
      });
    }

    const user = rows[0];

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid username or password"
      });
    }

    // ✅ LOGIN SUCCESS
    res.json({
      success: true,
      username: user.username,
      full_name: user.full_name,
      email: user.email,
      next: "/buyer.html"
    });

  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});




// ===============================
// SET ROLE (buyer/seller)
// ===============================
app.post("/api/auth/set-role", async (req, res) => {
  const { username, role } = req.body;
  if (!username || !role) {
    return res.json({ success: false, message: "Missing data" });
  }

  const allowedRoles = ["buyer", "seller"];
  if (!allowedRoles.includes(role)) {
    return res.json({ success: false, message: "Invalid role" });
  }

  try {
    await db.query("UPDATE users SET role = ? WHERE username = ?", [role, username]);
    const nextPage = role === "buyer" ? "/buyer.html" : "/seller.html";
    return res.json({ success: true, next: nextPage });
  } catch (err) {
    console.error("Set role error:", err);
    return res.status(500).json({ success: false, message: "Failed to save role" });
  }
});

// ===============================
// ADMIN LOGIN
// ===============================
const ADMIN_CREDENTIALS = {
  username: process.env.ADMIN_USERNAME || "admin",
  password: process.env.ADMIN_PASSWORD || "admin123"
};

app.post("/api/auth/admin-login", (req, res) => {
  const { username, password } = req.body;
  if (username === ADMIN_CREDENTIALS.username && password === ADMIN_CREDENTIALS.password) {
    return res.json({ success: true, message: "Admin authenticated" });
  } else {
    return res.json({ success: false, message: "Invalid admin credentials" });
  }
});

// ===============================
// ADMIN MANAGEMENT ENDPOINTS
// ===============================

// Get all users (Admin) moved to end for consolidation


// Block/Delete user moved to end for consolidation


// Verify seller moved for consolidation


// Self-delete user account (Sign Out permanently)
app.delete("/api/user/:username/delete", async (req, res) => {
  try {
    const { username } = req.params;
    console.log(`User self-deletion requested for: ${username}`);

    // Delete all bids placed BY this user
    await db.query("DELETE FROM bid_history WHERE user = ?", [username]);

    // Delete all proxy bids placed BY this user
    try {
      await db.query("DELETE FROM proxy_bids WHERE username = ?", [username]);
    } catch (e) { /* proxy_bids table may not exist */ }

    // Get all products owned by this user
    const [userProducts] = await db.query("SELECT id FROM products WHERE seller_name = ?", [username]);
    const productIds = userProducts.map(p => p.id);

    if (productIds.length > 0) {
      await db.query(`DELETE FROM bid_history WHERE product_id IN (?)`, [productIds]);
      try {
        await db.query(`DELETE FROM proxy_bids WHERE product_id IN (?)`, [productIds]);
      } catch (e) { /* skip */ }
    }

    // Delete all products listed by this user
    await db.query("DELETE FROM products WHERE seller_name = ?", [username]);

    // Delete all wishlist entries
    try {
      await db.query("DELETE FROM wishlist WHERE username = ?", [username]);
    } catch (e) { /* skip */ }

    // Delete support tickets
    await db.query("DELETE FROM support_tickets WHERE username = ?", [username]);

    // Finally, delete the user account
    await db.query("DELETE FROM users WHERE username = ?", [username]);

    await db.query(
      "INSERT INTO system_logs (action, admin_user, details) VALUES (?, ?, ?)",
      ["USER_SELF_DELETED", "system", `User ${username} permanently signed out and deleted account`]
    );

    res.json({ success: true, message: "Account entirely removed." });
  } catch (err) {
    console.error("Self-delete error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin stats moved for consolidation


// Admin logs moved for consolidation


// Admin recent bids moved for consolidation


// Admin approve product moved for consolidation


// Admin edit product moved for consolidation


// Admin delete product moved for consolidation


// Restart auction
app.post("/api/admin/restart", async (req, res) => {
  try {
    const { productId } = req.body;

    const newEndTime = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours from now
    const formattedEndTime = newEndTime.toISOString().slice(0, 19).replace('T', ' ');

    await db.query(
      "UPDATE products SET end_time = ?, winner = NULL WHERE id = ?",
      [formattedEndTime, productId]
    );

    res.json({ success: true });
  } catch (err) {
    console.error("Restart auction error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Extend auction
app.post("/api/admin/extend", async (req, res) => {
  try {
    const { productId, minutes } = req.body;

    await db.query(
      "UPDATE products SET end_time = DATE_ADD(end_time, INTERVAL ? MINUTE) WHERE id = ?",
      [minutes, productId]
    );

    res.json({ success: true });
  } catch (err) {
    console.error("Extend auction error:", err);
    res.status(500).json({ error: err.message });
  }
});

// End auction now
app.post("/api/admin/end-now", async (req, res) => {
  try {
    const { productId } = req.body;

    await db.query(
      "UPDATE products SET end_time = NOW() WHERE id = ?",
      [productId]
    );

    res.json({ success: true });
  } catch (err) {
    console.error("End auction error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Sales Reports
app.get("/api/admin/reports/sales/:period", async (req, res) => {
  try {
    const { period } = req.params;

    // Determine date range based on period
    let days;
    if (period === 'daily') {
      days = 1;
    } else if (period === 'weekly') {
      days = 7;
    } else {
      return res.status(400).json({ error: "Invalid period. Use 'daily' or 'weekly'." });
    }

    // Query bid history within the date range (won bids = completed sales)
    const [rows] = await db.query(`
      SELECT 
        DATE(bh.time) AS date,
        COUNT(*) AS sales,
        COALESCE(SUM(bh.amount), 0) AS revenue
      FROM bid_history bh
      INNER JOIN products p ON bh.product_id = p.id
      WHERE bh.time >= DATE_SUB(NOW(), INTERVAL ? DAY)
        AND p.winner IS NOT NULL
        AND p.winner = bh.user
      GROUP BY DATE(bh.time)
      ORDER BY date ASC
    `, [days]);

    // Also get overall summary for this period
    const [[summary]] = await db.query(`
      SELECT 
        COUNT(*) AS total_sales,
        COALESCE(SUM(bh.amount), 0) AS total_revenue,
        COALESCE(AVG(bh.amount), 0) AS avg_sale
      FROM bid_history bh
      INNER JOIN products p ON bh.product_id = p.id
      WHERE bh.time >= DATE_SUB(NOW(), INTERVAL ? DAY)
        AND p.winner IS NOT NULL
        AND p.winner = bh.user
    `, [days]);

    res.json({
      period,
      summary: {
        total_sales: summary.total_sales || 0,
        total_revenue: parseFloat(summary.total_revenue || 0).toFixed(2),
        avg_sale: parseFloat(summary.avg_sale || 0).toFixed(2)
      },
      dailyBreakdown: rows.map(r => ({
        date: r.date,
        sales: r.sales,
        revenue: parseFloat(r.revenue || 0).toFixed(2)
      }))
    });
  } catch (err) {
    console.error("Sales report error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Admin announcements moved for consolidation


// Admin sales reports moved for consolidation



// ===============================
// PRODUCT & BIDDING APIS
// ===============================

// GET all products
app.get("/api/products", async (req, res) => {
  try {
    const isAdmin = req.query.admin === 'true';
    const query = isAdmin
      ? `SELECT p.*, u.is_verified, DATE_FORMAT(p.end_time, "%Y-%m-%d %H:%i:%s") AS end_time 
         FROM products p LEFT JOIN users u ON p.seller_name = u.username ORDER BY p.end_time ASC`
      : `SELECT p.*, u.is_verified, DATE_FORMAT(p.end_time, "%Y-%m-%d %H:%i:%s") AS end_time 
         FROM products p LEFT JOIN users u ON p.seller_name = u.username WHERE p.is_approved = 1 ORDER BY p.end_time ASC`;

    const [rows] = await db.query(query);

    // Fetch all images and specifications for each product
    for (const product of rows) {
      // Fetch images
      const [images] = await db.query(
        "SELECT image_url, display_order FROM product_images WHERE product_id=? ORDER BY display_order ASC",
        [product.id]
      );
      product.images = images.map(img => img.image_url);

      // Set the first image as the main image for backward compatibility
      if (product.images.length > 0 && !product.image) {
        product.image = product.images[0];
      }

      // Fetch specifications
      const [specs] = await db.query(
        "SELECT spec_text FROM product_specs WHERE product_id=? ORDER BY id ASC",
        [product.id]
      );
      product.specifications = specs.map(s => s.spec_text);
    }

    res.setHeader("Cache-Control", "no-store");
    res.json(rows);
  } catch (err) {
    console.error("Get products error:", err);
    res.status(500).json({ error: err.message });
  }
});

// POST new product - Updated to support multiple images
app.post("/api/products", upload.array('images', 5), async (req, res) => {
  console.log("POST /api/products received");
  console.log("Body:", req.body);
  console.log("Files:", req.files);

  try {
    const { title, category, start_bid, end_time, seller_name, seller_rating, description, specs, imageUrls } = req.body;

    if (!title || !category || !start_bid || !end_time || !seller_name || !seller_rating || !description) {
      console.error("Missing fields:", { title, category, start_bid, end_time, seller_name, seller_rating, description });
      return res.status(400).json({ success: false, message: "All required fields must be filled" });
    }

    // Auto-generate sequential ID
    const [idRows] = await db.query("SELECT id FROM products");
    let maxId = 0;
    idRows.forEach(row => {
      const num = parseInt(row.id.replace('p', ''));
      if (!isNaN(num) && num > maxId) {
        maxId = num;
      }
    });
    const newId = 'p' + (maxId + 1);
    console.log("Generated New Product ID:", newId);

    const finalId = newId;

    // Collect all image URLs (from uploaded files and/or URLs)
    const imageUrlsArray = [];

    // Process uploaded files
    if (req.files && req.files.length > 0) {
      req.files.forEach(file => {
        imageUrlsArray.push(`/uploads/${file.filename}`);
      });
    }

    // Process image URLs from form (if any)
    if (imageUrls) {
      try {
        const urls = JSON.parse(imageUrls);
        if (Array.isArray(urls)) {
          imageUrlsArray.push(...urls.filter(url => url && url.trim()));
        }
      } catch (e) {
        // If it's a single URL string
        if (imageUrls.trim()) {
          imageUrlsArray.push(imageUrls.trim());
        }
      }
    }

    // Fallback for backward compatibility (single image field)
    if (imageUrlsArray.length === 0 && req.body.imageUrl) {
      imageUrlsArray.push(req.body.imageUrl);
    }

    if (imageUrlsArray.length === 0) {
      console.error("No images provided");
      return res.status(400).json({ success: false, message: "At least one image is required" });
    }

    // Limit to 5 images
    const finalImages = imageUrlsArray.slice(0, 5);
    const primaryImage = finalImages[0]; // First image is primary

    // Format proper MySQL datetime
    const formattedEndTime = end_time.replace("T", " ");

    console.log("Inserting product into DB:", finalId);
    await db.query(`
      INSERT INTO products (id, title, category, image, start_bid, current_bid, total_bids, 
                            end_time, seller_name, seller_rating, description, winner, is_approved)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, NULL, 1)
    `, [finalId, title, category, primaryImage, start_bid, start_bid, formattedEndTime, seller_name, seller_rating, description]);

    // Insert all images into product_images table
    for (let i = 0; i < finalImages.length; i++) {
      await db.query(
        "INSERT INTO product_images (product_id, image_url, display_order) VALUES (?, ?, ?)",
        [finalId, finalImages[i], i]
      );
    }
    console.log(`✅ Inserted ${finalImages.length} images for product ${finalId}`);

    if (specs) {
      console.log("Inserting specs:", specs);
      const specsArray = JSON.parse(specs);
      for (const spec of specsArray) {
        await db.query("INSERT INTO product_specs (product_id, spec_text) VALUES (?, ?)", [finalId, spec]);
      }
    }

    io.emit("newProductAdded", { productId: finalId });
    console.log("Product created successfully:", finalId);
    res.json({ success: true, message: "Product listed successfully", productId: finalId });

  } catch (err) {
    console.error("Create product error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin product approval moved for consolidation


// GET single product
app.get("/api/product/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const [productRows] = await db.query(`
      SELECT p.*, u.is_verified 
      FROM products p
      LEFT JOIN users u ON p.seller_name = u.username
      WHERE p.id=?
    `, [id]);

    if (!productRows.length) return res.status(404).json({ message: "Not found" });

    const product = productRows[0];

    // Fetch all images for this product
    const [images] = await db.query(
      "SELECT image_url FROM product_images WHERE product_id=? ORDER BY display_order ASC",
      [id]
    );
    product.images = images.map(img => img.image_url);

    const [specs] = await db.query("SELECT spec_text FROM product_specs WHERE product_id=?", [id]);
    const [history] = await db.query("SELECT user,amount,time FROM bid_history WHERE product_id=? ORDER BY time DESC", [id]);

    res.json({ product, specs, history });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PLACE BID (Enhanced with Proxy Bidding and Transaction for Multi-User Concurrency)
app.post("/api/bid", async (req, res) => {
  const connection = await db.getConnection();
  try {
    const { productId, bidAmount: incomingBid, user, isMaxBid } = req.body;
    let finalWinner = user;
    let finalAmount = Number(incomingBid);

    await connection.beginTransaction();

    // 1. Fetch Product with Lock (FOR UPDATE) to prevent concurrent modifications
    const [rows] = await connection.query("SELECT current_bid, end_time, total_bids FROM products WHERE id=? FOR UPDATE", [productId]);
    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ message: "Not found" });
    }
    const product = rows[0];

    if (new Date(product.end_time) < new Date()) {
      await connection.rollback();
      return res.status(400).json({ message: "Auction ended" });
    }

    // 2. Handle Proxy Registration
    if (isMaxBid) {
      await connection.query(`
        INSERT INTO proxy_bids (product_id, username, max_amount) 
        VALUES (?,?,?) 
        ON DUPLICATE KEY UPDATE max_amount=?
      `, [productId, user, incomingBid, incomingBid]);
    } else {
      if (finalAmount <= product.current_bid) {
        await connection.rollback();
        return res.status(400).json({ message: "Higher bid required" });
      }
    }

    // 3. Resolve Proxies
    const [proxies] = await connection.query(
      "SELECT username, max_amount FROM proxy_bids WHERE product_id=? ORDER BY max_amount DESC LIMIT 2",
      [productId]
    );

    if (proxies.length > 0) {
      const topProxy = proxies[0];
      const secondProxy = proxies[1];

      if (topProxy.username !== user) {
        // Someone else has a higher max bid than the incoming manual bid
        if (topProxy.max_amount >= finalAmount) {
          finalWinner = topProxy.username;
          finalAmount = Math.min(topProxy.max_amount, finalAmount + 1);
        }
      } else {
        // Current user is the top proxy holder
        if (secondProxy && secondProxy.max_amount >= finalAmount) {
          finalAmount = Math.min(topProxy.max_amount, secondProxy.max_amount + 1);
        } else {
          // No other proxy to compete with, start at manual bid or current + 1
          finalAmount = Math.max(finalAmount, product.current_bid + 1);
        }
      }
    }

    // 4. Record Bid History
    await connection.query("INSERT INTO bid_history (product_id, user, amount) VALUES (?,?,?)", [productId, finalWinner, finalAmount]);

    // 5. Anti-Sniping (Soft Close)
    const endTime = new Date(product.end_time);
    const timeRemainingSecs = (endTime - new Date()) / 1000;
    let mysqlEndTime = null;

    if (timeRemainingSecs < 60 && timeRemainingSecs > 0) {
      const newEndTime = new Date(endTime.getTime() + 2 * 60 * 1000);
      mysqlEndTime = newEndTime.toISOString().slice(0, 19).replace('T', ' ');
      await connection.query("UPDATE products SET end_time=? WHERE id=?", [mysqlEndTime, productId]);
      console.log(`⏰ Anti-Sniping: Auction #${productId} extended to ${mysqlEndTime}`);
    }

    // 6. Update Product
    const newTotalBids = (product.total_bids || 0) + 1;
    await connection.query("UPDATE products SET current_bid=?, total_bids=? WHERE id=?", [finalAmount, newTotalBids, productId]);

    // Commit transaction
    await connection.commit();

    // 7. Emit updates via Socket.IO (outside transaction)
    if (mysqlEndTime) {
      io.emit("timeExtended", { productId, newEndTime: mysqlEndTime });
    }

    const [updatedRows] = await db.query("SELECT * FROM products WHERE id=?", [productId]);
    if (updatedRows.length > 0) {
      io.emit("bidPlaced", {
        productId,
        amount: finalAmount,
        user: finalWinner,
        totalBids: newTotalBids
      });
      io.emit("productUpdated", updatedRows[0]);
    }

    res.json({ success: true, message: "Bid processed", amount: finalAmount, winner: finalWinner });

  } catch (err) {
    await connection.rollback();
    console.error("Bid API Error:", err);
    res.status(500).json({ error: err.message });
  } finally {
    connection.release();
  }
});

// SEND OTP FOR PAYMENT
app.post("/api/payment/send-otp", async (req, res) => {
  const { username } = req.body;
  if (!username) return res.status(400).json({ success: false, message: "Username required" });

  const otp = Math.floor(100000 + Math.random() * 900000); // 6 digit OTP
  paymentOtpStore[username] = {
    otp,
    expires: Date.now() + 5 * 60 * 1000 // 5 mins
  };

  console.log(`\n========================================`);
  console.log(`🔐 SECURITY CODE for ${username}: ${otp}`);
  console.log(`========================================\n`);

  // Try sending email if configured
  if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
    try {
      const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
          user: process.env.EMAIL_USER,
          pass: process.env.EMAIL_PASS
        }
      });

      await transporter.sendMail({
        from: process.env.EMAIL_USER,
        to: "user@example.com", // In a real app, fetch user's email from DB
        subject: "Your Payment OTP",
        text: `Your OTP for payment is: ${otp}. Valid for 5 minutes.`
      });
      console.log(`📧 OTP sent to email for ${username}`);
    } catch (emailErr) {
      console.error("⚠️ Failed to send OTP email:", emailErr.message);
      // Don't fail the request, just log it. The user can see the OTP in console.
    }
  } else {
    console.log("⚠️ Email credentials not found. Check console for OTP.");
  }

  res.json({ success: true, message: "OTP generated. Check email (or console for testing).", otp: otp });
});

// PROCESS PAYMENT
// PROCESS PAYMENT
// PROCESS PAYMENT
app.post("/api/payments", async (req, res) => {
  const { productId, username, amount, otp } = req.body;

  if (!productId || !username || !amount || !otp) {
    return res.status(400).json({ success: false, message: "Missing required fields" });
  }

  // 0. Verify OTP
  const stored = paymentOtpStore[username];
  if (!stored || String(stored.otp) !== String(otp)) {
    return res.status(400).json({ success: false, message: "Invalid or Expired OTP" });
  }
  if (Date.now() > stored.expires) {
    delete paymentOtpStore[username];
    return res.status(400).json({ success: false, message: "OTP Expired" });
  }

  try {
    // 1. Fetch Product Validation Details
    const [rows] = await db.query("SELECT winner, is_paid, current_bid FROM products WHERE id=?", [productId]);

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    const product = rows[0];

    // 2. Validate Winner
    if (product.winner !== username) {
      return res.status(403).json({ success: false, message: "Access Denied: You are not the winner of this auction." });
    }

    // 3. Validate Payment Status
    if (product.is_paid) {
      return res.status(400).json({ success: false, message: "This item has already been paid for." });
    }

    // 4. Validate Amount (Optional strict check)
    // We allow a small margin or just rely on what frontend sends, BUT for security, usually backend recalculates.
    // For this demo, we can just proceed.

    // 5. Process Payment Update
    await db.query("UPDATE products SET is_paid=TRUE WHERE id=?", [productId]);

    // Clear OTP
    delete paymentOtpStore[username];

    console.log(`💰 Payment confirmed: User ${username} paid ₹${amount} for product #${productId}`);

    // Notify all clients to remove this product from view
    io.emit("productPaid", { productId });

    res.json({ success: true, message: "Payment successful", txnId: "TRX" + Date.now() });

  } catch (err) {
    console.error("Payment API Error:", err);
    res.status(500).json({ success: false, message: "Server error during payment processing" });
  }
});

// CHECK IF USER HAS BID ON PRODUCT
app.get("/api/has-bid/:user/:product", async (req, res) => {
  const { user, product } = req.params;
  try {
    const [rows] = await db.query("SELECT 1 FROM bid_history WHERE user=? AND product_id=? LIMIT 1", [user, product]);
    res.json({ hasBid: rows.length > 0 });
  } catch (err) {
    console.error("HasBid Error:", err);
    res.status(500).json({ error: err.message });
  }
});

// GET ALL BIDS OF A USER
app.get("/api/user/:username", async (req, res) => {
  const username = req.params.username;

  try {
    const [[user]] = await db.query(`
            SELECT username, full_name, email, phone, created_at, last_activity, is_online
            FROM users
            WHERE username = ?
        `, [username]);

    const [bids] = await db.query(`
            SELECT amount, product_id, time 
            FROM bid_history 
            WHERE user = ?
            ORDER BY time DESC
        `, [username]);

    const [[{ won }]] = await db.query(`
            SELECT COUNT(*) AS won 
            FROM products 
            WHERE winner = ?
        `, [username]);

    res.json({ user, bids, won });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// UPDATE USER PROFILE
app.put("/api/user/:username", async (req, res) => {
  const username = req.params.username;
  const { full_name, email, phone, bio, address, city, state, zip } = req.body;

  try {
    await db.query(`
      UPDATE users 
      SET full_name=?, email=?, phone=?, bio=?, address=?, city=?, state=?, zip=?
      WHERE username=?
    `, [full_name, email, phone, bio, address, city, state, zip, username]);

    res.json({ success: true, message: "Profile updated successfully" });
  } catch (err) {
    console.error("Update profile error:", err);
    res.status(500).json({ success: false, message: "Failed to update profile", error: err.message });
  }
});


// Admin routes consolidated below


// Admin: Block/Unblock User (Hard Block)
app.put("/api/admin/users/:username/block", async (req, res) => {
  const { username } = req.params;
  const { isBlocked } = req.body;
  try {
    if (isBlocked) {
      const timestamp = Date.now();
      // 1. Redact User Information and Block
      await db.query(`
        UPDATE users 
        SET 
          full_name = 'Blocked User',
          email = ?,
          phone = NULL,
          password = 'REDACTED',
          is_blocked = 1
        WHERE username = ?
      `, [`blocked_${timestamp}_${username}@auctionhub.deleted`, username]);

      // 2. Remove all bids from bid_history
      await db.query("DELETE FROM bid_history WHERE user = ?", [username]);

      // 3. Update products where user was the winner
      await db.query("UPDATE products SET winner = NULL WHERE winner = ?", [username]);

      console.log(`🚫 Hard Blocked user: ${username}. Data redacted and bids removed.`);
      res.json({ success: true, message: `User ${username} has been hard-blocked. All data redacted and bids removed.` });
    } else {
      // Simple unblock (though data is already redacted, this allows them to exist as a blocked entry if needed)
      await db.query("UPDATE users SET is_blocked = 0 WHERE username = ?", [username]);
      res.json({ success: true, message: `User ${username} unblocked.` });
    }
  } catch (err) {
    console.error("Block API Error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: Approve/Reject Product
app.put("/api/admin/products/:id/approve", async (req, res) => {
  const { id } = req.params;
  const { isApproved } = req.body;
  try {
    await db.query("UPDATE products SET is_approved=? WHERE id=?", [isApproved, id]);
    res.json({ success: true, message: `Product ${isApproved ? 'approved' : 'rejected'}: ${id}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Delete/Remove Product
app.delete("/api/admin/products/:id", async (req, res) => {
  const { id } = req.params;
  try {
    await db.query("DELETE FROM products WHERE id=?", [id]);
    await db.query("DELETE FROM bid_history WHERE product_id=?", [id]);
    res.json({ success: true, message: `Product ${id} removed` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Edit Product Details
app.put("/api/admin/products/:id/edit", async (req, res) => {
  const { id } = req.params;
  const { title, price, category, duration } = req.body;
  try {
    await db.query(`
      UPDATE products 
      SET title=?, current_bid=?, category=?, end_time=DATE_ADD(NOW(), INTERVAL ? MINUTE) 
      WHERE id=?
    `, [title, price, category, duration, id]);
    res.json({ success: true, message: `Product ${id} updated` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Sales Reports
app.get("/api/admin/reports/sales/:period", async (req, res) => {
  const { period } = req.params;
  let interval = '1 DAY';
  if (period === 'weekly') interval = '7 DAY';
  if (period === 'overall') interval = '100 YEAR';

  try {
    const [rows] = await db.query(`
      SELECT 
        COUNT(*) as total_sales,
        SUM(current_bid) as total_revenue,
        AVG(current_bid) as avg_sale,
        MAX(current_bid) as highest_sale
      FROM products 
      WHERE winner IS NOT NULL 
      AND end_time >= DATE_SUB(NOW(), INTERVAL ${interval})
    `);

    const [dailyBreakdown] = await db.query(`
      SELECT 
        DATE(end_time) as date,
        COUNT(*) as sales,
        SUM(current_bid) as revenue
      FROM products 
      WHERE winner IS NOT NULL 
      AND end_time >= DATE_SUB(NOW(), INTERVAL ${interval})
      GROUP BY DATE(end_time)
      ORDER BY date DESC
    `);

    res.json({ summary: rows[0], dailyBreakdown });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Announcements
app.post("/api/admin/announcements", async (req, res) => {
  const { message, targetRole } = req.body;
  try {
    const [result] = await db.query("INSERT INTO announcements (message, target_role) VALUES (?, ?)", [message, targetRole]);
    io.emit("newAnnouncement", { id: result.insertId, message, targetRole });
    res.json({ success: true, message: "Announcement posted", id: result.insertId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Logs
app.get("/api/admin/logs", async (req, res) => {
  try {
    const [rows] = await db.query("SELECT * FROM system_logs ORDER BY timestamp DESC LIMIT 100");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update winners
app.get("/api/update-winners", async (req, res) => {
  try {
    const [rows] = await db.query("SELECT id FROM products WHERE end_time < NOW() AND winner IS NULL");
    let count = 0;
    for (const r of rows) {
      const [top] = await db.query("SELECT user FROM bid_history WHERE product_id=? ORDER BY amount DESC,time ASC LIMIT 1", [r.id]);
      if (top.length) {
        await db.query("UPDATE products SET winner=? WHERE id=?", [top[0].user, r.id]);
        count++;
      }
    }
    res.json({ updated: count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Auto restart/winner assignment
setInterval(async () => {
  try {
    const [noBids] = await db.query("SELECT id FROM products WHERE end_time < NOW() AND total_bids = 0");
    for (const r of noBids) {
      const duration = Math.floor(Math.random() * 60) + 60;
      await db.query("UPDATE products SET current_bid = start_bid, total_bids = 0, winner = NULL, is_paid = FALSE, end_time = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ?", [duration, r.id]);
      io.emit("auctionRestarted", { productId: r.id });
      console.log(`🔄 Auto-restarted auction #${r.id} (no bids)`);
    }

    const [withBids] = await db.query("SELECT id FROM products WHERE end_time < NOW() AND total_bids > 0 AND winner IS NULL");
    for (const r of withBids) {
      const [topBidder] = await db.query("SELECT user FROM bid_history WHERE product_id=? ORDER BY amount DESC, time ASC LIMIT 1", [r.id]);
      if (topBidder.length) {
        await db.query("UPDATE products SET winner=? WHERE id=?", [topBidder[0].user, r.id]);
        console.log(`🏆 Winner assigned for auction #${r.id}: ${topBidder[0].user}`);
      }
    }
  } catch (err) {
    console.error("❌ Auto restart error:", err);
  }
}, 30000);

// Admin routes consolidated below



app.get("/api/bids", async (req, res) => {
  try {
    const [bids] = await db.query(`
      SELECT 
        bh.id,
        bh.product_id,
        bh.user,
        bh.amount AS bid_amount,
        DATE_FORMAT(bh.time, "%Y-%m-%d %H:%i:%s") AS bid_time
      FROM bid_history bh
      ORDER BY bh.time DESC
    `);
    res.setHeader("Cache-Control", "no-store");
    res.json(bids);
  } catch (err) {
    console.error("Get all bids error:", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/bids/:productId", async (req, res) => {
  try {
    const { productId } = req.params;

    const [bids] = await db.query(`
      SELECT 
        user, 
        amount, 
        DATE_FORMAT(time, "%Y-%m-%d %H:%i:%s") AS timestamp
      FROM bid_history 
      WHERE product_id = ?
      ORDER BY time DESC
    `, [productId]);
    res.json(bids);
  } catch (err) {
    console.error("Get bids error:", err);
    res.status(500).json({ error: err.message });
  }
});

// GET USER'S BIDS WITH PRODUCT DETAILS (for alerts.html)
app.get("/api/my-bids/:username", async (req, res) => {
  try {
    const { username } = req.params;

    const [bids] = await db.query(`
      SELECT DISTINCT
        p.id,
        p.title,
        p.category,
        p.image,
        p.current_bid,
        p.winner,
        DATE_FORMAT(p.end_time, "%Y-%m-%d %H:%i:%s") AS end_time,
        (SELECT MAX(bh.amount) 
         FROM bid_history bh 
         WHERE bh.product_id = p.id AND bh.user = ?) AS my_highest_bid
      FROM products p
      INNER JOIN bid_history bh ON p.id = bh.product_id
      WHERE bh.user = ?
      GROUP BY p.id
      ORDER BY p.end_time DESC
    `, [username, username]);

    res.setHeader("Cache-Control", "no-store");
    res.json(bids);
  } catch (err) {
    console.error("Get user bids error:", err);
    res.status(500).json({ error: err.message });
  }
});

// ===============================
// COMPREHENSIVE ANALYTICS API
// ===============================
app.get("/api/admin/analytics/comprehensive", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const start = startDate || '2020-01-01';
    const end = endDate || new Date().toISOString().split('T')[0];

    // 1. Sales & Revenue
    const [[salesStats]] = await db.query(`
      SELECT 
        COUNT(*) AS total_sales,
        COALESCE(SUM(current_bid), 0) AS total_revenue,
        COALESCE(AVG(current_bid), 0) AS avg_selling_price,
        COALESCE(MAX(current_bid), 0) AS highest_sale,
        COALESCE(MIN(CASE WHEN winner IS NOT NULL THEN current_bid END), 0) AS lowest_sale,
        COALESCE(SUM(current_bid * 0.05), 0) AS platform_commission,
        COUNT(CASE WHEN is_paid = FALSE AND winner IS NOT NULL THEN 1 END) AS pending_payments
      FROM products 
      WHERE winner IS NOT NULL AND DATE(end_time) BETWEEN ? AND ?
    `, [start, end]);

    // 2. Auction Activity
    const [[auctionStats]] = await db.query(`
      SELECT 
        COUNT(*) AS total_auctions,
        COUNT(CASE WHEN end_time > NOW() THEN 1 END) AS live_auctions,
        COUNT(CASE WHEN end_time <= NOW() THEN 1 END) AS completed_auctions,
        COUNT(CASE WHEN winner IS NULL AND end_time <= NOW() THEN 1 END) AS cancelled_expired,
        COALESCE(AVG(total_bids), 0) AS avg_bids_per_auction
      FROM products 
      WHERE DATE(GREATEST(created_at, '2020-01-01')) BETWEEN ? AND ?
    `, [start, end]);

    const successRate = auctionStats.completed_auctions > 0
      ? ((auctionStats.completed_auctions - auctionStats.cancelled_expired) / auctionStats.completed_auctions * 100).toFixed(2)
      : 0;

    // 3. Bidding Details
    const [[biddingStats]] = await db.query(`
      SELECT 
        COUNT(*) AS total_bids,
        COALESCE(MAX(amount), 0) AS highest_bid,
        COALESCE(AVG(amount), 0) AS avg_bid
      FROM bid_history 
      WHERE DATE(time) BETWEEN ? AND ?
    `, [start, end]);

    const [[mostActiveBidder]] = await db.query(`
      SELECT user, COUNT(*) AS bid_count 
      FROM bid_history 
      WHERE DATE(time) BETWEEN ? AND ?
      GROUP BY user ORDER BY bid_count DESC LIMIT 1
    `, [start, end]);

    const [[mostActiveAuction]] = await db.query(`
      SELECT p.title, COUNT(bh.id) AS bid_count 
      FROM bid_history bh
      JOIN products p ON bh.product_id = p.id
      WHERE DATE(bh.time) BETWEEN ? AND ?
      GROUP BY bh.product_id ORDER BY bid_count DESC LIMIT 1
    `, [start, end]);

    // 4. User Activity
    const [[userStats]] = await db.query(`
      SELECT 
        COUNT(*) AS total_users,
        COUNT(CASE WHEN is_online = 1 THEN 1 END) AS active_users,
        COUNT(CASE WHEN DATE(created_at) BETWEEN ? AND ? THEN 1 END) AS new_registrations
      FROM users
    `, [start, end]);

    const [topBuyers] = await db.query(`
      SELECT user, COUNT(*) AS bids_placed 
      FROM bid_history 
      WHERE DATE(time) BETWEEN ? AND ?
      GROUP BY user ORDER BY bids_placed DESC LIMIT 5
    `, [start, end]);

    const [topSellers] = await db.query(`
      SELECT seller_name, COUNT(*) AS products_sold, COALESCE(SUM(current_bid), 0) AS revenue
      FROM products 
      WHERE winner IS NOT NULL AND DATE(end_time) BETWEEN ? AND ?
      GROUP BY seller_name ORDER BY revenue DESC LIMIT 5
    `, [start, end]);

    // 5. Product & Category Performance
    const [categoryPerformance] = await db.query(`
      SELECT 
        category,
        COUNT(*) AS total_products,
        COALESCE(SUM(total_bids), 0) AS total_bids,
        COALESCE(SUM(current_bid), 0) AS total_revenue
      FROM products 
      WHERE DATE(end_time) BETWEEN ? AND ?
      GROUP BY category ORDER BY total_revenue DESC
    `, [start, end]);

    const [[productsNoBids]] = await db.query(`
      SELECT COUNT(*) AS no_bid_count 
      FROM products 
      WHERE total_bids = 0 AND DATE(end_time) BETWEEN ? AND ?
    `, [start, end]);

    // 6. Payments & Transactions
    const [[paymentStats]] = await db.query(`
      SELECT 
        COUNT(CASE WHEN winner IS NOT NULL THEN 1 END) AS total_transactions,
        COUNT(CASE WHEN is_paid = TRUE THEN 1 END) AS successful_payments,
        COUNT(CASE WHEN is_paid = FALSE AND winner IS NOT NULL THEN 1 END) AS pending_settlements,
        COALESCE(SUM(CASE WHEN is_paid = TRUE THEN current_bid END), 0) AS net_revenue
      FROM products 
      WHERE DATE(end_time) BETWEEN ? AND ?
    `, [start, end]);

    // 7. System & Platform Health (mock data for  now)
    const systemHealth = {
      server_uptime: process.uptime(),
      system_errors: 0,
      api_failures: 0,
      peak_usage_time: "14:00 - 18:00",
      performance_issues: 0
    };

    // 8. Complaints & Security (basic implementation)
    const [[securityStats]] = await db.query(`
      SELECT 
        COUNT(CASE WHEN is_blocked = TRUE THEN 1 END) AS blocked_users
      FROM users
    `);

    // 9. Comparison & Trends
    const today = new Date().toISOString().split('T')[0];
    const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];

    const [[todayStats]] = await db.query(`
      SELECT 
        COUNT(*) AS auctions,
        COALESCE(SUM(current_bid), 0) AS revenue
      FROM products 
      WHERE DATE(end_time) = ? AND winner IS NOT NULL
    `, [today]);

    const [[yesterdayStats]] = await db.query(`
      SELECT 
        COUNT(*) AS auctions,
        COALESCE(SUM(current_bid), 0) AS revenue
      FROM products 
      WHERE DATE(end_time) = ? AND winner IS NOT NULL
    `, [yesterday]);

    const dailyGrowth = yesterdayStats.revenue > 0
      ? (((todayStats.revenue - yesterdayStats.revenue) / yesterdayStats.revenue) * 100).toFixed(2)
      : 0;

    // Return comprehensive analytics
    res.json({
      success: true,
      dateRange: { start, end },
      generatedAt: new Date().toISOString(),

      // 1. Sales & Revenue
      salesRevenue: {
        ...salesStats,
        success_rate: successRate + '%'
      },

      // 2. Auction Activity
      auctionActivity: {
        ...auctionStats,
        auction_success_rate: successRate + '%'
      },

      // 3. Bidding Details
      biddingDetails: {
        ...biddingStats,
        most_active_auction: mostActiveAuction?.title || 'N/A',
        most_active_bidder: mostActiveBidder?.user || 'N/A',
        bidder_activity: mostActiveBidder?.bid_count || 0
      },

      // 4. User Activity
      userActivity: {
        ...userStats,
        active_buyers: topBuyers.length,
        active_sellers: topSellers.length,
        top_buyers: topBuyers,
        top_sellers: topSellers
      },

      // 5. Product & Category Performance
      categoryPerformance: {
        top_selling_categories: categoryPerformance,
        products_with_no_bids: productsNoBids.no_bid_count
      },

      // 6. Payments & Transactions
      payments: {
        ...paymentStats,
        failed_payments: 0, // Not tracked yet
        refunds_issued: 0   // Not tracked yet
      },

      // 7. System & Platform Health
      systemHealth,

      // 8. Complaints & Security
      complaintsSecurity: {
        complaints_raised: 0,      // Not implemented yet
        complaints_resolved: 0,     // Not implemented yet
        pending_complaints: 0,      // Not implemented yet
        reported_users: 0,          // Not implemented yet
        blocked_users: securityStats.blocked_users,
        suspicious_activity: 0      // Not implemented yet
      },

      // 9. Comparison & Trends
      trends: {
        today: todayStats,
        yesterday: yesterdayStats,
        daily_growth_percentage: dailyGrowth,
        user_growth_trend: 'stable', // Mock
        revenue_trend: dailyGrowth > 0 ? 'increasing' : 'decreasing'
      }
    });

  } catch (err) {
    console.error("Comprehensive analytics error:", err);
    res.status(500).json({ error: err.message });
  }
});

// GET recent announcements
app.get("/api/admin/announcements/recent", async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, message, target_role, created_at 
      FROM announcements 
      ORDER BY created_at DESC 
      LIMIT 50
    `);
    res.json(rows);
  } catch (err) {
    console.error("Get announcements error:", err);
    res.status(500).json({ error: err.message });
  }
});

// ===============================
// Static files
// ===============================
app.use(express.static(path.join(__dirname, "public")));

// ===============================
// Start server
// ===============================
// ===============================
// AI BIDDING ASSISTANT ENDPOINTS
// ===============================

// AI Bidding Advice Endpoint
app.post("/api/ai/bidding-advice", async (req, res) => {
  try {
    const { userId, question, context } = req.body;

    // 1. GATHER REAL INTELLIGENCE (Fetch stats for both Demo & Live modes)
    // We fetch this first so the AI "knows" the platform even in Demo Mode.
    const [userBids] = await db.query("SELECT * FROM bid_history WHERE user = ? ORDER BY time DESC LIMIT 20", [userId]);
    const [products] = await db.query("SELECT * FROM products WHERE end_time > NOW() AND is_paid = 0 ORDER BY end_time ASC LIMIT 20");

    // Global Stats for "Omniscient" Knowledge
    const [[{ totalUsers }]] = await db.query("SELECT COUNT(*) as totalUsers FROM users");
    const [[{ totalActive }]] = await db.query("SELECT COUNT(*) as totalActive FROM products WHERE end_time > NOW() AND is_paid = 0");
    const [[{ allBidsCount }]] = await db.query("SELECT COUNT(*) as allBidsCount FROM bid_history");

    if (!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY === "your_openai_api_key_here") {
      // ADVANCED PSEUDO-LLM DEMO MODE
      const q = (question || "").toLowerCase();

      // Helper to pick random template
      const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

      // --- REAL-TIME INSIGHTS CALCULATION ---
      const activeCount = products.length;
      let hottestItem = { title: "Mystery Box", current_bid: 1000, total_bids: 0 };
      let cheapestItem = { title: "Starter Kit", current_bid: 500 };
      let mostExpensive = { title: "Luxury Watch", current_bid: 50000 };
      let endingSoon = products[0] || { title: "Last Minute Deal", current_bid: 1200 };

      if (activeCount > 0) {
        // Sort by price for cheap/expensive
        const byPrice = [...products].sort((a, b) => a.current_bid - b.current_bid);
        cheapestItem = byPrice[0];
        mostExpensive = byPrice[activeCount - 1]; // Last item is most expensive

        // Sort by bids for "Hottest"
        const byBids = [...products].sort((a, b) => (b.total_bids || 0) - (a.total_bids || 0));
        hottestItem = byBids[0];

        // Sort by time for "Ending Soon" (assuming products is already sorted by end_time from DB, but safety check)
        const byTime = [...products].sort((a, b) => new Date(a.end_time) - new Date(b.end_time));
        endingSoon = byTime[0];
      }

      let advice = "";

      // 1. PERSONAL STATS
      if (q.includes("my stat") || q.includes("my data") || q.includes("good bidder") || q.includes("performance") || q.includes("am i good")) {
        const bidCount = userBids.length;
        if (bidCount === 0) {
          advice = pick([
            `📉 **Your Analysis**\n\nYou haven't placed any bids yet! You are a **Rookie**. \n\nTo become a "good bidder", you need to start participating. Try placing a small bid on the **${cheapestItem.title}** (₹${cheapestItem.current_bid})!`,
            `🆕 **Fresh Account Detected**\n\nI see 0 bids in your history. You're currently observing. That's smart, but you can't win if you don't play!\n\n**Tip**: The **${endingSoon.title}** ends soon. Just watch it to learn.`
          ]);
        } else if (bidCount < 5) {
          advice = pick([
            `📈 **Rising Star**\n\nYou've placed **${bidCount} bids**. You're getting the hang of it!\n\n**Assessment**: You are cautious. That's good. But to win the big items like the **${mostExpensive.title}**, you'll need to be more aggressive.`,
            `👤 **Profile Update**\n\nStatus: **Casual Bidder** (${bidCount} bids).\n\nYou're doing okay. Have you seen the **${hottestItem.title}**? It's getting a lot of attention right now.`
          ]);
        } else {
          advice = pick([
            `🏅 **Veteran Status Confirmed**\n\nWow! You have logged **${bidCount} bids**. You know exactly what you're doing.\n\n**Expert Opinion**: You are a strong bidder. Keep an eye on the **${mostExpensive.title}**—it's high value but risky!`,
            `🔥 **You are on fire!**\n\nWith **${bidCount} bids**, you're one of the top active users. \n\n**Strategy Check**: The competition on **${hottestItem.title}** is fierce. Use your experience to snipe it!`
          ]);
        }
      }
      // 2. EXPENSIVE / HIGH VALUE (New & Explicit)
      else if (q.includes("expensive") || q.includes("costly") || q.includes("highest") || q.includes("premium") || q.includes("high value") || q.includes("luxury")) {
        advice = pick([
          `💎 **High Roller Alert**\n\nThe most expensive item currently is the **${mostExpensive.title}** at **₹${mostExpensive.current_bid}**. \n\n**Advice**: High-value auctions usually stall in the middle. Wait for the last 5 minutes before showing your hand.`,
          `💰 **Premium Listing**\n\nIf you have the budget, the **${mostExpensive.title}** is the crown jewel right now. \n\nSince it's at ₹${mostExpensive.current_bid}, fewer people can afford it. This actually increases your win probability if you are serious!`,
          `👑 **Top of the Line**\n\nYou asked for the big ones? Look no further than the **${mostExpensive.title}**. \n\nIt's trading at ₹${mostExpensive.current_bid}. Be careful—bidding wars on these items can escalate quickly in the final seconds.`
        ]);
      }
      // 3. INSIGHTS & TRENDS
      else if (q.includes("insight") || q.includes("trend") || q.includes("hot") || q.includes("popular") || q.includes("what is new")) {
        advice = pick([
          `🔥 **Trending Now**\n\nThe hottest item on the floor is the **${hottestItem.title}**. \n\nIt has a price of **₹${hottestItem.current_bid}** and usually attracts sniping in the last minute. Keep it on your Watchlist!`,
          `🧠 **Market Insight**\n\nI'm analyzing ${activeCount} active auctions. \n\n**Buying Opportunity**: The **${cheapestItem.title}** is currently only ₹${cheapestItem.current_bid}. It is undervalued by about 30%. Go have a look!`,
          `💎 **Premium Alert**\n\nOur most valuable listing right now is the **${mostExpensive.title}** at ₹${mostExpensive.current_bid}. Only bid on this if you have a verified account and strong nerves!`
        ]);
      }
      // 4. GENERAL PLATFORM STATS
      else if (q.includes("users") || q.includes("people") || q.includes("stats") || q.includes("traffic") || q.includes("activity")) {
        advice = pick([
          `📊 **Platform Snapshot**\n\nRefreshed Data:\n- **Waitlist**: ${totalUsers} Users\n- **Live Battles**: ${totalActive}\n\n**Top Pick**: ${endingSoon.title} is ending soon!`,
          `📉 **Live Data Feed**\n\nI'm tracking **${totalUsers} users** across the system. Activity is moderate.\n\n**Tip**: Use the 'Daily Deals' tab to find items with fewer than 3 bids.`,
          `📈 **Market Report**\n\n- **Traders Online**: ${totalUsers}\n- **Active Auctions**: ${totalActive}\n\nMy advice? The **${cheapestItem.title}** is a safe bet for a quick win.`
        ]);
      }
      // 5. CATEGORY SPECIFIC
      else if (q.includes("camera") || q.includes("photography") || q.includes("lens")) {
        const item = products.find(p => p.title.toLowerCase().includes("camera")) || products.find(p => p.category.toLowerCase().includes("elect")) || hottestItem;
        advice = pick([
          `📸 **Camera Specialist Here**\n\nThe **${item.title}** (₹${item.current_bid}) is on my radar. With ${totalUsers} users online, I expect it to go higher. Bid late!`,
          `📷 **Photography Deal Alert**\n\nCheck out the **${item.title}**. Bidding is currently at ₹${item.current_bid}. If you wait until 3 AM, you might get it cheaper.`,
        ]);
      } else if (q.includes("laptop") || q.includes("computer") || q.includes("macbook") || q.includes("pc")) {
        const item = products.find(p => p.title.toLowerCase().includes("laptop") || p.title.toLowerCase().includes("mac")) || mostExpensive;
        advice = pick([
          `💻 **Tech Sector Analysis**\n\nThe **${item.title}** is the key item to watch. \n\n**Strategy**: Do NOT bid yet. Wait until the timer says "00:00:10". Snipe it for ₹${parseInt(item.current_bid) + 500}.`,
          `🖥️ **Laptop Buying Guide**\n\nI see you want a computer. The **${item.title}** is at ₹${item.current_bid}. That's a solid price. Be ready for a bidding war!`
        ]);
      }
      // 6. STRATEGY
      else if (q.includes("win") || q.includes("how can i") || q.includes("strategy") || q.includes("tip") || q.includes("trick")) {
        advice = pick([
          `🏆 **The Secret to Winning**\n\nDon't bid on the **${hottestItem.title}** just because everyone else is. \n\n**The Plan**: Find a hidden gem like **${cheapestItem.title}**. Place your absolute maximum bid in the last 10 seconds.`,
          `🥇 **Victory Blueprint**\n\nYou've placed ${userBids.length} bids. To win more, focus on auctions ending between 2 AM and 5 AM. Competition is lower!`,
          `🎯 **Precision Bidding**\n\nDon't get emotional over the **${mostExpensive.title}**. Decide your limit *before* you bid. If it goes over your budget, walk away.`
        ]);
      }
      // 7. DEALS
      else if (q.includes("deal") || q.includes("cheap") || q.includes("best") || q.includes("recommend") || q.includes("suggestion")) {
        advice = pick([
          `🏷️ **Bargain Hunter Mode**\n\nThe absolute cheapest item right now is the **${cheapestItem.title}** at only ₹${cheapestItem.current_bid}. It's a steal!`,
          `💎 **Hidden Gem Found**\n\nEveryone is looking at Electronics. Go check the **${cheapestItem.title}**. It has very few bids relative to the ${totalUsers} users online.`,
          `📉 **Price Drop Alert**\n\nActive auctions usually heat up, but the **${endingSoon.title}** has stalled at ₹${endingSoon.current_bid}. Go throw in a low-ball bid!`
        ]);
      }
      // 8. GREETINGS
      else if (q.includes("hi") || q.includes("hello") || q.includes("hey")) {
        advice = pick([
          `✨ **Welcome back, ${userId || "Trader"}!**\n\nI'm plugged into the live market. \n**Hot Item**: ${hottestItem.title} (₹${hottestItem.current_bid})\n\nHow can I help you profit today?`,
          `👋 **Hello! Ready to win?**\n\nI've been monitoring the bid logs. The **${mostExpensive.title}** is seeing some crazy action. Want to see some deals?`,
          `🤖 **Systems Online**\n\nI'm ready. I have access to every bid history. Ask me about the **${totalActive} live auctions**!`
        ]);
      }
      // 9. FALLBACK (Contextual)
      else {
        advice = pick([
          `🧐 **Observation Report**\n\nYou asked: *"${question}"*\n\nBased on your history of **${userBids.length} bids**, I'd say you need to be careful. The market is volatile today. \n\n**Suggestion**: Check out the **${endingSoon.title}**—it ends soon!`,
          `💡 **System Insight**\n\nI'm processing *"${question}"*.\n\nI don't have a specific chart for that, but did you know the **${hottestItem.title}** is the most viewed item today? Might be worth a look.`,
          `🔍 **Data Analysis**\n\nI'm scanning the database... \n\nTo answer *"${question}"* specifically: Trust your gut. And take a look at the **${cheapestItem.title}** if you want a low-risk practice bid.`
        ]);
      }

      console.log("⚠️ AI PSEUDO-LLM MODE active");
      return res.json({
        success: true,
        advice: advice,
        context: { totalAuctions: totalActive, totalUsers: totalUsers }
      });
    }







    const systemPrompt = `You are an AI bidding assistant for AuctionHub. Analyze the user's situation and provide concise, data-driven advice.
Active Auctions: ${products.length}
User History: ${userBids.length} bids placed.`;

    const userPrompt = `User Context: ${JSON.stringify(context)}
User Question: ${question}
Active Items: ${products.map(p => `${p.title} (Current: ₹${p.current_bid})`).join(", ")}`;

    const completion = await openai.chat.completions.create({
      model: "gpt-3.5-turbo",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      max_tokens: 500
    });

    const advice = completion.choices[0].message.content;

    res.json({
      success: true,
      advice: advice,
      context: { totalAuctions: products.length, userBids: userBids.length }
    });

  } catch (error) {
    console.error("OpenAI Error:", error);
    res.status(500).json({ success: false, message: "Failed to generate AI advice", error: error.message });
  }
});

// AI Analyze Specific Auction Endpoint
app.post("/api/ai/analyze-auction", async (req, res) => {
  try {
    const { productId, userId } = req.body;

    if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === "your_api_key_here") {
      // DEMO MODE
      return res.json({
        success: true,
        analysis: `🤖 **Auction Analysis (Demo)**\n\n**Win Probability**: 65%\n**Competition**: Medium\n\n**Strategy**: This item is gaining traction. I recommend placing a "proxy bid" at your maximum budget of ₹15,000. This will keep you in the lead automatically until your limit is reached.\n\n**Key Insight**: Bidding peaks in the final 10 minutes for this category. Stay alert!`,
        productInfo: { title: "Demo Product", currentBid: 5000, totalBids: 3, timeRemaining: "2 hours" }
      });
    }

    // Fetch product details
    const [products] = await db.query("SELECT * FROM products WHERE id = ?", [productId]);
    if (products.length === 0) {
      return res.json({ success: false, message: "Product not found" });
    }
    const product = products[0];

    // Fetch bid history for this product
    const [bids] = await db.query(
      "SELECT * FROM bids WHERE product_id = ? ORDER BY timestamp DESC",
      [productId]
    );

    // Fetch user's previous bids on this product
    const [userBids] = await db.query(
      "SELECT * FROM bids WHERE product_id = ? AND user = ? ORDER BY timestamp DESC",
      [productId, userId]
    );

    const timeRemaining = Math.round((new Date(product.end_time) - new Date()) / 3600000);
    const avgBidIncrement = bids.length > 1
      ? (product.current_bid - product.starting_bid) / bids.length
      : 0;

    const aiContext = `
Auction Analysis Request:

Product Details:
- Title: ${product.title}
- Category: ${product.category}
- Starting Bid: ₹${product.starting_bid}
- Current Bid: ₹${product.current_bid}
- Total Bids: ${product.total_bids}
- Time Remaining: ${timeRemaining} hours
- Seller: ${product.seller_name}

Bidding Statistics:
- Total Bidders: ${new Set(bids.map(b => b.user)).size}
- Average Bid Increment: ₹${Math.round(avgBidIncrement)}
- Bid Frequency: ${bids.length > 0 ? (bids.length / Math.max(1, 24 - timeRemaining)).toFixed(1) : 0} bids/hour
- User's Previous Bids on This Item: ${userBids.length}
- User's Highest Bid: ₹${userBids.length > 0 ? Math.max(...userBids.map(b => b.amount)) : 0}

Recent Bid Activity:
${bids.slice(0, 5).map(b => `- ₹${b.amount} by ${b.user} at ${new Date(b.timestamp).toLocaleTimeString()}`).join("\n")}
`;

    const model = genAI.getGenerativeModel({ model: "gemini-pro" });
    const prompt = `You are an AI auction analyst. Analyze this specific auction and provide strategic advice.

${aiContext}

Provide:
1. Win Probability (percentage and reasoning)
2. Competition Level (Low/Medium/High)
3. Optimal Bidding Strategy
4. Suggested Next Bid Amount
5. Key Insights and Warnings

Be specific and actionable. Help the user make an informed decision.`;

    const result = await model.generateContent(prompt);
    const response = await result.response;
    const analysis = response.text();

    res.json({
      success: true,
      analysis: analysis,
      productInfo: {
        title: product.title,
        currentBid: product.current_bid,
        totalBids: product.total_bids,
        timeRemaining: `${timeRemaining} hours`
      }
    });

  } catch (error) {
    console.error("AI auction analysis error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to analyze auction",
      error: error.message
    });
  }
});

server.listen(PORT, () => {
  console.log(`🚀 Server running: http://localhost:${PORT}`);
  console.log(`📁 Static files: ${path.join(__dirname, "public")}`);
  console.log(`📤 Uploads folder: ${path.join(__dirname, "uploads")}`);
});


// GET BID HISTORY FOR A PRODUCT
app.get("/api/bid-history/:productId", async (req, res) => {
  try {
    const { productId } = req.params;

    const [history] = await db.query(`
      SELECT 
        user, 
        amount, 
        DATE_FORMAT(time, "%Y-%m-%d %H:%i:%s") AS timestamp
      FROM bid_history 
      WHERE product_id = ?
      ORDER BY time DESC
    `, [productId]);

    res.json(history);
  } catch (err) {
    console.error("Bid history error:", err);
    res.status(500).json({ error: err.message });
  }
});



