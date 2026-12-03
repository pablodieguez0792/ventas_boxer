import React, { useCallback, useEffect, useState } from 'react';
import { Box, Typography, Collapse, IconButton, Tooltip } from '@mui/material';
import { ExpandMore, Refresh } from '@mui/icons-material';
import apiService from '../utils/api';

const Dato = ({ label, valor }) => (
  <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.5 }}>
    <Typography sx={{ fontWeight: 700, fontSize: '0.85rem' }}>{valor}</Typography>
    <Typography sx={{ fontSize: '0.7rem', color: '#757575' }}>{label}</Typography>
  </Box>
);

const MetricasPromotive = () => {
  const [m, setM] = useState(null);
  const [error, setError] = useState('');
  const [abierto, setAbierto] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const data = await apiService.getPromotiveMetrics();
      if (data.error) throw new Error(data.error);
      setM(data);
      setError('');
    } catch (e) {
      setError(e.message || 'No se pudieron cargar las métricas');
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  return (
    <Box sx={{ bgcolor: '#fff', border: '1px solid #e0e0e0', borderRadius: 1, px: 1.5, py: 0.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', minHeight: 32 }}>
        <Typography sx={{ fontSize: '0.7rem', color: '#757575', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          API Promotive
        </Typography>
        {error && <Typography sx={{ fontSize: '0.75rem', color: 'error.main' }}>{error}</Typography>}
        {m && (
          <>
            <Dato label="hoy" valor={m.llamadas_hoy} />
            <Dato label="mes" valor={m.llamadas_mes} />
            <Dato label="total" valor={m.llamadas_api} />
            <Dato label="por búsqueda" valor={m.promedio_llamadas_por_busqueda} />
            <Tooltip title={`${m.busquedas_con_api} búsquedas usaron la API; ${m.errores} llamadas con error.${m.registrando_desde ? ` Registrando desde ${new Date(m.registrando_desde * 1000).toLocaleString()}.` : ''}`}>
              <span><Dato label="desde caché" valor={m.busquedas_desde_cache} /></span>
            </Tooltip>
          </>
        )}
        <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center' }}>
          <Box onClick={() => setAbierto(!abierto)} sx={{ display: 'flex', alignItems: 'center', cursor: 'pointer', color: '#0066CC', fontSize: '0.72rem', userSelect: 'none' }}>
            Endpoints
            <ExpandMore fontSize="small" sx={{ transform: abierto ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }} />
          </Box>
          <IconButton size="small" onClick={cargar}><Refresh fontSize="small" /></IconButton>
        </Box>
      </Box>
      <Collapse in={abierto}>
        <Box sx={{ pb: 0.5, display: 'flex', flexWrap: 'wrap', columnGap: 3 }}>
          {m && m.por_endpoint.map((e) => (
            <Box key={e.endpoint} sx={{ display: 'flex', gap: 1, fontSize: '0.75rem' }}>
              <span style={{ color: '#616161' }}>{e.endpoint}</span><b>{e.llamadas}</b>
            </Box>
          ))}
        </Box>
      </Collapse>
    </Box>
  );
};

export default MetricasPromotive;
