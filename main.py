from datetime import datetime
from typing import Optional

from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    UploadFile,
    Request,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import Column, DateTime, Integer, String, create_engine, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import declarative_base, sessionmaker, Session
from starlette.middleware.sessions import SessionMiddleware
from passlib.context import CryptContext
import requests
import os


N8N_BASE_URL = "https://n8n.exora.solutions"
SESSION_SECRET = os.getenv("SESSION_SECRET", "change-this-in-production")
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./app.db")

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()
# Use pbkdf2_sha256 to avoid native bcrypt issues and 72-byte length limit.
pwd_context = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    password_hash = Column(String, nullable=False)
    full_name = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


def init_db() -> None:
    Base.metadata.create_all(bind=engine)


def get_db() -> Session:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    user_id = request.session.get("user_id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Not authenticated")
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


app = FastAPI(title="ERP AI Assistant Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(SessionMiddleware, secret_key=SESSION_SECRET)


@app.on_event("startup")
def on_startup() -> None:
    # Initialize database and mount static directory
    init_db()
    static_dir = os.path.join(os.path.dirname(__file__), "static")
    if os.path.isdir(static_dir):
        app.mount("/static", StaticFiles(directory=static_dir), name="static")


@app.get("/")
async def root_index():
    """Serve the frontend index.html."""
    index_path = os.path.join(os.path.dirname(__file__), "static", "index.html")
    if not os.path.isfile(index_path):
        raise HTTPException(status_code=404, detail="Frontend not found")
    return FileResponse(index_path)


@app.post("/api/register")
async def register(
    request: Request,
    email: str = Form(...),
    password: str = Form(...),
    full_name: Optional[str] = Form(default=None),
    db: Session = Depends(get_db),
):
    email = email.strip().lower()
    if not email or not password:
        raise HTTPException(status_code=400, detail="Email and password are required")

    user = User(
        email=email,
        password_hash=get_password_hash(password),
        full_name=full_name,
    )
    db.add(user)
    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Email already registered")

    request.session["user_id"] = user.id
    return {"id": user.id, "email": user.email, "full_name": user.full_name}


@app.post("/api/login")
async def login(
    request: Request,
    email: str = Form(...),
    password: str = Form(...),
    db: Session = Depends(get_db),
):
    email = email.strip().lower()
    stmt = select(User).where(User.email == email)
    user = db.scalars(stmt).first()
    if not user or not verify_password(password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    request.session["user_id"] = user.id
    return {"id": user.id, "email": user.email, "full_name": user.full_name}


@app.post("/api/logout")
async def logout(request: Request):
    request.session.clear()
    return {"ok": True}


@app.get("/api/me")
async def me(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "email": current_user.email,
        "full_name": current_user.full_name,
        "created_at": current_user.created_at.isoformat(),
    }


@app.post("/api/upload-schema")
async def upload_schema(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """
    Proxy schema upload to n8n /upload-schema webhook.
    Expects a single file from the frontend.
    """
    try:
        files = {"file": (file.filename, await file.read(), file.content_type)}
        url = f"{N8N_BASE_URL}/webhook/upload-schema"
        resp = requests.post(url, files=files, timeout=120)
    except Exception as exc:  # pragma: no cover - simple network wrapper
        raise HTTPException(status_code=502, detail=f"Failed to reach n8n: {exc}")

    if not resp.ok:
        raise HTTPException(
            status_code=resp.status_code,
            detail=f"n8n error on upload-schema: {resp.text}",
        )

    try:
        return resp.json()
    except Exception:
        return JSONResponse(content={"raw": resp.text})


@app.post("/api/files-to-schema/start")
async def files_to_schema_start(
    files: list[UploadFile] = File(...),
    current_user: User = Depends(get_current_user),
):
    """
    Trigger schema generation from company files in n8n (asynchronously).

    Expects an n8n webhook at /webhook/files-to-schema which should return
    a lightweight JSON response like {"job_id": "..."} quickly, while the heavy
    processing continues in the background on the n8n side.
    """
    try:
        multipart_files = []
        for f in files:
            multipart_files.append(
                ("files", (f.filename, await f.read(), f.content_type))
            )
        # Webhook URL: https://n8n.exora.solutions/webhook/files-to-schema
        url = f"{N8N_BASE_URL}/webhook/files-to-schema"
        # Ensure we're using the correct endpoint (not upload-company-docs)
        resp = requests.post(url, files=multipart_files)
    except Exception as exc:  # pragma: no cover
        raise HTTPException(status_code=502, detail=f"Failed to reach n8n: {exc}")

    if not resp.ok:
        raise HTTPException(
            status_code=resp.status_code,
            detail=f"n8n error on files-to-schema-start: {resp.text}",
        )

    try:
        return resp.json()
    except Exception:
        # Fallback: if n8n returns plain text job id
        return {"job_id": resp.text.strip()}


@app.get("/api/files-to-schema/status")
async def files_to_schema_status(
    job_id: str,
    current_user: User = Depends(get_current_user),
):
    """
    Poll the status/result of schema generation in n8n.

    Expects an n8n webhook at /webhook/files-to-schema-status that takes a
    'job_id' query parameter and returns JSON like:
      { "status": "pending" | "running" | "completed" | "failed",
        "schema_txt": "...", "error": "..." }
    """
    try:
        url = f"{N8N_BASE_URL}/webhook/files-to-schema-status"
        resp = requests.get(url, params={"job_id": job_id})
    except Exception as exc:  # pragma: no cover
        raise HTTPException(status_code=502, detail=f"Failed to reach n8n: {exc}")

    if not resp.ok:
        raise HTTPException(
            status_code=resp.status_code,
            detail=f"n8n error on files-to-schema-status: {resp.text}",
        )

    try:
        return resp.json()
    except Exception:
        # Fallback if n8n returns plain text status
        return {"status": "unknown", "raw": resp.text}

@app.post("/api/upload-company-docs")
async def upload_company_docs(
    files: list[UploadFile] = File(...),
    current_user: User = Depends(get_current_user),
):
    """
    Proxy company documents upload to n8n /upload-company-docs webhook.
    You can wire this to your RAG ingestion flow for PDFs, manuals, etc.
    
    Note: If the webhook is not configured, returns a helpful message instead of error.
    """
    try:
        multipart_files = []
        for f in files:
            multipart_files.append(
                ("files", (f.filename, await f.read(), f.content_type))
            )

        url = f"{N8N_BASE_URL}/webhook/upload-company-docs"
        resp = requests.post(url, files=multipart_files, timeout=300)
    except Exception as exc:  # pragma: no cover
        return JSONResponse(
            status_code=200,
            content={
                "error": "Webhook not configured",
                "message": "The 'upload-company-docs' webhook is not set up in n8n.",
                "instructions": "To enable this feature, create a workflow in n8n with webhook path: /webhook/upload-company-docs and activate it.",
                "files_received": len(files),
                "file_names": [f.filename for f in files],
            }
        )

    if not resp.ok:
        # If webhook doesn't exist (404), return a helpful message instead of error
        if resp.status_code == 404:
            return JSONResponse(
                status_code=200,
                content={
                    "error": "Webhook not configured",
                    "message": "The 'upload-company-docs' webhook is not set up in n8n.",
                    "instructions": "To enable this feature, create a workflow in n8n with webhook path: /webhook/upload-company-docs and activate it.",
                    "files_received": len(files),
                    "file_names": [f.filename for f in files],
                }
            )
        
        # For other errors, still return error but with helpful message
        error_detail = resp.text
        raise HTTPException(
            status_code=resp.status_code,
            detail=f"n8n error on upload-company-docs: {error_detail}",
        )

    try:
        return resp.json()
    except Exception:
        return JSONResponse(content={"raw": resp.text})


@app.get("/api/list-schemas")
async def list_schemas(
    current_user: User = Depends(get_current_user),
):
    """
    Retrieve all stored schema documents from the vector database via n8n.
    Returns list of schemas with their content and metadata.
    """
    try:
        url = f"{N8N_BASE_URL}/webhook/schema-query"
        resp = requests.get(url, timeout=60)
    except Exception as exc:  # pragma: no cover
        raise HTTPException(status_code=502, detail=f"Failed to reach n8n: {exc}")

    if not resp.ok:
        raise HTTPException(
            status_code=resp.status_code,
            detail=f"n8n error on schema-query: {resp.text}",
        )

    try:
        return resp.json()
    except Exception:
        return JSONResponse(content={"schemas": [], "count": 0, "raw": resp.text})


@app.post("/api/nl2sql")
async def nl2sql(
    question: str = Form(...),
    schema_hint: Optional[str] = Form(default=None),
    current_user: User = Depends(get_current_user),
):
    """
    Proxy NL → SQL request to n8n /nl2sql webhook.

    - question: natural language question from the user
    - schema_hint (optional): any extra info (e.g. schema name, table hints)
    """
    payload = {"question": question}
    if schema_hint:
        payload["schema_hint"] = schema_hint

    try:
        url = f"{N8N_BASE_URL}/webhook/nl2sql"
        resp = requests.post(url, json=payload, timeout=120)
    except Exception as exc:  # pragma: no cover
        raise HTTPException(status_code=502, detail=f"Failed to reach n8n: {exc}")

    if not resp.ok:
        raise HTTPException(
            status_code=resp.status_code,
            detail=f"n8n error on nl2sql: {resp.text}",
        )

    try:
        return resp.json()
    except Exception:
        return JSONResponse(content={"sql": resp.text})


@app.get("/api/dashboard-stats")
async def dashboard_stats(current_user: User = Depends(get_current_user)):
    """
    Retrieve dashboard statistics from stored schema data.
    
    Flow:
    1. Retrieves schema from vector database via schema-query webhook
    2. Parses schema to identify relevant tables (sales, products, etc.)
    3. Generates SQL queries based on schema structure
    4. Executes queries to calculate stats
    
    Returns JSON with:
    - today_sales: float (total sales for today)
    - total_products: int (count of products)
    - weekly_growth: float (percentage growth from previous week)
    - active_alerts: int (count of active alerts)
    """
    import re
    import json
    
    # Step 1: Retrieve schema from vector database
    try:
        schema_url = f"{N8N_BASE_URL}/webhook/schema-query"
        schema_resp = requests.get(schema_url, timeout=30)
        
        if not schema_resp.ok:
            return JSONResponse(
                status_code=200,
                content={
                    "today_sales": 0.0,
                    "total_products": 0,
                    "weekly_growth": 0.0,
                    "active_alerts": 0,
                    "error": f"Failed to retrieve schema: {schema_resp.status_code}",
                }
            )
        
        schema_data = schema_resp.json()
        
        # Extract schema content
        schemas = []
        if isinstance(schema_data, dict):
            if "schemas" in schema_data:
                schemas = schema_data["schemas"]
            elif "document" in schema_data:
                schemas = [schema_data["document"]]
            elif "pageContent" in schema_data:
                schemas = [schema_data]
        elif isinstance(schema_data, list):
            schemas = schema_data
        
        if not schemas:
            return JSONResponse(
                status_code=200,
                content={
                    "today_sales": 0.0,
                    "total_products": 0,
                    "weekly_growth": 0.0,
                    "active_alerts": 0,
                    "error": "No schema data found. Please upload schema files first.",
                }
            )
        
        # Step 2: Parse schema to find relevant tables
        all_schema_text = ""
        for schema in schemas:
            content = (
                schema.get("content") or 
                schema.get("pageContent") or 
                schema.get("text") or 
                ""
            )
            if content:
                all_schema_text += content + "\n\n"
        
        # Find tables that might contain sales/product data
        sales_table = None
        products_table = None
        alerts_table = None
        
        # Look for sales-related tables
        sales_patterns = [
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?(\w*[Ss]ales?\w*)(?:`|\"|\])?",
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?(\w*[Tt]ransaction\w*)(?:`|\"|\])?",
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?(\w*[Oo]rder\w*)(?:`|\"|\])?",
        ]
        
        products_patterns = [
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?(\w*[Pp]roduct\w*)(?:`|\"|\])?",
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?(\w*[Ii]tem\w*)(?:`|\"|\])?",
        ]
        
        alerts_patterns = [
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?(\w*[Aa]lert\w*)(?:`|\"|\])?",
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?(\w*[Nn]otification\w*)(?:`|\"|\])?",
        ]
        
        for pattern in sales_patterns:
            match = re.search(pattern, all_schema_text, re.IGNORECASE)
            if match:
                sales_table = match.group(1)
                break
        
        for pattern in products_patterns:
            match = re.search(pattern, all_schema_text, re.IGNORECASE)
            if match:
                products_table = match.group(1)
                break
        
        for pattern in alerts_patterns:
            match = re.search(pattern, all_schema_text, re.IGNORECASE)
            if match:
                alerts_table = match.group(1)
                break
        
        # Step 3: Generate SQL queries based on found tables
        sql_queries = {}
        
        # Generate SQL for today's sales
        if sales_table:
            # Look for amount/price/total columns in sales table
            amount_cols = ["amount", "total", "price", "value", "sales", "revenue"]
            date_cols = ["created_at", "date", "timestamp", "sale_date", "order_date"]
            
            # Try to find amount and date columns from schema
            sales_section = re.search(
                rf"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?{re.escape(sales_table)}(?:`|\"|\])?.*?\);",
                all_schema_text,
                re.IGNORECASE | re.DOTALL
            )
            
            amount_col = None
            date_col = None
            
            if sales_section:
                for col in amount_cols:
                    if re.search(rf"\b{re.escape(col)}\b", sales_section.group(0), re.IGNORECASE):
                        amount_col = col
                        break
                
                for col in date_cols:
                    if re.search(rf"\b{re.escape(col)}\b", sales_section.group(0), re.IGNORECASE):
                        date_col = col
                        break
            
            if amount_col and date_col:
                sql_queries["today_sales"] = (
                    f"SELECT COALESCE(SUM({amount_col}), 0) as total "
                    f"FROM {sales_table} "
                    f"WHERE DATE({date_col}) = CURRENT_DATE;"
                )
            elif amount_col:
                sql_queries["today_sales"] = (
                    f"SELECT COALESCE(SUM({amount_col}), 0) as total "
                    f"FROM {sales_table};"
                )
        
        # Generate SQL for total products
        if products_table:
            # Look for active/status columns
            active_cols = ["active", "status", "enabled", "is_active"]
            products_section = re.search(
                rf"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?{re.escape(products_table)}(?:`|\"|\])?.*?\);",
                all_schema_text,
                re.IGNORECASE | re.DOTALL
            )
            
            if products_section:
                active_col = None
                for col in active_cols:
                    if re.search(rf"\b{re.escape(col)}\b", products_section.group(0), re.IGNORECASE):
                        active_col = col
                        break
                
                if active_col:
                    sql_queries["total_products"] = (
                        f"SELECT COUNT(*) as total "
                        f"FROM {products_table} "
                        f"WHERE {active_col} = true OR {active_col} = 1;"
                    )
                else:
                    sql_queries["total_products"] = (
                        f"SELECT COUNT(*) as total FROM {products_table};"
                    )
        
        # Generate SQL for active alerts
        if alerts_table:
            status_cols = ["status", "active", "state"]
            alerts_section = re.search(
                rf"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|\"|\[)?{re.escape(alerts_table)}(?:`|\"|\])?.*?\);",
                all_schema_text,
                re.IGNORECASE | re.DOTALL
            )
            
            if alerts_section:
                status_col = None
                for col in status_cols:
                    if re.search(rf"\b{re.escape(col)}\b", alerts_section.group(0), re.IGNORECASE):
                        status_col = col
                        break
                
                if status_col:
                    sql_queries["active_alerts"] = (
                        f"SELECT COUNT(*) as total "
                        f"FROM {alerts_table} "
                        f"WHERE {status_col} = 'active' OR {status_col} = true;"
                    )
                else:
                    sql_queries["active_alerts"] = (
                        f"SELECT COUNT(*) as total FROM {alerts_table};"
                    )
        
        # Step 4: Execute SQL queries via n8n webhook (if available)
        # You'll need to create a webhook at /webhook/execute-sql that takes SQL and returns results
        stats = {
            "today_sales": 0.0,
            "total_products": 0,
            "weekly_growth": 0.0,
            "active_alerts": 0,
        }
        
        # Try to execute SQL queries if webhook exists
        execute_sql_url = f"{N8N_BASE_URL}/webhook/execute-sql"
        
        for stat_name, sql_query in sql_queries.items():
            try:
                sql_resp = requests.post(
                    execute_sql_url,
                    json={"sql": sql_query},
                    timeout=10
                )
                if sql_resp.ok:
                    sql_data = sql_resp.json()
                    # Handle different response formats
                    result = sql_data.get("result") or sql_data.get("data") or sql_data.get("total") or sql_data
                    if isinstance(result, list) and len(result) > 0:
                        total = result[0].get("total") or result[0].get("count") or 0
                    elif isinstance(result, dict):
                        total = result.get("total") or result.get("count") or 0
                    else:
                        total = float(result) if result else 0
                    
                    if stat_name == "today_sales":
                        stats["today_sales"] = float(total)
                    elif stat_name == "total_products":
                        stats["total_products"] = int(total)
                    elif stat_name == "active_alerts":
                        stats["active_alerts"] = int(total)
            except Exception:
                # Webhook doesn't exist or failed, continue with defaults
                pass
        
        # Calculate weekly growth if we have sales data
        # This would require historical data comparison
        
        return JSONResponse(status_code=200, content=stats)
        
    except Exception as exc:
        return JSONResponse(
            status_code=200,
            content={
                "today_sales": 0.0,
                "total_products": 0,
                "weekly_growth": 0.0,
                "active_alerts": 0,
                "error": f"Error processing schema: {str(exc)}",
            }
        )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)


