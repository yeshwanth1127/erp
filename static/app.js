// DOM Elements
const elements = {
  // Auth
  authCard: document.getElementById('auth-card'),
  authTabs: document.querySelectorAll('.tab-btn'),
  loginForm: document.getElementById('login-form'),
  registerForm: document.getElementById('register-form'),
  loginEmail: document.getElementById('login-email'),
  loginPassword: document.getElementById('login-password'),
  regName: document.getElementById('reg-name'),
  regEmail: document.getElementById('reg-email'),
  regPassword: document.getElementById('reg-password'),
  loginMsg: document.getElementById('login-msg'),
  registerMsg: document.getElementById('register-msg'),
  
  // User
  userInfo: document.getElementById('user-info'),
  userEmail: document.getElementById('user-email'),
  logoutBtn: document.getElementById('logout-btn'),
  
  // Schema
  schemaForm: document.getElementById('schema-form'),
  schemaFile: document.getElementById('schema-file'),
  schemaResult: document.getElementById('schema-result'),
  
  // NL2SQL
  nl2sqlForm: document.getElementById('nl2sql-form'),
  question: document.getElementById('question'),
  schemaHint: document.getElementById('schema-hint'),
  sqlResult: document.getElementById('sql-result'),
  nl2sqlRaw: document.getElementById('nl2sql-raw'),
  
  // Schema Browser
  schemaFilter: document.getElementById('schema-filter'),
  loadSchemasBtn: document.getElementById('load-schemas-btn'),
  schemaCount: document.getElementById('schema-count'),
  schemaLoading: document.getElementById('schema-loading'),
  schemaError: document.getElementById('schema-error'),
  schemaList: document.getElementById('schema-list'),
  
  // Dashboard
  refreshStatsBtn: document.getElementById('refresh-stats-btn'),
};

// State
let allParsedSchemas = [];
let filteredSchemas = [];
let filesToSchemaPollTimer = null;

// Utility Functions
function setLoading(element, isLoading, label = 'Processing...') {
  if (!element) return;
  if (isLoading) {
    element.dataset.originalText = element.textContent;
    element.textContent = label;
    element.disabled = true;
  } else {
    if (element.dataset.originalText) {
      element.textContent = element.dataset.originalText;
    }
    element.disabled = false;
  }
}

function showMessage(element, message, type = 'error') {
  if (!element) return;
  element.textContent = message;
  element.className = `form-message ${type}`;
  element.hidden = false;
}

function hideMessage(element) {
  if (!element) return;
  element.textContent = '';
  element.className = 'form-message';
  element.hidden = true;
}

// Authentication
function setAuthState(user) {
  if (user) {
    if (elements.userInfo) elements.userInfo.hidden = false;
    if (elements.userEmail) elements.userEmail.textContent = user.email;
    if (elements.authCard) elements.authCard.style.display = 'none';
  } else {
    if (elements.userInfo) elements.userInfo.hidden = true;
    if (elements.userEmail) elements.userEmail.textContent = '';
    if (elements.authCard) elements.authCard.style.display = 'block';
  }
}

async function fetchCurrentUser() {
  try {
    const resp = await fetch('/api/me');
    if (!resp.ok) {
      setAuthState(null);
      return null;
    }
    const data = await resp.json();
    setAuthState(data);
    return data;
  } catch (error) {
    // User not logged in
    setAuthState(null);
    return null;
  }
}

// Auth Tab Switching
if (elements.authTabs.length > 0) {
  elements.authTabs.forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      elements.authTabs.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      
      if (tab === 'login') {
        elements.loginForm.classList.remove('hidden');
        elements.registerForm.classList.add('hidden');
      } else {
        elements.loginForm.classList.add('hidden');
        elements.registerForm.classList.remove('hidden');
      }
    });
  });
}

