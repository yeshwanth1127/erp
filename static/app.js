const schemaForm = document.getElementById("schema-form");
const schemaResultEl = document.getElementById("schema-result");
const nl2sqlForm = document.getElementById("nl2sql-form");
const sqlResultEl = document.getElementById("sql-result");
const rawResultEl = document.getElementById("nl2sql-raw");
const docsForm = document.getElementById("docs-form");
const docsResultEl = document.getElementById("docs-result");

const loginForm = document.getElementById("login-form");
const registerForm = document.getElementById("register-form");
const loginMsg = document.getElementById("login-message");
const registerMsg = document.getElementById("register-message");
const authCard = document.getElementById("auth-card");
const userBadge = document.getElementById("user-badge");
const userEmailLabel = document.getElementById("user-email");
const logoutBtn = document.getElementById("logout-btn");
let filesToSchemaPollTimer = null;

function setLoading(el, isLoading, label = "Processing...") {
  if (!el) return;
  if (isLoading) {
    el.dataset.originalText = el.textContent;
    el.textContent = label;
    el.disabled = true;
  } else {
    if (el.dataset.originalText) {
      el.textContent = el.dataset.originalText;
    }
    el.disabled = false;
  }
}

function setAuthState(user) {
  if (user) {
    userBadge.hidden = false;
    userEmailLabel.textContent = user.email;
    authCard.querySelectorAll("input, button").forEach((el) => (el.disabled = true));
  } else {
    userBadge.hidden = true;
    userEmailLabel.textContent = "";
    authCard.querySelectorAll("input, button").forEach((el) => (el.disabled = false));
  }
}

async function fetchMeOnLoad() {
  try {
    const resp = await fetch("/api/me");
    if (!resp.ok) return;
    const data = await resp.json();
    setAuthState(data);
  } catch {
    // ignore
  }
}

fetchMeOnLoad();

// Auth tab switching
document.querySelectorAll(".tab-button").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".tab-button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    document.querySelectorAll(".auth-form").forEach((form) => {
      if (form.dataset.panel === tab) form.classList.remove("hidden");
      else form.classList.add("hidden");
    });
  });
});

loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginMsg.textContent = "";
  loginMsg.className = "auth-message";

  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  if (!email || !password) return;

  const submitBtn = loginForm.querySelector("button[type=submit]");
  setLoading(submitBtn, true, "Signing in...");

  try {
    const formData = new FormData();
    formData.append("email", email);
    formData.append("password", password);

    const resp = await fetch("/api/login", { method: "POST", body: formData });
    const text = await resp.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }

    if (!resp.ok) {
      loginMsg.textContent = data.detail || "Login failed";
      loginMsg.classList.add("error");
      return;
    }

    loginMsg.textContent = "Logged in successfully.";
    loginMsg.classList.add("success");
    setAuthState(data);
  } catch (err) {
    loginMsg.textContent = "Error during login: " + err;
    loginMsg.classList.add("error");
  } finally {
    setLoading(submitBtn, false);
  }
});

registerForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  registerMsg.textContent = "";
  registerMsg.className = "auth-message";

  const fullName = document.getElementById("reg-full-name").value.trim();
  const email = document.getElementById("reg-email").value.trim();
  const password = document.getElementById("reg-password").value;

  if (!email || !password) return;

  const submitBtn = registerForm.querySelector("button[type=submit]");
  setLoading(submitBtn, true, "Creating...");

  try {
    const formData = new FormData();
    formData.append("email", email);
    formData.append("password", password);
    if (fullName) formData.append("full_name", fullName);

    const resp = await fetch("/api/register", { method: "POST", body: formData });
    const text = await resp.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }

    if (!resp.ok) {
      registerMsg.textContent = data.detail || "Registration failed";
      registerMsg.classList.add("error");
      return;
    }

    registerMsg.textContent = "Account created and logged in.";
    registerMsg.classList.add("success");
    setAuthState(data);
  } catch (err) {
    registerMsg.textContent = "Error during registration: " + err;
    registerMsg.classList.add("error");
  } finally {
    setLoading(submitBtn, false);
  }
});

logoutBtn?.addEventListener("click", async () => {
  try {
    await fetch("/api/logout", { method: "POST" });
  } catch {
    // ignore
  }
  setAuthState(null);
});

schemaForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  schemaResultEl.textContent = "";

  // Clear any previous polling
  if (filesToSchemaPollTimer) {
    clearInterval(filesToSchemaPollTimer);
    filesToSchemaPollTimer = null;
  }

  const fileInput = document.getElementById("schema-file");
  const files = Array.from(fileInput.files || []);
  if (!files.length) {
    schemaResultEl.textContent = "Please choose at least one company file.";
    return;
  }

  const submitBtn = schemaForm.querySelector("button[type=submit]");
  setLoading(submitBtn, true, "Starting job...");

  try {
    const formData = new FormData();
    files.forEach((f) => formData.append("files", f));

    // Step 1: trigger async job
    const resp = await fetch("/api/files-to-schema/start", {
      method: "POST",
      body: formData,
    });

    const text = await resp.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { job_id: text };
    }

    if (!resp.ok) {
      schemaResultEl.textContent =
        parsed.detail || "Failed to start schema generation job.";
      return;
    }

    const jobId = parsed.job_id;
    if (!jobId) {
      schemaResultEl.textContent =
        "Did not receive a job_id from n8n. Please check the files-to-schema-start webhook.";
      return;
    }

    schemaResultEl.textContent =
      "Job started. Waiting for n8n to generate schema.txt...\n\nJob ID: " +
      jobId;

    // Step 2: poll status
    const poll = async () => {
      try {
        const statusResp = await fetch(
          `/api/files-to-schema/status?job_id=${encodeURIComponent(jobId)}`
        );
        const statusText = await statusResp.text();
        let statusData;
        try {
          statusData = JSON.parse(statusText);
        } catch {
          statusData = { status: "unknown", raw: statusText };
        }

        if (!statusResp.ok) {
          schemaResultEl.textContent =
            statusData.detail ||
            "Error polling schema generation status. Check n8n.";
          clearInterval(filesToSchemaPollTimer);
          filesToSchemaPollTimer = null;
          return;
        }

        const status = statusData.status || "unknown";
        if (status === "pending" || status === "running") {
          schemaResultEl.textContent =
            "Schema generation is still running in n8n...\n\nJob ID: " +
            jobId;
          return;
        }

        clearInterval(filesToSchemaPollTimer);
        filesToSchemaPollTimer = null;

        if (status === "completed") {
          const schemaTxt =
            statusData.schema_txt ||
            statusData.schema ||
            statusData.data ||
            "";
          schemaResultEl.textContent =
            schemaTxt || JSON.stringify(statusData, null, 2);
        } else if (status === "failed") {
          schemaResultEl.textContent =
            "Schema generation failed: " +
            (statusData.error || JSON.stringify(statusData, null, 2));
        } else {
          schemaResultEl.textContent = JSON.stringify(statusData, null, 2);
        }
      } catch (err) {
        schemaResultEl.textContent =
          "Error while polling schema status: " + err;
        clearInterval(filesToSchemaPollTimer);
        filesToSchemaPollTimer = null;
      }
    };

    filesToSchemaPollTimer = setInterval(poll, 5000);
    await poll(); // first poll immediately
  } catch (err) {
    schemaResultEl.textContent = "Error starting schema job: " + err;
  } finally {
    setLoading(submitBtn, false);
  }
});

docsForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  docsResultEl.textContent = "";

  const filesInput = document.getElementById("docs-files");
  const files = Array.from(filesInput.files || []);
  if (!files.length) {
    docsResultEl.textContent = "Please choose at least one document.";
    return;
  }

  const submitBtn = docsForm.querySelector("button[type=submit]");
  setLoading(submitBtn, true, "Uploading...");

  try {
    const formData = new FormData();
    files.forEach((f) => formData.append("files", f));

    const resp = await fetch("/api/upload-company-docs", {
      method: "POST",
      body: formData,
    });

    const text = await resp.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }

    docsResultEl.textContent = JSON.stringify(parsed, null, 2);
  } catch (err) {
    docsResultEl.textContent = "Error uploading documents: " + err;
  } finally {
    setLoading(submitBtn, false);
  }
});

