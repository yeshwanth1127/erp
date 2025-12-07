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

    Expects an n8n webhook at /webhook/files-to-schema-start which should return
    a lightweight JSON response like {"job_id": "..."} quickly, while the heavy
    processing continues in the background on the n8n side.
    """
    try:
        multipart_files = []
        for f in files:
            multipart_files.append(
                ("files", (f.filename, await f.read(), f.content_type))
            )
        # Production webhook URL for starting schema generation
        url = f"{N8N_BASE_URL}/webhook/files-to-schema"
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
        raise HTTPException(status_code=502, detail=f"Failed to reach n8n: {exc}")

    if not resp.ok:
        raise HTTPException(
            status_code=resp.status_code,
            detail=f"n8n error on upload-company-docs: {resp.text}",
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


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)