// Login
if (elements.loginForm) {
  elements.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideMessage(elements.loginMsg);
    
    const email = elements.loginEmail?.value.trim();
    const password = elements.loginPassword?.value;
    
    if (!email || !password) return;
    
    const submitBtn = elements.loginForm.querySelector('button[type="submit"]');
    setLoading(submitBtn, true, 'Signing in...');
    
    try {
      const formData = new FormData();
      formData.append('email', email);
      formData.append('password', password);
      
      const resp = await fetch('/api/login', { method: 'POST', body: formData });
      const data = await resp.json().catch(() => ({ detail: resp.statusText }));
      
      if (!resp.ok) {
        showMessage(elements.loginMsg, data.detail || 'Login failed', 'error');
        return;
      }
      
      showMessage(elements.loginMsg, 'Logged in successfully!', 'success');
      setAuthState(data);
      // Refresh dashboard stats after login
      fetchDashboardStats();
    } catch (error) {
      showMessage(elements.loginMsg, `Error: ${error.message}`, 'error');
    } finally {
      setLoading(submitBtn, false);
    }
  });
}

// Register
if (elements.registerForm) {
  elements.registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideMessage(elements.registerMsg);
    
    const fullName = elements.regName?.value.trim();
    const email = elements.regEmail?.value.trim();
    const password = elements.regPassword?.value;
    
    if (!email || !password) return;
    
    const submitBtn = elements.registerForm.querySelector('button[type="submit"]');
    setLoading(submitBtn, true, 'Creating account...');
    
    try {
      const formData = new FormData();
      formData.append('email', email);
      formData.append('password', password);
      if (fullName) formData.append('full_name', fullName);
      
      const resp = await fetch('/api/register', { method: 'POST', body: formData });
      const data = await resp.json().catch(() => ({ detail: resp.statusText }));
      
      if (!resp.ok) {
        showMessage(elements.registerMsg, data.detail || 'Registration failed', 'error');
        return;
      }
      
      showMessage(elements.registerMsg, 'Account created successfully!', 'success');
      setAuthState(data);
      // Refresh dashboard stats after registration
      fetchDashboardStats();
    } catch (error) {
      showMessage(elements.registerMsg, `Error: ${error.message}`, 'error');
    } finally {
      setLoading(submitBtn, false);
    }
  });
}

// Logout
if (elements.logoutBtn) {
  elements.logoutBtn.addEventListener('click', async () => {
    try {
      await fetch('/api/logout', { method: 'POST' });
    } catch (error) {
      // Ignore
    }
    setAuthState(null);
  });
}