nl2sqlForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  sqlResultEl.textContent = "";
  rawResultEl.textContent = "";

  const question = document.getElementById("question").value.trim();
  const schemaHint = document.getElementById("schema-hint").value.trim();
  if (!question) {
    rawResultEl.textContent = "Please type a question first.";
    return;
  }

  const submitBtn = nl2sqlForm.querySelector("button[type=submit]");
  setLoading(submitBtn, true, "Calling n8n...");

  try {
    const formData = new FormData();
    formData.append("question", question);
    if (schemaHint) formData.append("schema_hint", schemaHint);

    const resp = await fetch("/api/nl2sql", {
      method: "POST",
      body: formData,
    });

    const text = await resp.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { sql: text };
    }

    // Try to extract a SQL field if your n8n flow returns one
    const possibleSqlKeys = ["sql", "generated_sql", "query", "result"];
    let sql = "";
    for (const key of possibleSqlKeys) {
      if (json && typeof json === "object" && key in json) {
        sql = json[key];
        break;
      }
    }
    sqlResultEl.textContent = sql || "(No explicit SQL field found in response)";
    rawResultEl.textContent = JSON.stringify(json, null, 2);
  } catch (err) {
    rawResultEl.textContent = "Error calling NL2SQL API: " + err;
  } finally {
    setLoading(submitBtn, false);
  }
});

// Clean and decode content function
function cleanAndDecodeContent(content) {
  if (!content || typeof content !== "string") {
    return "";
  }
  
  // Check if content appears to be binary/encoded (contains many non-printable characters)
  const nonPrintableCount = (content.match(/[\x00-\x08\x0B-\x0C\x0E-\x1F\x7F-\x9F]/g) || []).length;
  const totalChars = content.length;
  const nonPrintableRatio = totalChars > 0 ? nonPrintableCount / totalChars : 0;
  
  // If more than 30% non-printable characters, it's likely binary/encoded
  if (nonPrintableRatio > 0.3) {
    // Try to extract readable text portions
    let cleaned = "";
    let inReadable = false;
    let readableChunk = "";
    
    for (let i = 0; i < content.length; i++) {
      const char = content[i];
      const code = char.charCodeAt(0);
      
      // Check if character is printable (ASCII 32-126, or common UTF-8)
      if ((code >= 32 && code <= 126) || code === 9 || code === 10 || code === 13) {
        if (!inReadable) {
          inReadable = true;
          readableChunk = "";
        }
        readableChunk += char;
      } else {
        if (inReadable && readableChunk.length > 3) {
          cleaned += readableChunk + "\n";
        }
        inReadable = false;
        readableChunk = "";
      }
    }
    
    if (readableChunk.length > 3) {
      cleaned += readableChunk;
    }
    
    // If we extracted readable content, use it; otherwise show as hex/encoded
    if (cleaned.trim().length > 10) {
      return cleaned.trim();
    } else {
      // Show as encoded data with note
      return `[Binary/Encoded Data - ${totalChars} bytes]\n\nThis appears to be binary or encoded data. If this is a schema file, it may need to be decoded or converted to text format first.`;
    }
  }
  
  // Content is already readable, return as-is
  return content;
}

