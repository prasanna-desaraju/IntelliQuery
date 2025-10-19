import express from "express";
import cors from "cors";
import mysql from "mysql2/promise";
import { Client as PgClient } from "pg";
import OpenAI from "openai";
import session from "express-session";
import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import dotenv from "dotenv";

// Load environment variables
dotenv.config();

// Validate environment variables
if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
  console.error("Error: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be defined in .env file.");
  process.exit(1);
}
if (!process.env.SESSION_SECRET) {
  console.error("Error: SESSION_SECRET must be defined in .env file.");
  process.exit(1);
}

const app = express();

app.use(cors({
  origin: "http://localhost:3000",
  credentials: true,
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));
app.use(express.json());
app.use(express.static("public"));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { 
    secure: false, // Set to true in production with HTTPS
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
}));
app.use(passport.initialize());
app.use(passport.session());

// Google OAuth Configuration
passport.use(new GoogleStrategy({
  clientID: process.env.GOOGLE_CLIENT_ID,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  callbackURL: "http://localhost:3000/auth/google/callback"
}, (accessToken, refreshToken, profile, done) => {
  return done(null, profile);
}));

passport.serializeUser((user, done) => {
  done(null, user);
});

passport.deserializeUser((obj, done) => {
  done(null, obj);
});

// Middleware to check authentication
function isAuthenticated(req, res, next) {
  if (req.isAuthenticated()) {
    return next();
  }
  res.status(401).json({ error: "Unauthorized: Please log in with Google." });
}

// Auth routes
app.get('/auth/google', 
  passport.authenticate('google', { scope: ['profile', 'email'] })
);

app.get('/auth/google/callback', 
  passport.authenticate('google', { failureRedirect: '/' }),
  (req, res) => {
    res.redirect('/');
  }
);

app.get('/logout', (req, res, next) => {
  req.logout((err) => {
    if (err) return next(err);
    req.session.destroy(() => {
      res.redirect('/');
    });
  });
});

app.get('/auth/status', (req, res) => {
  res.json({ 
    authenticated: req.isAuthenticated(), 
    user: req.user ? { 
      displayName: req.user.displayName, 
      email: req.user.emails?.[0]?.value 
    } : null 
  });
});

// Few-shot examples
const FEW_SHOT_EXAMPLES = [
  {
    nl: "How many students are there from branch IT?",
    sql: "SELECT COUNT(*) AS total FROM students WHERE branch = 'IT';",
    explanation: "Counts all students in the IT branch."
  },
  {
    nl: "List student names and emails with GPA greater than 8 in descending order of GPA.",
    sql: "SELECT name, email, gpa FROM students WHERE gpa > 8 ORDER BY gpa DESC;",
    explanation: "Selects name and email of students with GPA>8 and sorts by GPA descending."
  },
  {
    nl: "Show all branches available in the students table.",
    sql: "SELECT DISTINCT branch FROM students;",
    explanation: "Gets unique branch names from the students table."
  }
];

