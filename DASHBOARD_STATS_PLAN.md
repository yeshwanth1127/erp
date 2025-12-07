# Dashboard Stats Data Fetching Plan

## Overview
The dashboard currently displays "Failed to load" for all stat cards (Today's Sales, Total Products, Weekly Growth, Active Alerts). This plan outlines how to implement data fetching for these metrics.

## Architecture
Following the existing pattern, we'll use:
- **FastAPI Backend** → Proxy to n8n webhook
- **n8n Workflow** → Execute SQL queries or aggregate data
- **Frontend JavaScript** → Fetch and display stats

## Implementation Steps

### 1. Backend API Endpoint (`main.py`)
Create a new endpoint `/api/dashboard-stats` that:
- Proxies GET request to n8n webhook: `{N8N_BASE_URL}/webhook/dashboard-stats`
- Returns JSON with stats:
  ```json
  {
    "today_sales": 12345.67,
    "total_products": 150,
    "weekly_growth": 12.5,
    "active_alerts": 3
  }
  ```
- Requires authentication (uses `get_current_user` dependency)
- Handles errors gracefully

### 2. Frontend HTML Updates (`static/index.html`)
Add IDs to stat boxes for JavaScript targeting:
- `id="stat-today-sales"` for Today's Sales
- `id="stat-total-products"` for Total Products
- `id="stat-weekly-growth"` for Weekly Growth
- `id="stat-active-alerts"` for Active Alerts

### 3. Frontend JavaScript (`static/app.js`)
Add functions:
- `fetchDashboardStats()` - Async function to call `/api/dashboard-stats`
- `updateStatBox(id, value, format)` - Update individual stat box
- `formatCurrency(value)` - Format sales as currency ($1,234.56)
- `formatPercentage(value)` - Format growth as percentage (12.5%)
- `formatNumber(value)` - Format products/alerts as integers
- Call `fetchDashboardStats()` on page load (after user authentication check)

### 4. n8n Workflow Setup
Create n8n workflow with webhook `/webhook/dashboard-stats` that:
- Connects to PostgreSQL database
- Executes SQL queries:
  - **Today's Sales**: `SELECT SUM(amount) FROM sales WHERE DATE(created_at) = CURRENT_DATE`
  - **Total Products**: `SELECT COUNT(*) FROM products WHERE active = true`
  - **Weekly Growth**: Calculate percentage change from last week
  - **Active Alerts**: `SELECT COUNT(*) FROM alerts WHERE status = 'active'`
- Returns formatted JSON response

### 5. Error Handling
- Show "Loading..." state while fetching
- Display "Failed to load" on error
- Retry logic (optional): Retry once after 3 seconds on failure
- Handle cases where user is not authenticated

### 6. Loading States
- Add loading spinner or "Loading..." text while fetching
- Update stat boxes only after successful fetch
- Keep error state if fetch fails

## Data Format Examples

### API Response Format
```json
{
  "today_sales": 12345.67,
  "total_products": 150,
  "weekly_growth": 12.5,
  "active_alerts": 3
}
```

### Display Format
- **Today's Sales**: `$12,345.67`
- **Total Products**: `150`
- **Weekly Growth**: `+12.5%` (green) or `-5.2%` (red)
- **Active Alerts**: `3`

## SQL Query Examples (for n8n)

### Today's Sales
```sql
SELECT COALESCE(SUM(amount), 0) as today_sales
FROM sales
WHERE DATE(created_at) = CURRENT_DATE;
```

### Total Products
```sql
SELECT COUNT(*) as total_products
FROM products
WHERE active = true;
```

### Weekly Growth
```sql
WITH current_week AS (
  SELECT SUM(amount) as sales
  FROM sales
  WHERE created_at >= DATE_TRUNC('week', CURRENT_DATE)
),
previous_week AS (
  SELECT SUM(amount) as sales
  FROM sales
  WHERE created_at >= DATE_TRUNC('week', CURRENT_DATE) - INTERVAL '7 days'
    AND created_at < DATE_TRUNC('week', CURRENT_DATE)
)
SELECT 
  CASE 
    WHEN previous_week.sales = 0 THEN 0
    ELSE ((current_week.sales - previous_week.sales) / previous_week.sales * 100)
  END as weekly_growth
FROM current_week, previous_week;
```

### Active Alerts
```sql
SELECT COUNT(*) as active_alerts
FROM alerts
WHERE status = 'active';
```

## Implementation Order
1. ✅ Update HTML with IDs
2. ✅ Add JavaScript functions
3. ✅ Create FastAPI endpoint
4. ⚠️ Configure n8n workflow (requires database access)
5. ✅ Test end-to-end

## Notes
- The n8n workflow requires access to your PostgreSQL database
- SQL queries should be adjusted based on your actual schema
- Consider caching stats for 1-5 minutes to reduce database load
- Weekly growth calculation may need adjustment based on business logic