// Schema Parser Functions
function parseSchemaContent(content) {
  if (!content || typeof content !== "string") {
    return { tables: [], headings: [] };
  }
  
  // If content is marked as binary/encoded, return it as raw text
  if (content.includes("[Binary/Encoded Data")) {
    return { 
      tables: [], 
      headings: [],
      rawText: content,
      isBinary: true
    };
  }

  const schema = {
    tables: [],
    headings: [],
    rawContent: content,
  };

  // Try to parse SQL DDL format (CREATE TABLE statements)
  const createTableRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|"|\[)?(\w+)(?:`|"|\])?/gi;
  const tableMatches = [...content.matchAll(createTableRegex)];
  
  if (tableMatches.length > 0) {
    // SQL DDL format detected
    tableMatches.forEach((match, idx) => {
      const tableName = match[1];
      const startPos = match.index;
      const nextMatch = tableMatches[idx + 1];
      const endPos = nextMatch ? nextMatch.index : content.length;
      const tableContent = content.substring(startPos, endPos);
      
      // Extract columns
      const columnRegex = /^\s*(?:`|"|\[)?(\w+)(?:`|"|\])?\s+(\w+(?:\([^)]+\))?)/gim;
      const columns = [];
      let colMatch;
      while ((colMatch = columnRegex.exec(tableContent)) !== null) {
        columns.push({
          name: colMatch[1],
          type: colMatch[2],
        });
      }
      
      schema.tables.push({
        name: tableName,
        columns: columns,
        rawContent: tableContent,
      });
      
      schema.headings.push(tableName);
      columns.forEach((col) => {
        schema.headings.push(`${tableName}.${col.name}`);
      });
    });
  } else {
    // Try to parse other formats - look for headings/patterns
    const lines = content.split("\n");
    let currentTable = null;
    let currentColumns = [];
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith("--") || line.startsWith("#")) continue;
      
      // Look for table-like headings (lines that look like table names)
      const tableNamePattern = /^([A-Z][A-Z0-9_]*)\s*[:]?$/;
      const tableMatch = line.match(tableNamePattern);
      
      if (tableMatch && line.length < 50 && !line.includes("(")) {
        // Save previous table if exists
        if (currentTable) {
          schema.tables.push({
            name: currentTable,
            columns: currentColumns,
          });
          schema.headings.push(currentTable);
        }
        
        currentTable = tableMatch[1];
        currentColumns = [];
        schema.headings.push(currentTable);
      } else if (currentTable) {
        // Look for column definitions
        const columnPattern = /^[-*]?\s*(?:`|"|\[)?(\w+)(?:`|"|\])?\s*[:=]?\s*(\w+(?:\([^)]+\))?)?/i;
        const colMatch = line.match(columnPattern);
        
        if (colMatch) {
          const colName = colMatch[1];
          const colType = colMatch[2] || "text";
          currentColumns.push({
            name: colName,
            type: colType,
          });
          schema.headings.push(`${currentTable}.${colName}`);
        }
      } else {
        // Look for standalone headings (words in caps or title case)
        const headingPattern = /^([A-Z][A-Z0-9_\s]+)$/;
        const headingMatch = line.match(headingPattern);
        if (headingMatch && line.length < 100) {
          schema.headings.push(line.trim());
        }
      }
    }
    
    // Save last table
    if (currentTable) {
      schema.tables.push({
        name: currentTable,
        columns: currentColumns,
      });
    }
    
    // If no structured data found, extract all potential headings
    if (schema.tables.length === 0) {
      const headingLines = lines.filter(
        (line) =>
          line.trim().length > 0 &&
          line.trim().length < 100 &&
          !line.trim().startsWith("--") &&
          !line.trim().startsWith("#") &&
          /^[A-Z]/.test(line.trim())
      );
      schema.headings = [...new Set(headingLines.map((l) => l.trim()))];
    }
  }
  
  return schema;
}

// Schema Browser Logic
const schemaBrowserCard = document.getElementById("schema-browser-card");
const loadSchemasBtn = document.getElementById("load-schemas-btn");
const schemaFilterInput = document.getElementById("schema-filter");
const schemaListEl = document.getElementById("schema-list");
const schemaLoadingEl = document.getElementById("schema-loading");
const schemaErrorEl = document.getElementById("schema-error");
const schemaCountEl = document.getElementById("schema-count");

let allParsedSchemas = [];
let filteredSchemas = [];

