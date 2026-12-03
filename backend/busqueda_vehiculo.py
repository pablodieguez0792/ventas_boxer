"""
Búsqueda de artículos de Boxer para un vehículo concreto (identificado por patente/chasis en Promotive).

Flujo:
  1. Promotive: catálogo del vehículo (GET /part/list?vehicle_id=...), guardado 60 días en promotive_cache.db.
     Se filtra localmente por el texto buscado ("kit distribucion"), así que cada vehículo cuesta una sola
     consulta a Promotive sin importar cuántos repuestos se busquen después.
  2. Boxer, por texto: "<repuesto> <marca> <modelo>"; se descartan los que no nombran el modelo como palabra
     completa o no son del tipo de repuesto buscado.
  3. Boxer, por código: los códigos de las fichas de Promotive (propio, cruces y OEM) y los de los artículos
     ya aceptados se buscan en Boxer para traer otras marcas del mismo repuesto.
  4. Se ordena por coincidencia (Promotive > código equivalente > texto; suman modelo, cilindrada y año).
"""

import asyncio
import logging
import re
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Query

import promotive_routes
import promotive_store
from boxer_demo_routes import get_articulos

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/busqueda-vehiculo", tags=["busqueda-vehiculo"])

MAX_CODIGOS_PROMOTIVE = 15
MAX_CODIGOS_EQUIVALENTES = 6
MAX_RESULTADOS = 100
GENERICAS = {"KIT", "JUEGO", "JGO", "SET"}
STOP = {"DE", "DEL", "LA", "EL", "LOS", "LAS", "PARA", "CON", "Y", "UN", "UNA"}
# Abreviaturas con que los proveedores escriben los repuestos (clave: primeras 5 letras de la palabra buscada)
SINONIMOS = {
    "DISTR": [r"DIST\b", r"DIST\."], "BOMBA": [r"BDA\b", r"BBA\b"], "AGUA": [r"BDA\b", r"BBA\b"],
    "PASTI": [r"PAST\b", r"PAST\.", "PLAQUETA"], "ACEIT": [r"F\.? ?ACEITE"], "FILTR": [r"FILT\b", r"FILT\."],
    "AMORT": [r"AMORT\b"], "EMBRA": ["CLUTCH"], "BUJIA": [r"BUJ\b"], "ROTUL": [r"ROT\b"],
    "CORRE": [r"CORR\b"], "TENSO": [r"TENS\b"], "RODAM": [r"RULEMAN", r"ROD\b"], "BIELE": ["BIELETA"],
}
# Accesorios o piezas de otro tipo que arrastra el texto; se excluyen salvo que se los busque
EXCLUIR = ["LLAVE", "PRECALENT", "SOPORTE", "TAPA", "FUNDA", "ANTIRROBO"]


def sin_tildes(s: Any) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", str(s or "")) if unicodedata.category(c) != "Mn").upper()


