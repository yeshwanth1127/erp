# User Workflow Documentation

## Complete User Journey - Step by Step

### 1. Initial Page Load

**What happens:**
- User navigates to the application URL (e.g., `http://localhost:8000`)
- FastAPI serves `static/index.html`
- Browser loads HTML, CSS, and JavaScript files
- JavaScript initialization code runs automatically

**JavaScript Initialization (`app.js`):**
```javascript
(async () => {
  const user = await fetchCurrentUser();  // Check if user is logged in
  if (user) {
    fetchDashboardStats();  // Load dashboard data
  }
})();
```

**Flow:**
1. Frontend calls `GET /api/me` to check authentication
2. Backend checks session for `user_id`
3. If session exists → returns user data
4. If no session → returns 401 (unauthorized)

---

### 2. Authentication Flow

#### Scenario A: New User (Registration)

**Step 1: User sees Authentication Card**
- Authentication card is visible (user not logged in)
- Two tabs: "Login" and "Register"
- Default tab: "Login"

**Step 2: User clicks "Register" tab**
- Register form becomes visible
- Login form is hidden

**Step 3: User fills registration form**
- Full Name (optional)
- Email (required)
- Password (required, min 6 characters)

**Step 4: User submits form**
```
Frontend (app.js)
  ↓
POST /api/register
  ↓
Backend (main.py)
  ↓
- Validates email/password
- Hashes password (pbkdf2_sha256)
- Creates User record in SQLite database
- Creates session (stores user_id)
  ↓
Returns: {id, email, full_name}
  ↓
Frontend
  ↓
- Hides authentication card
- Shows user badge in header
- Displays success message
- Automatically fetches dashboard stats
```

**Step 5: User is now authenticated**
- Session cookie is set
- User can access all features

#### Scenario B: Existing User (Login)

**Step 1: User enters credentials**
- Email and password

**Step 2: User submits login form**
```
Frontend
  ↓
POST /api/login
  ↓
Backend
  ↓
- Looks up user by email in database
- Verifies password hash
- Creates session (stores user_id)
  ↓
Returns: {id, email, full_name}
  ↓
Frontend
  ↓
- Hides authentication card
- Shows user badge
- Fetches dashboard stats
```

---

### 3. Dashboard Stats Display

**What happens after authentication:**

**Step 1: Automatic Stats Fetch**
```javascript
fetchDashboardStats()
  ↓
GET /api/dashboard-stats
  ↓
Backend checks authentication
  ↓
GET https://n8n.exora.solutions/webhook/dashboard-stats
  ↓
n8n Workflow executes:
  - Connects to PostgreSQL
  - Runs SQL queries:
    * Today's Sales: SUM(sales WHERE date = today)
    * Total Products: COUNT(products WHERE active = true)
    * Weekly Growth: Calculate % change from last week
    * Active Alerts: COUNT(alerts WHERE status = 'active')
  ↓
Returns JSON:
{
  "today_sales": 12345.67,
  "total_products": 150,
  "weekly_growth": 12.5,
  "active_alerts": 3
}
  ↓
Backend returns data to frontend
  ↓
Frontend updates stat boxes:
  - Today's Sales: $12,345.67
  - Total Products: 150
  - Weekly Growth: +12.5% (green)
  - Active Alerts: 3
```

**Step 2: Manual Refresh**
- User clicks "🔄 Refresh" button in header
- Same flow as above, stats update in real-time

---

### 4. Schema Management Workflow

#### A. Upload Company Files → Generate Schema

**Step 1: User uploads files**
- Selects CSV/Excel/JSON files
- Clicks "Convert to Schema"

**Step 2: Schema generation process**
```
Frontend
  ↓
POST /api/files-to-schema/start
  Body: multipart/form-data (files)
  ↓
Backend
  ↓
POST https://n8n.exora.solutions/webhook/files-to-schema
  Body: files
  ↓
n8n Workflow:
  1. Receives files
  2. Analyzes file structure
  3. Infers database schema
  4. Generates schema.txt
  5. Stores in vector database (PGVector)
  6. Returns job_id
  ↓
Backend returns: {"job_id": "abc123"}
  ↓
Frontend starts polling
  ↓
Every 5 seconds:
  GET /api/files-to-schema/status?job_id=abc123
  ↓
Backend proxies to n8n
  ↓
n8n returns status:
  - "pending" → Keep polling
  - "running" → Keep polling
  - "completed" → Show schema.txt
  - "failed" → Show error
  ↓
When completed:
  Frontend displays schema.txt content
```

**Step 3: Schema is stored**
- Schema is embedded and stored in PostgreSQL vector database
- Can be retrieved later via Schema Browser

---

### 5. Document Upload Workflow

**Step 1: User uploads documents**
- Selects PDF/DOC/TXT/MD/CSV/Excel files
- Clicks "Upload Documents"

**Step 2: Document processing**
```
Frontend
  ↓
POST /api/upload-company-docs
  Body: multipart/form-data (files)
  ↓
Backend
  ↓
POST https://n8n.exora.solutions/webhook/upload-company-docs
  ↓
n8n Workflow:
  1. Receives documents
  2. Extracts text content
  3. Chunks documents
  4. Creates embeddings
  5. Stores in vector database (RAG knowledge base)
  ↓
Returns success/error
  ↓
Frontend displays result
```

