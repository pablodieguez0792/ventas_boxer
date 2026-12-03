"""
Caché persistente de las búsquedas a Promotive/SpecParts.

Cada búsqueda (código, equivalencia o texto) se guarda en SQLite junto con las fichas completas
que devolvió (atributos, vehículos, equivalencias, fotos). Mientras la búsqueda tenga menos de
PROMOTIVE_CACHE_DAYS días (60 por defecto) se responde desde acá, sin consultar a Promotive;
pasado ese plazo se vuelve a consultar por si agregaron códigos nuevos.

Tablas:
  promotive_parts   una fila por ficha (id de SpecParts), compartida entre todas las búsquedas
  promotive_queries una fila por búsqueda (clave + página + tamaño) con los ids de sus fichas
"""

import json
import logging
import os
import re
import sqlite3
import time
from contextvars import ContextVar
from contextlib import contextmanager
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

DB_PATH = os.path.join(os.path.dirname(__file__), "promotive_cache.db")
CACHE_DAYS = int(os.getenv("PROMOTIVE_CACHE_DAYS", "60"))
TTL_SECONDS = CACHE_DAYS * 86400

_SCHEMA = """
CREATE TABLE IF NOT EXISTS promotive_parts (
    id         INTEGER PRIMARY KEY,
    brand      TEXT,
    code       TEXT,
    data       TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS promotive_queries (
    query_key  TEXT NOT NULL,
    page       INTEGER NOT NULL,
    per_page   INTEGER NOT NULL,
    part_ids   TEXT NOT NULL,
    total      INTEGER NOT NULL,
    pages      INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (query_key, page, per_page)
);
CREATE INDEX IF NOT EXISTS idx_promotive_queries_fetched ON promotive_queries (fetched_at);
CREATE TABLE IF NOT EXISTS promotive_calls (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    ts       INTEGER NOT NULL,
    kind     TEXT NOT NULL,
    endpoint TEXT,
    status   INTEGER,
    term     TEXT
);
CREATE INDEX IF NOT EXISTS idx_promotive_calls_ts ON promotive_calls (ts);
"""


@contextmanager
def _connect():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        yield conn
        conn.commit()
    finally:
        conn.close()


def _init() -> None:
    try:
        with _connect() as conn:
            conn.executescript(_SCHEMA)
    except Exception as e:
        logger.error(f"No se pudo inicializar el caché de Promotive: {e}")


_init()


def query_key(term: str) -> str:
    """
    Clave estable de una búsqueda. Promotive ignora espacios y mayúsculas en los códigos
    ("CT 1139 K2" = "ct1139k2"), así que si lo buscado tiene números se normaliza igual;
    el texto libre ("bomba de agua") solo se pasa a minúsculas y se colapsan los espacios.
    """
    t = (term or "").strip()
    if re.search(r"\d", t):
        return re.sub(r"\s+", "", t).upper()
    return re.sub(r"\s+", " ", t).lower()


def get_query(term: str, page: int, per_page: int) -> Optional[Dict[str, Any]]:
    """Devuelve la búsqueda guardada (aunque esté vencida, marcada con fresh=False) o None."""
    try:
        with _connect() as conn:
            row = conn.execute(
                "SELECT part_ids, total, pages, fetched_at FROM promotive_queries "
                "WHERE query_key=? AND page=? AND per_page=?",
                (query_key(term), page, per_page),
            ).fetchone()
            if not row:
                return None
            ids = json.loads(row[0])
            parts: Dict[int, Any] = {}
            for i in range(0, len(ids), 500):
                lote = ids[i:i + 500]
                marcas = ",".join("?" * len(lote))
                for pid, data in conn.execute(f"SELECT id, data FROM promotive_parts WHERE id IN ({marcas})", lote):
                    parts[pid] = json.loads(data)
            if len(parts) != len(set(ids)):
                return None  # faltan fichas: se vuelve a consultar
            return {
                "data": [parts[i] for i in ids],
                "paging": {"total": row[1], "pages": row[2], "page": page, "limit": per_page},
                "fetched_at": row[3],
                "fresh": (time.time() - row[3]) < TTL_SECONDS,
            }
    except Exception as e:
        logger.warning(f"No se pudo leer el caché de Promotive: {e}")
        return None


