const dbTypeSelect = document.getElementById("dbType");
const dbHostInput = document.getElementById("dbHost");
const dbUserInput = document.getElementById("dbUser");
const dbPasswordInput = document.getElementById("dbPassword");
const dbPortInput = document.getElementById("dbPort");
const dbSchemaInput = document.getElementById("dbSchema");
const openaiKeyInput = document.getElementById("openaiKey");
const dbSelect = document.getElementById("dbName");
const questionInput = document.getElementById("question");
const sqlQueryPre = document.getElementById("sqlQuery");
const resultPre = document.getElementById("result");
const tablesList = document.getElementById("tablesList");
const resultChartCanvas = document.getElementById("resultChart");
const configPage = document.getElementById("configPage");
const mainPage = document.getElementById("mainPage");
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");
const userInfo = document.getElementById("userInfo");
const configForm = document.getElementById("configForm");
const loadDatabasesBtn = document.getElementById("loadDatabases");
const connectBtn = document.getElementById("connectBtn");
let chartInstance = null;

// Check auth status on load
async function checkAuth() {
  try {
    const res = await fetch("/auth/status", { credentials: 'include' });
    const data = await res.json();
    if (data.authenticated) {
      loginBtn.style.display = "none";
      logoutBtn.style.display = "block";
      configForm.style.display = "flex";
      loadDatabasesBtn.style.display = "block";
      dbSelect.style.display = "block";
      connectBtn.style.display = "block";
      userInfo.textContent = `Logged in as ${data.user.displayName} (${data.user.email})`;
    } else {
      loginBtn.style.display = "block";
      logoutBtn.style.display = "none";
      configForm.style.display = "none";
      loadDatabasesBtn.style.display = "none";
      dbSelect.style.display = "none";
      connectBtn.style.display = "none";
      userInfo.textContent = "";
    }
  } catch (err) {
    console.error(err);
    alert("Error checking authentication status: " + err.message);
  }
}

checkAuth();

// Login button
loginBtn.addEventListener("click", () => {
  window.location.href = "/auth/google";
});

// Logout button
logoutBtn.addEventListener("click", () => {
  window.location.href = "/logout";
});

// Handle dbType change to show/hide schema and set default port
dbTypeSelect.addEventListener("change", () => {
  const dbType = dbTypeSelect.value;
  if (dbType === 'postgres') {
    dbSchemaInput.style.display = "block";
    dbPortInput.placeholder = "DB Port (e.g., 5432)";
    dbPortInput.value = 5432;
  } else if (dbType === 'mysql') {
    dbSchemaInput.style.display = "none";
    dbPortInput.placeholder = "DB Port (e.g., 3306)";
    dbPortInput.value = 3306;
  } else {
    dbSchemaInput.style.display = "none";
    dbPortInput.placeholder = "DB Port";
    dbPortInput.value = "";
  }
});

// Load databases
loadDatabasesBtn.addEventListener("click", async () => {
  const dbType = dbTypeSelect.value;
  const dbHost = dbHostInput.value;
  const dbUser = dbUserInput.value;
  const dbPassword = dbPasswordInput.value;
  const dbPort = dbPortInput.value || (dbType === 'mysql' ? 3306 : 5432);
  if (!dbType || !dbHost || !dbUser) {
    alert("Please select DB type and enter DB host and user.");
    return;
  }
  try {
    const res = await fetch("/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dbType, dbHost, dbUser, dbPassword, dbPort }),
      credentials: 'include'
    });
    if (!res.ok) {
      const errorData = await res.json();
      throw new Error(errorData.error || "Failed to load databases");
    }
    const data = await res.json();
    dbSelect.innerHTML = '<option value="">Select Database</option>';
    data.forEach(db => {
      const option = document.createElement("option");
      option.value = db;
      option.textContent = db;
      dbSelect.appendChild(option);
    });
  } catch (err) {
    console.error(err);
    alert("Error loading databases: " + err.message);
  }
});

