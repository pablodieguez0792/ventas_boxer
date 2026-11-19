"""
Proxy routes para consumir la API de Boxer Demo
Base URL: https://demo.boxergestion.com
Token: se lee de BOXER_DEMO_TOKEN (.env)
"""
from fastapi import APIRouter, Query, HTTPException
import os
import re
import requests
from dotenv import load_dotenv

load_dotenv()

# BOXER_VERIFY_SSL=false saltea la verificación del certificado de Boxer (útil si vence).
VERIFY_SSL = os.getenv("BOXER_VERIFY_SSL", "true").strip().lower() not in ("0", "false", "no")
if not VERIFY_SSL:
    import urllib3
    urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

router = APIRouter()

# Simple in-memory cache para evitar llamadas repetidas al demo
_cache: dict = {}
CACHE_TTL = 300  # 5 minutos

import time

def _cache_get(key: str):
    entry = _cache.get(key)
    if entry and (time.time() - entry["ts"]) < CACHE_TTL:
        return entry["data"]
    return None

def _cache_set(key: str, data):
    _cache[key] = {"data": data, "ts": time.time()}

from pydantic import BaseModel

# ── Estado mutable (se actualiza al hacer login) ─────────────────────────────
_boxer_state = {
    "base_url": "https://demo.boxergestion.com",
    "token": os.getenv("BOXER_DEMO_TOKEN", ""),
    "username": "",
    "connected": True,  # token hardcodeado por defecto
}

TIMEOUT = 20


