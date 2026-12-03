import React, { useEffect, useRef, useState } from 'react';
import { Box, Paper, Typography, Chip, CircularProgress, Alert } from '@mui/material';
import { DirectionsCar } from '@mui/icons-material';

export const normalizarPatente = (v) => (v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Patente argentina de 6 o 7 caracteres, o chasis (VIN) de 17
export const esPatenteOChasis = (v) => [6, 7, 17].includes(v.length);

const cache = new Map();

export const useVehiculo = (valor) => {
  const [estado, setEstado] = useState({ cargando: false, data: null, error: null });
  const seq = useRef(0);
  const q = normalizarPatente(valor);

  useEffect(() => {
    if (!esPatenteOChasis(q)) { setEstado({ cargando: false, data: null, error: null }); return undefined; }
    if (cache.has(q)) { setEstado({ cargando: false, data: cache.get(q), error: null }); return undefined; }
    const mi = ++seq.current;
    setEstado({ cargando: true, data: null, error: null });
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ [q.length === 17 ? 'vin' : 'plate']: q });
        const r = await fetch(`/api/promotive/vehicle/complete?${params}`, { headers: { Accept: 'application/json' } });
        const j = await r.json();
        if (mi !== seq.current) return;
        if (!r.ok) throw new Error(j.detail || 'Error en la consulta');
        if (!j.success) throw new Error(j.message || 'Vehículo no encontrado');
        cache.set(q, j.data);
        setEstado({ cargando: false, data: j.data, error: null });
      } catch (e) {
        if (mi === seq.current) setEstado({ cargando: false, data: null, error: e.message || 'Error en la búsqueda' });
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [q]);

  return estado;
};

const VehiculoPatente = ({ valor, estado }) => {
  const { cargando, data, error } = estado;
  const q = normalizarPatente(valor);
  if (!esPatenteOChasis(q)) return null;

  if (cargando) {
    return (
      <Paper sx={{ p: 1.5, mb: 2, border: '1px solid #e4e4e7', boxShadow: 'none', display: 'flex', alignItems: 'center', gap: 1.5 }}>
        <CircularProgress size={18} />
        <Typography variant="body2" color="text.secondary">Buscando {q.length === 17 ? 'chasis' : 'patente'} {q} en Promotive…</Typography>
      </Paper>
    );
  }
  if (error) return <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>;
  if (!data) return null;

  const basico = data.basic_info || {};
  const d = { ...(data.technical_details || {}), ...basico };
  const filas = [
    ['Marca', d.brand],
    ['Modelo', d.master_model || d.model],
    ['Versión', d.version],
    ['Año', d.reference_year],
    ['Cilindrada', d.engine_displacement_liters != null && d.engine_displacement_liters !== '' ? `${d.engine_displacement_liters} L` : null],
    ['Código de motor', d.engine_code],
    ['Años de fabricación', d.sold_from_year || d.sold_until_year ? `${d.sold_from_year ?? '?'} - ${d.sold_until_year ?? new Date().getFullYear()}` : null],
    ['Combustible', d.fuel_type],
  ].filter(([, v]) => v != null && v !== '');
  const titulo = [basico.brand, basico.master_model || basico.model, basico.version].filter(Boolean).join(' ');

  return (
    <Paper sx={{ p: 1.5, mb: 2, border: '1px solid #c8e6c9', boxShadow: 'none' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <DirectionsCar sx={{ color: '#2E7D32' }} />
        <Typography sx={{ fontWeight: 700 }}>{titulo || 'Vehículo identificado'}</Typography>
        <Chip size="small" label={q} sx={{ fontFamily: 'monospace', fontWeight: 700, bgcolor: '#E8F5E9', color: '#2E7D32' }} />
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 3, rowGap: 0.5 }}>
        {filas.map(([k, v]) => (
          <Box key={k} sx={{ display: 'flex', gap: 0.5, fontSize: '0.75rem' }}>
            <span style={{ color: '#757575' }}>{k}:</span>
            <b>{String(v)}</b>
          </Box>
        ))}
      </Box>
    </Paper>
  );
};

export default VehiculoPatente;
