// Etapa 6 · Extras: precios, lista de precios, cotizaciones, cobros, qué pedir, cerrar mes y copia de seguridad
import { pesos, sumarDias, diasEntre, fechaCorta, fechaLarga, normalizarModelo, nombreCompleto, nombreCorto, esc } from './util.js?v=7';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const SECC = { nuevo: 'Nuevos', usado: 'Usados', accesorio: 'Accesorios' };
const llave = (s, m, c) => `${s}|${m}|${c || ''}`;

export function precioDe(S, seccion, modelo, capacidad, tipo = 'detal') {
  const p = (S.precios || []).find((x) => x.seccion === seccion && x.modelo === modelo && (x.capacidad || '') === (capacidad || ''));
  if (!p) return null;
  const v = tipo === 'mayor' ? p.precio_mayor : p.precio_detal;
  return v == null ? null : Number(v);
}
const nombreCliente = (seccion, modelo, capacidad) => seccion === 'accesorio' ? modelo : nombreCompleto(modelo, capacidad);
function telWa(t) { let n = String(t || '').replace(/\D/g, ''); if (n.length === 10) n = '57' + n; return n; }
function abrirWa(tel, texto) { window.open(`https://wa.me/${telWa(tel)}?text=${encodeURIComponent(texto)}`, '_blank'); }