// Connect to database and load tables
connectBtn.addEventListener("click", async () => {
  const dbType = dbTypeSelect.value;
  const dbName = dbSelect.value;
  const dbHost = dbHostInput.value;
  const dbUser = dbUserInput.value;
  const dbPassword = dbPasswordInput.value;
  const dbPort = dbPortInput.value || (dbType === 'mysql' ? 3306 : 5432);
  const dbSchema = dbSchemaInput.value;
  const openaiKey = openaiKeyInput.value;
  if (!dbType || !dbName || !dbHost || !dbUser || !openaiKey) {
    alert("Please fill in all fields and select a database.");
    return;
  }
  if (dbType === 'postgres' && !dbSchema) {
    alert("Please enter a schema for PostgreSQL (e.g., public).");
    return;
  }
  try {
    const res = await fetch("/schema", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dbType, dbHost, dbUser, dbPassword, dbPort, dbName, dbSchema }),
      credentials: 'include'
    });
    if (!res.ok) {
      const errorData = await res.json();
      throw new Error(errorData.error || "Failed to fetch schema");
    }
    const data = await res.json();
    const schema = data.schema;
    // Extract table names
    const tableNames = schema.match(/Table (\w+):/g)?.map(match => match.replace('Table ', '').replace(':', '')) || [];
    tablesList.innerHTML = '';
    if (tableNames.length === 0) {
      tablesList.innerHTML = '<li>No tables found</li>';
    } else {
      tableNames.forEach(table => {
        const li = document.createElement("li");
        li.textContent = table;
        tablesList.appendChild(li);
      });
    }
    // Switch to main page
    configPage.style.display = "none";
    mainPage.style.display = "flex";
  } catch (err) {
    console.error(err);
    alert("Error connecting: " + err.message);
  }
});

// Ask question
document.getElementById("askBtn").addEventListener("click", async () => {
  const dbType = dbTypeSelect.value;
  const dbHost = dbHostInput.value;
  const dbUser = dbUserInput.value;
  const dbPassword = dbPasswordInput.value;
  const dbPort = dbPortInput.value || (dbType === 'mysql' ? 3306 : 5432);
  const dbSchema = dbSchemaInput.value;
  const openaiKey = openaiKeyInput.value;
  const dbName = dbSelect.value;
  const question = questionInput.value.trim();
  if (!question) {
    alert("Please enter a question.");
    return;
  }
  sqlQueryPre.textContent = "Generating SQL...";
  resultPre.textContent = "Loading result...";
  try {
    const res = await fetch("/api/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dbType, dbHost, dbUser, dbPassword, dbPort, dbName, dbSchema,
        openaiKey, natural_language: question
      }),
      credentials: 'include'
    });
    if (!res.ok) {
      const errorData = await res.json();
      throw new Error(errorData.error || "Failed to process query");
    }
    const data = await res.json();
    if (data.error) {
      sqlQueryPre.textContent = "Error: " + (data.reason || data.error);
      resultPre.textContent = "";
      return;
    }
    sqlQueryPre.textContent = data.sql || "No SQL generated.";
    // Draw chart if relevant
    if (data.rows && data.rows.length > 1 && data.columns.length >= 2 && data.rows.every(r => !isNaN(r[data.columns[1]]))) {
      const labels = data.rows.map(r => r[data.columns[0]]);
      const values = data.rows.map(r => parseFloat(r[data.columns[1]]));
      if (chartInstance) {
        chartInstance.destroy();
      }
      chartInstance = new Chart(resultChartCanvas, {
        type: "bar",
        data: {
          labels,
          datasets: [{
            label: data.columns[1],
            data: values,
            backgroundColor: "rgba(91, 134, 229, 0.6)",
            borderColor: "rgba(91, 134, 229, 1)",
            borderWidth: 1
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { beginAtZero: true }
          },
          plugins: {
            legend: {
              labels: {
                color: "#ffffff"
              }
            }
          }
        }
      });
    } else {
      if (chartInstance) {
        chartInstance.destroy();
        chartInstance = null;
      }
      resultChartCanvas.getContext('2d').clearRect(0, 0, resultChartCanvas.width, resultChartCanvas.height);
    }
    // Display result
    if (!data.rows || data.rows.length === 0) {
      resultPre.textContent = "No rows returned.";
    } else if (data.rows.length === 1 && data.columns.length === 1) {
      resultPre.textContent = `Answer: ${data.rows[0][data.columns[0]]}`;
    } else if (data.rows.length === 1) {
      const row = data.rows[0];
      resultPre.textContent = "Answer: " + data.columns.map(c => `${c}=${row[c]}`).join(", ");
    } else {
      const table = document.createElement("table");
      const thead = document.createElement("thead");
      const trHead = document.createElement("tr");
      data.columns.forEach(c => {
        const th = document.createElement("th");
        th.textContent = c;
        trHead.appendChild(th);
      });
      thead.appendChild(trHead);
      table.appendChild(thead);
      const tbody = document.createElement("tbody");
      data.rows.forEach(row => {
        const tr = document.createElement("tr");
        data.columns.forEach(c => {
          const td = document.createElement("td");
          td.textContent = row[c] ?? '';
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      resultPre.innerHTML = "";
      resultPre.appendChild(table);
    }
  } catch (err) {
    console.error(err);
    sqlQueryPre.textContent = "Error generating SQL.";
    resultPre.textContent = err.message;
  }
});