// SQL safety check
function isSqlSafe(sql) {
  const forbidden = ["INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "TRUNCATE", "CREATE", "REPLACE"];
  const upper = sql.toUpperCase();
  if (!/^\s*(SELECT|WITH)\b/.test(upper)) {
    return { ok: false, reason: "Only SELECT or WITH queries allowed." };
  }
  for (const f of forbidden) {
    if (upper.includes(f)) {
      return { ok: false, reason: `Forbidden keyword detected: ${f}` };
    }
  }
  if (sql.split(";").filter(s => s.trim()).length > 1) {
    return { ok: false, reason: "Multiple statements detected." };
  }
  return { ok: true };
}

// Get DB connection dynamically
async function getDbConnection({ dbType, host, user, password, database, port, schema }) {
  try {
    if (dbType === 'mysql') {
      return await mysql.createConnection({ host, user, password, database, port });
    } else if (dbType === 'postgres') {
      const client = new PgClient({ host, user, password, database, port });
      await client.connect();
      return client;
    } else {
      throw new Error('Unsupported database type');
    }
  } catch (err) {
    throw new Error(`Database connection failed: ${err.message}`);
  }
}

// Fetch schema dynamically
async function fetchSchemaSummary(conn, dbType, dbName, schema = 'public') {
  try {
    let query;
    let params;
    if (dbType === 'mysql') {
      query = `
        SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE
        FROM information_schema.columns
        WHERE table_schema=?
        ORDER BY TABLE_NAME, ORDINAL_POSITION
      `;
      params = [dbName];
    } else if (dbType === 'postgres') {
      query = `
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema=?
        ORDER BY table_name, ordinal_position
      `;
      params = [schema];
    } else {
      throw new Error('Unsupported database type');
    }
    const result = dbType === 'mysql' ? await conn.execute(query, params) : await conn.query(query, params);
    const rows = dbType === 'mysql' ? result[0] : result.rows;
    const tables = {};
    for (const r of rows) {
      if (!tables[r.table_name || r.TABLE_NAME]) tables[r.table_name || r.TABLE_NAME] = [];
      tables[r.table_name || r.TABLE_NAME].push(`${r.column_name || r.COLUMN_NAME}(${r.data_type || r.DATA_TYPE})`);
    }
    let summary = "";
    for (const t of Object.keys(tables)) {
      summary += `Table ${t}: ${tables[t].join(", ")}\n`;
    }
    return summary || `No tables found.`;
  } catch (err) {
    throw new Error(`Failed to fetch schema: ${err.message}`);
  }
}

// Fetch all databases - protected
app.post("/databases", isAuthenticated, async (req, res) => {
  try {
    const { dbType, dbHost, dbUser, dbPassword, dbPort } = req.body;
    if (!dbType || !dbHost || !dbUser) {
      return res.status(400).json({ error: "Missing required fields: dbType, dbHost, and dbUser are required." });
    }
    const conn = await getDbConnection({ 
      dbType,
      host: dbHost, 
      user: dbUser, 
      password: dbPassword || "", 
      port: dbPort || (dbType === 'mysql' ? 3306 : 5432)
    });
    let databases;
    if (dbType === 'mysql') {
      [databases] = await conn.query("SHOW DATABASES");
      databases = databases.map(db => db.Database);
    } else if (dbType === 'postgres') {
      const result = await conn.query("SELECT datname FROM pg_database WHERE datistemplate = false;");
      databases = result.rows.map(db => db.datname);
    } else {
      throw new Error('Unsupported database type');
    }
    await (dbType === 'mysql' ? conn.end() : conn.end());
    res.json(databases);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load databases", details: err.message });
  }
});

// Fetch schema - protected
app.post("/schema", isAuthenticated, async (req, res) => {
  try {
    const { dbType, dbHost, dbUser, dbPassword, dbPort, dbName, dbSchema } = req.body;
    if (!dbType || !dbHost || !dbUser || !dbName) {
      return res.status(400).json({ error: "Missing required fields: dbType, dbHost, dbUser, and dbName are required." });
    }
    const conn = await getDbConnection({
      dbType,
      host: dbHost,
      user: dbUser,
      password: dbPassword || "",
      database: dbName,
      port: dbPort || (dbType === 'mysql' ? 3306 : 5432),
      schema: dbSchema
    });
    const schemaSummary = await fetchSchemaSummary(conn, dbType, dbName, dbSchema || 'public');
    await (dbType === 'mysql' ? conn.end() : conn.end());
    return res.json({ schema: schemaSummary });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to fetch schema", details: err.message });
  }
});

// Main query endpoint - protected
app.post("/api/query", isAuthenticated, async (req, res) => {
  try {
    const { dbType, dbHost, dbUser, dbPassword, dbPort, dbName, dbSchema, openaiKey, natural_language } = req.body;
    if (!dbType || !dbHost || !dbUser || !dbName || !openaiKey || !natural_language) {
      return res.status(400).json({ error: "Missing required fields: dbType, dbHost, dbUser, dbName, openaiKey, and natural_language are required." });
    }
    const conn = await getDbConnection({
      dbType,
      host: dbHost,
      user: dbUser,
      password: dbPassword || "",
      database: dbName,
      port: dbPort || (dbType === 'mysql' ? 3306 : 5432),
      schema: dbSchema
    });
    const schemaSummary = await fetchSchemaSummary(conn, dbType, dbName, dbSchema || 'public');
    const systemPrompt = `
You are an assistant that translates natural language into a single safe SQL SELECT statement for ${dbType.toUpperCase()}.
Output JSON with { "sql": "...", "explanation": "..." }
Constraints:
- Only SELECT or WITH queries.
- Use schema below:
${schemaSummary}
`;
    const exampleMessages = FEW_SHOT_EXAMPLES.flatMap(ex => [
      { role: "user", content: ex.nl },
      { role: "assistant", content: JSON.stringify({ sql: ex.sql, explanation: ex.explanation }) }
    ]);
    const messages = [
      { role: "system", content: systemPrompt },
      ...exampleMessages,
      { role: "user", content: natural_language }
    ];
    const openai = new OpenAI({ apiKey: openaiKey });
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages,
      max_tokens: 600,
      temperature: 0
    });
    const assistantText = completion.choices?.[0]?.message?.content?.trim();
    let parsed;
    try {
      parsed = JSON.parse(assistantText);
    } catch (err) {
      const m = assistantText.match(/\{[\s\S]*\}/);
      parsed = m ? JSON.parse(m[0]) : { sql: "", explanation: "LLM parsing failed." };
    }
    const sql = (parsed.sql || "").trim();
    const explanation = parsed.explanation || "";
    if (!sql) {
      return res.json({ sql, explanation, rows: [], columns: [], answer: "No valid SQL generated." });
    }
    const safe = isSqlSafe(sql);
    if (!safe.ok) {
      return res.status(400).json({ error: "Unsafe SQL", reason: safe.reason, generated_sql: sql });
    }
    const finalSql = sql;
    let result;
    if (dbType === 'mysql') {
      const [rows, fields] = await conn.execute(finalSql);
      result = { rows, columns: fields.map(f => f.name) };
    } else if (dbType === 'postgres') {
      result = await conn.query(finalSql);
      result = { rows: result.rows, columns: result.fields.map(f => f.name) };
    } else {
      throw new Error('Unsupported database type');
    }
    let answer = "";
    if (result.rows.length === 0) {
      answer = "No rows returned.";
    } else if (result.rows.length === 1 && result.columns.length === 1) {
      answer = `Answer: ${result.rows[0][result.columns[0]]}`;
    } else if (result.rows.length === 1) {
      answer = "Answer: " + result.columns.map(c => `${c}=${result.rows[0][c]}`).join(", ");
    } else {
      answer = `Returned ${result.rows.length} rows. See table and graph below.`;
    }
    await (dbType === 'mysql' ? conn.end() : conn.end());
    return res.json({ sql: finalSql, explanation, rows: result.rows, columns: result.columns, answer });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to process query", details: err.message });
  }
});

app.listen(3000, () => console.log("Server running at http://localhost:3000"));