// Schema Form
if (elements.schemaForm) {
  elements.schemaForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (elements.schemaResult) elements.schemaResult.textContent = '';
    
    if (filesToSchemaPollTimer) {
      clearInterval(filesToSchemaPollTimer);
      filesToSchemaPollTimer = null;
    }
    
    const files = Array.from(elements.schemaFile?.files || []);
    if (!files.length) {
      if (elements.schemaResult) elements.schemaResult.textContent = 'Please select at least one file.';
      return;
    }
    
    const submitBtn = elements.schemaForm.querySelector('button[type="submit"]');
    setLoading(submitBtn, true, 'Starting...');
    
    try {
      const formData = new FormData();
      files.forEach(f => formData.append('files', f));
      
      const resp = await fetch('/api/files-to-schema/start', { method: 'POST', body: formData });
      const data = await resp.json().catch(() => ({ job_id: resp.text }));
      
      if (!resp.ok) {
        if (elements.schemaResult) elements.schemaResult.textContent = data.detail || 'Failed to start job.';
        return;
      }
      
      const jobId = data.job_id;
      if (!jobId) {
        if (elements.schemaResult) elements.schemaResult.textContent = 'No job ID received.';
        return;
      }
      
      if (elements.schemaResult) elements.schemaResult.textContent = `Job started. Waiting...\nJob ID: ${jobId}`;
      
      const poll = async () => {
        try {
          const statusResp = await fetch(`/api/files-to-schema/status?job_id=${encodeURIComponent(jobId)}`);
          const statusData = await statusResp.json().catch(() => ({ status: 'unknown', raw: statusResp.text }));
          
          if (!statusResp.ok) {
            if (elements.schemaResult) elements.schemaResult.textContent = statusData.detail || 'Error polling status.';
            clearInterval(filesToSchemaPollTimer);
            filesToSchemaPollTimer = null;
            return;
          }
          
          const status = statusData.status || 'unknown';
          if (status === 'pending' || status === 'running') {
            if (elements.schemaResult) elements.schemaResult.textContent = `Processing...\nJob ID: ${jobId}`;
            return;
          }
          
          clearInterval(filesToSchemaPollTimer);
          filesToSchemaPollTimer = null;
          
          if (status === 'completed') {
            const schemaTxt = statusData.schema_txt || statusData.schema || statusData.data || '';
            if (elements.schemaResult) elements.schemaResult.textContent = schemaTxt || JSON.stringify(statusData, null, 2);
          } else if (status === 'failed') {
            if (elements.schemaResult) elements.schemaResult.textContent = `Failed: ${statusData.error || JSON.stringify(statusData)}`;
          } else {
            if (elements.schemaResult) elements.schemaResult.textContent = JSON.stringify(statusData, null, 2);
          }
        } catch (err) {
          if (elements.schemaResult) elements.schemaResult.textContent = `Error: ${err.message}`;
          clearInterval(filesToSchemaPollTimer);
          filesToSchemaPollTimer = null;
        }
      };
      
      filesToSchemaPollTimer = setInterval(poll, 5000);
      await poll();
    } catch (error) {
      if (elements.schemaResult) elements.schemaResult.textContent = `Error: ${error.message}`;
    } finally {
      setLoading(submitBtn, false);
    }
  });
}

// NL2SQL Form
if (elements.nl2sqlForm) {
  elements.nl2sqlForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (elements.sqlResult) elements.sqlResult.textContent = '';
    if (elements.nl2sqlRaw) elements.nl2sqlRaw.textContent = '';
    
    const question = elements.question?.value.trim();
    const schemaHint = elements.schemaHint?.value.trim();
    
    if (!question) {
      if (elements.nl2sqlRaw) elements.nl2sqlRaw.textContent = 'Please enter a question.';
      return;
    }
    
    const submitBtn = elements.nl2sqlForm.querySelector('button[type="submit"]');
    setLoading(submitBtn, true, 'Generating...');
    
    try {
      const formData = new FormData();
      formData.append('question', question);
      if (schemaHint) formData.append('schema_hint', schemaHint);
      
      const resp = await fetch('/api/nl2sql', { method: 'POST', body: formData });
      const data = await resp.json().catch(() => ({ sql: resp.text }));
      
      const sqlKeys = ['sql', 'generated_sql', 'query', 'result'];
      let sql = '';
      for (const key of sqlKeys) {
        if (data && typeof data === 'object' && key in data) {
          sql = data[key];
          break;
        }
      }
      
      if (elements.sqlResult) elements.sqlResult.textContent = sql || '(No SQL found in response)';
      if (elements.nl2sqlRaw) elements.nl2sqlRaw.textContent = JSON.stringify(data, null, 2);
    } catch (error) {
      if (elements.nl2sqlRaw) elements.nl2sqlRaw.textContent = `Error: ${error.message}`;
    } finally {
      setLoading(submitBtn, false);
    }
  });
}

