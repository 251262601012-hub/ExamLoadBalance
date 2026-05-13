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

app.get("/api/demo-credentials", async (req, res) => {
  try {
    const teachers = await runQuery(
      `SELECT name, password
       FROM users
       WHERE role = 'teacher'
       ORDER BY name`
    );
    const students = await runQuery(
      `SELECT name, rrn, dob
       FROM users
       WHERE role = 'student'
       ORDER BY rrn
       LIMIT 4`
    );

    res.json({ teachers, students });
  } catch (error) {
    res.status(500).json({ message: "Unable to load demo credentials." });
  }
});

app.post("/api/auth/student-login", async (req, res) => {
  const { rrn, dob } = req.body;

  if (!rrn || !dob) {
    return res.status(400).json({ success: false, message: "RRN and date of birth are required." });
  }

  try {
    const user = await getQuery(
      `SELECT id, name, rrn, dob, role
       FROM users
       WHERE role = 'student' AND rrn = ? AND dob = ?`,
      [rrn.trim(), dob]
    );

    if (!user) {
      return res.status(401).json({ success: false, message: "Invalid student credentials." });
    }

    res.json({
      success: true,
      user,
      redirectTo: "/result.html"
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Student login failed." });
  }
});

app.post("/api/auth/teacher-login", async (req, res) => {
  const { name, password } = req.body;

  if (!name || !password) {
    return res.status(400).json({ success: false, message: "Teacher name and password are required." });
  }

  try {
    const user = await getQuery(
      `SELECT id, name, role
       FROM users
       WHERE role = 'teacher' AND name = ? AND password = ?`,
      [name.trim(), password]
    );

    if (!user) {
      return res.status(401).json({ success: false, message: "Invalid teacher credentials." });
    }

    res.json({
      success: true,
      user,
      redirectTo: "/dashboard.html"
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Teacher login failed." });
  }
});

app.get("/api/results/:rrn", async (req, res) => {
  const rrn = req.params.rrn;

  try {
    const user = await getQuery(
      `SELECT id, name, rrn, dob
       FROM users
       WHERE role = 'student' AND rrn = ?`,
      [rrn]
    );

    if (!user) {
      return res.status(404).json({ message: "Student not found." });
    }

    const marks = await runQuery(
      `SELECT subject, marks
       FROM marks
       WHERE rrn = ?
       ORDER BY subject`,
      [rrn]
    );

    const total = marks.reduce((sum, item) => sum + Number(item.marks || 0), 0);
    const average = marks.length ? (total / marks.length).toFixed(1) : "0.0";

    res.json({ user, marks, summary: { total, average } });
  } catch (error) {
    res.status(500).json({ message: "Unable to load result." });
  }
});

app.get("/api/dashboard/summary", async (req, res) => {
  try {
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

    res.json({
      metrics: {
        students: studentCountRow.count,
        teachers: teacherCountRow.count,
        records: markCountRow.count
      },
      latestMarks
    });
  } catch (error) {
    res.status(500).json({ message: "Unable to load dashboard summary." });
  }
});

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
  console.log(`Server running on http://localhost:${port}`);
});