def _headers():
    return {
        "Authorization": f"Token {_boxer_state['token']}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }


class BoxerLoginRequest(BaseModel):
    url: str = ""
    username: str
    password: str


@router.get("/api/boxer-demo/status")
def boxer_status():
    """Estado de conexión con Boxer."""
    return {
        "connected": _boxer_state["connected"],
        "base_url": _boxer_state["base_url"],
        "username": _boxer_state["username"],
        "has_token": bool(_boxer_state["token"]),
    }


@router.post("/api/boxer-demo/login")
def boxer_login(body: BoxerLoginRequest):
    """Login contra Boxer Gestión (POST /api/usuario/login/). Acepta como "url" el
    subdominio (ej. "miempresa") o la URL completa (https://miempresa.boxergestion.com);
    si viene vacío usa la cuenta actual."""
    raw = (body.url or "").strip()
    if raw:
        sub = re.sub(r"/.*$", "", re.sub(r"\.boxergestion\.com.*$", "", re.sub(r"^https?://", "", raw.lower())))
        base = f"https://{sub}.boxergestion.com"
    else:
        base = _boxer_state["base_url"]
    try:
        r = requests.post(
            f"{base}/api/usuario/login/",
            json={"username": body.username, "password": body.password},
            headers={"Accept": "application/json", "Origin": base, "Referer": f"{base}/"},
            timeout=15,
            verify=VERIFY_SSL,
        )
    except requests.exceptions.RequestException as e:
        raise HTTPException(status_code=502, detail=f"No se pudo conectar con {base}: {e}")
    if r.status_code in (400, 401, 403, 404):
        raise HTTPException(status_code=401, detail="Usuario o contraseña incorrectos para ese subdominio.")
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Boxer respondió {r.status_code} al iniciar sesión.")
    try:
        data = r.json()
    except ValueError:
        data = None
    token = data if isinstance(data, str) and len(data) > 20 else (data.get("token") if isinstance(data, dict) else None)
    if not token:
        raise HTTPException(status_code=502, detail="Boxer no devolvió un token de sesión.")
    _boxer_state.update({"base_url": base, "token": token, "username": body.username, "connected": True})
    _cache.clear()
    return {"success": True, "message": f"Conectado a Boxer como {body.username}"}

def _get(path: str, params: dict = None):
    """Helper: GET request al demo de Boxer con logging detallado."""
    url = f"{_boxer_state['base_url']}{path}"
    print(f"[BoxerDemo] GET {url} params={params}")
    try:
        resp = requests.get(url, headers=_headers(), params=params, timeout=TIMEOUT, verify=VERIFY_SSL)
        print(f"[BoxerDemo] Status {resp.status_code} - {len(resp.content)} bytes")
        if resp.status_code >= 400:
            print(f"[BoxerDemo] Error body: {resp.text[:500]}")
        resp.raise_for_status()
        return resp.json()
    except requests.exceptions.Timeout:
        print(f"[BoxerDemo] TIMEOUT para {url}")
        raise HTTPException(status_code=504, detail="Timeout al conectar con Boxer Demo")
    except requests.exceptions.ConnectionError as e:
        print(f"[BoxerDemo] CONNECTION ERROR: {e}")
        raise HTTPException(status_code=502, detail="No se pudo conectar con Boxer Demo")
    except requests.exceptions.HTTPError as e:
        raise HTTPException(
            status_code=e.response.status_code,
            detail=f"Error Boxer API {e.response.status_code}: {e.response.text[:300]}"
        )
    except Exception as e:
        print(f"[BoxerDemo] Exception: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ─────────────────────────────────────────────
# DIAGNÓSTICO - ver respuesta cruda
# ─────────────────────────────────────────────
@router.get("/api/boxer-demo/debug")
def debug_boxer(path: str = Query(default="/api/proveedor/lista/")):
    """Devuelve la respuesta cruda de cualquier endpoint de Boxer Demo (para debugging)."""
    url = f"{BOXER_BASE}{path}"
    try:
        resp = requests.get(url, headers=HEADERS, params={"q": "", "page": 1, "blank": 1}, timeout=TIMEOUT, verify=VERIFY_SSL)
        return {
            "status_code": resp.status_code,
            "url": url,
            "raw_keys": list(resp.json().keys()) if resp.ok else None,
            "raw_preview": resp.text[:2000],
        }
    except Exception as e:
        return {"error": str(e)}


# ─────────────────────────────────────────────
# PROVEEDORES
# ─────────────────────────────────────────────
@router.get("/api/boxer-demo/proveedores")
def get_proveedores(
    q: str = Query(default=""),
    page: int = Query(default=1),
):
    """Lista proveedores desde Boxer Demo con paginación."""
    cache_key = f"proveedores:{q}:{page}"
    cached = _cache_get(cache_key)
    if cached:
        print(f"[BoxerDemo] Cache hit: {cache_key}")
        return cached
    data = _get("/api/proveedor/lista/", params={"q": q, "page": page, "blank": 1})

    # Estructura real: {"data": {"proveedores": [...], "num_pages": N, "num_items": N}}
    inner = data.get("data") if isinstance(data, dict) else None
    if isinstance(inner, dict):
        raw_provs = inner.get("proveedores", [])
        num_pages_prov = inner.get("num_pages", 1)
    elif isinstance(data, list):
        raw_provs = data
        num_pages_prov = 1
    else:
        raw_provs = []
        num_pages_prov = 1

    print(f"[BoxerDemo] Proveedores raw: {len(raw_provs)}")

    proveedores = []
    for p in raw_provs:
        proveedores.append({
            "id": p.get("idProveedor"),
            "nombre": p.get("razonSocial") or p.get("alias") or "",
            "alias": p.get("alias") or "",
            "cuit": p.get("CUIT") or "",
            "telefono": p.get("telefonoContacto") or "",
            "email": p.get("correoElectronico") or "",
            "activo": p.get("activo", True),
        })

    result = {
        "total": len(proveedores),
        "page": page,
        "proveedores": proveedores,
    }
    _cache_set(cache_key, result)
    return result


# ─────────────────────────────────────────────
# ARTÍCULOS
# ─────────────────────────────────────────────
TAM_PAGINA_BOXER = 20  # Boxer devuelve siempre de a 20 artículos por página


def _pagina_articulos(q, page, proveedor_id, stock, sin_stock, cargados):
    """Una página de Boxer ya mapeada. Devuelve (articulos, num_pages, total)."""
    params = {
        "q": q,
        "page": page,
        "cargados": cargados,
        "stock": stock,
        "sin_stock": sin_stock,
        "tiene_meli": 0,
        "con_sucursal": 1 if cargados else 0,
        "filter": 1,
        "solo_mismo_proveedor": 0,
        "offset_piezas": 0,
        "fraccionar_precio": 1,
    }
    if proveedor_id:
        params["proveedor"] = proveedor_id

    data = _get("/api/articulos/list/0/", params=params)

    # Normalizar wrapper
    raw_items = []
    num_pages = 1
    total = 0
    if isinstance(data, list):
        raw_items = data
        total = len(raw_items)
    elif isinstance(data, dict):
        inner = data.get("data", data)
        if isinstance(inner, dict):
            raw_items = inner.get("items", [])
            num_pages = inner.get("num_pages", 1)
            total = inner.get("count", len(raw_items))
        elif isinstance(inner, list):
            raw_items = inner
            total = len(raw_items)
        # else: defaults already set

    articulos = []
    for a in raw_items:
        precios = a.get("precios") or {}
        sucursal = a.get("repuesto_sucursal") or {}
        marca_raw = a.get("marca")
        if isinstance(marca_raw, dict):
            marca_str = marca_raw.get("nombre") or ""
        else:
            marca_str = str(marca_raw) if marca_raw else ""
        marca_str = a.get("marca_nombre") or marca_str

        # vat_type puede ser dict o string
        vat_raw = a.get("vat_type")
        if isinstance(vat_raw, dict):
            iva_pct = int(round(float(vat_raw.get("percent", 0.21)) * 100))
        elif isinstance(vat_raw, str):
            iva_pct = 0 if "exento" in vat_raw else 21
        else:
            iva_pct = 21

        articulos.append({
            "id": a.get("idRepuestoProveedor") or a.get("idArticulo") or a.get("id"),
            # codProveedor es el código real del artículo en el sistema del proveedor
            "articulo": a.get("codProveedor") or a.get("codInterno") or "",
            "original": a.get("codOriginal") or "—",
            "auxiliar": a.get("codAuxiliar") or a.get("codigo_auxiliar_2") or "—",
            "auxiliar2": a.get("codigo_auxiliar_2") or "—",
            "auxiliar3": a.get("codigo_auxiliar_3") or "—",
            "descripcion": a.get("descripcionProveedor") or a.get("descripcion") or a.get("nombre") or "",
            "marca": marca_str or "—",
            "rubro": (a.get("rubro") or {}).get("nombre") if isinstance(a.get("rubro"), dict) else (a.get("rubro") or "—"),
            "subrubro": (a.get("sub_rubro") or {}).get("nombre") if isinstance(a.get("sub_rubro"), dict) else (a.get("sub_rubro") or "—"),
            "proveedor": a.get("alias_proveedor") or a.get("proveedor") or "",
            "idProveedor": a.get("idProveedor"),
            "precioVenta": float(precios.get("venta") or a.get("precioVenta") or 0),
            "precioLista": float(precios.get("lista") or a.get("precioLista") or 0),
            "precioCosto": float(precios.get("costo") or a.get("precioCosto") or 0),
            # stockDisponible es el campo correcto (no "stock")
            "stock": float(sucursal.get("stockDisponible") or sucursal.get("stock") or a.get("stock") or 0),
            "iva": iva_pct,
            "activo": a.get("activo", True),
            "fecha_ultima_venta": a.get("fecha_ultima_venta"),
            "fecha_ultima_compra": a.get("fecha_ultima_compra"),
            "precio_actualizado_at": a.get("pricelist_provider_updated_at"),
            "fecha_ultima_modificacion": a.get("fechaUltimaModificacion"),
            "fecha_actualizacion_precio": a.get("price_updated_at"),
            "fecha_actualizacion_lista": a.get("pricelist_processed_at"),
            "fecha_aparicion_lista": a.get("pricelist_provider_updated_at"),
            "tipo_descuento": a.get("tipo_descuento") or [],
            "lista_precios": a.get("lista_precios") or [],
            "observaciones": a.get("observaciones") or [],
            "identificador_proveedor": a.get("identificador_proveedor"),
            "numero_proveedor": a.get("numero_proveedor"),
            "meli_publicacion": a.get("meli_publicacion", False),
            "woo_vinculacion": a.get("woo_vinculacion", False),
        })

    print(f"[BoxerDemo] Artículos mapeados: {len(articulos)} (total={total}, pages={num_pages})")
    return articulos, num_pages, total


@router.get("/api/boxer-demo/articulos")
def get_articulos(
    q: str = Query(default=""),
    page: int = Query(default=1),
    proveedor_id: str = Query(default=""),
    stock: int = Query(default=0),
    sin_stock: int = Query(default=0),
    cargados: int = Query(default=0),
    limit: int = Query(default=TAM_PAGINA_BOXER, description="Artículos por página (Boxer da 20 por vez: se juntan varias páginas)"),
):
    """Lista / busca artículos desde Boxer Demo. Requiere q mínimo 2 caracteres.
    cargados=1 devuelve solo artículos propios (con stock propio); 0 el catálogo de proveedores.
    limit>20 junta varias páginas de Boxer (en paralelo) hasta llegar a esa cantidad (máx. 100)."""
    if not isinstance(limit, int):  # llamadas directas desde otros módulos, sin pasar por FastAPI
        limit = TAM_PAGINA_BOXER
    limit = max(1, min(limit, 100))
    if not q or len(q.strip()) < 2:
        return {"total": 0, "num_pages": 1, "page": page, "articulos": [], "hay_mas": False}
    cache_key = f"articulos:{q.strip()}:{page}:{proveedor_id}:{cargados}:{limit}"
    cached = _cache_get(cache_key)
    if cached:
        print(f"[BoxerDemo] Cache hit: {cache_key}")
        return cached

    # Con limit=20 es exactamente la página pedida; con más, se leen las páginas de Boxer que hagan falta
    offset = (page - 1) * limit
    primera = offset // TAM_PAGINA_BOXER + 1
    salto = offset % TAM_PAGINA_BOXER
    ultima = (offset + limit - 1) // TAM_PAGINA_BOXER + 1

    try:
        articulos, num_pages, total = _pagina_articulos(q, primera, proveedor_id, stock, sin_stock, cargados)
    except HTTPException as e:
        if "Expecting value" not in str(e.detail):
            raise
        # Boxer responde sin JSON cuando la búsqueda no tiene resultados
        return {"total": 0, "num_pages": 1, "page": page, "articulos": [], "hay_mas": False}
    resto = list(range(primera + 1, min(ultima, num_pages) + 1))
    incompleto = False
    if resto:
        from concurrent.futures import ThreadPoolExecutor

        def otra(pg):
            # Boxer a veces responde una página vacía o con error: se reintenta una vez
            for intento in (1, 2):
                try:
                    items = _pagina_articulos(q, pg, proveedor_id, stock, sin_stock, cargados)[0]
                    if items:
                        return items
                except Exception as e:
                    print(f"[BoxerDemo] página {pg} de '{q}' falló (intento {intento}): {getattr(e, 'detail', e)}")
                time.sleep(0.5)
            return None

        with ThreadPoolExecutor(max_workers=4) as ex:
            for extra in ex.map(otra, resto):
                if extra is None:
                    incompleto = True
                else:
                    articulos.extend(extra)

    hay_mas = len(articulos) - salto > limit or ultima < num_pages or incompleto
    articulos = articulos[salto:salto + limit]
    result = {
        "total": total if limit == TAM_PAGINA_BOXER else len(articulos),
        "num_pages": num_pages if limit == TAM_PAGINA_BOXER else -(-num_pages * TAM_PAGINA_BOXER // limit),
        "page": page,
        "articulos": articulos,
        "hay_mas": bool(hay_mas),
    }
    if not incompleto:  # un resultado incompleto no se guarda: la próxima vez se vuelve a pedir entero
        _cache_set(cache_key, result)
    return result


# ─────────────────────────────────────────────
# REFERENCIAS: cuántos artículos hay en Boxer por código y si tienen stock
# ─────────────────────────────────────────────
class ReferenciasRequest(BaseModel):
    codes: list[str]


def _norm_ref(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (value or "").upper())


def _coincide_ref(a: dict, target: str) -> bool:
    """El artículo tiene ese código en alguno de sus campos, o lo nombra en la descripción."""
    campos = [a.get("articulo"), a.get("original"), a.get("auxiliar"), a.get("auxiliar2"), a.get("auxiliar3")]
    if any(_norm_ref(x) == target for x in campos if x and x != "—"):
        return True
    return len(target) >= 5 and target in _norm_ref(a.get("descripcion"))


LIMITE_REFERENCIA = 50  # resultados de Boxer que se revisan por referencia


def _resumen_referencia(code: str) -> dict:
    target = _norm_ref(code)
    vistos: dict = {}
    fallos = 0
    hay_mas = False

    def consultar(cargados):  # 1 = artículos propios, 0 = catálogo de proveedores
        try:
            return get_articulos(q=code.strip(), page=1, proveedor_id="", stock=0, sin_stock=0, cargados=cargados, limit=LIMITE_REFERENCIA)
        except Exception as e:
            return e

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=2) as ex:
        respuestas = list(zip((1, 0), ex.map(consultar, (1, 0))))

    for cargados, res in respuestas:
        if isinstance(res, Exception):
            detalle = str(getattr(res, "detail", res))
            if "Expecting value" in detalle:  # Boxer responde sin JSON cuando no hay resultados
                continue
            print(f"[BoxerDemo] referencia '{code}' cargados={cargados}: {detalle}")
            fallos += 1
            continue
        hay_mas = hay_mas or bool(res.get("hay_mas"))
        for a in res.get("articulos", []):
            if not _coincide_ref(a, target):
                continue
            previo = vistos.get(a["id"])
            vistos[a["id"]] = {
                "articulo": a["articulo"],
                "descripcion": a["descripcion"],
                "proveedor": a["proveedor"],
                "stock": a["stock"],
                "propio": bool(cargados) or bool(previo and previo["propio"]),
            }
    if fallos == 2:
        return {"error": True, "total": None, "mas": False, "propios": 0, "con_stock": 0, "stock": 0, "articulos": []}
    items = list(vistos.values())
    con_stock = [x for x in items if x["stock"] > 0]
    return {
        "error": False,
        "total": len(items),
        "mas": hay_mas,  # Boxer tiene más resultados que los revisados: el total es "al menos"
        "propios": sum(1 for x in items if x["propio"]),
        "con_stock": len(con_stock),
        "stock": sum(x["stock"] for x in con_stock),
        "articulos": sorted(items, key=lambda x: (-x["stock"], x["articulo"]))[:8],
    }


@router.post("/api/boxer-demo/referencias")
def referencias_boxer(req: ReferenciasRequest):
    """Para cada código: cantidad de artículos de Boxer que lo tienen, cuántos son propios y cuánto stock hay."""
    from concurrent.futures import ThreadPoolExecutor
    codes = list(dict.fromkeys(c.strip() for c in req.codes if c and c.strip()))[:12]
    with ThreadPoolExecutor(max_workers=6) as ex:
        resultados = list(ex.map(_resumen_referencia, codes))
    return {"results": dict(zip(codes, resultados))}