// Schema Parser
function parseSchemaContent(content) {
  if (!content || typeof content !== 'string') {
    return { tables: [], headings: [] };
  }
  
  const schema = { tables: [], headings: [], rawContent: content };
  
  // Check for binary/encoded data
  const nonPrintableCount = (content.match(/[\x00-\x08\x0B-\x0C\x0E-\x1F\x7F-\x9F]/g) || []).length;
  const nonPrintableRatio = content.length > 0 ? nonPrintableCount / content.length : 0;
  
  if (nonPrintableRatio > 0.3) {
    let cleaned = '';
    let readableChunk = '';
    let inReadable = false;
    
    for (let i = 0; i < content.length; i++) {
      const char = content[i];
      const code = char.charCodeAt(0);
      
      if ((code >= 32 && code <= 126) || code === 9 || code === 10 || code === 13) {
        if (!inReadable) {
          inReadable = true;
          readableChunk = '';
        }
        readableChunk += char;
      } else {
        if (inReadable && readableChunk.length > 3) {
          cleaned += readableChunk + '\n';
        }
        inReadable = false;
        readableChunk = '';
      }
    }
    
    if (readableChunk.length > 3) {
      cleaned += readableChunk;
    }
    
    if (cleaned.trim().length > 10) {
      content = cleaned.trim();
    } else {
      return {
        tables: [],
        headings: [],
        rawText: `[Binary/Encoded Data - ${content.length} bytes]\n\nThis appears to be binary or encoded data.`,
        isBinary: true
      };
    }
  }
  
  // Parse SQL DDL
  const createTableRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|"|\[)?(\w+)(?:`|"|\])?/gi;
  const tableMatches = [...content.matchAll(createTableRegex)];
  
  if (tableMatches.length > 0) {
    tableMatches.forEach((match, idx) => {
      const tableName = match[1];
      const startPos = match.index;
      const nextMatch = tableMatches[idx + 1];
      const endPos = nextMatch ? nextMatch.index : content.length;
      const tableContent = content.substring(startPos, endPos);
      
      const columnRegex = /^\s*(?:`|"|\[)?(\w+)(?:`|"|\])?\s+(\w+(?:\([^)]+\))?)/gim;
      const columns = [];
      let colMatch;
      while ((colMatch = columnRegex.exec(tableContent)) !== null) {
        columns.push({ name: colMatch[1], type: colMatch[2] });
      }
      
      schema.tables.push({ name: tableName, columns, rawContent: tableContent });
      schema.headings.push(tableName);
      columns.forEach(col => schema.headings.push(`${tableName}.${col.name}`));
    });
  } else {
    // Parse other formats
    const lines = content.split('\n');
    let currentTable = null;
    let currentColumns = [];
    
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('--') || trimmed.startsWith('#')) continue;
      
      const tablePattern = /^([A-Z][A-Z0-9_]*)\s*[:]?$/;
      const tableMatch = trimmed.match(tablePattern);
      
      if (tableMatch && trimmed.length < 50 && !trimmed.includes('(')) {
        if (currentTable) {
          schema.tables.push({ name: currentTable, columns: currentColumns });
          schema.headings.push(currentTable);
        }
        currentTable = tableMatch[1];
        currentColumns = [];
        schema.headings.push(currentTable);
      } else if (currentTable) {
        const colPattern = /^[-*]?\s*(?:`|"|\[)?(\w+)(?:`|"|\])?\s*[:=]?\s*(\w+(?:\([^)]+\))?)?/i;
        const colMatch = trimmed.match(colPattern);
        if (colMatch) {
          currentColumns.push({ name: colMatch[1], type: colMatch[2] || 'text' });
          schema.headings.push(`${currentTable}.${colMatch[1]}`);
        }
      } else {
        const headingPattern = /^([A-Z][A-Z0-9_\s]+)$/;
        if (headingPattern.test(trimmed) && trimmed.length < 100) {
          schema.headings.push(trimmed);
        }
      }
    }
    
    if (currentTable) {
      schema.tables.push({ name: currentTable, columns: currentColumns });
    }
    
    if (schema.tables.length === 0) {
      const headingLines = lines.filter(l => {
        const t = l.trim();
        return t.length > 0 && t.length < 100 && !t.startsWith('--') && !t.startsWith('#') && /^[A-Z]/.test(t);
      });
      schema.headings = [...new Set(headingLines.map(l => l.trim()))];
    }
  }
  
  return schema;
}