async function loadSchemas() {
  if (!loadSchemasBtn) return;
  
  schemaLoadingEl.style.display = "block";
  schemaErrorEl.style.display = "none";
  schemaListEl.innerHTML = "";
  schemaCountEl.textContent = "";
  setLoading(loadSchemasBtn, true, "Loading...");
  
  try {
    const resp = await fetch("/api/list-schemas");
    const text = await resp.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { schemas: [], count: 0, raw: text };
    }
    
    if (!resp.ok) {
      throw new Error(data.detail || "Failed to load schemas");
    }
    
    // Handle different response formats
    let schemas = [];
    
    // Debug: log the raw response first
    console.log("Raw API Response:", data);
    console.log("Response type:", typeof data);
    console.log("Is array?", Array.isArray(data));
    console.log("Has document?", !!data.document);
    console.log("Has schemas?", !!data.schemas);
    
    // Priority 1: Check if data itself is an array (direct response from vector store)
    if (Array.isArray(data)) {
      // Transform vector store format: [{document: {pageContent, metadata}, score}]
      schemas = data.map((item) => {
        const doc = item.document || item;
        return {
          content: doc.pageContent || doc.content || doc.text || '',
          metadata: doc.metadata || {},
          id: doc.metadata?.id || doc.metadata?.source || 'unknown',
          score: item.score || null
        };
      });
    }
    // Priority 2: Check if data is a single object with document structure (single result)
    // This is the format from your curl output: {document: {...}, score: ...}
    else if (data.document) {
      // Single document response - wrap in array
      const doc = data.document;
      schemas = [{
        content: doc.pageContent || doc.content || doc.text || '',
        metadata: doc.metadata || {},
        id: doc.metadata?.id || doc.metadata?.source || 'unknown',
        score: data.score || null
      }];
    }
    // Priority 3: Check if data has schemas array (formatted response)
    else if (data.schemas && Array.isArray(data.schemas)) {
      schemas = data.schemas;
    }
    // Priority 4: Check if data has pageContent directly (another format)
    else if (data.pageContent && data.metadata) {
      schemas = [{
        content: data.pageContent || data.content || data.text || '',
        metadata: data.metadata || {},
        id: data.metadata?.id || data.metadata?.source || 'unknown',
        score: data.score || null
      }];
    }
    // Priority 5: Check for nested arrays
    else if (data.data && Array.isArray(data.data)) {
      schemas = data.data;
    } else if (data.documents && Array.isArray(data.documents)) {
      schemas = data.documents;
    }
    
    // Debug: log the processed schemas
    console.log("Processed schemas array:", schemas);
    console.log("Schemas count:", schemas.length);
    if (schemas.length > 0) {
      console.log("First schema sample:", {
        contentLength: schemas[0].content?.length || 0,
        contentPreview: schemas[0].content?.substring(0, 200) || 'no content',
        metadata: schemas[0].metadata
      });
    }
    
    if (schemas.length === 0) {
      schemaErrorEl.textContent = "No schemas found in the database. Make sure you have uploaded schema files first using the 'Company Files → Schema' section above.";
      schemaErrorEl.style.display = "block";
      allParsedSchemas = [];
      filteredSchemas = [];
      renderSchemas();
      updateSchemaCount();
      return;
    }
    
    allParsedSchemas = schemas.map((schema, idx) => {
      // Try multiple possible content fields
      let content = schema.content || schema.text || schema.pageContent || schema.data || '';
      
      // If content is still empty, try to extract from the whole schema object
      if (!content && typeof schema === 'object') {
        content = JSON.stringify(schema, null, 2);
      }
      
      // Clean and decode content if it appears to be binary/encoded
      content = cleanAndDecodeContent(content);
      
      const parsed = parseSchemaContent(content);
      
      // Log each schema for debugging
      console.log(`Schema ${idx}:`, { 
        contentLength: content.length, 
        contentPreview: content.substring(0, 200) + "...", 
        parsed 
      });
      
      return {
        ...schema,
        content: content,
        parsed: parsed,
        id: schema.id || schema.metadata?.id || schema.metadata?.source || `schema-${idx}-${Date.now()}`,
      };
    });
    
    filteredSchemas = [...allParsedSchemas];
    renderSchemas();
    updateSchemaCount();
  } catch (err) {
    schemaErrorEl.textContent = "Error loading schemas: " + err.message;
    schemaErrorEl.style.display = "block";
  } finally {
    schemaLoadingEl.style.display = "none";
    setLoading(loadSchemasBtn, false);
  }
}

function filterSchemas(filterText) {
  if (!filterText || filterText.trim() === "") {
    filteredSchemas = [...allParsedSchemas];
  } else {
    const filterLower = filterText.toLowerCase().trim();
    filteredSchemas = allParsedSchemas.filter((schema) => {
      // Search in parsed headings
      const headings = schema.parsed?.headings || [];
      const matchesHeadings = headings.some((h) =>
        h.toLowerCase().includes(filterLower)
      );
      
      // Search in table names
      const matchesTables = schema.parsed?.tables?.some((t) =>
        t.name.toLowerCase().includes(filterLower)
      );
      
      // Search in column names
      const matchesColumns = schema.parsed?.tables?.some((t) =>
        t.columns?.some((c) => c.name.toLowerCase().includes(filterLower))
      );
      
      // Search in content
      const matchesContent = (schema.content || "").toLowerCase().includes(filterLower);
      
      return matchesHeadings || matchesTables || matchesColumns || matchesContent;
    });
  }
  renderSchemas();
  updateSchemaCount();
}

function updateSchemaCount() {
  const total = allParsedSchemas.length;
  const filtered = filteredSchemas.length;
  if (total === 0) {
    schemaCountEl.textContent = "No schemas found";
  } else if (filtered === total) {
    schemaCountEl.textContent = `${total} schema${total !== 1 ? "s" : ""} loaded`;
  } else {
    schemaCountEl.textContent = `Showing ${filtered} of ${total} schema${total !== 1 ? "s" : ""}`;
  }
}

