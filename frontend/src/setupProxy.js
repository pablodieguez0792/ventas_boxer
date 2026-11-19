// Solo se usa en desarrollo (npm start).
//
// Problema: el dominio publico pasa por Cloudflare, que cacheaba /static/js/bundle.js.
// Con un bundle viejo, el hot-reload pide un hot-update.json que ya no existe (404)
// y la pantalla se recarga en bucle.
//
// 1) Todas las respuestas salen con Cache-Control: no-store.
// 2) Al HTML se le agrega ?v=<timestamp> a los scripts de /static/js/, asi la URL
//    nunca coincide con una copia vieja guardada en Cloudflare o en el navegador.
module.exports = function (app) {
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      Pragma: 'no-cache',
      Expires: '0',
    });

    const quiereHtml = req.method === 'GET' && (req.headers.accept || '').includes('text/html');
    if (!quiereHtml) return next();

    req.headers['accept-encoding'] = 'identity';
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];

    // El largo cambia al reescribir el HTML: se omite Content-Length (respuesta en chunks).
    const setHeader = res.setHeader.bind(res);
    res.setHeader = (name, value) =>
      String(name).toLowerCase() === 'content-length' ? res : setHeader(name, value);

    const write = res.write.bind(res);
    const end = res.end.bind(res);
    const chunks = [];
    const toBuf = (c, enc) => Buffer.from(c, typeof enc === 'string' ? enc : undefined);

    res.write = (c, enc, cb) => {
      if (c) chunks.push(toBuf(c, enc));
      const fn = typeof enc === 'function' ? enc : cb;
      if (typeof fn === 'function') fn();
      return true;
    };
    res.end = (c, enc, cb) => {
      if (c && typeof c !== 'function') chunks.push(toBuf(c, enc));
      res.write = write;
      res.end = end;
      res.setHeader = setHeader;
      let body = Buffer.concat(chunks);
      try {
        if (String(res.getHeader('Content-Type') || '').includes('text/html')) {
          const v = Date.now();
          body = Buffer.from(body.toString('utf8').replace(/(\/static\/js\/[^"'?\s]+\.js)/g, `$1?v=${v}`));
        }
      } catch (e) {
        // si algo falla se entrega el HTML sin modificar
      }
      return end(body, typeof enc === 'function' ? enc : cb);
    };
    next();
  });
};