// Schema Browser
async function loadSchemas() {
  if (!elements.loadSchemasBtn) return;
  
  if (elements.schemaLoading) elements.schemaLoading.hidden = false;
  if (elements.schemaError) elements.schemaError.hidden = true;
  if (elements.schemaList) elements.schemaList.innerHTML = '';
  if (elements.schemaCount) elements.schemaCount.textContent = '';
  
  setLoading(elements.loadSchemasBtn, true, 'Loading...');
  
  try {
    const resp = await fetch('/api/list-schemas');
    const text = await resp.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { schemas: [], count: 0, raw: text };
    }
    
    if (!resp.ok) {
      throw new Error(data.detail || 'Failed to load schemas');
    }
    
    let schemas = data.schemas || [];
    
    if (!Array.isArray(schemas)) {
      if (Array.isArray(data)) {
        schemas = data.map(item => {
          const doc = item.document || item;
          return {
            content: doc.pageContent || doc.content || doc.text || '',
            metadata: doc.metadata || {},
            id: doc.metadata?.id || doc.metadata?.source || 'unknown',
            score: item.score || null
          };
        });
      } else if (data.document) {
        const doc = data.document;
        schemas = [{
          content: doc.pageContent || doc.content || doc.text || '',
          metadata: doc.metadata || {},
          id: doc.metadata?.id || doc.metadata?.source || 'unknown',
          score: data.score || null
        }];
      } else if (data.pageContent && data.metadata) {
        schemas = [{
          content: data.pageContent || data.content || data.text || '',
          metadata: data.metadata || {},
          id: data.metadata?.id || data.metadata?.source || 'unknown',
          score: data.score || null
        }];
      }
    }
    
    if (schemas.length === 0) {
      if (elements.schemaError) {
        elements.schemaError.textContent = 'No schemas found. Upload schema files first.';
        elements.schemaError.hidden = false;
      }
      allParsedSchemas = [];
      filteredSchemas = [];
      renderSchemas();
      updateSchemaCount();
      return;
    }
    
    allParsedSchemas = schemas.map((schema, idx) => {
      let content = schema.content || schema.text || schema.pageContent || schema.data || '';
      if (!content && typeof schema === 'object') {
        content = JSON.stringify(schema, null, 2);
      }
      
      const parsed = parseSchemaContent(content);
      return {
        ...schema,
        content,
        parsed,
        id: schema.id || schema.metadata?.id || schema.metadata?.source || `schema-${idx}`,
      };
    });
    
    filteredSchemas = [...allParsedSchemas];
    renderSchemas();
    updateSchemaCount();
  } catch (error) {
    if (elements.schemaError) {
      elements.schemaError.textContent = `Error: ${error.message}`;
      elements.schemaError.hidden = false;
    }
  } finally {
    if (elements.schemaLoading) elements.schemaLoading.hidden = true;
    setLoading(elements.loadSchemasBtn, false);
  }
}

function filterSchemas(filterText) {
  if (!filterText || filterText.trim() === '') {
    filteredSchemas = [...allParsedSchemas];
  } else {
    const filterLower = filterText.toLowerCase().trim();
    filteredSchemas = allParsedSchemas.filter(schema => {
      const headings = schema.parsed?.headings || [];
      const matchesHeadings = headings.some(h => h.toLowerCase().includes(filterLower));
      const matchesTables = schema.parsed?.tables?.some(t => t.name.toLowerCase().includes(filterLower));
      const matchesColumns = schema.parsed?.tables?.some(t => t.columns?.some(c => c.name.toLowerCase().includes(filterLower)));
      const matchesContent = (schema.content || '').toLowerCase().includes(filterLower);
      return matchesHeadings || matchesTables || matchesColumns || matchesContent;
    });
  }
  renderSchemas();
  updateSchemaCount();
}