def save_query(term: str, page: int, per_page: int, parts_data: Dict[str, Any]) -> Optional[int]:
    """Guarda la respuesta de Promotive (solo respuestas correctas, incluso las vacías). Devuelve fetched_at."""
    try:
        ahora = int(time.time())
        parts = [p for p in (parts_data.get("data") or []) if p.get("id") is not None]
        paging = parts_data.get("paging") or {}
        with _connect() as conn:
            conn.executemany(
                "INSERT INTO promotive_parts (id, brand, code, data, fetched_at) VALUES (?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET brand=excluded.brand, code=excluded.code, "
                "data=excluded.data, fetched_at=excluded.fetched_at",
                [(p["id"], p.get("brand"), p.get("code"), json.dumps(p, ensure_ascii=False), ahora) for p in parts],
            )
            conn.execute(
                "INSERT INTO promotive_queries (query_key, page, per_page, part_ids, total, pages, fetched_at) "
                "VALUES (?,?,?,?,?,?,?) ON CONFLICT(query_key, page, per_page) DO UPDATE SET "
                "part_ids=excluded.part_ids, total=excluded.total, pages=excluded.pages, fetched_at=excluded.fetched_at",
                (query_key(term), page, per_page, json.dumps([p["id"] for p in parts]),
                 int(paging.get("total") or 0), int(paging.get("pages") or 0), ahora),
            )
        return ahora
    except Exception as e:
        logger.warning(f"No se pudo guardar en el caché de Promotive: {e}")
        return None


def stats() -> Dict[str, Any]:
    try:
        with _connect() as conn:
            n_q, viejo, nuevo = conn.execute("SELECT COUNT(*), MIN(fetched_at), MAX(fetched_at) FROM promotive_queries").fetchone()
            vencidas = conn.execute("SELECT COUNT(*) FROM promotive_queries WHERE fetched_at < ?", (int(time.time()) - TTL_SECONDS,)).fetchone()[0]
            n_p = conn.execute("SELECT COUNT(*) FROM promotive_parts").fetchone()[0]
        return {
            "dias_de_vigencia": CACHE_DAYS,
            "busquedas": n_q,
            "busquedas_vencidas": vencidas,
            "fichas": n_p,
            "mas_antigua": viejo,
            "mas_reciente": nuevo,
            "tamano_mb": round(os.path.getsize(DB_PATH) / 1048576, 2) if os.path.exists(DB_PATH) else 0,
        }
    except Exception as e:
        return {"error": str(e)}


# Término de la búsqueda en curso, para asociarle las llamadas a la API
current_term: ContextVar[Optional[str]] = ContextVar("promotive_term", default=None)


def log_call(kind: str, endpoint: str = "", status: Optional[int] = None) -> None:
    """Registra una llamada real a la API de Promotive (kind='api') o una búsqueda resuelta por caché (kind='cache')."""
    try:
        with _connect() as conn:
            conn.execute(
                "INSERT INTO promotive_calls (ts, kind, endpoint, status, term) VALUES (?,?,?,?,?)",
                (int(time.time()), kind, endpoint, status, current_term.get()),
            )
    except Exception as e:
        logger.warning(f"No se pudo registrar la llamada a Promotive: {e}")


def metrics() -> Dict[str, Any]:
    try:
        ahora = time.time()
        t = time.localtime(ahora)
        hoy = int(time.mktime((t.tm_year, t.tm_mon, t.tm_mday, 0, 0, 0, 0, 0, -1)))
        mes = int(time.mktime((t.tm_year, t.tm_mon, 1, 0, 0, 0, 0, 0, -1)))
        with _connect() as conn:
            def n(where, *a):
                return conn.execute(f"SELECT COUNT(*) FROM promotive_calls WHERE {where}", a).fetchone()[0]
            api, cache = n("kind='api'"), n("kind='cache'")
            busquedas_api = conn.execute(
                "SELECT COUNT(DISTINCT term) FROM promotive_calls WHERE kind='api' AND term IS NOT NULL").fetchone()[0]
            por_endpoint = [{"endpoint": r[0], "llamadas": r[1]} for r in conn.execute(
                "SELECT endpoint, COUNT(*) FROM promotive_calls WHERE kind='api' GROUP BY endpoint ORDER BY 2 DESC")]
            top = [{"busqueda": r[0], "llamadas": r[1]} for r in conn.execute(
                "SELECT term, COUNT(*) c FROM promotive_calls WHERE kind='api' AND term IS NOT NULL "
                "GROUP BY term ORDER BY c DESC LIMIT 5")]
            desde = conn.execute("SELECT MIN(ts) FROM promotive_calls").fetchone()[0]
            return {
                "llamadas_api": api,
                "llamadas_hoy": n("kind='api' AND ts>=?", hoy),
                "llamadas_mes": n("kind='api' AND ts>=?", mes),
                "errores": n("kind='api' AND (status IS NULL OR status>=400)"),
                "busquedas_desde_cache": cache,
                "busquedas_con_api": busquedas_api,
                "promedio_llamadas_por_busqueda": round(api / busquedas_api, 2) if busquedas_api else 0,
                "por_endpoint": por_endpoint,
                "top_busquedas": top,
                "registrando_desde": desde,
            }
    except Exception as e:
        return {"error": str(e)}
