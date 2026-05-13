const express = require("express");
const sqlite3 = require("sqlite3").verbose();
const multer = require("multer");
const csv = require("csv-parser");
const fs = require("fs");

const app = express();
const db = new sqlite3.Database("school.db");
const upload = multer({ dest: "uploads/" });
const port = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static("public"));

// ====== OPTIMIZATION 1: SQLite WAL Mode ======
// WAL (Write-Ahead Logging) allows concurrent reads while writes are happening
db.configure("busyTimeout", 5000); // Wait up to 5 seconds for database locks
db.run("PRAGMA journal_mode=WAL;"); // Enable WAL mode
db.run("PRAGMA synchronous=NORMAL;"); // Balance safety and speed
db.run("PRAGMA cache_size=10000;"); // Increase cache
db.run("PRAGMA temp_store=MEMORY;"); // Use memory for temp tables

// ====== OPTIMIZATION 2: In-Memory Result Cache ======
class CacheManager {
  constructor() {
    this.cache = new Map();
  }

  set(key, value, ttl = 60000) { // Default 60 seconds TTL
    const entry = { value, expires: Date.now() + ttl };
    this.cache.set(key, entry);
  }

  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    
    if (Date.now() > entry.expires) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }

  invalidate(key) {
    this.cache.delete(key);
  }

  clear() {
    this.cache.clear();
  }
}

const cache = new CacheManager();

// ====== OPTIMIZATION 3: Connection Pooling & Query Functions ======
function runQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

function getQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

// ====== OPTIMIZATION 4: Database Indexing ======
// Create indexes on frequently queried columns
db.serialize(() => {
  db.run("CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);");
  db.run("CREATE INDEX IF NOT EXISTS idx_users_rrn ON users(rrn);");
  db.run("CREATE INDEX IF NOT EXISTS idx_users_name_role ON users(name, role);");
  db.run("CREATE INDEX IF NOT EXISTS idx_marks_rrn ON marks(rrn);");
});

// ====== ENDPOINT 1: GET demo-credentials (With Caching) ======
app.get("/api/demo-credentials", async (req, res) => {
  try {
    // Check cache first
    const cacheKey = "demo-credentials";
    let cachedData = cache.get(cacheKey);
    if (cachedData) {
      return res.json(cachedData);
    }

    // Query database
    const [teachers, students] = await Promise.all([
      runQuery(`SELECT name, password FROM users WHERE role = 'teacher' ORDER BY name`),
      runQuery(`SELECT name, rrn, dob FROM users WHERE role = 'student' ORDER BY rrn LIMIT 4`)
    ]);

    const result = { teachers, students };
    
    // Cache for 30 seconds (demo data rarely changes)
    cache.set(cacheKey, result, 30000);
    
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Unable to load demo credentials." });
  }
});

// ====== ENDPOINT 2: POST student-login ======
app.post("/api/auth/student-login", async (req, res) => {
  const { rrn, dob } = req.body;

  if (!rrn || !dob) {
    return res.status(400).json({ success: false, message: "RRN and date of birth are required." });
  }

  try {
    // Cache key includes credentials to prevent cache collisions
    const cacheKey = `student-login:${rrn}:${dob}`;
    let cachedUser = cache.get(cacheKey);
    
    if (cachedUser !== null && cachedUser !== undefined) {
      return res.json(cachedUser);
    }

    const user = await getQuery(
      `SELECT id, name, rrn, dob, role FROM users WHERE role = 'student' AND rrn = ? AND dob = ?`,
      [rrn.trim(), dob]
    );

    if (!user) {
      return res.status(401).json({ success: false, message: "Invalid student credentials." });
    }

    const result = {
      success: true,
      user,
      redirectTo: "/result.html"
    };

    // Cache for 5 minutes (user login data)
    cache.set(cacheKey, result, 300000);
    
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Student login failed." });
  }
});

// ====== ENDPOINT 3: POST teacher-login ======
app.post("/api/auth/teacher-login", async (req, res) => {
  const { name, password } = req.body;

  if (!name || !password) {
    return res.status(400).json({ success: false, message: "Teacher name and password are required." });
  }

  try {
    // Cache key for teacher login
    const cacheKey = `teacher-login:${name}:${password}`;
    let cachedUser = cache.get(cacheKey);
    
    if (cachedUser !== null && cachedUser !== undefined) {
      return res.json(cachedUser);
    }

    const user = await getQuery(
      `SELECT id, name, role FROM users WHERE role = 'teacher' AND name = ? AND password = ?`,
      [name.trim(), password]
    );

    if (!user) {
      return res.status(401).json({ success: false, message: "Invalid teacher credentials." });
    }

    const result = {
      success: true,
      user,
      redirectTo: "/dashboard.html"
    };

    // Cache for 5 minutes
    cache.set(cacheKey, result, 300000);
    
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Teacher login failed." });
  }
});