export function instalarExtras(C) {
  const S = () => C.S();
  const botonesTexto = (r, getTexto, tel = '') => {
    $('[data-copiar]', r).onclick = () => C.copiar(getTexto());
    $('[data-wa]', r).onclick = () => abrirWa(tel || ($('[name="tel"]', r)?.value ?? ''), getTexto());
  };

  // Modelos que existen (inventario + precios ya guardados)
  function modelos() {
    const m = new Map();
    for (const p of S().precios || []) m.set(llave(p.seccion, p.modelo, p.capacidad), { seccion: p.seccion, modelo: p.modelo, capacidad: p.capacidad || '' });
    for (const i of S().inventario) {
      const sec = i.seccion === 'lote' ? (i.destino || 'nuevo') : i.seccion;
      if (!SECC[sec]) continue;
      m.set(llave(sec, i.modelo, i.capacidad), { seccion: sec, modelo: i.modelo, capacidad: i.capacidad || '' });
    }
    return [...m.values()].sort((a, b) => a.seccion.localeCompare(b.seccion) || a.modelo.localeCompare(b.modelo, 'es', { numeric: true }) || a.capacidad.localeCompare(b.capacidad, 'es', { numeric: true }));
  }

  // ---------- Tabla de precios ----------
  function formPrecios() {
    let filas = modelos().map((x) => ({ ...x, detal: precioDe(S(), x.seccion, x.modelo, x.capacidad, 'detal'), mayor: precioDe(S(), x.seccion, x.modelo, x.capacidad, 'mayor') }));
    const orig = JSON.stringify(filas);
    const r = C.abrirHoja('Precios de venta', `
      <p class="ayuda">Un precio por modelo, para todos los colores. Se usa en ventas, cotizaciones y la lista de precios.</p>
      <div id="pr-filas"></div>
      <h3>Agregar modelo</h3>
      <div class="dos"><label>Sección<select id="pr-sec"><option value="nuevo">Nuevo</option><option value="usado">Usado</option><option value="accesorio">Accesorio</option></select></label>
        <label>Modelo<input id="pr-mod" placeholder="Ej: 16 pro 256"></label></div>
      <button type="button" class="btn" id="pr-add">＋ Agregar</button>
      <button class="btn primario grande" id="g">Guardar precios</button>`);
    const pintar = () => {
      let h = '', sec = '';
      filas.forEach((x, k) => {
        if (x.seccion !== sec) { sec = x.seccion; h += `<h3>${SECC[sec]}</h3>`; }
        h += `<div class="color-fila"><b>${esc(nombreCorto(x.modelo, x.capacidad))}</b><div class="dos">
          <label>Detal<input data-plata data-k="${k}" data-c="detal" value="${x.detal ?? ''}"></label>
          <label>Por mayor<input data-plata data-k="${k}" data-c="mayor" value="${x.mayor ?? ''}"></label></div></div>`;
      });
      $('#pr-filas', r).innerHTML = h || '<p class="vacio">Todavía no hay modelos en el inventario. Agrégalos abajo.</p>';
      C.camposPlata($('#pr-filas', r));
      $$('[data-k]', r).forEach((el) => el.addEventListener('input', () => { filas[+el.dataset.k][el.dataset.c] = C.valPlata(el); }));
    };
    $('#pr-add', r).onclick = () => {
      const sec = $('#pr-sec', r).value, txt = $('#pr-mod', r).value.trim(); if (!txt) return;
      let modelo = txt, capacidad = '';
      if (sec !== 'accesorio') { const n = normalizarModelo(txt); if (n.reconocido) { modelo = n.modelo; capacidad = n.capacidad; } else modelo = txt.toUpperCase(); if (!capacidad && !confirm('Falta la capacidad. ¿Agregar así?')) return; }
      if (filas.some((x) => llave(x.seccion, x.modelo, x.capacidad) === llave(sec, modelo, capacidad))) return C.toast('Ese modelo ya está en la lista.');
      filas.push({ seccion: sec, modelo, capacidad, detal: null, mayor: null });
      filas.sort((a, b) => a.seccion.localeCompare(b.seccion) || a.modelo.localeCompare(b.modelo, 'es', { numeric: true }));
      $('#pr-mod', r).value = ''; pintar();
    };
    pintar();
    $('#g', r).onclick = (ev) => {
      const antes = new Map(JSON.parse(orig).map((x) => [llave(x.seccion, x.modelo, x.capacidad), x]));
      const cambios = filas.filter((x) => { const a = antes.get(llave(x.seccion, x.modelo, x.capacidad)); return !a || a.detal !== x.detal || a.mayor !== x.mayor; })
        .filter((x) => x.detal != null || x.mayor != null || antes.has(llave(x.seccion, x.modelo, x.capacidad)))
        .map((x) => ({ seccion: x.seccion, modelo: x.modelo, capacidad: x.capacidad, precio_detal: x.detal ?? '', precio_mayor: x.mayor ?? '' }));
      if (!cambios.length) return C.cerrarHoja();
      C.guardar(ev.currentTarget, () => C.rpc('guardar_precios', { p: cambios }), { alTerminar: () => C.cerrarHoja() });
    };
  }

  // ---------- Lista de precios desde el inventario ----------
  function listaPrecios() {
    const r = C.abrirHoja('Lista de precios', `
      <div class="seg"><button type="button" data-t="detal" class="activo">Cliente final</button><button type="button" data-t="mayor">Por mayor</button></div>
      <label><input type="checkbox" id="lp-colores" checked style="width:auto;min-height:auto"> Mostrar colores disponibles</label>
      <p class="ayuda warn" id="lp-sin"></p>
      <pre class="nota" id="lp-txt"></pre>
      <div class="dos"><button class="btn" data-copiar>Copiar</button><button class="btn primario" data-wa>WhatsApp</button></div>
      <button class="btn-link" id="lp-precios">Editar precios</button>`);
    let tipo = 'detal';
    const generar = () => {
      const cfg = S().config; const L = [`*${cfg.nombre}* · Lista de precios ${tipo === 'mayor' ? 'por mayor' : ''}`.trim(), fechaLarga(S().hoy)];
      const sin = [];
      for (const sec of ['nuevo', 'usado', 'accesorio']) {
        const grupos = new Map();
        for (const i of S().inventario.filter((x) => x.seccion === sec)) {
          const k = llave(sec, i.modelo, i.capacidad);
          const g = grupos.get(k) || { modelo: i.modelo, capacidad: i.capacidad, colores: new Map(), und: 0 };
          for (const c of i.colores) if (c.cantidad > 0) { g.colores.set(c.color || 'Sin color', (g.colores.get(c.color || 'Sin color') || 0) + c.cantidad); g.und += c.cantidad; }
          if (g.und) grupos.set(k, g);
        }
        if (!grupos.size) continue;
        L.push('', `*${SECC[sec].toUpperCase()}*`);
        for (const g of [...grupos.values()].sort((a, b) => a.modelo.localeCompare(b.modelo, 'es', { numeric: true }))) {
          const pr = precioDe(S(), sec, g.modelo, g.capacidad, tipo);
          if (pr == null) sin.push(nombreCorto(g.modelo, g.capacidad));
          L.push(`• ${nombreCliente(sec, g.modelo, g.capacidad)}: ${pr == null ? 'consultar' : pesos(pr)}${$('#lp-colores', r).checked ? ` (${[...g.colores.keys()].join(', ')})` : ''}`);
        }
      }
      if (L.length === 2) L.push('', 'No hay equipos en inventario.');
      if (cfg.whatsapp) L.push('', `Pedidos: ${cfg.whatsapp}`);
      $('#lp-sin', r).textContent = sin.length ? `Sin precio ${tipo === 'mayor' ? 'por mayor' : 'de detal'}: ${sin.join(', ')} (salen como "consultar").` : '';
      $('#lp-txt', r).textContent = L.join('\n');
    };
    $$('[data-t]', r).forEach((b) => b.onclick = () => { tipo = b.dataset.t; $$('[data-t]', r).forEach((x) => x.classList.toggle('activo', x === b)); generar(); });
    $('#lp-colores', r).onchange = generar;
    $('#lp-precios', r).onclick = () => formPrecios();
    generar(); botonesTexto(r, () => $('#lp-txt', r).textContent);
  }

  // ---------- Cotización ----------
  function formCotizacion() {
    let items = []; let tipo = 'detal';
    const disp = () => { const out = []; for (const i of S().inventario) if (SECC[i.seccion]) { const und = i.colores.reduce((a, c) => a + c.cantidad, 0); if (und) out.push({ i, und }); } return out; };
    const r = C.abrirHoja('Cotización', `
      <div class="dos"><label>Cliente<input name="cliente"></label><label>Teléfono<input name="tel" inputmode="tel"></label></div>
      <div class="seg"><button type="button" data-t="detal" class="activo">Cliente final</button><button type="button" data-t="mayor">Por mayor</button></div>
      <label>Agregar<input id="ct-q" placeholder="Busca en inventario o escribe un modelo" autocomplete="off"></label>
      <div id="ct-res" class="bloque oculto"></div>
      <div id="ct-items"></div>
      <div class="dos"><label>Válida por (días)<input type="number" name="validez" value="3" min="1" inputmode="numeric"></label><label>Nota<input name="nota" placeholder="Ej: incluye cargador"></label></div>
      <pre class="nota" id="ct-txt"></pre>
      <div class="dos"><button class="btn" data-copiar>Copiar</button><button class="btn primario" data-wa>WhatsApp</button></div>`);
    const texto = () => {
      const cfg = S().config; const L = [`*${cfg.nombre}* · Cotización`, fechaLarga(S().hoy)];
      const cli = $('[name="cliente"]', r).value.trim(); if (cli) L.push(`Para: ${cli}`);
      L.push('');
      let total = 0;
      for (const x of items) { const sub = (x.precio || 0) * x.cantidad; total += sub; L.push(`• ${x.nombre}${x.cantidad > 1 ? ' x' + x.cantidad : ''}: ${x.precio == null ? 'consultar' : pesos(sub)}`); }
      if (items.length > 1) L.push('', `*Total: ${pesos(total)}*`);
      const nota = $('[name="nota"]', r).value.trim(); if (nota) L.push('', nota);
      const v = parseInt($('[name="validez"]', r).value, 10); if (v) L.push('', `Precios válidos hasta el ${fechaCorta(sumarDias(S().hoy, v))} o hasta agotar existencias.`);
      if (cfg.garantia) L.push('', `Garantía: ${cfg.garantia}`);
      return L.join('\n');
    };
    const pintar = () => {
      $('#ct-items', r).innerHTML = items.map((x, k) => `<div class="color-fila"><div class="cab-sec"><b>${esc(x.nombre)}</b><button type="button" class="btn-link" data-q="${k}">Quitar</button></div>
        <div class="dos"><label>Cantidad<input type="number" min="1" data-cant="${k}" value="${x.cantidad}" inputmode="numeric"></label><label>Precio c/u<input data-plata data-pr="${k}" value="${x.precio ?? ''}"></label></div></div>`).join('');
      C.camposPlata($('#ct-items', r));
      $$('[data-q]', r).forEach((b) => b.onclick = () => { items.splice(+b.dataset.q, 1); pintar(); });
      $$('[data-cant]', r).forEach((el) => el.addEventListener('input', () => { items[+el.dataset.cant].cantidad = Math.max(1, parseInt(el.value, 10) || 1); act(); }));
      $$('[data-pr]', r).forEach((el) => el.addEventListener('input', () => { items[+el.dataset.pr].precio = C.valPlata(el); act(); }));
      act();
    };
    const act = () => { $('#ct-txt', r).textContent = items.length ? texto() : 'Agrega equipos para armar la cotización.'; };
    const agregar = (sec, modelo, capacidad) => {
      items.push({ sec, modelo, capacidad, nombre: nombreCliente(sec, modelo, capacidad), cantidad: 1, precio: precioDe(S(), sec, modelo, capacidad, tipo) });
      $('#ct-q', r).value = ''; $('#ct-res', r).classList.add('oculto'); pintar();
    };
    $('#ct-q', r).addEventListener('input', () => {
      const q = $('#ct-q', r).value.trim().toLowerCase(); const box = $('#ct-res', r);
      if (!q) return box.classList.add('oculto');
      const n = normalizarModelo(q);
      const vistos = new Set(); const res = [];
      for (const { i, und } of disp()) {
        const k = llave(i.seccion, i.modelo, i.capacidad); if (vistos.has(k)) continue;
        if ((n.reconocido && i.modelo === n.modelo && (!n.capacidad || i.capacidad === n.capacidad)) || nombreCorto(i.modelo, i.capacidad).toLowerCase().includes(q)) { vistos.add(k); res.push({ i, und }); }
      }
      box.classList.remove('oculto');
      box.innerHTML = res.slice(0, 10).map(({ i, und }, k) => `<button type="button" class="fila" data-r="${k}"><div class="izq"><div class="tit">${esc(nombreCorto(i.modelo, i.capacidad))}</div><div class="det">${SECC[i.seccion]} · ${und} disponibles</div></div></button>`).join('')
        + (n.reconocido && n.capacidad ? `<button type="button" class="fila" data-libre><div class="izq"><div class="tit">Cotizar ${esc(nombreCompleto(n.modelo, n.capacidad))}</div><div class="det">aunque no esté en inventario</div></div></button>` : '');
      $$('[data-r]', box).forEach((b) => b.onclick = () => { const { i } = res[+b.dataset.r]; agregar(i.seccion, i.modelo, i.capacidad); });
      if ($('[data-libre]', box)) $('[data-libre]', box).onclick = () => agregar('nuevo', n.modelo, n.capacidad);
    });
    $$('[data-t]', r).forEach((b) => b.onclick = () => {
      tipo = b.dataset.t; $$('[data-t]', r).forEach((x) => x.classList.toggle('activo', x === b));
      items.forEach((x) => { const p = precioDe(S(), x.sec, x.modelo, x.capacidad, tipo); if (p != null) x.precio = p; }); pintar();
    });
    r.addEventListener('input', (e) => { if (e.target.name) act(); });
    pintar(); botonesTexto(r, texto);
  }

  // ---------- Cobros de hoy y próximos ----------
  function vistaCobros() {
    const hoy = S().hoy;
    const lista = S().por_cobrar.map((c) => {
      const q = c.cuotas.find((x) => Number(x.pagado) < Number(x.monto));
      const fecha = q ? q.fecha : c.fecha_pago; const monto = q ? q.monto - q.pagado : Number(c.saldo);
      return { c, fecha, monto, cuota: q ? `cuota ${q.numero} de ${c.cuotas.length}` : '' };
    }).filter((x) => x.fecha && x.fecha <= sumarDias(hoy, 7)).sort((a, b) => a.fecha.localeCompare(b.fecha));
    const sinFecha = S().por_cobrar.filter((c) => !c.fecha_pago && !c.cuotas.length);
    const grupo = (t, arr) => arr.length ? `<h3>${t}</h3><div class="bloque">${arr.map((x) => `<div class="fila"><div class="izq"><div class="tit">${esc(x.c.persona)}</div>
      <div class="det">${[x.c.concepto, x.cuota, fechaCorta(x.fecha) + (x.fecha < hoy ? ` · ${diasEntre(x.fecha, hoy)} días tarde` : '')].filter(Boolean).map(esc).join(' · ')}</div>
      <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap">${x.c.telefono ? `<button class="btn" data-wa-c="${x.c.id}" style="min-height:40px;padding:6px 12px">WhatsApp</button>` : `<button class="btn" data-copy-c="${x.c.id}" style="min-height:40px;padding:6px 12px">Copiar mensaje</button>`}
      <button class="btn" data-pago-c="${x.c.id}" style="min-height:40px;padding:6px 12px">Registrar pago</button></div></div>
      <div class="der">${pesos(x.monto)}${x.monto < x.c.saldo ? `<div class="det">debe ${pesos(x.c.saldo)}</div>` : ''}</div></div>`).join('')}</div>` : '';
    const r = C.abrirHoja('Cobros de hoy y próximos', `
      ${grupo('Vencidos', lista.filter((x) => x.fecha < hoy))}${grupo('Hoy', lista.filter((x) => x.fecha === hoy))}${grupo('Próximos 7 días', lista.filter((x) => x.fecha > hoy))}
      ${!lista.length ? '<p class="vacio">No hay cobros vencidos ni para los próximos 7 días.</p>' : ''}
      ${sinFecha.length ? `<p class="ayuda">Sin fecha de pago: ${sinFecha.map((c) => esc(c.persona) + ' ' + pesos(c.saldo)).join(', ')}.</p>` : ''}`);
    const msg = (x) => {
      const cfg = S().config;
      const cuando = x.fecha < hoy ? `estaba para el ${fechaCorta(x.fecha)}` : x.fecha === hoy ? 'es para hoy' : `es para el ${fechaCorta(x.fecha)}`;
      return `Hola ${x.c.persona.split(' ')[0]}, te saludamos de ${cfg.nombre}. Te recordamos el pago de ${pesos(x.monto)}${x.cuota ? ` (${x.cuota})` : ''}${x.c.concepto ? ' por ' + x.c.concepto : ''}, que ${cuando}. ¡Gracias!`;
    };
    $$('[data-wa-c]', r).forEach((b) => b.onclick = () => { const x = lista.find((y) => y.c.id === b.dataset.waC); abrirWa(x.c.telefono, msg(x)); });
    $$('[data-copy-c]', r).forEach((b) => b.onclick = () => C.copiar(msg(lista.find((y) => y.c.id === b.dataset.copyC))));
    $$('[data-pago-c]', r).forEach((b) => b.onclick = () => C.formRecibirCobro(false, b.dataset.pagoC));
  }

  // ---------- Qué pedir ----------
  async function quePedir() {
    const r = C.abrirHoja('Qué pedir', `
      <div class="dos"><label>Según las ventas de<select id="qp-dias"><option value="30">los últimos 30 días</option><option value="60">los últimos 60 días</option><option value="90">los últimos 90 días</option></select></label>
        <label>Quiero tener para<select id="qp-sem"><option value="1">1 semana</option><option value="2" selected>2 semanas</option><option value="4">4 semanas</option></select></label></div>
      <div id="qp-res"><p class="vacio">Calculando…</p></div>`);
    const calcular = async () => {
      const box = $('#qp-res', r); box.innerHTML = '<p class="vacio">Calculando…</p>';
      const dias = +$('#qp-dias', r).value, sem = +$('#qp-sem', r).value;
      try {
        const { data, error } = await C.conTiempo(C.sb.from('ventas').select('fecha, venta_items(seccion, modelo, capacidad, cantidad, devuelto)').eq('estado', 'activa').gte('fecha', sumarDias(S().hoy, -dias)), 15000);
        if (error) throw new Error(error.message);
        const m = new Map();
        for (const v of data) for (const x of v.venta_items) {
          if (x.devuelto || !['nuevo', 'accesorio'].includes(x.seccion)) continue;
          const k = llave(x.seccion, x.modelo, x.capacidad); const g = m.get(k) || { ...x, vendidos: 0 }; g.vendidos += x.cantidad; m.set(k, g);
        }
        const stock = (g) => S().inventario.filter((i) => i.modelo === g.modelo && (i.capacidad || '') === (g.capacidad || '') && (i.seccion === g.seccion || (i.seccion === 'lote' && (i.destino || 'nuevo') === g.seccion)))
          .reduce((a, i) => a + i.colores.reduce((s, c) => s + c.cantidad, 0), 0);
        const filas = [...m.values()].map((g) => { const porSem = g.vendidos / (dias / 7); const st = stock(g); return { ...g, porSem, st, pedir: Math.max(0, Math.ceil(porSem * sem) - st) }; })
          .sort((a, b) => b.pedir - a.pedir || b.vendidos - a.vendidos);
        if (!filas.length) { box.innerHTML = '<p class="vacio">No hay ventas de equipos nuevos ni accesorios en ese período.</p>'; return; }
        const txt = ['PEDIDO SUGERIDO', ...filas.filter((f) => f.pedir).map((f) => `${nombreCorto(f.modelo, f.capacidad)}: ${f.pedir}`)].join('\n');
        box.innerHTML = `<div class="bloque">${filas.map((f) => `<div class="fila"><div class="izq"><div class="tit">${esc(nombreCorto(f.modelo, f.capacidad))}</div>
          <div class="det">vendidos ${f.vendidos} (${f.porSem.toFixed(1)} por semana) · tienes ${f.st}${f.st ? '' : ' · ⚠ agotado'}</div></div>
          <div class="der">${f.pedir ? `pedir ${f.pedir}` : '<span class="det">alcanza</span>'}</div></div>`).join('')}</div>
          <p class="ayuda">Sugerido = lo que vendes por semana × semanas que quieres cubrir − lo que tienes (incluye lo que viene en camino). Los usados no se cuentan.</p>
          ${filas.some((f) => f.pedir) ? `<pre class="nota" id="qp-txt">${esc(txt)}</pre><button class="btn grande" id="qp-copiar">Copiar pedido</button>` : ''}`;
        if ($('#qp-copiar', box)) $('#qp-copiar', box).onclick = () => C.copiar(txt);
      } catch (e) { box.innerHTML = `<p class="error">${esc(C.mensajeError(e).replace('No se guardó: ', ''))}</p>`; }
    };
    r.addEventListener('change', calcular); calcular();
  }

  // ---------- Cerrar el mes ----------
  async function formCerrarMes() {
    const hoy = S().hoy; const actual = hoy.slice(0, 7);
    const anterior = sumarDias(actual + '-01', -1).slice(0, 7);
    const sugerido = Number(hoy.slice(8, 10)) <= 10 ? anterior : actual;
    const r = C.abrirHoja('Cerrar el mes', `
      <p class="ayuda">Guarda una foto del resumen del mes y del balance de ese momento, para consultarla después. No bloquea cambios.</p>
      <label>Mes<input type="month" id="cm-mes" value="${sugerido}" max="${actual}"></label>
      <div id="cm-res"></div>
      <button class="btn primario grande" id="g">Cerrar el mes</button>`);
    const ver = async () => {
      const box = $('#cm-res', r); box.innerHTML = '<p class="vacio">Cargando…</p>';
      try {
        const mes = $('#cm-mes', r).value;
        const [{ data: res, error }, { data: prev }] = await Promise.all([C.sb.rpc('resumen_mes', { p_mes: mes }), C.sb.from('cierres_mes').select('*').eq('mes', mes).maybeSingle()]);
        if (error) throw new Error(error.message);
        const a = res.actual;
        box.innerHTML = `${prev ? `<div class="aviso">Ya se cerró el ${fechaCorta(prev.cerrado.slice(0, 10))} (${esc(prev.usuario)}). Si lo cierras de nuevo, se reemplaza la foto.</div>` : ''}
          <div class="bloque">${[['Ventas', a.ventas], ['Ganancia bruta', a.ganancia_bruta], ['Gastos', a.gastos], ['Ganancia neta', a.ganancia_neta], ['Patrimonio hoy', S().balance.patrimonio]].map(([t, v]) => `<div class="fila"><div class="izq">${t}</div><div class="der">${pesos(v)}</div></div>`).join('')}</div>`;
      } catch (e) { box.innerHTML = `<p class="error">${esc(C.mensajeError(e).replace('No se guardó: ', ''))}</p>`; }
    };
    $('#cm-mes', r).onchange = ver; ver();
    $('#g', r).onclick = (ev) => C.guardar(ev.currentTarget, () => C.rpc('cerrar_mes', { p_mes: $('#cm-mes', r).value }), { alTerminar: () => { C.cerrarHoja(); C.toast('Mes cerrado ✓'); } });
  }

  // ---------- Copia de seguridad ----------
  async function respaldo(btn) {
    const txt = btn?.innerHTML; if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Preparando…'; }
    try {
      const { data, error } = await C.conTiempo(C.sb.rpc('respaldo'), 30000);
      if (error) throw new Error(error.message);
      const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
      const nombre = `Respaldo ${S().config.nombre} ${S().hoy}.json`;
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      C.toast(`Copia descargada: ${nombre}`);
    } catch (e) { C.toast('No pude hacer la copia: ' + C.mensajeError(e).replace('No se guardó: ', ''), true, 7000); }
    finally { if (btn) { btn.disabled = false; btn.innerHTML = txt; } }
  }

  return { formPrecios, listaPrecios, formCotizacion, vistaCobros, quePedir, formCerrarMes, respaldo };
}
