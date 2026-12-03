import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Box,
  Typography,
  TextField,
  Button,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  InputAdornment,
  Checkbox,
  IconButton,
  CircularProgress,
  Alert,
  Grid,
  Chip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Divider,
  Tooltip,
  Collapse,
  Switch,
  FormControlLabel,
} from '@mui/material';
import {
  Search,
  Assignment,
  Print,
  CloudUpload,
  Label,
  Add,
  FilterList,
  DirectionsCar,
  Info,
  Close,
  Edit,
  Bookmark,
  MoreVert,
  ViewList,
  AddShoppingCart,
  Clear,
  AutoAwesome,
  KeyboardArrowDown,
  KeyboardArrowUp,
  ContentCopy,
  ZoomIn,
  ImageNotSupported,
  ArrowBackIos,
  ArrowForwardIos,
  ArrowBack,
} from '@mui/icons-material';
import NuevoArticulo from '../NuevoArticulo';
import EnriquecerArticulo from '../EnriquecerArticulo';
import EnriquecerMasivo from '../EnriquecerMasivo';
import apiService from '../../utils/api';
import VehiculoPatente, { useVehiculo, normalizarPatente, esPatenteOChasis } from './VehiculoPatente';

const HEADER_AZUL = '#0B7FFF';
const LIMITE_BUSQUEDA = 50; // resultados por búsqueda, tanto en Boxer como en Promotive

/* ── Enriquecedor: cruce de artículos de Boxer con fichas de Promotive/SpecParts ── */
const normCod = (s) => (s || '').toString().toUpperCase().replace(/[^A-Z0-9]/g, '');

// Códigos reales de un artículo de Boxer (normalizados, sin guiones largos ni vacíos)
const codigosBoxer = (a) =>
  [a.articulo, a.original, a.auxiliar, a.auxiliar2, a.auxiliar3]
    .filter((c) => c && c !== '—')
    .map(normCod)
    .filter((c) => c.length >= 3);

// Códigos de una parte de Promotive: propio + referencias cruzadas
const codigosParte = (p) => [p.code, p.safe_code, ...(p.cross || []).map((c) => c.code)].map(normCod).filter(Boolean);

// "VKMA 06020 A-SNR" / "VKMA 06020 A-GATES" son variantes por marca del mismo repuesto "VKMA 06020 A"
const esVariante = (art, p) => {
  const arti = (art.articulo || '').toUpperCase().replace(/\s+/g, ' ').trim();
  const code = (p.code || '').toUpperCase().replace(/\s+/g, ' ').trim();
  return !!code && (arti.startsWith(`${code}-`) || arti.startsWith(`${code} -`));
};

const coincidencias = (art, partes) => {
  const mios = new Set(codigosBoxer(art));
  return partes.filter((p) => codigosParte(p).some((c) => mios.has(c)) || esVariante(art, p));
};

const sinTildes = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const bonito = (s) => {
  const t = (s || '').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const fmtEntero = (n) => Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 });

// Todas las fotos de la parte (sin planos), sin repetir
const imagenesDe = (p) => [...new Set((p.pictures || [])
  .filter((x) => !x.blueprint && !x.is_blueprint)
  .map((x) => x.image_url || x.url)
  .filter(Boolean))];

// Referencias cruzadas sin repetir ni incluir el código propio, ordenadas por marca
const equivalenciasDe = (p) => {
  const vistos = new Set([normCod(p.code)]);
  const out = [];
  (p.cross || []).forEach((c) => {
    const k = normCod(c.code);
    if (!k || vistos.has(k)) return;
    vistos.add(k);
    out.push({ codigo: c.code, marca: c.brand || '', oem: !!c.oem });
  });
  return out.sort((a, b) => a.marca.localeCompare(b.marca) || a.codigo.localeCompare(b.codigo, undefined, { numeric: true }));
};

const vehiculosDe = (p) => {
  const vistos = new Map();
  (p.vehicles || []).forEach((v) => {
    const k = v.code || `${v.brand}|${v.model}|${v.version}`;
    if (!vistos.has(k)) vistos.set(k, v);
  });
  return [...vistos.values()].sort((a, b) =>
    (a.brand || '').localeCompare(b.brand || '')
    || (a.model || '').localeCompare(b.model || '', undefined, { numeric: true })
    || (a.version || '').localeCompare(b.version || '', undefined, { numeric: true }));
};

const fmtNum = (n) => parseFloat(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 });
const fmtFecha = (s) => {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-AR');
};

// Artículo de Boxer -> fila de las tablas
const mapBoxer = (a) => {
  const k = 1 + (a.iva || 21) / 100;
  return {
    id: `boxer-${a.id}`,
    fuente: 'Boxer',
    repuestoAgrupado: '—',
    articulo: a.articulo || '—',
    original: a.original || '—',
    auxiliar: a.auxiliar || '—',
    auxiliar2: a.auxiliar2 || '—',
    auxiliar3: a.auxiliar3 || '—',
    descripcion: a.descripcion || '—',
    costoSinIva: fmtNum(a.precioCosto),
    costoConIva: fmtNum(a.precioCosto * k),
    listaSinIva: fmtNum(a.precioLista),
    listaConIva: fmtNum(a.precioLista * k),
    ventaSinIva: fmtNum(a.precioVenta),
    ventaConIva: fmtNum(a.precioVenta * k),
    stock: a.stock ?? '—',
    stockDeseado: '—',
    marca: a.marca || '—',
    proveedor: a.proveedor || '—',
    fechaModificacion: fmtFecha(a.fecha_ultima_modificacion),
    fechaPrecio: fmtFecha(a.fecha_actualizacion_precio),
    fechaLista: fmtFecha(a.fecha_actualizacion_lista),
    fechaAparicion: fmtFecha(a.fecha_aparicion_lista),
  };
};

/* ── Ficha de Promotive (mismo estilo que /repuestos) ──────────────────────── */
const refCache = new Map(); // referencia normalizada -> resumen de Boxer (artículos y stock)
const REF_ERROR = { error: true, total: null, propios: 0, con_stock: 0, stock: 0, articulos: [] };