function updateSchemaCount() {
  if (!elements.schemaCount) return;
  const total = allParsedSchemas.length;
  const filtered = filteredSchemas.length;
  if (total === 0) {
    elements.schemaCount.textContent = 'No schemas found';
  } else if (filtered === total) {
    elements.schemaCount.textContent = `${total} schema${total !== 1 ? 's' : ''} loaded`;
  } else {
    elements.schemaCount.textContent = `Showing ${filtered} of ${total} schema${total !== 1 ? 's' : ''}`;
  }
}

function renderSchemas() {
  if (!elements.schemaList) return;
  
  if (filteredSchemas.length === 0) {
    if (allParsedSchemas.length === 0) {
      elements.schemaList.innerHTML = '<div class="empty-state">No schemas found. Upload schema files first.</div>';
    } else {
      elements.schemaList.innerHTML = '<div class="empty-state">No schemas match your filter.</div>';
    }
    return;
  }
  
  elements.schemaList.innerHTML = filteredSchemas.map((schema, idx) => {
    const parsed = schema.parsed || { tables: [], headings: [] };
    const schemaId = `schema-${idx}`;
    
    let contentHtml = '';
    
    if (parsed.isBinary || parsed.rawText) {
      contentHtml = `
        <div class="schema-raw-content">
          <div class="schema-raw-header">
            <span class="schema-raw-label">Raw Content</span>
            <button class="btn-small" onclick="toggleRaw('${schemaId}-raw')">Show/Hide</button>
          </div>
          <pre class="schema-raw-text" id="${schemaId}-raw">${escapeHtml(parsed.rawText || schema.content || '')}</pre>
        </div>
      `;
    } else if (parsed.tables && parsed.tables.length > 0) {
      contentHtml = parsed.tables.map((table, tableIdx) => {
        const tableId = `${schemaId}-table-${tableIdx}`;
        const columnsHtml = table.columns && table.columns.length > 0
          ? table.columns.map(col => `
              <div class="schema-column">
                <span class="schema-column-name">${escapeHtml(col.name)}</span>
                <span class="schema-column-type">${escapeHtml(col.type || 'text')}</span>
              </div>
            `).join('')
          : '<div class="empty-state">No columns defined</div>';
        
        return `
          <div class="schema-table">
            <button class="schema-table-header" onclick="toggleTable('${tableId}')">
              <span class="schema-table-icon">▶</span>
              <span class="schema-table-name">${escapeHtml(table.name)}</span>
              <span class="schema-table-count">${table.columns?.length || 0} columns</span>
            </button>
            <div class="schema-table-content" id="${tableId}">
              ${columnsHtml}
            </div>
          </div>
        `;
      }).join('');
    } else if (parsed.headings && parsed.headings.length > 0) {
      contentHtml = `
        <div class="schema-headings-list">
          ${parsed.headings.map(h => `<div class="schema-heading-item">${escapeHtml(h)}</div>`).join('')}
        </div>
      `;
    } else {
      const displayContent = schema.content || '';
      const preview = displayContent.length > 500 ? displayContent.substring(0, 500) + '...' : displayContent;
      contentHtml = `
        <div class="schema-raw-content">
          <div class="schema-raw-header">
            <span class="schema-raw-label">Content Preview</span>
            <button class="btn-small" onclick="toggleRaw('${schemaId}-raw')">Show Full</button>
          </div>
          <pre class="schema-raw-text" id="${schemaId}-raw">${escapeHtml(displayContent)}</pre>
          <div class="schema-content-preview">${escapeHtml(preview)}</div>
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
          ${contentHtml}
        </div>
      </div>
    `;
  }).join('');
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function toggleTable(tableId) {
  const content = document.getElementById(tableId);
  if (!content) return;
  const header = content.previousElementSibling;
  const icon = header?.querySelector('.schema-table-icon');
  if (content.classList.contains('show')) {
    content.classList.remove('show');
    if (icon) icon.textContent = '▶';
  } else {
    content.classList.add('show');
    if (icon) icon.textContent = '▼';
  }
}

function toggleRaw(contentId) {
  const content = document.getElementById(contentId);
  if (!content) return;
  if (content.classList.contains('show')) {
    content.classList.remove('show');
  } else {
    content.classList.add('show');
  }
}

window.toggleTable = toggleTable;
window.toggleRaw = toggleRaw;

// Event Listeners
if (elements.loadSchemasBtn) {
  elements.loadSchemasBtn.addEventListener('click', loadSchemas);
}

if (elements.schemaFilter) {
  elements.schemaFilter.addEventListener('input', (e) => {
    filterSchemas(e.target.value);
  });
}

if (elements.refreshStatsBtn) {
  elements.refreshStatsBtn.addEventListener('click', () => {
    fetchDashboardStats();
  });
}

// ============================================================================
// Dashboard Stats
// ============================================================================

const statElements = {
  todaySales: document.getElementById('stat-today-sales'),
  totalProducts: document.getElementById('stat-total-products'),
  weeklyGrowth: document.getElementById('stat-weekly-growth'),
  activeAlerts: document.getElementById('stat-active-alerts'),
};

// Formatting functions
const formatters = {
  currency: (value) => {
    if (value === null || value === undefined || isNaN(value)) return 'N/A';
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  },
  
  percentage: (value) => {
    if (value === null || value === undefined || isNaN(value)) return 'N/A';
    const sign = value >= 0 ? '+' : '';
    return `${sign}${value.toFixed(1)}%`;
  },
  
  number: (value) => {
    if (value === null || value === undefined || isNaN(value)) return 'N/A';
    return new Intl.NumberFormat('en-US').format(value);
  },
};

function updateStatBox(element, value, formatter, isError = false) {
  if (!element) return;
  
  element.classList.remove('error', 'loading');
  
  if (isError) {
    element.classList.add('error');
    element.textContent = 'Failed to load';
  } else {
    element.textContent = formatter(value);
  }
}

function setStatLoading(element, isLoading = true) {
  if (!element) return;
  if (isLoading) {
    element.classList.add('loading');
    element.textContent = 'Loading...';
  } else {
    element.classList.remove('loading');
  }
}

async function fetchDashboardStats() {
  // Set loading state for all stats
  Object.values(statElements).forEach(el => setStatLoading(el, true));
  
  try {
    const resp = await fetch('/api/dashboard-stats');
    
    if (!resp.ok) {
      // If 401, user not authenticated - don't show error
      if (resp.status === 401) {
        Object.values(statElements).forEach(el => setStatLoading(el, false));
        return;
      }
      throw new Error(`HTTP ${resp.status}: ${resp.statusText}`);
    }
    
    const data = await resp.json();
    
    // Update each stat box
    updateStatBox(statElements.todaySales, data.today_sales, formatters.currency);
    updateStatBox(statElements.totalProducts, data.total_products, formatters.number);
    updateStatBox(statElements.weeklyGrowth, data.weekly_growth, formatters.percentage);
    updateStatBox(statElements.activeAlerts, data.active_alerts, formatters.number);
    
    // Color code growth (green for positive, red for negative)
    if (statElements.weeklyGrowth && data.weekly_growth !== null && !isNaN(data.weekly_growth)) {
      statElements.weeklyGrowth.style.color = data.weekly_growth >= 0 ? '#22c55e' : '#ef4444';
    }
  } catch (error) {
    // Set all stats to error state
    const errorFormatters = [formatters.currency, formatters.number, formatters.percentage, formatters.number];
    Object.values(statElements).forEach((el, idx) => {
      updateStatBox(el, null, errorFormatters[idx], true);
    });
    console.error('Failed to fetch dashboard stats:', error);
  }
}

// ============================================================================
// Initialization
// ============================================================================

(async () => {
  // Check authentication status
  const user = await fetchCurrentUser();
  
  // Fetch dashboard stats (will fail gracefully if not authenticated)
  if (user) {
    fetchDashboardStats();
  }
})();