def norm(s: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", sin_tildes(s))


def _tokens(term: str) -> List[str]:
    toks = [t for t in re.findall(r"[A-Z0-9]+", sin_tildes(term)) if t not in STOP]
    utiles = [t for t in toks if t not in GENERICAS]
    return utiles or toks


def _regex_token(tok: str) -> str:
    raiz = tok[:7] if len(tok) > 7 else tok
    # singular/plural: "PASTILLAS" -> "PASTILL"
    alternativas = [re.escape(raiz)] + SINONIMOS.get(tok[:5], [])
    return "(?:" + "|".join(alternativas) + ")"


def familia_regex(term: str) -> List[re.Pattern]:
    return [re.compile(_regex_token(t)) for t in _tokens(term)]


def es_familia(texto: str, pats: List[re.Pattern], term: str) -> bool:
    t = sin_tildes(texto)
    if not pats or not all(p.search(t) for p in pats):
        return False
    buscados = set(_tokens(term))
    return not any(x in t and not any(x in b for b in buscados) for x in EXCLUIR)


def modelo_regex(modelo: str) -> Optional[re.Pattern]:
    palabras = re.findall(r"[A-Z0-9]+", sin_tildes(modelo))
    if not palabras:
        return None
    cuerpo = r"[\s\-]*".join(re.escape(p) for p in palabras)
    if palabras[-1].isdigit():  # modelos numéricos (208, 308): sin pegarse a otros números
        return re.compile(rf"(?<![A-Z0-9]){cuerpo}(?![0-9])")
    # "CLIO2", "CLIOII" cuentan como CLIO; "GOLF" no cuenta como GOL
    return re.compile(rf"(?<![A-Z]){cuerpo}(?:[0-9]{{1,2}}|[IVX]{{1,3}})?(?![A-Z0-9])")


def cc_regex(cc: Any) -> Optional[re.Pattern]:
    try:
        v = f"{float(cc):.1f}"
    except (TypeError, ValueError):
        return None
    return re.compile(rf"(?<![0-9]){v[0]}[.,]{v[2]}(?![0-9])")


FAMILIA_MOTOR = re.compile(r"(?<![A-Z0-9])EA\d{3}(?![0-9])")
VALVULAS = re.compile(r"(?<![0-9.,])(\d{1,2})\s?V(?![A-Z0-9])")


ANIO_ACTUAL = time.localtime().tm_year
_ANIO4 = r"(?:19|20)\d\d"
_SEP = r"(?<![0-9A-Z.,/\-])"
RE_4 = re.compile(rf"(?<![0-9])({_ANIO4})(?![0-9])\s*(?:(?:-|/|>|A|AL)\s*({_ANIO4})(?![0-9])|(->|>|/\s*[.\-]+|EN ADELANTE|\.\.))?")
RE_2 = re.compile(rf"{_SEP}(\d\d)\s*(?:(?:-|/)\s*(\d\d)(?![0-9A-Z.,])|(->|>|/\s*\.\.|/(?![0-9])))")
RE_DH = re.compile(r"(?<![A-Z0-9])D\.\s?(\d\d)\s*-?\s*(?:H\.?\s?(\d\d))?")


def _abierto(lo: int) -> int:
    """'2001/..' no vale para cualquier auto posterior: se considera vigente unos pocos años desde su inicio."""
    return min(ANIO_ACTUAL, lo + 2)


def _a2(yy: str) -> int:
    n = int(yy)
    return 1900 + n if n >= 60 else 2000 + n


def rangos_anios(desc: str) -> List[tuple]:
    """Rangos de años de fabricación que menciona la descripción: 2014-2022, 05/10, 07/.., D.95-H.96, 2014>. Sin fin: vigente 2 años desde el inicio."""
    out = []
    for m in RE_4.finditer(desc):
        lo = int(m.group(1))
        hi = int(m.group(2)) if m.group(2) else (_abierto(lo) if m.group(3) else lo)
        out.append((min(lo, hi), max(lo, hi)))
    for m in RE_DH.finditer(desc):
        lo = _a2(m.group(1))
        out.append((lo, _a2(m.group(2)) if m.group(2) else _abierto(lo)))
    for m in RE_2.finditer(desc):
        lo = _a2(m.group(1))
        hi = _a2(m.group(2)) if m.group(2) else _abierto(lo)
        if lo <= hi <= ANIO_ACTUAL + 1:
            out.append((lo, hi))
    return [r for r in out if 1960 <= r[0] <= ANIO_ACTUAL + 1]


def conflicto_anios(desc: str, desde: Optional[int], hasta: Optional[int]) -> Optional[str]:
    """Si la descripción da años de fabricación y ninguno se cruza con los del vehículo (con 1 año de margen)."""
    if not desde:
        return None
    hasta = hasta or ANIO_ACTUAL
    rangos = rangos_anios(desc)
    if not rangos or any(lo - 1 <= hasta and hi + 1 >= desde for lo, hi in rangos):
        return None
    return "Años " + "/".join(f"{lo}-{hi}" for lo, hi in rangos)


CILINDRADAS = re.compile(r"(?<![0-9.,])([1-9])[.,]([0-9])(?![0-9])")


def conflicto_cilindrada(desc: str, cc: Optional[float]) -> Optional[str]:
    """Si la descripción lista cilindradas (2.2 / 3.2) y ninguna es la del auto (2.4). '1.0-1.6' son dos motores: 1.0 y 1.6."""
    if cc is None:
        return None
    vistas = sorted({int(a) + int(b) / 10 for a, b in CILINDRADAS.findall(desc)})
    if not vistas or any(abs(v - cc) < 0.01 for v in vistas):
        return None
    return "Cilindrada " + "/".join(f"{v:.1f}" for v in vistas)


def conflicto_motor(desc: str, familia: Optional[str], valvulas: Optional[str]) -> Optional[str]:
    """Motivo si la descripción nombra otra familia de motor (EA211 vs EA111) u otra cantidad de válvulas (16V vs 8V)."""
    fams = set(FAMILIA_MOTOR.findall(desc))
    if familia and fams and familia not in fams:
        return f"Motor {'/'.join(sorted(fams))}"
    vals = set(VALVULAS.findall(desc))
    if valvulas and vals and valvulas not in vals:
        return f"{'/'.join(sorted(vals, key=int))}V"
    return None


CILINDRADA_ANY = re.compile(r"(?<![0-9.,])[1-9][.,][0-9](?![0-9])")


def _campos(a: Dict[str, Any]) -> List[str]:
    return [x for x in (a.get("articulo"), a.get("original"), a.get("auxiliar"), a.get("auxiliar2"), a.get("auxiliar3"))
            if x and str(x).strip() not in ("—", "-", "S/N", "�")]


def _codigo_valido(c: str) -> bool:
    return len(c) >= 5 and bool(re.search(r"\d", c)) and not (c.isdigit() and len(c) < 6)


def codigos_de_articulo(a: Dict[str, Any]) -> Dict[str, int]:
    """Códigos reales de un artículo con su peso: original/auxiliares y los que figuran en la descripción tras '='."""
    out: Dict[str, int] = {}
    for i, campo in enumerate((a.get("original"), a.get("auxiliar"), a.get("auxiliar2"), a.get("auxiliar3"), a.get("articulo"))):
        if campo and str(campo).strip() not in ("—", "-", "S/N"):
            c = norm(campo)
            if _codigo_valido(c):
                out[c] = out.get(c, 0) + (3 if i < 4 else 1)
    for m in re.finditer(r"=\s*([A-Z0-9][A-Z0-9\-\.]{4,})", sin_tildes(a.get("descripcion"))):
        c = norm(m.group(1))
        if _codigo_valido(c):
            out[c] = out.get(c, 0) + 2
    return out


def relacion_codigo(a: Dict[str, Any], code: str, modelo: Optional[re.Pattern]) -> Optional[str]:
    """'igual' | 'variante' | 'mencionado' | None: cómo se relaciona el artículo con ese código."""
    desc = sin_tildes(a.get("descripcion"))
    campos = _campos(a)
    if any(norm(x) == code for x in campos):
        return "igual"
    for x in campos:
        n = norm(x)
        if n.startswith(code) and len(n) - len(code) <= 8:
            if norm(sin_tildes(x).split("-")[0]) == code:
                return "variante"  # "VKMA 01280 A-SKF" es variante por marca de "VKMA 01280 A"
            if modelo and modelo.search(desc):
                return "variante"
    if len(code) >= 7 and re.search(r"[A-Z]", code) and re.search(r"\d", code) and code in norm(desc):
        return "mencionado"
    return None


def _boxer(q: str, cargados: int = 0, limit: int = 50) -> Dict[str, Any]:
    try:
        return get_articulos(q=q, page=1, proveedor_id="", stock=0, sin_stock=0, cargados=cargados, limit=limit)
    except Exception as e:
        logger.warning(f"Boxer '{q}' (cargados={cargados}) falló: {getattr(e, 'detail', e)}")
        return {"articulos": [], "hay_mas": False, "error": True}


def _en_paralelo(consultas: List[tuple]) -> List[Dict[str, Any]]:
    with ThreadPoolExecutor(max_workers=6) as ex:
        return list(ex.map(lambda c: _boxer(*c), consultas))


async def _catalogo_vehiculo(vehicle_id: Any) -> Dict[str, Any]:
    """Todas las fichas de Promotive del vehículo (con caché de 60 días)."""
    clave = f"VEH:{vehicle_id}"
    guardado = promotive_store.get_query(clave, 1, 100)
    if guardado and guardado["fresh"]:
        promotive_store.log_call("cache")
        return {"parts": guardado["data"], "cache": {"hit": True, "stale": False, "fetched_at": guardado["fetched_at"]}}
    svc = promotive_routes.promotive_service
    try:
        if svc is None:
            raise RuntimeError("Sin conexión a Promotive")
        partes: List[Dict[str, Any]] = []
        for page in range(1, 11):
            d = await svc.get_compatible_parts(str(vehicle_id), page=page, limit=100)
            lote = d.get("data", [])
            partes.extend(lote)
            if not lote or page >= (d.get("paging") or {}).get("pages", 1):
                break
        fetched = promotive_store.save_query(clave, 1, 100, {"data": partes, "paging": {"total": len(partes), "pages": 1}})
        return {"parts": partes, "cache": {"hit": False, "stale": False, "fetched_at": fetched}}
    except Exception as e:
        if guardado:
            logger.warning(f"Promotive no respondió para el vehículo {vehicle_id}, se usa lo guardado: {e}")
            return {"parts": guardado["data"], "cache": {"hit": True, "stale": True, "fetched_at": guardado["fetched_at"]}}
        logger.warning(f"No se pudo obtener el catálogo del vehículo {vehicle_id}: {e}")
        return {"parts": [], "cache": None, "error": str(e)}


def _codigos_promotive(partes: List[Dict[str, Any]]) -> List[str]:
    """Código propio de cada ficha, luego los OEM y por último el resto de cruces."""
    base, oem, resto = [], [], []
    for p in partes:
        base.append(norm(p.get("code")))
        for c in p.get("cross") or []:
            (oem if c.get("oem") else resto).append(norm(c.get("code")))
    vistos, out = set(), []
    for c in base + oem + resto:
        if c and c not in vistos and _codigo_valido(c):
            vistos.add(c)
            out.append(c)
    return out[:MAX_CODIGOS_PROMOTIVE]


@router.get("/buscar")
async def buscar_por_vehiculo(
    term: str = Query(..., min_length=2, description="Repuesto buscado, ej. 'kit distribucion'"),
    vehicle_id: Optional[int] = Query(None, description="ID del vehículo en Promotive"),
    brand: str = Query("", description="Marca del vehículo"),
    model: str = Query("", description="Modelo del vehículo"),
    cc: Optional[str] = Query(None, description="Cilindrada en litros"),
    engine_code: str = Query("", description="Código de motor"),
    version: str = Query("", description="Versión del vehículo, ej. '1.6 8V'"),
    year: Optional[int] = Query(None, description="Año de referencia"),
    year_from: Optional[int] = Query(None, description="Fabricado desde (catálogo)"),
    year_until: Optional[int] = Query(None, description="Fabricado hasta (catálogo); vacío = hasta hoy"),
    con_promotive: bool = Query(True, description="Confirmar con la ficha del vehículo en Promotive"),
):
    promotive_store.current_term.set(f"{term.strip().lower()} · vehículo {vehicle_id or model}")
    pats = familia_regex(term)
    modelo = modelo_regex(model)
    cc_re = cc_regex(cc)
    motor = norm(engine_code)
    m_fam = FAMILIA_MOTOR.search(sin_tildes(engine_code))
    familia = m_fam.group(0) if m_fam else None
    m_val = VALVULAS.search(sin_tildes(version))
    valvulas = m_val.group(1) if m_val else None
    try:
        cc_val: Optional[float] = round(float(cc), 1)
    except (TypeError, ValueError):
        cc_val = None

    # 1. Promotive: fichas del vehículo que corresponden al repuesto buscado
    catalogo = await _catalogo_vehiculo(vehicle_id) if (vehicle_id and con_promotive) else {"parts": [], "cache": None}
    fichas = [p for p in catalogo["parts"]
              if es_familia(f"{p.get('category','')} {p.get('product','')} {p.get('description','')}", pats, term)]
    codigos_prom = _codigos_promotive(fichas)

    # 2. Boxer por texto y por los códigos de Promotive, todo en paralelo
    consulta_txt = f"{term.strip()} {brand} {model}".strip()
    consultas = [(consulta_txt, 0), (consulta_txt, 1), (f"{term.strip()} {model}".strip(), 0)] + [(c, 0) for c in codigos_prom]
    respuestas = await asyncio.to_thread(_en_paralelo, consultas)
    n_txt = 3
    hay_mas = any(r.get("hay_mas") for r in respuestas[:n_txt])
    llamadas_boxer = len(consultas)

    items: Dict[Any, Dict[str, Any]] = {}

    def sumar(a: Dict[str, Any], origen: str, puntos: int, motivo: str, propio: bool = False):
        previo = items.get(a["id"])
        if previo is None:
            items[a["id"]] = {**a, "origen": origen, "score": puntos, "motivos": [motivo], "propio": propio}
        else:
            previo["propio"] = previo["propio"] or propio
            if motivo not in previo["motivos"]:
                previo["motivos"].append(motivo)
            if puntos > previo["score"]:
                previo["score"], previo["origen"] = puntos, origen

    # Texto: modelo como palabra completa + tipo de repuesto
    directos: List[Dict[str, Any]] = []
    for i, r in enumerate(respuestas[:n_txt]):
        for a in r.get("articulos", []):
            desc = a.get("descripcion", "")
            if modelo and modelo.search(sin_tildes(desc)) and es_familia(desc, pats, term):
                sumar(a, "Texto", 40, f"Nombra {model.upper()}", propio=(i == 1))
                directos.append(a)

    # Confirmados por Promotive: Boxer tiene un artículo con el código de la ficha o de sus cruces
    for code, r in zip(codigos_prom, respuestas[n_txt:]):
        for a in r.get("articulos", []):
            rel = relacion_codigo(a, code, modelo)
            if rel:
                sumar(a, "Promotive", {"igual": 100, "variante": 90}.get(rel, 75), f"Código {code} de la ficha de Promotive")

    # 3. Equivalentes de los artículos aceptados por texto
    ya = set(codigos_prom)
    pesos: Dict[str, int] = {}
    for a in directos:
        for c, w in codigos_de_articulo(a).items():
            if c not in ya:
                pesos[c] = pesos.get(c, 0) + w
    codigos_eq = [c for c, _ in sorted(pesos.items(), key=lambda x: -x[1])][:MAX_CODIGOS_EQUIVALENTES]
    if codigos_eq:
        resp_eq = await asyncio.to_thread(_en_paralelo, [(c, 0) for c in codigos_eq])
        llamadas_boxer += len(codigos_eq)
        for code, r in zip(codigos_eq, resp_eq):
            for a in r.get("articulos", []):
                if a["id"] in items:
                    continue
                rel = relacion_codigo(a, code, modelo)
                if rel == "igual" or (rel and es_familia(a.get("descripcion", ""), pats, term)):
                    sumar(a, "Equivalente", 60 if rel == "igual" else 50, f"Mismo código {code} que otro artículo del vehículo")

    # 4. Ajustes por cilindrada, año, motor y stock
    for it in items.values():
        d = sin_tildes(it.get("descripcion"))
        if modelo and modelo.search(d):
            it["score"] += 30
        if cc_re:
            if cc_re.search(d):
                it["score"] += 10
            elif CILINDRADA_ANY.search(d):
                it["score"] -= 10
        if motor and len(motor) >= 3 and motor in norm(d):
            it["score"] += 10
        if year_from:
            rg = rangos_anios(d)
            hasta = year_until or ANIO_ACTUAL
            if rg and any(lo - 1 <= hasta and hi + 1 >= year_from for lo, hi in rg):
                it["score"] += 10
        if (it.get("stock") or 0) > 0:
            it["score"] += 5
        if it["propio"]:
            it["score"] += 5

    # Se descartan los que dicen otro motor o válvulas, salvo los que la ficha de Promotive del vehículo confirma por código
    descartados = 0
    for k in list(items):
        it = items[k]
        if it["origen"] == "Promotive" and it["score"] >= 90:
            continue
        d_it = sin_tildes(it.get("descripcion"))
        if conflicto_motor(d_it, familia, valvulas) or conflicto_cilindrada(d_it, cc_val) or conflicto_anios(d_it, year_from, year_until):
            del items[k]
            descartados += 1

    ordenados = sorted(items.values(), key=lambda x: (-x["score"], norm(x.get("articulo")), -(x.get("stock") or 0)))[:MAX_RESULTADOS]
    return {
        "articulos": ordenados,
        "promotive_parts": fichas,
        "total": len(items),
        "hay_mas": hay_mas,
        "cache": catalogo.get("cache"),
        "stats": {
            "fichas_vehiculo": len(catalogo["parts"]),
            "fichas_coincidentes": len(fichas),
            "llamadas_boxer": llamadas_boxer,
            "descartados_por_motor": descartados,
            "codigos_promotive": len(codigos_prom),
            "codigos_equivalentes": len(codigos_eq),
            "por_origen": {o: sum(1 for x in items.values() if x["origen"] == o) for o in ("Promotive", "Equivalente", "Texto")},
        },
    }