// Consulta en Boxer, de a lotes, cuántos artículos hay por referencia y si tienen stock
const useReferenciasBoxer = (codigos) => {
  const leer = () => Object.fromEntries(codigos.filter((c) => refCache.has(normCod(c))).map((c) => [normCod(c), refCache.get(normCod(c))]));
  const [res, setRes] = useState(leer);
  useEffect(() => {
    let cancelado = false;
    setRes(leer());
    const pendientes = codigos.filter((c) => !refCache.has(normCod(c)));
    (async () => {
      for (let i = 0; i < pendientes.length; i += 6) {
        if (cancelado) return;
        const lote = pendientes.slice(i, i + 6);
        try {
          const r = await apiService.checkReferenciasBoxer(lote);
          lote.forEach((c) => { const v = r?.results?.[c.trim()]; if (v) refCache.set(normCod(c), v); });
          if (!cancelado) setRes((prev) => ({ ...prev, ...leer() }));
        } catch (e) {
          if (!cancelado) setRes((prev) => ({ ...prev, ...Object.fromEntries(lote.map((c) => [normCod(c), REF_ERROR])) }));
        }
      }
    })();
    return () => { cancelado = true; };
  }, [codigos.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  return res;
};

const thMini = { py: 0.6, px: 1, fontSize: '0.66rem', whiteSpace: 'nowrap' };
const tdMini = { py: 0.4, px: 1, fontSize: '0.75rem' };
const encabezadoSeccion = { fontSize: '0.8rem', fontWeight: 700, color: '#1a237e' };

const FichaPromotive = ({ parte: p, onBuscar, onFoto, buscado }) => {
  const imgs = imagenesDe(p);
  const equivalencias = useMemo(() => equivalenciasDe(p), [p]);
  const vehiculos = useMemo(() => vehiculosDe(p), [p]);
  const codigos = useMemo(() => equivalencias.map((e) => e.codigo), [equivalencias]);
  const refs = useReferenciasBoxer(codigos);
  const [sel, setSel] = useState(0);
  const [filtroEq, setFiltroEq] = useState('todas');
  const [verVehiculos, setVerVehiculos] = useState(true);
  const [filtroVeh, setFiltroVeh] = useState('');
  const [copiado, setCopiado] = useState('');

  const resumenDe = (e) => refs[normCod(e.codigo)];
  const verificadas = equivalencias.filter((e) => resumenDe(e));
  const conBoxer = equivalencias.filter((e) => (resumenDe(e)?.total || 0) > 0);
  const conStock = equivalencias.filter((e) => (resumenDe(e)?.con_stock || 0) > 0);
  const verificando = verificadas.length < equivalencias.length;
  const esBuscada = (e) => !!buscado && normCod(e.codigo) === buscado;
  const filtradasEq = filtroEq === 'boxer' ? conBoxer : filtroEq === 'stock' ? conStock : equivalencias;
  const filasEq = [...filtradasEq].sort((a, b) => Number(esBuscada(b)) - Number(esBuscada(a))); // la buscada primero
  const q = sinTildes(filtroVeh).trim();
  const filasVeh = vehiculos.filter((v) => !q || sinTildes([v.brand, v.model, v.version, v.engine_code, v.fuel_type].join(' ')).includes(q));
  const embalaje = ['package_weight', 'package_length', 'package_width', 'package_height'].some((k) => p[k]);
  const titulo = `${p.brand} ${p.code}`;

  const copiar = (cod) => {
    if (navigator.clipboard) navigator.clipboard.writeText(cod);
    setCopiado(cod);
    setTimeout(() => setCopiado(''), 1500);
  };

  const chipFiltro = (valor, label, n, color) => (
    <Chip size="small" clickable label={`${label} (${n})`} color={filtroEq === valor ? color : 'default'}
      variant={filtroEq === valor ? 'filled' : 'outlined'} onClick={() => setFiltroEq(valor)} sx={{ fontWeight: 600 }} />
  );

  const celdaBoxer = (r) => {
    if (!r) return <CircularProgress size={12} />;
    if (r.error) return <Tooltip title="No se pudo consultar Boxer"><span style={{ color: '#bdbdbd' }}>—</span></Tooltip>;
    if (!r.total) return <span style={{ color: '#9e9e9e' }}>Ninguno</span>;
    const detalle = r.articulos.map((a) => `${a.articulo} · ${a.proveedor || 's/prov.'} · stock ${fmtEntero(a.stock)}${a.propio ? ' · propio' : ''}`).join('\n');
    return (
      <Tooltip title={<span style={{ whiteSpace: 'pre-line' }}>{detalle}{r.total > r.articulos.length ? `\n… y ${r.total - r.articulos.length} más` : ''}</span>}>
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
          <Chip size="small" color="primary" label={`${r.total}${r.mas ? '+' : ''} artículo${r.total === 1 && !r.mas ? '' : 's'}`} sx={{ height: 20, fontWeight: 700 }} />
          {r.propios > 0 && <Typography component="span" sx={{ fontSize: '0.65rem', color: '#2E7D32' }}>{r.propios} propio{r.propios === 1 ? '' : 's'}</Typography>}
        </Box>
      </Tooltip>
    );
  };

  const celdaStock = (r) => {
    if (!r || r.error) return null;
    if (!r.total) return <span style={{ color: '#bdbdbd' }}>—</span>;
    return r.con_stock > 0
      ? <Chip size="small" color="success" label={`Stock · ${fmtEntero(r.stock)}`} sx={{ height: 20, fontWeight: 700 }} />
      : <Chip size="small" variant="outlined" label="Sin stock" sx={{ height: 20 }} />;
  };

  return (
    <Paper variant="outlined" sx={{ p: 2, display: 'flex', gap: 2, flexDirection: { xs: 'column', md: 'row' }, bgcolor: '#fff' }}>
      {/* Galería: todas las imágenes disponibles */}
      <Box sx={{ width: { md: 176 }, flexShrink: 0, alignSelf: 'flex-start' }}>
        {imgs.length > 0 ? (
          <>
            <Box onClick={() => onFoto(imgs, sel, titulo)}
              sx={{ position: 'relative', cursor: 'zoom-in', border: '1px solid #ddd', borderRadius: 1, overflow: 'hidden', width: 176, height: 176, bgcolor: '#fff' }}>
              <img src={imgs[sel]} alt={p.code} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <ZoomIn sx={{ position: 'absolute', right: 2, bottom: 2, fontSize: 18, color: '#555', bgcolor: 'rgba(255,255,255,.8)', borderRadius: 1 }} />
            </Box>
            {imgs.length > 1 && (
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 0.5, mt: 0.5 }}>
                {imgs.map((u, i) => (
                  <Box key={u} onClick={() => setSel(i)}
                    sx={{ cursor: 'pointer', border: i === sel ? '2px solid #1976d2' : '1px solid #ddd', borderRadius: 0.5, overflow: 'hidden', height: 40, bgcolor: '#fff' }}>
                    <img src={u} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                  </Box>
                ))}
              </Box>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {imgs.length} imagen{imgs.length === 1 ? '' : 'es'} · tocá para ampliar
            </Typography>
          </>
        ) : (
          <Box sx={{ width: 176, height: 176, border: '1px dashed #ccc', borderRadius: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#aaa' }}>
            <ImageNotSupported />
            <Typography variant="caption">Sin imágenes</Typography>
          </Box>
        )}
      </Box>

      <Box sx={{ flex: 1, minWidth: 0 }}>
        {/* Identificación */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Chip size="small" color="primary" label={p.brand} />
          <Typography variant="h6" sx={{ fontFamily: 'monospace' }}>{p.code}</Typography>
          {p.is_kit ? <Chip size="small" label="Kit" /> : null}
          {p.oem ? <Chip size="small" label="OEM" /> : null}
          {p.discontinued ? <Chip size="small" color="warning" label="Discontinuado" /> : null}
          {p.national_industry ? <Chip size="small" label="Industria nacional" /> : null}
        </Box>
        <Typography variant="subtitle2" sx={{ mt: 0.5 }}>{bonito(p.product)}</Typography>
        <Typography variant="body2" color="text.secondary">
          {bonito(p.category)}
          {p.description && sinTildes(p.description) !== sinTildes(p.product) ? ` · ${p.description}` : ''}
          {p.observation && p.observation !== p.description ? ` · ${p.observation}` : ''}
        </Typography>

        {(p.attributes || []).length > 0 && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
            {p.attributes.map((a, i) => (
              <Chip key={i} size="small" variant="outlined" label={`${a.name}: ${a.value}${a.unit ? ' ' + a.unit : ''}`} />
            ))}
          </Box>
        )}
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mt: 0.75 }}>
          {(p.ean || []).length > 0 && <Typography variant="body2"><b>EAN:</b> {p.ean.join(', ')}</Typography>}
          {embalaje && (
            <Typography variant="body2">
              <b>Embalaje:</b> peso {p.package_weight ?? '-'} · largo {p.package_length ?? '-'} · ancho {p.package_width ?? '-'} · alto {p.package_height ?? '-'}
            </Typography>
          )}
        </Box>
        {(p.links || []).length > 0 && (
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            <b>Links:</b>{' '}
            {p.links.map((l, i) => <a key={i} href={l.link} target="_blank" rel="noreferrer" style={{ marginRight: 10 }}>{l.link}</a>)}
          </Typography>
        )}

        {/* Equivalencias de otras marcas, con lo que hay en Boxer */}
        <Box sx={{ mt: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography sx={encabezadoSeccion}>Equivalencias en otras marcas</Typography>
            {equivalencias.length > 0 && (
              <>
                {chipFiltro('todas', 'Todas', equivalencias.length, 'primary')}
                {chipFiltro('boxer', 'En Boxer', conBoxer.length, 'primary')}
                {chipFiltro('stock', 'Con stock', conStock.length, 'success')}
                {verificando && (
                  <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                    <CircularProgress size={12} />
                    <Typography variant="caption" color="text.secondary">Verificando en Boxer {verificadas.length}/{equivalencias.length}</Typography>
                  </Box>
                )}
              </>
            )}
          </Box>
          {equivalencias.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Promotive no informa equivalencias para esta parte.</Typography>
          ) : (
            <>
              <Typography variant="caption" color="text.secondary">
                Tocá una referencia para buscarla en Boxer y ver todos los artículos que la tienen.
              </Typography>
              <TableContainer sx={{ mt: 0.5, maxHeight: 320, border: '1px solid #e0e0e0', borderRadius: 1 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      {['Marca', 'Referencia', 'En Boxer', 'Stock', ''].map((h) => <TableCell key={h || 'acc'} sx={thMini}>{h}</TableCell>)}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filasEq.length === 0 && (
                      <TableRow><TableCell colSpan={5} sx={{ ...tdMini, color: '#9e9e9e', textAlign: 'center', py: 2 }}>
                        {verificando ? 'Verificando…' : 'Ninguna equivalencia cumple este filtro.'}
                      </TableCell></TableRow>
                    )}
                    {filasEq.map((e) => {
                      const r = resumenDe(e);
                      return (
                        <TableRow key={normCod(e.codigo)} hover onClick={() => onBuscar(e.codigo)} sx={{ cursor: 'pointer', ...(esBuscada(e) ? { bgcolor: '#FFF8E1', '&:hover': { bgcolor: '#FFECB3' } } : {}) }}>
                          <TableCell sx={{ ...tdMini, fontWeight: 600 }}>
                            {e.marca}{e.oem && <Chip size="small" label="OEM" sx={{ ml: 0.75, height: 16, fontSize: '0.6rem', bgcolor: '#E8EAF6', color: '#283593' }} />}{esBuscada(e) && <Chip size="small" color="warning" label="Buscada" sx={{ ml: 0.75, height: 16, fontSize: '0.6rem', fontWeight: 700 }} />}
                          </TableCell>
                          <TableCell sx={{ ...tdMini, fontFamily: 'monospace' }}>{e.codigo}</TableCell>
                          <TableCell sx={tdMini}>{celdaBoxer(r)}</TableCell>
                          <TableCell sx={tdMini}>{celdaStock(r)}</TableCell>
                          <TableCell sx={{ ...tdMini, whiteSpace: 'nowrap', textAlign: 'right' }}>
                            <Tooltip title={copiado === e.codigo ? '¡Copiado!' : 'Copiar referencia'}>
                              <IconButton size="small" onClick={(ev) => { ev.stopPropagation(); copiar(e.codigo); }}><ContentCopy sx={{ fontSize: 15 }} /></IconButton>
                            </Tooltip>
                            <Tooltip title="Buscar en Boxer">
                              <IconButton size="small" color="primary" onClick={(ev) => { ev.stopPropagation(); onBuscar(e.codigo); }}><Search sx={{ fontSize: 16 }} /></IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </>
          )}
        </Box>

        {/* Vehículos compatibles */}
        <Box sx={{ mt: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Button size="small" onClick={() => setVerVehiculos((v) => !v)} endIcon={verVehiculos ? <KeyboardArrowUp /> : <KeyboardArrowDown />}
              sx={{ ...encabezadoSeccion, textTransform: 'none', px: 0.5 }}>
              Vehículos compatibles ({vehiculos.length})
            </Button>
            {verVehiculos && vehiculos.length > 8 && (
              <TextField size="small" placeholder="Filtrar por marca, modelo, motor…" value={filtroVeh} onChange={(ev) => setFiltroVeh(ev.target.value)}
                sx={{ width: 260 }} InputProps={{ sx: { fontSize: '0.78rem', height: 30 } }} />
            )}
            {verVehiculos && filtroVeh && <Typography variant="caption" color="text.secondary">{filasVeh.length} de {vehiculos.length}</Typography>}
          </Box>
          <Collapse in={verVehiculos} unmountOnExit>
            {vehiculos.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Promotive no informa vehículos para esta parte.</Typography>
            ) : (
              <TableContainer sx={{ mt: 0.5, maxHeight: 320, border: '1px solid #e0e0e0', borderRadius: 1 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      {['Marca', 'Modelo', 'Versión', 'Motor', 'Cilindrada', 'Combustible', 'Desde', 'Hasta'].map((h) => <TableCell key={h} sx={thMini}>{h}</TableCell>)}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filasVeh.length === 0 && (
                      <TableRow><TableCell colSpan={8} sx={{ ...tdMini, color: '#9e9e9e', textAlign: 'center', py: 2 }}>Ningún vehículo coincide con el filtro.</TableCell></TableRow>
                    )}
                    {filasVeh.map((v, i) => (
                      <TableRow key={v.code || i} hover>
                        <TableCell sx={tdMini}>{v.brand}</TableCell>
                        <TableCell sx={tdMini}>{v.model}</TableCell>
                        <TableCell sx={tdMini}>{v.version}</TableCell>
                        <TableCell sx={tdMini}>{v.engine_code || '—'}</TableCell>
                        <TableCell sx={tdMini}>{v.engine_displacement_liters || '—'}</TableCell>
                        <TableCell sx={tdMini}>{v.fuel_type || '—'}</TableCell>
                        <TableCell sx={tdMini}>{v.sold_from_year || '—'}</TableCell>
                        <TableCell sx={tdMini}>{v.sold_until_year || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Collapse>
        </Box>
      </Box>
    </Paper>
  );
};

const DetalleEnriquecido = ({ partes, onBuscar, onFoto, buscado }) => (
  <Box sx={{ p: 1.5, bgcolor: '#f8f9ff', borderTop: '1px solid #e8eaf6', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
    {partes.length === 0 ? (
      <Typography sx={{ fontSize: '0.78rem', color: '#9e9e9e', fontStyle: 'italic' }}>
        Sin ficha en Promotive para los códigos de este artículo.
      </Typography>
    ) : (
      partes.map((p) => <FichaPromotive key={p.id} parte={p} onBuscar={onBuscar} onFoto={onFoto} buscado={buscado} />)
    )}
  </Box>
);

const PromotiveArticulos = () => {
  const [activeTab, setActiveTab] = useState(0); // 0=Artículos 1=Gestión 2=Enriquecedor
  const [enriquecer, setEnriquecer] = useState(false); // Artículos: con el interruptor encendido funciona como el Enriquecedor
  const esEnriq = activeTab === 2 || (activeTab === 0 && enriquecer);
  const [patenteChasis, setPatenteChasis] = useState('');
  const vehiculoPatente = useVehiculo(activeTab === 0 ? patenteChasis : '');
  // Con patente/chasis identificado la búsqueda siempre es por vehículo (modelo + códigos equivalentes en Boxer);
  // con "Enriquecer artículo" encendido además se confirma con la ficha del vehículo en Promotive
  const vehCtx = useMemo(() => {
    const b = vehiculoPatente.data?.basic_info;
    const t = vehiculoPatente.data?.technical_details;
    if (activeTab !== 0 || !b?.id) return null;
    return {
      id: b.id, brand: b.brand || '', model: b.master_model || b.model || '',
      cc: b.engine_displacement_liters ?? t?.engine_displacement_liters ?? '',
      engineCode: b.engine_code || t?.engine_code || '', version: b.version || '', year: b.reference_year || '', yearFrom: b.sold_from_year || '', yearUntil: b.sold_until_year || '', conPromotive: enriquecer,
    };
  }, [vehiculoPatente.data, activeTab, enriquecer]);
  const vehModo = !!vehCtx;
  // Hay una patente/chasis válido cuyo vehículo todavía se está identificando: no se busca hasta tenerlo
  const vehPendiente = activeTab === 0 && esPatenteOChasis(normalizarPatente(patenteChasis)) && !vehiculoPatente.data && !vehiculoPatente.error;
  const vehPendienteRef = useRef(false);
  vehPendienteRef.current = vehPendiente;
  const vehRef = useRef(null);
  vehRef.current = vehCtx;
  const [searchTerm, setSearchTerm] = useState('');
  const [filterAutopartes, setFilterAutopartes] = useState('Autopartes');
  const [filterTodas, setFilterTodas] = useState('Todas');
  const [filterModelo, setFilterModelo] = useState('');
  const [ordenar, setOrdenar] = useState('auto');
  const [mostrar, setMostrar] = useState('todos');
  const [ordenSecundario, setOrdenSecundario] = useState('');
  const [selectedRows, setSelectedRows] = useState([]);
  const [selectAll, setSelectAll] = useState(false);
  const [showNuevo, setShowNuevo] = useState(false);
  const [articuloEnriquecer, setArticuloEnriquecer] = useState(null);

  // Real articles from API
  const [articles, setArticles] = useState([]);
  const [loadingArticles, setLoadingArticles] = useState(false);
  const [articlesError, setArticlesError] = useState(null);
  const [totalArticles, setTotalArticles] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [numPages, setNumPages] = useState(1);
  
  // Estados para conexión y búsqueda de vehículos
  const [isConnected, setIsConnected] = useState(false);
  const [searchType, setSearchType] = useState('plate'); // 'plate' o 'vin'
  const [searchValue, setSearchValue] = useState('');
  const [vehicleData, setVehicleData] = useState(null);
  const [loadingVehicle, setLoadingVehicle] = useState(false);
  const [includePartes, setIncludePartes] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState(null);
  const [autoConnecting, setAutoConnecting] = useState(false);
  const [openModal, setOpenModal] = useState(false);
  const [anchorEl, setAnchorEl] = useState(null);
  const showVehicleSearch = Boolean(anchorEl);
  const [openClientModal, setOpenClientModal] = useState(false);
  const [selectedClient, setSelectedClient] = useState('');
  const [clients, setClients] = useState([]);
  const [filteredArticles, setFilteredArticles] = useState([]);
  const [isFiltered, setIsFiltered] = useState(false);

  // ── Boxer conexión ────────────────────────────────────────────────────────
  const [boxerStatus, setBoxerStatus] = useState(null);
  const [boxerConnecting, setBoxerConnecting] = useState(false);
  const [showBoxerLogin, setShowBoxerLogin] = useState(false);
  const [boxerUrl, setBoxerUrl] = useState('');
  const [boxerUser, setBoxerUser] = useState('');
  const [boxerPass, setBoxerPass] = useState('');
  const [boxerLoginError, setBoxerLoginError] = useState('');

  const [enriquecerMasivoArts, setEnriquecerMasivoArts] = useState(null);

  // ── Enriquecedor: fichas de Promotive para la búsqueda actual ─────────────
  const [promotiveParts, setPromotiveParts] = useState([]);
  const [extraPorFila, setExtraPorFila] = useState({}); // id Boxer -> fichas Promotive halladas por sus códigos
  const [buscandoFila, setBuscandoFila] = useState({}); // id Boxer -> true mientras se consulta
  const [expandido, setExpandido] = useState(null);
  const [foto, setFoto] = useState(null); // { imgs, i, titulo }
  const [busquedaAnterior, setBusquedaAnterior] = useState(null);
  const [panelAbierto, setPanelAbierto] = useState(true);
  const tablaRef = useRef(null);

  // Tocar una referencia cruzada la busca en Boxer; se puede volver a la búsqueda original
  const buscarReferencia = (codigo) => {
    setBusquedaAnterior((prev) => prev ?? searchTerm);
    setExpandido(null);
    setPanelAbierto(false); // lo que se quiere ver ahora son los artículos de Boxer
    setSearchTerm(codigo);
    setTimeout(() => tablaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350);
  };
  const volverBusqueda = () => {
    setSearchTerm(busquedaAnterior || '');
    setBusquedaAnterior(null);
    setPanelAbierto(true);
  };
  const abrirFoto = (imgs, i, titulo) => setFoto({ imgs, i, titulo });
  const [loadingExtra, setLoadingExtra] = useState(false); // fuentes secundarias todavía consultándose
  const [verificandoPromotive, setVerificandoPromotive] = useState(false); // buscando la ficha de cada artículo por sus códigos
  const [boxerHayMas, setBoxerHayMas] = useState(false); // Boxer tiene más resultados que los 50 mostrados
  const [promotiveCache, setPromotiveCache] = useState(null); // { hit, stale, fetched_at } de la búsqueda principal en Promotive
  const searchSeq = useRef(0);
  // Un artículo está "confirmado" si Promotive lo asocia a este vehículo (ficha del vehículo o ficha del código con el auto en su lista)
  const confirmadoVeh = (a) => vehModo && (a.origen === 'Promotive'
    || [...coincidencias(a, promotiveParts), ...(extraPorFila[a.id] || [])].some((p) => (p.vehicles || []).some((v) => v.id === vehCtx.id)));
  const codigoCache = useRef(new Map());
  const activeTabRef = useRef(0);
  activeTabRef.current = activeTab;
  const esEnriqRef = useRef(false);
  esEnriqRef.current = esEnriq;
  const promotiveSkipped = useRef(false); // la última búsqueda no consultó Promotive (pestañas que no son Enriquecedor)

  const fetchArticles = async (searchQ = null, page = 1, refrescar = false) => {
    if (!searchQ || searchQ.trim().length < 2) return;
    const q = searchQ.trim();
    const seq = ++searchSeq.current;
    if (vehPendienteRef.current) { setLoadingArticles(false); return; } // se repite sola al identificarse el vehículo
    // La tabla de Artículos busca solo en Boxer; el Enriquecedor suma Promotive en paralelo.
    const enriquecedor = esEnriqRef.current;
    promotiveSkipped.current = !enriquecedor;
    const veh = vehRef.current;
    if (veh) {
      // Boxer por vehículo; con "Enriquecer artículo" encendido además se busca el texto en Promotive (como el Enriquecedor)
      setLoadingArticles(true);
      setLoadingExtra(enriquecedor);
      setArticlesError(null);
      if (!enriquecedor) setPromotiveParts([]);
      const avisos = [];
      const errVeh = (e, def) => e?.response?.data?.detail || e?.message || def;
      const vehP = apiService.buscarPorVehiculo(q, veh)
        .then((res) => {
          if (seq !== searchSeq.current) return [];
          const rows = (res.articulos || []).map((a) => ({ ...mapBoxer(a), origen: a.origen, motivos: a.motivos || [] }));
          setArticles(rows);
          setTotalArticles(rows.length);
          setNumPages(1);
          setBoxerHayMas(false);
          return res.promotive_parts || [];
        })
        .catch((e) => { avisos.push(`Boxer: ${errVeh(e, 'Error en la búsqueda por vehículo')}`); return []; })
        .finally(() => { if (seq === searchSeq.current) setLoadingArticles(false); });
      const textoP = !enriquecedor ? Promise.resolve(null) : apiService.searchPromotiveParts(q, page, LIMITE_BUSQUEDA, refrescar)
        .catch((e) => { avisos.push(`Promotive: ${errVeh(e, 'Error')}`); return null; });
      const [delVehiculo, texto] = await Promise.all([vehP, textoP]);
      if (seq !== searchSeq.current) return;
      const porTexto = texto?.parts || texto?.results || texto?.data || [];
      setPromotiveParts([...delVehiculo, ...porTexto].filter((p, i, arr) => arr.findIndex((x) => x.id === p.id) === i));
      setPromotiveCache(texto?.cache || null);
      setLoadingExtra(false);
      if (avisos.length) setArticlesError(avisos.join(' | '));
      return;
    }
    setLoadingArticles(true);
    setLoadingExtra(enriquecedor);
    setArticlesError(null);
    if (!enriquecedor) setPromotiveParts([]);
    const warnings = [];
    const vigente = () => seq === searchSeq.current;
    const errMsg = (e, def) => e?.response?.data?.detail || e?.message || def;

    // Cada fuente se muestra apenas responde; una fuente lenta no frena a la otra.
    const boxerP = apiService.getBoxerArticulos(q, page, '', 0, LIMITE_BUSQUEDA)
      .then(res => {
        if (!vigente()) return;
        setBoxerHayMas(!!res.hay_mas);
        const rows = (res.articulos || []).map(mapBoxer);
        setArticles(rows);
        setTotalArticles(rows.length);
        setNumPages(1);
      })
      .catch(e => { warnings.push(`Boxer: ${errMsg(e, 'Error Boxer')}`); })
      .finally(() => { if (vigente()) setLoadingArticles(false); });

    const promotiveP = !enriquecedor ? Promise.resolve() : apiService.searchPromotiveParts(q, page, LIMITE_BUSQUEDA, refrescar)
      .then(res => {
        if (!vigente()) return;
        setPromotiveParts(res?.parts || res?.results || res?.data || []);
        setPromotiveCache(res?.cache || null);
      })
      .catch(e => {
        if (vigente()) setPromotiveParts([]);
        warnings.push(`Promotive: ${errMsg(e, 'Error')}`);
      });

    await Promise.all([boxerP, promotiveP]);
    if (!vigente()) return;
    setLoadingExtra(false);
    if (warnings.length > 0) setArticlesError(warnings.join(' | '));
  };

  // generateArticles kept for reference only — no longer used
  const generateArticles = () => {
    const marcas = ['Bosch', 'NGK', 'Mann Filter', 'Mahle', 'SKF', 'Gates', 'Valeo', 'Denso', 'Brembo', 'Monroe'];
    const rubros = ['Motor', 'Frenos', 'Suspensión', 'Transmisión', 'Eléctrico', 'Filtros', 'Refrigeración'];
    const subrubros = ['Repuestos', 'Accesorios', 'Consumibles', 'Originales', 'Alternativos'];
    const proveedores = ['Proveedor A', 'Proveedor B', 'Proveedor C', 'Distribuidora XYZ', 'Importadora ABC'];
    const ubicaciones = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'E1', 'E2'];
    const descripciones = [
      'Filtro de aceite', 'Pastillas de freno', 'Amortiguador', 'Bujía', 'Correa de distribución',
      'Bomba de agua', 'Alternador', 'Motor de arranque', 'Radiador', 'Termostato',
      'Filtro de aire', 'Filtro de combustible', 'Disco de freno', 'Rotula', 'Bieleta',
      'Kit de embrague', 'Volante motor', 'Sensor de oxígeno', 'Bobina de encendido', 'Batería'
    ];

    const articles = [];
    for (let i = 1; i <= 100; i++) {
      const marca = marcas[Math.floor(Math.random() * marcas.length)];
      const desc = descripciones[Math.floor(Math.random() * descripciones.length)];
      const costo = (Math.random() * 50000 + 5000).toFixed(2);
      const lista = (parseFloat(costo) * 1.3).toFixed(2);
      const venta = (parseFloat(costo) * 1.5).toFixed(2);
      
      const costoConIva = (parseFloat(costo) * 1.21).toFixed(2);
      const ventaConIva = (parseFloat(venta) * 1.21).toFixed(2);
      articles.push({
        id: i,
        repuestoAgrupado: Math.random() > 0.5 ? `Grupo ${Math.floor(Math.random() * 20) + 1}` : '—',
        articulo: `ART${String(i).padStart(5, '0')}`,
        original: Math.random() > 0.4 ? `OEM${String(Math.floor(Math.random() * 99999)).padStart(5, '0')}` : '—',
        auxiliar: Math.random() > 0.5 ? `AUX${String(Math.floor(Math.random() * 99999)).padStart(5, '0')}` : '—',
        descripcion: `${desc} ${marca}`,
        marca: marca,
        rubro: rubros[Math.floor(Math.random() * rubros.length)],
        subrubro: subrubros[Math.floor(Math.random() * subrubros.length)],
        costoSinIva: parseFloat(costo).toLocaleString('es-AR', { minimumFractionDigits: 2 }),
        costoConIva: parseFloat(costoConIva).toLocaleString('es-AR', { minimumFractionDigits: 2 }),
        ventaSinIva: parseFloat(venta).toLocaleString('es-AR', { minimumFractionDigits: 2 }),
        ventaConIva: parseFloat(ventaConIva).toLocaleString('es-AR', { minimumFractionDigits: 2 }),
        stock: Math.floor(Math.random() * 50) - 2,
        stockDeseado: Math.floor(Math.random() * 100) + 20,
        proveedor: proveedores[Math.floor(Math.random() * proveedores.length)],
        ubicacion: ubicaciones[Math.floor(Math.random() * ubicaciones.length)],
      });
    }
    return articles;
  };

  const handleFilterArticles = () => {
    if (!vehicleData) {
      alert('Primero debes buscar un vehículo');
      return;
    }
    
    if (isFiltered) {
      // Si ya está filtrado, mostrar todos
      setIsFiltered(false);
      setFilteredArticles([]);
    } else {
      // Filtrar y mostrar solo 10 artículos
      const filtered = articles.slice(0, 10);
      setFilteredArticles(filtered);
      setIsFiltered(true);
    }
  };

  const displayedArticles = isFiltered ? filteredArticles : articles;

  // Buscar artículos solo cuando el término tiene 2+ caracteres (debounced)
  useEffect(() => {
    if (searchTerm.length < 2) {
      searchSeq.current++;
      setArticles([]);
      setPromotiveParts([]);
      setLoadingArticles(false);
      setLoadingExtra(false);
      setTotalArticles(0);
      setNumPages(1);
      setCurrentPage(1);
      return;
    }
    const timer = setTimeout(() => {
      setCurrentPage(1);
      fetchArticles(searchTerm, 1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]); // eslint-disable-line react-hooks/exhaustive-deps

  // Si la búsqueda se hizo fuera del Enriquecedor (solo Boxer) y se pasa a esa pestaña, se repite para sumar Promotive
  useEffect(() => {
    if (esEnriq && promotiveSkipped.current && searchTerm.length >= 2) fetchArticles(searchTerm, currentPage);
  }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Al prender/apagar "Enriquecer artículo" o identificar el vehículo, se repite la búsqueda en curso
  useEffect(() => {
    if (activeTab === 0 && searchTerm.length >= 2) fetchArticles(searchTerm, 1);
  }, [enriquecer, vehCtx?.id, vehPendiente]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-fetch cuando cambia página (solo si hay búsqueda activa)
  useEffect(() => {
    if (searchTerm.length >= 2) {
      fetchArticles(searchTerm, currentPage);
    }
  }, [currentPage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Enriquecedor: a cada artículo de Boxer que no apareció en la búsqueda de Promotive
  // se le busca su ficha por sus propios códigos (original, artículo, auxiliares).
  useEffect(() => {
    if (!esEnriq || loadingExtra) return;
    const pendientes = articles
      .filter((a) => a.fuente === 'Boxer')
      .slice(0, LIMITE_BUSQUEDA)
      .filter((a) => extraPorFila[a.id] === undefined && coincidencias(a, promotiveParts).length === 0);
    if (pendientes.length === 0) { setVerificandoPromotive(false); return; }

    let cancelado = false;
    let siguiente = 0;
    setVerificandoPromotive(true);
    const trabajador = async () => {
      while (!cancelado && siguiente < pendientes.length) {
        const a = pendientes[siguiente++];
        const candidatos = [...new Set([a.original, a.articulo, a.auxiliar, a.auxiliar2, a.auxiliar3]
          .filter((c) => c && c !== '—')
          .map((c) => c.trim())
          .filter((c) => normCod(c).length >= 3))].slice(0, 3);
        setBuscandoFila((b) => ({ ...b, [a.id]: true }));
        let halladas = [];
        try {
          for (const cod of candidatos) {
            const key = normCod(cod);
            if (!codigoCache.current.has(key)) {
              const d = await apiService.searchPromotiveParts(cod, 1, LIMITE_BUSQUEDA);
              codigoCache.current.set(key, d?.data || []);
            }
            halladas = coincidencias(a, codigoCache.current.get(key));
            if (halladas.length > 0) break;
          }
        } catch (e) {
          setBuscandoFila((b) => ({ ...b, [a.id]: false }));
          return;
        }
        setBuscandoFila((b) => ({ ...b, [a.id]: false }));
        if (cancelado) return;
        setExtraPorFila((m) => ({ ...m, [a.id]: halladas }));
      }
    };
    Promise.all([trabajador(), trabajador(), trabajador()]).finally(() => { if (!cancelado) setVerificandoPromotive(false); });
    return () => { cancelado = true; };
  }, [articles, promotiveParts, activeTab, loadingExtra]); // eslint-disable-line react-hooks/exhaustive-deps

  const checkConnectionStatus = async () => {
    try {
      const response = await fetch('/api/promotive/status');
      const data = await response.json();
      setConnectionStatus(data);
      setIsConnected(data.connected && data.token_valid);
    } catch (error) {
      console.error('Error checking status:', error);
    }
    try {
      const r2 = await fetch('/api/boxer-demo/status');
      setBoxerStatus(await r2.json());
    } catch (e) { /* sin boxer */ }
  };

  const handleBoxerLogin = async () => {
    setBoxerConnecting(true);
    setBoxerLoginError('');
    try {
      const r = await fetch('/api/boxer-demo/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: boxerUrl, username: boxerUser, password: boxerPass }),
      });
      const data = await r.json();
      if (data.success) {
        setShowBoxerLogin(false);
        const r2 = await fetch('/api/boxer-demo/status');
        setBoxerStatus(await r2.json());
      } else {
        setBoxerLoginError(data.detail || 'Error al conectar');
      }
    } catch (e) {
      setBoxerLoginError('No se pudo conectar');
    } finally {
      setBoxerConnecting(false);
    }
  };

  const handleConnect = async () => {
    setAutoConnecting(true);
    try {
      const response = await fetch('/api/promotive/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: "",
          client_secret: "",
        }),
      });
      const data = await response.json();
      if (data.success) {
        setIsConnected(true);
        await checkConnectionStatus();
      } else {
        alert('Error al conectar: ' + data.message);
      }
    } catch (error) {
      console.error('Error connecting:', error);
      alert('Error al conectar con la API');
    } finally {
      setAutoConnecting(false);
    }
  };

  const handleSearchVehicle = async () => {
    if (!searchValue.trim()) {
      alert('Por favor ingresa una patente o VIN');
      return;
    }

    // Si no está conectado, conectar automáticamente
    if (!isConnected) {
      await handleConnect();
    }

    setLoadingVehicle(true);
    setVehicleData(null);

    try {
      const params = new URLSearchParams({
        [searchType]: searchValue.trim(),
        include_parts: includePartes,
      });

      const response = await fetch(`/api/promotive/vehicle/complete?${params}`);
      const data = await response.json();

      if (data.success) {
        setVehicleData(data.data);
      } else {
        alert('Vehículo no encontrado: ' + data.message);
      }
    } catch (error) {
      console.error('Error searching vehicle:', error);
      alert('Error en la búsqueda');
    } finally {
      setLoadingVehicle(false);
    }
  };

  const handleSelectAll = (e) => {
    setSelectAll(e.target.checked);
    setSelectedRows(e.target.checked ? displayedArticles.map(a => a.id) : []);
  };
  const handleSelectRow = (id) => {
    setSelectedRows(prev => prev.includes(id) ? prev.filter(r => r !== id) : [...prev, id]);
  };

  const btnGray = {
    fontSize: '0.73rem', color: '#444', border: '1px solid #ddd',
    bgcolor: '#fff', '&:hover': { bgcolor: '#f5f5f5' },
    textTransform: 'none', px: 1.5, py: 0.6, minWidth: 'auto',
  };
  const btnIcon = { fontSize: 14 };

  if (showNuevo) return <NuevoArticulo onBack={() => setShowNuevo(false)} />;
  if (articuloEnriquecer) return <EnriquecerArticulo onBack={() => setArticuloEnriquecer(null)} initialArticulo={articuloEnriquecer} />;
  if (enriquecerMasivoArts) return <EnriquecerMasivo articles={enriquecerMasivoArts} onClose={() => setEnriquecerMasivoArts(null)} />;

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#F5F5F5' }}>
      {/* Header */}
      <Box sx={{ bgcolor: '#fff', borderBottom: '1px solid #e0e0e0', px: 3, pt: 2, pb: 0 }}>
        <Typography variant="caption" sx={{ color: '#757575', textTransform: 'uppercase', letterSpacing: '0.08em', fontSize: '0.7rem' }}>
          CATÁLOGO
        </Typography>
        <Typography variant="h5" sx={{ fontWeight: 700, color: '#212121', mt: 0.5, mb: 1.5 }}>
          Artículos
        </Typography>
        {/* ── Tabs ── */}
        <Box sx={{ display: 'flex', gap: 0 }}>
          {['ARTÍCULOS', 'GESTIÓN ARTÍCULOS', 'ENRIQUECEDOR'].map((tab, i) => (
            <Box key={tab} onClick={() => setActiveTab(i)} sx={{
              px: 2.5, py: 1.2, cursor: 'pointer', userSelect: 'none',
              borderBottom: activeTab === i ? '2.5px solid #0066CC' : '2.5px solid transparent',
              color: activeTab === i ? '#0066CC' : '#757575',
              fontWeight: activeTab === i ? 700 : 400,
              fontSize: '0.78rem', letterSpacing: '0.06em',
              transition: 'color 0.15s',
              '&:hover': { color: '#0066CC' },
            }}>{tab}</Box>
          ))}
        </Box>
      </Box>

      <Box sx={{ px: 3, py: 2 }}>

      {/* ── Dialog Login Boxer ── */}
      <Dialog open={showBoxerLogin} onClose={() => setShowBoxerLogin(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ pb: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography variant="h6" sx={{ fontSize: '1rem', fontWeight: 700 }}>Conectar a Boxer</Typography>
            <IconButton size="small" onClick={() => setShowBoxerLogin(false)}><Close /></IconButton>
          </Box>
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ pt: 2 }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <TextField label="Subdominio de Boxer (ej. miempresa) - vacío = cuenta actual" size="small" value={boxerUrl} onChange={e => setBoxerUrl(e.target.value)}
              placeholder="https://tu-boxer.com" helperText="Dejar vacío para usar el demo" />
            <TextField label="Usuario" size="small" value={boxerUser} onChange={e => setBoxerUser(e.target.value)} />
            <TextField label="Contraseña" size="small" type="password" value={boxerPass} onChange={e => setBoxerPass(e.target.value)}
              onKeyPress={e => e.key === 'Enter' && handleBoxerLogin()} />
            {boxerLoginError && <Alert severity="error" sx={{ py: 0.5 }}>{boxerLoginError}</Alert>}
          </Box>
        </DialogContent>
        <Divider />
        <DialogActions sx={{ px: 2, py: 1.5 }}>
          <Button onClick={() => setShowBoxerLogin(false)} sx={{ textTransform: 'none', color: '#757575' }}>Cancelar</Button>
          <Button variant="contained" disabled={boxerConnecting || !boxerUser || !boxerPass} onClick={handleBoxerLogin}
            sx={{ textTransform: 'none', bgcolor: '#0066CC', '&:hover': { bgcolor: '#004C99' } }}>
            {boxerConnecting ? <CircularProgress size={16} sx={{ color: '#fff' }} /> : 'Ingresar'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Modal con detalles completos */}
      <Dialog 
        open={openModal} 
        onClose={() => setOpenModal(false)}
        maxWidth="lg"
        fullWidth
      >
        <DialogTitle>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <DirectionsCar color="primary" />
              <Typography variant="h6">Detalles Completos del Vehículo</Typography>
            </Box>
            <IconButton onClick={() => setOpenModal(false)} size="small">
              <Close />
            </IconButton>
          </Box>
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ pt: 3 }}>
          {/* Información General */}
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2, color: 'primary.main' }}>
            📋 Información General
          </Typography>
          <Grid container spacing={2} sx={{ mb: 3 }}>
            {vehicleData?.basic_info?.brand && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Marca</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.brand}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.model || vehicleData?.basic_info?.master_model) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Modelo</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.model || vehicleData.basic_info.master_model}</Typography>
              </Grid>
            )}
            {vehicleData?.basic_info?.version && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Versión</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.version}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.reference_year || vehicleData?.basic_info?.year) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Año</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.reference_year || vehicleData.basic_info.year}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.segment || vehicleData?.basic_info?.grouped_segment) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Segmento</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.segment || vehicleData.basic_info.grouped_segment}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.familia || vehicleData?.basic_info?.family) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Familia</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.familia || vehicleData.basic_info.family}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.sold_from_year || vehicleData?.basic_info?.sold_until_year) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Años de Venta</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>
                  {vehicleData.basic_info.sold_from_year || '?'} - {vehicleData.basic_info.sold_until_year || 'Presente'}
                </Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.code || vehicleData?.basic_info?.vehicle_code) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Código del Vehículo</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500, fontFamily: 'monospace' }}>{vehicleData.basic_info.code || vehicleData.basic_info.vehicle_code}</Typography>
              </Grid>
            )}
            {vehicleData?.basic_info?.market_name && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Nombre de Mercado</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.market_name}</Typography>
              </Grid>
            )}
          </Grid>

          <Divider sx={{ my: 3 }} />

          {/* Motor y Transmisión */}
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2, color: 'primary.main' }}>
            🔧 Motor y Transmisión
          </Typography>
          <Grid container spacing={2} sx={{ mb: 3 }}>
            {(vehicleData?.basic_info?.engine_displacement_liters || vehicleData?.basic_info?.engine || vehicleData?.basic_info?.motor) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Cilindrada</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>
                  {vehicleData.basic_info.engine_displacement_liters ? `${vehicleData.basic_info.engine_displacement_liters}L` : vehicleData.basic_info.engine || vehicleData.basic_info.motor}
                </Typography>
              </Grid>
            )}
            {vehicleData?.basic_info?.engine_code && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Código Motor</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.engine_code}</Typography>
              </Grid>
            )}
            {vehicleData?.basic_info?.engine_family && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Familia Motor</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.engine_family}</Typography>
              </Grid>
            )}
            {vehicleData?.basic_info?.fuel_type && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Combustible</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.fuel_type}</Typography>
              </Grid>
            )}
            {vehicleData?.basic_info?.turbo !== undefined && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Turbo</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.turbo ? 'Sí' : 'No'}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.distribucion || vehicleData?.basic_info?.distribution) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Distribución</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.distribucion || vehicleData.basic_info.distribution}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.transmision || vehicleData?.basic_info?.transmission) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Transmisión</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.transmision || vehicleData.basic_info.transmission}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.pasos_caja || vehicleData?.basic_info?.gears) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Marchas</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.pasos_caja || vehicleData.basic_info.gears}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.traccion || vehicleData?.basic_info?.drive) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Tracción</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.traccion || vehicleData.basic_info.drive}</Typography>
              </Grid>
            )}
          </Grid>

          <Divider sx={{ my: 3 }} />

          {/* Chasis y Suspensión */}
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2, color: 'primary.main' }}>
            🚗 Chasis y Suspensión
          </Typography>
          <Grid container spacing={2} sx={{ mb: 3 }}>
            {vehicleData?.basic_info?.vin && (
              <Grid item xs={12}>
                <Typography variant="caption" color="text.secondary" display="block">VIN/Chasis</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500, fontFamily: 'monospace', fontSize: '1.1rem' }}>{vehicleData.basic_info.vin}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.frenos_del || vehicleData?.basic_info?.front_brakes) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Frenos Delanteros</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.frenos_del || vehicleData.basic_info.front_brakes}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.frenos_tras || vehicleData?.basic_info?.rear_brakes) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Frenos Traseros</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.frenos_tras || vehicleData.basic_info.rear_brakes}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.direccion || vehicleData?.basic_info?.steering) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Dirección</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.direccion || vehicleData.basic_info.steering}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.suspension_del || vehicleData?.basic_info?.front_suspension) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Suspensión Delantera</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.suspension_del || vehicleData.basic_info.front_suspension}</Typography>
              </Grid>
            )}
            {(vehicleData?.basic_info?.suspension_tras || vehicleData?.basic_info?.rear_suspension) && (
              <Grid item xs={12} sm={6} md={4}>
                <Typography variant="caption" color="text.secondary" display="block">Suspensión Trasera</Typography>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>{vehicleData.basic_info.suspension_tras || vehicleData.basic_info.rear_suspension}</Typography>
              </Grid>
            )}
          </Grid>

          {/* Partes Compatibles */}
          {vehicleData?.compatible_parts && vehicleData.compatible_parts.length > 0 && (
            <>
              <Divider sx={{ my: 3 }} />
              <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2, color: 'primary.main' }}>
                🔩 Partes Compatibles ({vehicleData.compatible_parts.length})
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Se encontraron {vehicleData.compatible_parts.length} partes compatibles con este vehículo.
              </Typography>
            </>
          )}
        </DialogContent>
        <Divider />
        <DialogActions>
          <Button onClick={() => setOpenModal(false)} variant="contained">
            Cerrar
          </Button>
        </DialogActions>
      </Dialog>

      {/* Modal para guardar en cliente */}
      <Dialog 
        open={openClientModal} 
        onClose={() => setOpenClientModal(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography variant="h6">Guardar Vehículo en Cliente</Typography>
            <IconButton onClick={() => setOpenClientModal(false)} size="small">
              <Close />
            </IconButton>
          </Box>
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ pt: 3 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Selecciona el cliente al que deseas asociar este vehículo:
          </Typography>
          <Typography variant="subtitle2" sx={{ mb: 2, p: 1.5, backgroundColor: '#f5f5f5', borderRadius: 1 }}>
            <strong>Vehículo:</strong> {vehicleData?.basic_info?.brand} {vehicleData?.basic_info?.model} - {vehicleData?.basic_info?.year}
          </Typography>
          <FormControl fullWidth>
            <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5 }}>
              Cliente
            </Typography>
            <Select
              value={selectedClient}
              onChange={(e) => setSelectedClient(e.target.value)}
              displayEmpty
              size="small"
            >
              <MenuItem value="" disabled>
                Seleccionar cliente...
              </MenuItem>
              <MenuItem value="cliente1">Juan Pérez - DNI: 12345678</MenuItem>
              <MenuItem value="cliente2">María García - DNI: 87654321</MenuItem>
              <MenuItem value="cliente3">Carlos López - DNI: 11223344</MenuItem>
              <MenuItem value="cliente4">Ana Martínez - DNI: 55667788</MenuItem>
            </Select>
          </FormControl>
        </DialogContent>
        <Divider />
        <DialogActions>
          <Button onClick={() => setOpenClientModal(false)} color="inherit">
            Cancelar
          </Button>
          <Button 
            onClick={() => {
              if (!selectedClient) {
                alert('Por favor selecciona un cliente');
                return;
              }
              // Aquí iría la lógica para guardar
              alert('Vehículo guardado en cliente exitosamente');
              setOpenClientModal(false);
              setSelectedClient('');
            }} 
            variant="contained"
            disabled={!selectedClient}
            sx={{ backgroundColor: '#4caf50', '&:hover': { backgroundColor: '#45a049' } }}
          >
            Guardar
          </Button>
        </DialogActions>
      </Dialog>

        {/* ── Search & Filter Bar ── */}
        <Paper sx={{ p: 2, mb: 2, border: '1px solid #e4e4e7', boxShadow: 'none' }}>
          <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', flex: activeTab === 0 ? '0 1 300px' : '1 1 280px', minWidth: 200 }}>
              <Chip label="V4" size="small" sx={{ bgcolor: '#0066CC', color: '#fff', borderRadius: 1, mr: 1, fontWeight: 700, fontSize: '0.7rem', height: 28 }} />
              <TextField
                fullWidth size="small"
                placeholder="Buscar por código o descripción"
                value={searchTerm}
                onChange={(e) => { setBusquedaAnterior(null); setPanelAbierto(true); setSearchTerm(e.target.value); }}
                InputProps={{
                  endAdornment: searchTerm ? (
                    <InputAdornment position="end">
                      <IconButton size="small" onClick={() => { setBusquedaAnterior(null); setPanelAbierto(true); setSearchTerm(''); }}><Clear fontSize="small" /></IconButton>
                    </InputAdornment>
                  ) : null,
                  sx: { fontSize: '0.875rem' },
                }}
              />
            </Box>
            {activeTab === 0 && (
              <>
            <TextField
              size="small"
              placeholder="Patente / chasis"
              value={patenteChasis}
              onChange={(e) => setPatenteChasis(e.target.value.toUpperCase())}
              sx={{ width: 170 }}
              InputProps={{
                sx: { fontSize: '0.875rem' },
                endAdornment: vehiculoPatente.cargando ? <InputAdornment position="end"><CircularProgress size={16} /></InputAdornment> : null,
              }}
            />
            <Tooltip arrow title={enriquecer
              ? (vehModo ? 'Busca por vehículo: ficha de Promotive del auto y equivalentes en Boxer' : 'Cruza los artículos con Promotive. Con patente o chasis busca por vehículo')
              : (vehModo ? 'Apagado: busca en Boxer solo para el vehículo, sin consultar Promotive' : 'Apagado: busca solo en Boxer')}>
              <FormControlLabel
                sx={{ m: 0, whiteSpace: 'nowrap', '& .MuiFormControlLabel-label': { fontSize: '0.75rem', color: enriquecer ? '#2E7D32' : '#616161', fontWeight: enriquecer ? 700 : 400 } }}
                control={<Switch size="small" color="success" checked={enriquecer} onChange={(e) => setEnriquecer(e.target.checked)} />}
                label={<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}><AutoAwesome sx={{ fontSize: 14 }} />Enriquecer artículo</Box>}
              />
            </Tooltip>
              </>
            )}
            <FormControl size="small" sx={{ minWidth: 130 }}>
              <InputLabel sx={{ fontSize: '0.75rem' }}>Ordenar por</InputLabel>
              <Select value={ordenar} label="Ordenar por" onChange={e => setOrdenar(e.target.value)} sx={{ fontSize: '0.875rem' }}>
                <MenuItem value="auto">Auto</MenuItem>
                <MenuItem value="nombre">Nombre</MenuItem>
                <MenuItem value="codigo">Código</MenuItem>
                <MenuItem value="stock">Stock</MenuItem>
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ minWidth: 110 }}>
              <InputLabel sx={{ fontSize: '0.75rem' }}>Mostrar</InputLabel>
              <Select value={mostrar} label="Mostrar" onChange={e => setMostrar(e.target.value)} sx={{ fontSize: '0.875rem' }}>
                <MenuItem value="todos">Todos</MenuItem>
                <MenuItem value="activos">Activos</MenuItem>
                <MenuItem value="inactivos">Inactivos</MenuItem>
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ minWidth: 155 }}>
              <InputLabel sx={{ fontSize: '0.75rem' }}>Orden secundario</InputLabel>
              <Select value={ordenSecundario} label="Orden secundario" onChange={e => setOrdenSecundario(e.target.value)} sx={{ fontSize: '0.875rem' }}>
                <MenuItem value=""><em>Ninguno</em></MenuItem>
                <MenuItem value="proveedor">Proveedor</MenuItem>
                <MenuItem value="rubro">Rubro</MenuItem>
              </Select>
            </FormControl>
            <Button size="small" startIcon={<FilterList sx={{ fontSize: 14 }} />}
              sx={{ color: '#0066CC', textTransform: 'none', fontWeight: 500, fontSize: '0.8rem', ml: 'auto', whiteSpace: 'nowrap' }}>
              FILTROS AVANZADOS
            </Button>
          </Box>
        </Paper>

        {activeTab === 0 && <VehiculoPatente valor={patenteChasis} estado={vehiculoPatente} />}

        {/* ── Table ── */}
        {articlesError && (
          <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setArticlesError(null)}>
            {articlesError}
          </Alert>
        )}
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            {busquedaAnterior && (
              <Button size="small" variant="outlined" startIcon={<ArrowBack />} onClick={volverBusqueda} sx={{ textTransform: 'none', py: 0.2 }}>
                Volver a «{busquedaAnterior}»
              </Button>
            )}
            <Typography variant="caption" sx={{ color: '#757575' }}>
              {loadingArticles ? 'Cargando...' : vehModo
                ? `${displayedArticles.length} artículos`
                : esEnriq
                ? (() => { const cnt = displayedArticles.filter(a => a.fuente === 'Boxer').length; return `${cnt}${boxerHayMas ? '+' : ''} artículo${cnt !== 1 ? 's' : ''} Boxer`; })()
                : `${displayedArticles.length}${boxerHayMas ? '+' : ''} de ${totalArticles}${boxerHayMas ? '+' : ''} artículo${totalArticles !== 1 ? 's' : ''}`}
            </Typography>
          </Box>
          {(loadingArticles || loadingExtra || (esEnriq && verificandoPromotive)) && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {!loadingArticles && loadingExtra && <Typography variant="caption" sx={{ color: '#9e9e9e' }}>Consultando otras fuentes...</Typography>}
              {!loadingArticles && !loadingExtra && verificandoPromotive && <Typography variant="caption" sx={{ color: '#9e9e9e' }}>Buscando fichas en Promotive… los que tengan ficha subirán al principio</Typography>}
              <CircularProgress size={16} sx={{ color: '#0066CC' }} />
            </Box>
          )}
        </Box>

        {/* ── Tabla de artículos (solo Boxer). En el Enriquecedor se completa con la ficha de Promotive ── */}
        {(() => {
          const enriq = esEnriq;
          // Boxer ya filtra por el texto buscado: no se vuelve a filtrar acá.
          const filasBase = displayedArticles.map(a => {
            if (!enriq) return { ...a, _partes: [], _directas: 0 };
            const directas = coincidencias(a, promotiveParts);
            const partes = [...directas, ...(extraPorFila[a.id] || [])]
              .filter((p, i, arr) => arr.findIndex(q => q.id === p.id) === i);
            return { ...a, _partes: partes, _directas: directas.length };
          });
          // Los artículos con ficha en Promotive van primero. Mientras se verifican las fichas solo cuentan las halladas
          // por la búsqueda directa, así las filas no saltan una a una: el orden final se aplica al terminar.
          const tieneFicha = (a) => (verificandoPromotive ? a._directas : a._partes.length) > 0;
          const filasOrden = (!enriq || vehModo) ? filasBase : filasBase
            .map((a, i) => ({ a, i }))
            .sort((x, y) => Number(tieneFicha(y.a)) - Number(tieneFicha(x.a)) || x.i - y.i)
            .map((x) => x.a);
          // En Artículos, lo que hay en stock va primero (se mantiene el orden anterior dentro de cada grupo)
          const filas = activeTab !== 0 ? filasOrden : filasOrden
            .map((a, i) => ({ a, i }))
            .sort((x, y) => Number(Number(y.a.stock) > 0) - Number(Number(x.a.stock) > 0) || x.i - y.i)
            .map((x) => x.a);
          const conFicha = filasBase.filter((a) => a._partes.length > 0).length;
          // Si lo buscado es un código de Promotive (propio, OEM o equivalente), se muestra para qué autos sirve y sus equivalencias
          const normQ = normCod(searchTerm);
          const propias = promotiveParts.filter(p => normCod(p.code) === normQ);
          const fichasBuscadas = !enriq || normQ.length < 4 ? [] : (propias.length ? propias : promotiveParts.filter(p => codigosParte(p).includes(normQ)));
          const cruceBuscado = propias.length > 0 ? null : fichasBuscadas.flatMap(p => p.cross || []).find(x => normCod(x.code) === normQ);
          const COLUMNAS = [
            ['Repuesto\nAgrupado', 6.5], ['Artículo', 6.5], ['Original', 5], ['Auxiliar', 4.5], ['Descripción', 9],
            ['P. Costo', 6], ['P. Lista', 6], ['P. Venta', 6], ['Stock', 4], ['Proveedor', 6.5],
            ['Fecha última\nactualización', 7.5], ['Fecha última\nactualización $', 7.5],
            ['Última\nactualización\nde lista', 7.5], ['Última\naparición\nen lista', 7.5], ['Opciones', 6],
          ];
          const COL_SPAN = COLUMNAS.length + 1;
          const th = {
            bgcolor: HEADER_AZUL, color: '#fff', fontFamily: 'Roboto, sans-serif', fontWeight: 700, fontSize: '0.6rem',
            lineHeight: 1.25, borderBottom: 'none', whiteSpace: 'pre-line', textAlign: 'center', py: 1.5, px: 0.5,
            textTransform: 'none', overflowWrap: 'break-word',
          };
          const sep = { borderRight: '1px solid #f0f0f0' };
          const dato = { fontSize: '0.72rem', color: '#757575', overflowWrap: 'anywhere' };
          const celdaPrecio = (principal, conIva) => (
            <>
              <Typography sx={{ fontSize: '0.74rem', fontWeight: 600, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{principal}</Typography>
              <Typography variant="caption" display="block" sx={{ color: '#9e9e9e', fontSize: '0.6rem', lineHeight: 1.2, overflowWrap: 'anywhere' }}>Con IVA: {conIva}</Typography>
            </>
          );
          const cargando = (loadingArticles || vehPendiente) && filas.length === 0;
          // En Artículos, mientras se busca, la tabla queda apagada con un indicador de carga al centro
          const apagado = activeTab === 0 && (loadingArticles || vehPendiente) && filas.length > 0;
          return (
          <>
          {fichasBuscadas.length > 0 && (
            <Paper sx={{ mb: 2, border: '1px solid #c8e6c9', boxShadow: 'none', overflow: 'hidden' }}>
              <Box onClick={() => setPanelAbierto((v) => !v)}
                sx={{ px: 1.5, py: 0.8, bgcolor: '#2E7D32', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography sx={{ fontSize: '0.78rem', fontWeight: 700, flex: 1 }}>
                  {propias.length > 0
                    ? 'Encontrado en Promotive · ficha del código buscado: '
                    : `Encontrado en Promotive · ${cruceBuscado ? `${cruceBuscado.brand} ${cruceBuscado.code}` : `«${searchTerm.trim()}»`} es una referencia equivalente de: `}
                  {fichasBuscadas.map((p) => `${p.brand} ${p.code}`).join(', ')}
                </Typography>
                {promotiveCache?.fetched_at && (
                  <Tooltip title={promotiveCache.stale
                    ? 'Promotive no respondió: se muestran datos guardados que ya vencieron'
                    : promotiveCache.hit ? 'Datos guardados. Se vuelven a consultar a Promotive cuando pasan 60 días' : 'Consultado en Promotive recién'}>
                    <Typography sx={{ fontSize: '0.68rem', opacity: 0.9 }}>
                      {promotiveCache.stale ? 'Desactualizado · ' : ''}
                      {promotiveCache.hit ? `Guardado el ${new Date(promotiveCache.fetched_at * 1000).toLocaleDateString('es-AR')}` : 'Consultado ahora'}
                    </Typography>
                  </Tooltip>
                )}
                <Button size="small" disabled={loadingExtra}
                  onClick={(ev) => { ev.stopPropagation(); fetchArticles(searchTerm, 1, true); }}
                  sx={{ color: '#fff', border: '1px solid rgba(255,255,255,.6)', py: 0, px: 1, minWidth: 0, fontSize: '0.68rem', textTransform: 'none', '&:hover': { bgcolor: 'rgba(255,255,255,.15)' } }}>
                  {loadingExtra ? 'Actualizando…' : 'Actualizar'}
                </Button>
                <Typography sx={{ fontSize: '0.7rem' }}>{panelAbierto ? 'Ocultar' : 'Ver autos y equivalencias'}</Typography>
                {panelAbierto ? <KeyboardArrowUp fontSize="small" /> : <KeyboardArrowDown fontSize="small" />}
              </Box>
              <Collapse in={panelAbierto} unmountOnExit>
                <DetalleEnriquecido partes={fichasBuscadas} onBuscar={buscarReferencia} onFoto={abrirFoto} buscado={normQ} />
              </Collapse>
            </Paper>
          )}
          {activeTab !== 0 && enriq && filas.length > 0 && !verificandoPromotive && (
            <Typography variant="caption" sx={{ display: 'block', mb: 0.5, color: '#2E7D32', fontWeight: 600 }}>
              {conFicha} de {filasBase.length} artículos tienen ficha en Promotive{conFicha > 0 ? ' · van primero' : ''}
            </Typography>
          )}
          <Box sx={{ position: 'relative' }}>
          {apagado && (
            <Box sx={{ position: 'absolute', inset: 0, zIndex: 3, pointerEvents: 'none', display: 'flex', justifyContent: 'center', alignItems: 'flex-start' }}>
              <Box sx={{ position: 'sticky', top: '40vh', mt: '8vh' }}><CircularProgress size={44} sx={{ color: HEADER_AZUL }} /></Box>
            </Box>
          )}
          <TableContainer ref={tablaRef} component={Paper} sx={{ border: '1px solid #e4e4e7', boxShadow: 'none', borderRadius: 1, scrollMarginTop: 8, opacity: apagado ? 0.4 : 1, pointerEvents: apagado ? 'none' : 'auto', transition: 'opacity 0.15s' }}>
            <Table size="small" sx={{ tableLayout: 'fixed', width: '100%', '& .MuiTableCell-root': { px: 0.5 } }}>
              <colgroup>
                <col style={{ width: '3%' }} />
                {COLUMNAS.map(([label, w]) => <col key={label} style={{ width: `${w}%` }} />)}
              </colgroup>
              <TableHead>
                <TableRow>
                  <TableCell padding="checkbox" sx={th}>
                    <Checkbox size="small" checked={selectAll} onChange={handleSelectAll}
                      sx={{ color: '#fff', p: 0.25, '&.Mui-checked': { color: '#fff' } }} />
                  </TableCell>
                  {COLUMNAS.map(([label]) => <TableCell key={label} sx={th}>{label}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {cargando ? (
                  <TableRow><TableCell colSpan={COL_SPAN} align="center" sx={{ py: 6 }}>
                    <CircularProgress size={32} sx={{ color: HEADER_AZUL }} />
                    <Typography variant="body2" sx={{ mt: 1, color: '#757575' }}>Buscando artículos...</Typography>
                  </TableCell></TableRow>
                ) : filas.length === 0 ? (
                  <TableRow><TableCell colSpan={COL_SPAN} align="center" sx={{ py: 6 }}>
                    {searchTerm.length < 2 ? (
                      <>
                        <Typography variant="body2" sx={{ color: '#757575', fontWeight: 600 }}>
                          {enriq ? 'Buscá un artículo para enriquecer' : 'Buscá un artículo'}
                        </Typography>
                        <Typography variant="caption" sx={{ color: '#aaa' }}>
                          {enriq ? 'Escribí al menos 2 caracteres para buscar en Boxer y Promotive' : 'Escribí al menos 2 caracteres en el buscador para ver artículos'}
                        </Typography>
                      </>
                    ) : (
                      <Typography variant="body2" sx={{ color: '#757575' }}>No se encontraron artículos para "{searchTerm}"</Typography>
                    )}
                  </TableCell></TableRow>
                ) : filas.map((art, idx) => {
                  const abierto = enriq && expandido === `b-${art.id}`;
                  return (
                    <React.Fragment key={art.id}>
                      <TableRow
                        onClick={enriq ? () => setExpandido(abierto ? null : `b-${art.id}`) : undefined}
                        sx={{ cursor: enriq ? 'pointer' : 'default', bgcolor: idx % 2 === 0 ? '#fff' : '#fafafa', '&:hover': { bgcolor: '#F0F7FF' } }}>
                        <TableCell padding="checkbox" onClick={e => e.stopPropagation()}>
                          <Checkbox size="small" sx={{ p: 0.25 }} checked={selectedRows.includes(art.id)} onChange={() => handleSelectRow(art.id)} />
                        </TableCell>
                        <TableCell align="center" sx={{ ...sep, ...dato, color: '#9e9e9e' }}>{art.repuestoAgrupado}</TableCell>
                        <TableCell align="center" sx={{ ...sep, fontSize: '0.74rem', fontWeight: 600, color: '#212121', overflowWrap: 'anywhere' }}>{art.articulo}</TableCell>
                        <TableCell align="center" sx={{ ...sep, ...dato }}>{art.original}</TableCell>
                        <TableCell align="center" sx={{ ...sep, ...dato }}>{art.auxiliar}</TableCell>
                        <TableCell sx={sep}>
                          <Typography variant="body2" sx={{ fontSize: '0.74rem', color: '#0066CC', lineHeight: 1.35, overflowWrap: 'anywhere' }}>{art.descripcion}</Typography>
                          {confirmadoVeh(art) && (
                            <Tooltip arrow title={art.origen === 'Promotive' ? (art.motivos || []).join(' · ') : 'La ficha de Promotive de este código incluye el vehículo'}>
                              <Chip label="Confirmado Promotive" size="small"
                                sx={{ mt: 0.3, fontSize: '0.6rem', height: 16, fontWeight: 700, bgcolor: '#E8F5E9', color: '#2E7D32', '& .MuiChip-label': { px: 0.7 } }} />
                            </Tooltip>
                          )}
                        </TableCell>
                        <TableCell align="center" sx={{ ...sep, py: 1 }}>{celdaPrecio(art.costoSinIva, art.costoConIva)}</TableCell>
                        <TableCell align="center" sx={{ ...sep, py: 1 }}>{celdaPrecio(art.listaSinIva, art.listaConIva)}</TableCell>
                        <TableCell align="center" sx={{ ...sep, py: 1 }}>{celdaPrecio(art.ventaSinIva, art.ventaConIva)}</TableCell>
                        <TableCell align="center" sx={{ ...sep, fontSize: '0.74rem', fontWeight: 600, color: art.stock < 0 ? '#F44336' : art.stock < 10 ? '#FF9800' : '#212121' }}>{art.stock}</TableCell>
                        <TableCell align="center" sx={{ ...sep, fontSize: '0.72rem', overflowWrap: 'anywhere' }}>{art.proveedor}</TableCell>
                        <TableCell align="center" sx={{ ...sep, ...dato }}>{art.fechaModificacion}</TableCell>
                        <TableCell align="center" sx={{ ...sep, ...dato }}>{art.fechaPrecio}</TableCell>
                        <TableCell align="center" sx={{ ...sep, ...dato }}>{art.fechaLista}</TableCell>
                        <TableCell align="center" sx={{ ...sep, ...dato }}>{art.fechaAparicion}</TableCell>
                        <TableCell align="center">
                          {enriq ? (
                            <Box sx={{ display: 'flex', flexWrap: activeTab === 0 ? 'wrap' : 'nowrap', alignItems: 'center', justifyContent: 'center', gap: 0.4 }}>
                              {buscandoFila[art.id]
                                ? <Tooltip title="Buscando en Promotive" arrow><CircularProgress size={14} sx={{ color: '#2E7D32' }} /></Tooltip>
                                : art._partes.length > 0
                                  ? <Tooltip title={`${art._partes.length} ficha(s) en Promotive`} arrow>
                                      <Chip label={art._partes.length} size="small"
                                        sx={{ fontSize: '0.64rem', height: 18, fontWeight: 700, bgcolor: '#E8F5E9', color: '#2E7D32', '& .MuiChip-label': { px: 0.8 } }} />
                                    </Tooltip>
                                  : null}
                              <Tooltip title={abierto ? 'Ocultar detalle' : 'Ver detalle'} arrow>
                                <IconButton size="small" sx={{ color: '#757575', border: '1px solid #e0e0e0', borderRadius: 1, p: 0.2 }}>
                                  {abierto ? <KeyboardArrowUp sx={{ fontSize: 16 }} /> : <KeyboardArrowDown sx={{ fontSize: 16 }} />}
                                </IconButton>
                              </Tooltip>
                              {activeTab === 0 && (
                                <>
                                  <IconButton size="small" onClick={(e) => e.stopPropagation()} sx={{ color: '#757575', border: '1px solid #e0e0e0', borderRadius: 1, p: 0.4 }}><ViewList sx={{ fontSize: 13 }} /></IconButton>
                                  <IconButton size="small" onClick={(e) => e.stopPropagation()} sx={{ color: '#757575', border: '1px solid #e0e0e0', borderRadius: 1, p: 0.4 }}><AddShoppingCart sx={{ fontSize: 13 }} /></IconButton>
                                  <IconButton size="small" onClick={(e) => e.stopPropagation()} sx={{ color: '#757575', border: '1px solid #e0e0e0', borderRadius: 1, p: 0.4 }}><MoreVert sx={{ fontSize: 13 }} /></IconButton>
                                </>
                              )}
                            </Box>
                          ) : (
                            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.4, justifyContent: 'center' }}>
                              {activeTab !== 0 && (
                              <Tooltip title="Enriquecer" arrow>
                                <IconButton size="small" onClick={() => setArticuloEnriquecer(art)}
                                  sx={{ color: '#2E7D32', border: '1px solid #2E7D32', borderRadius: 1, p: 0.4, '&:hover': { bgcolor: '#E8F5E9' } }}>
                                  <AutoAwesome sx={{ fontSize: 13 }} />
                                </IconButton>
                              </Tooltip>
                              )}
                              <IconButton size="small" sx={{ color: '#757575', border: '1px solid #e0e0e0', borderRadius: 1, p: 0.4 }}><ViewList sx={{ fontSize: 13 }} /></IconButton>
                              <IconButton size="small" sx={{ color: '#757575', border: '1px solid #e0e0e0', borderRadius: 1, p: 0.4 }}><AddShoppingCart sx={{ fontSize: 13 }} /></IconButton>
                              <IconButton size="small" sx={{ color: '#757575', border: '1px solid #e0e0e0', borderRadius: 1, p: 0.4 }}><MoreVert sx={{ fontSize: 13 }} /></IconButton>
                            </Box>
                          )}
                        </TableCell>
                      </TableRow>
                      {abierto && (
                        <TableRow>
                          <TableCell colSpan={COL_SPAN} sx={{ p: 0 }}>
                            <DetalleEnriquecido partes={art._partes} onBuscar={buscarReferencia} onFoto={abrirFoto} />
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
          </Box>

          </>
          );
        })()}

        {/* ── Paginación ── */}
        {numPages > 1 && (
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2, mt: 2 }}>
            <Button size="small" variant="outlined" disabled={currentPage <= 1 || loadingArticles}
              onClick={() => setCurrentPage(p => p - 1)}
              sx={{ textTransform: 'none', borderColor: '#0066CC', color: '#0066CC' }}>
              ← Anterior
            </Button>
            <Typography variant="body2" sx={{ color: '#555' }}>
              Página {currentPage} de {numPages}
            </Typography>
            <Button size="small" variant="outlined" disabled={currentPage >= numPages || loadingArticles}
              onClick={() => setCurrentPage(p => p + 1)}
              sx={{ textTransform: 'none', borderColor: '#0066CC', color: '#0066CC' }}>
              Siguiente →
            </Button>
          </Box>
        )}

      </Box>

      {/* Foto ampliada */}
      <Dialog open={!!foto} onClose={() => setFoto(null)} maxWidth="md" fullWidth>
        {foto && (
          <>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Box sx={{ flex: 1 }}>
                {foto.titulo}{' '}
                <Typography component="span" variant="caption" color="text.secondary">({foto.i + 1}/{foto.imgs.length})</Typography>
              </Box>
              <IconButton onClick={() => setFoto(null)}><Close /></IconButton>
            </DialogTitle>
            <DialogContent dividers sx={{ textAlign: 'center' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
                <IconButton disabled={foto.imgs.length < 2} onClick={() => setFoto((f) => ({ ...f, i: (f.i - 1 + f.imgs.length) % f.imgs.length }))}>
                  <ArrowBackIos />
                </IconButton>
                <img src={foto.imgs[foto.i]} alt={foto.titulo} style={{ maxWidth: '100%', maxHeight: '65vh', objectFit: 'contain' }} />
                <IconButton disabled={foto.imgs.length < 2} onClick={() => setFoto((f) => ({ ...f, i: (f.i + 1) % f.imgs.length }))}>
                  <ArrowForwardIos />
                </IconButton>
              </Box>
              <Box sx={{ display: 'flex', gap: 1, justifyContent: 'center', flexWrap: 'wrap', mt: 2 }}>
                {foto.imgs.map((u, i) => (
                  <img key={u} src={u} alt="" onClick={() => setFoto((f) => ({ ...f, i }))}
                    style={{ width: 56, height: 56, objectFit: 'contain', cursor: 'pointer', border: i === foto.i ? '2px solid #1976d2' : '1px solid #ddd', borderRadius: 4 }} />
                ))}
              </Box>
            </DialogContent>
          </>
        )}
      </Dialog>
    </Box>
  );
};

export default PromotiveArticulos;