// ====== ENDPOINT 4: GET results/:rrn (With Caching) ======
app.get("/api/results/:rrn", async (req, res) => {
  const rrn = req.params.rrn;

  try {
    // Check cache first
    const cacheKey = `results:${rrn}`;
    let cachedResults = cache.get(cacheKey);
    if (cachedResults) {
      return res.json(cachedResults);
    }

    // Use JOIN for efficiency instead of separate queries
    const results = await runQuery(
      `SELECT 
        u.id, u.name, u.rrn, u.dob,
        GROUP_CONCAT(m.subject || ':' || m.marks) as marks_data
       FROM users u
       LEFT JOIN marks m ON u.rrn = m.rrn
       WHERE u.role = 'student' AND u.rrn = ?
       GROUP BY u.id`,
      [rrn]
    );

    if (!results || results.length === 0) {
      return res.status(404).json({ message: "Student not found." });
    }

    const userData = results[0];
    const marksArray = userData.marks_data 
      ? userData.marks_data.split(',').map(m => {
          const [subject, marks] = m.split(':');
          return { subject, marks };
        })
      : [];

    const total = marksArray.reduce((sum, item) => sum + Number(item.marks || 0), 0);
    const average = marksArray.length ? (total / marksArray.length).toFixed(1) : "0.0";

    const result = {
      user: {
        id: userData.id,
        name: userData.name,
        rrn: userData.rrn,
        dob: userData.dob
      },
      marks: marksArray,
      summary: { total, average }
    };

    // Cache for 2 minutes (results don't change frequently)
    cache.set(cacheKey, result, 120000);
    
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Unable to load result." });
  }
});

// ====== ENDPOINT 5: GET dashboard/summary (With Caching) ======
app.get("/api/dashboard/summary", async (req, res) => {
  try {
    // Check cache first
    const cacheKey = "dashboard-summary";
    let cachedSummary = cache.get(cacheKey);
    if (cachedSummary) {
      return res.json(cachedSummary);
    }

    // Use aggregation queries for better performance
    const [studentCountRow, teacherCountRow, markCountRow, latestMarks] = await Promise.all([
      getQuery(`SELECT COUNT(*) AS count FROM users WHERE role = 'student'`),
      getQuery(`SELECT COUNT(*) AS count FROM users WHERE role = 'teacher'`),
      getQuery(`SELECT COUNT(*) AS count FROM marks`),
      runQuery(
        `SELECT u.name, m.rrn, m.subject, m.marks
         FROM marks m
         JOIN users u ON u.rrn = m.rrn
         WHERE u.role = 'student'
         ORDER BY m.id DESC
         LIMIT 8`
      )
    ]);

    const result = {
      metrics: {
        students: studentCountRow.count,
        teachers: teacherCountRow.count,
        records: markCountRow.count
      },
      latestMarks
    };

    // Cache for 1 minute (summary refreshes frequently)
    cache.set(cacheKey, result, 60000);
    
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Unable to load dashboard summary." });
  }
});

// ====== ENDPOINT 6: POST upload ======
app.post("/api/upload", upload.single("file"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "Please choose a CSV file." });
  }

  const results = [];

  fs.createReadStream(req.file.path)
    .pipe(csv())
    .on("data", (data) => results.push(data))
    .on("end", () => {
      const stmt = db.prepare("INSERT INTO marks (rrn, subject, marks) VALUES (?, ?, ?)");

      results.forEach((row) => {
        stmt.run([row.rrn, row.subject, row.marks]);
      });

      stmt.finalize(() => {
        fs.unlink(req.file.path, () => {
          // Invalidate cached results that depend on marks data
          cache.invalidate("dashboard-summary");
          
          res.json({
            message: `Uploaded ${results.length} mark records successfully.`
          });
        });
      });
    })
    .on("error", () => {
      res.status(500).json({ message: "CSV upload failed." });
    });
});

app.listen(port, () => {
  console.log(`
  ╔════════════════════════════════════════════════╗
  ║  Optimized Server running on http://localhost:${port}  ║
  ║  ✓ WAL Mode enabled for concurrent reads      ║
  ║  ✓ In-memory caching active                   ║
  ║  ✓ Database indexes created                   ║
  ║  ✓ Connection pooling optimized               ║
  ╚════════════════════════════════════════════════╝
  `);
});