function renderSchemas() {
  if (!schemaListEl) return;
  
  if (filteredSchemas.length === 0) {
    if (allParsedSchemas.length === 0) {
      schemaListEl.innerHTML = '<div class="schema-empty">No schemas found in database. Upload schema files first.</div>';
    } else {
      schemaListEl.innerHTML = '<div class="schema-empty">No schemas match your filter. Try clearing the search box.</div>';
    }
    return;
  }
  
  schemaListEl.innerHTML = filteredSchemas
    .map((schema, idx) => {
      const parsed = schema.parsed || { tables: [], headings: [] };
      const schemaId = `schema-${idx}`;
      
      let tablesHtml = "";
      
      // Handle binary/encoded data
      if (parsed.isBinary || parsed.rawText) {
        tablesHtml = `
          <div class="schema-raw-content">
            <div class="schema-raw-header">
              <span class="schema-raw-label">Raw Content</span>
              <button class="btn small" onclick="toggleRawContent('${schemaId}-raw')">Show/Hide</button>
            </div>
            <pre class="schema-raw-text" id="${schemaId}-raw" style="display: none;">${escapeHtml(parsed.rawText || schema.content || '')}</pre>
          </div>
        `;
      } else if (parsed.tables && parsed.tables.length > 0) {
        tablesHtml = parsed.tables
          .map((table, tableIdx) => {
            const tableId = `${schemaId}-table-${tableIdx}`;
            const columnsHtml =
              table.columns && table.columns.length > 0
                ? table.columns
                    .map(
                      (col) => `
                      <div class="schema-column">
                        <span class="schema-column-name">${escapeHtml(col.name)}</span>
                        <span class="schema-column-type">${escapeHtml(col.type || "text")}</span>
                      </div>
                    `
                    )
                    .join("")
                : '<div class="schema-column-empty">No columns defined</div>';
            
            return `
              <div class="schema-table">
                <button class="schema-table-header" onclick="toggleTable('${tableId}')">
                  <span class="schema-table-icon">▶</span>
                  <span class="schema-table-name">${escapeHtml(table.name)}</span>
                  <span class="schema-table-count">${table.columns?.length || 0} columns</span>
                </button>
                <div class="schema-table-content" id="${tableId}" style="display: none;">
                  ${columnsHtml}
                </div>
              </div>
            `;
          })
          .join("");
      } else if (parsed.headings && parsed.headings.length > 0) {
        // Show headings as a list if no structured tables
        tablesHtml = `
          <div class="schema-headings-list">
            ${parsed.headings
              .map((h) => `<div class="schema-heading-item">${escapeHtml(h)}</div>`)
              .join("")}
          </div>
        `;
      } else {
        // Show raw content if no structure found
        const displayContent = schema.content || '';
        const contentPreview = displayContent.length > 500 
          ? displayContent.substring(0, 500) + '...' 
          : displayContent;
        
        tablesHtml = `
          <div class="schema-raw-content">
            <div class="schema-raw-header">
              <span class="schema-raw-label">Content Preview</span>
              <button class="btn small" onclick="toggleRawContent('${schemaId}-raw')">Show Full</button>
            </div>
            <pre class="schema-raw-text" id="${schemaId}-raw" style="display: none;">${escapeHtml(displayContent)}</pre>
            <div class="schema-content-preview">${escapeHtml(contentPreview)}</div>
          </div>
        `;
      }
      
      return `
        <div class="schema-item">
          <div class="schema-item-header">
            <span class="schema-item-title">Schema ${idx + 1}</span>
            <span class="schema-item-meta">${parsed.tables?.length || 0} tables, ${parsed.headings?.length || 0} headings</span>
          </div>
          <div class="schema-item-content">
            ${tablesHtml}
          </div>
        </div>
      `;
    })
    .join("");
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function toggleTable(tableId) {
  const content = document.getElementById(tableId);
  if (!content) return;
  
  const header = content.previousElementSibling;
  const icon = header?.querySelector(".schema-table-icon");
  
  if (content.style.display === "none") {
    content.style.display = "block";
    if (icon) icon.textContent = "▼";
  } else {
    content.style.display = "none";
    if (icon) icon.textContent = "▶";
  }
}

// Make toggleTable available globally
window.toggleTable = toggleTable;

function toggleRawContent(contentId) {
  const content = document.getElementById(contentId);
  if (!content) return;
  
  if (content.style.display === "none") {
    content.style.display = "block";
  } else {
    content.style.display = "none";
  }
}

// Make toggleRawContent available globally
window.toggleRawContent = toggleRawContent;

// Event listeners
if (loadSchemasBtn) {
  loadSchemasBtn.addEventListener("click", loadSchemas);
}

if (schemaFilterInput) {
  schemaFilterInput.addEventListener("input", (e) => {
    filterSchemas(e.target.value);
  });
}