**Step 3: Documents in knowledge base**
- Documents are now searchable via RAG
- Can be used by NL2SQL queries for context

---

### 6. Natural Language to SQL Workflow

**Step 1: User asks question**
- Types natural language question: "Show total sales by category for the last 30 days"
- Optionally adds schema hint: "schema: retail_erp, main tables: sales, inventory"

**Step 2: SQL generation**
```
Frontend
  ↓
POST /api/nl2sql
  Body: {
    "question": "Show total sales...",
    "schema_hint": "schema: retail_erp..."
  }
  ↓
Backend
  ↓
POST https://n8n.exora.solutions/webhook/nl2sql
  Body: JSON payload
  ↓
n8n Workflow:
  1. Receives question
  2. Retrieves relevant schema from vector DB
  3. Retrieves relevant documents from RAG
  4. Sends to Hrida model (NL2SQL)
  5. Model generates SQL query
  6. Returns SQL + metadata
  ↓
Backend returns response
  ↓
Frontend displays:
  - Generated SQL (formatted)
  - Raw response (JSON)
```

**Step 3: User can use SQL**
- Copy generated SQL
- Execute in database
- Or use in other tools

---

### 7. Schema Browser Workflow

**Step 1: User clicks "Load Schemas"**
```
Frontend
  ↓
GET /api/list-schemas
  ↓
Backend
  ↓
GET https://n8n.exora.solutions/webhook/schema-query
  ↓
n8n Workflow:
  1. Connects to PostgreSQL vector store
  2. Performs similarity search (or retrieves all)
  3. Returns schema documents with metadata
  ↓
Backend returns: {
  "schemas": [
    {
      "content": "CREATE TABLE...",
      "metadata": {...},
      "id": "...",
      "score": 0.95
    }
  ]
}
  ↓
Frontend:
  1. Parses schema content
  2. Extracts tables, columns, headings
  3. Renders in expandable format
```

**Step 2: User searches/filters**
- Types in search box
- Filters schemas by table name, column name, or data type
- Results update in real-time

**Step 3: User explores schemas**
- Clicks table headers to expand/collapse
- Views column names and types
- Views raw schema content

---

### 8. Logout Flow

**Step 1: User clicks "Logout"**
```
Frontend
  ↓
POST /api/logout
  ↓
Backend
  ↓
- Clears session (removes user_id)
  ↓
Returns: {"ok": true}
  ↓
Frontend
  ↓
- Hides user badge
- Shows authentication card
- Clears dashboard stats
```

**Step 2: User is logged out**
- Must log in again to access features
- Session cookie is cleared

---

## Data Flow Architecture

```
┌─────────────┐
│   Browser   │
│  (Frontend) │
└──────┬───────┘
       │ HTTP Requests
       ↓
┌─────────────┐
│   FastAPI   │
│  (Backend)  │
│  Port 8000  │
└──────┬───────┘
       │
       ├──→ SQLite (User Database)
       │    - User accounts
       │    - Sessions
       │
       └──→ n8n Webhooks
            │
            ├──→ PostgreSQL (Vector DB)
            │    - Schema embeddings
            │    - Document embeddings
            │
            ├──→ PostgreSQL (Business DB)
            │    - Sales data
            │    - Products
            │    - Alerts
            │
            └──→ AI Models
                 - Hrida (NL2SQL)
                 - Embedding models
```

---

## Key Features Summary

1. **Authentication**
   - Session-based (server-side)
   - Password hashing (pbkdf2_sha256)
   - Auto-check on page load

2. **Dashboard Stats**
   - Auto-loads after login
   - Manual refresh available
   - Real-time data from database

3. **Schema Management**
   - Upload files → Generate schema
   - Async processing with polling
   - Vector storage for retrieval

4. **Document Management**
   - Upload → Embed → Store
   - RAG knowledge base
   - Context for AI queries

5. **NL2SQL**
   - Natural language → SQL
   - Uses schema + documents for context
   - AI-powered generation

6. **Schema Browser**
   - Browse stored schemas
   - Search and filter
   - Expandable table view

---

## Error Handling

**Authentication Errors:**
- Invalid credentials → Error message
- Session expired → Redirect to login
- Network error → Error message

**API Errors:**
- n8n unreachable → Default values (stats) or error message
- Timeout → Error message
- Invalid response → Fallback handling

**User Experience:**
- Loading states for all async operations
- Error messages are user-friendly
- Graceful degradation (shows defaults if possible)

---

## Security Features

1. **Password Security**
   - Passwords are hashed (never stored plaintext)
   - Minimum 6 characters required

2. **Session Management**
   - Server-side sessions
   - Session secret from environment
   - Auto-expires on logout

3. **Authentication Required**
   - All API endpoints (except auth) require login
   - 401 errors for unauthorized access

4. **CORS Protection**
   - Configured for specific origins (currently `*` for development)

---

## Performance Considerations

1. **Polling**
   - Schema generation: 5-second intervals
   - Stops when complete or failed

2. **Caching**
   - Dashboard stats could be cached (not implemented yet)
   - Schema browser loads all at once

3. **Timeouts**
   - n8n requests: 30-120 seconds
   - Prevents hanging requests

---

This workflow ensures a smooth, secure, and feature-rich experience for users managing their ERP data through AI-powered tools.

