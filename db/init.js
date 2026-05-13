const sqlite3 = require("sqlite3").verbose();

const db = new sqlite3.Database("school.db");

const teachers = [
  { name: "Anitha", password: "anitha@123" },
  { name: "Ravi", password: "ravi@123" },
  { name: "Suresh", password: "suresh@123" }
];

const students = [
  { name: "Student 1", rrn: "RRN001", dob: "2005-01-01" },
  { name: "Student 2", rrn: "RRN002", dob: "2005-01-02" },
  { name: "Student 3", rrn: "RRN003", dob: "2005-01-03" },
  { name: "Student 4", rrn: "RRN004", dob: "2005-01-04" },
  { name: "Student 5", rrn: "RRN005", dob: "2005-01-05" },
  { name: "Student 6", rrn: "RRN006", dob: "2005-01-06" }
];

const subjects = ["Mathematics", "Physics", "Chemistry", "English", "Computer Science"];

db.serialize(() => {
  db.run("DROP TABLE IF EXISTS users");
  db.run("DROP TABLE IF EXISTS marks");

  db.run(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      rrn TEXT UNIQUE,
      dob TEXT,
      password TEXT
    )
  `);

  db.run(`
    CREATE TABLE marks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rrn TEXT NOT NULL,
      subject TEXT NOT NULL,
      marks INTEGER NOT NULL
    )
  `);

  const userStmt = db.prepare(
    "INSERT INTO users (name, role, rrn, dob, password) VALUES (?, ?, ?, ?, ?)"
  );

  teachers.forEach((teacher) => {
    userStmt.run(teacher.name, "teacher", null, null, teacher.password);
  });

  students.forEach((student) => {
    userStmt.run(student.name, "student", student.rrn, student.dob, null);
  });

  userStmt.finalize();

  const markStmt = db.prepare("INSERT INTO marks (rrn, subject, marks) VALUES (?, ?, ?)");

  students.forEach((student, studentIndex) => {
    subjects.forEach((subject, subjectIndex) => {
      const marks = 62 + ((studentIndex + 3) * 7 + subjectIndex * 5) % 34;
      markStmt.run(student.rrn, subject, marks);
    });
  });

  markStmt.finalize();
});

console.log("Database initialized with demo users and marks.");
