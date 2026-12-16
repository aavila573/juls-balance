// Etapa 3 · Compras y recepción de mercancía
import { pesos, sumarDias, fechaCorta, normalizarModelo, nombreCorto, imeiValido, esc } from './util.js?v=7';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const SECC = { nuevo: 'Nuevo', usado: 'Usado', accesorio: 'Accesorio' };
const leerImeis = (t) => String(t || '').split(/[\s,;]+/).map((x) => x.replace(/\D/g, '')).filter(Boolean);

export function instalarCompras(C) {
  let proveedores = null;
  const cargarProveedores = async () => { try { const { data } = await C.conTiempo(C.sb.rpc('proveedores_conocidos'), 15000); proveedores = data || []; } catch { proveedores = proveedores || []; } };

  // Bloque de envío (se usa al comprar mercancía que ya llegó y al recibir un lote)
  function htmlEnvio(S) {
    return `<h3>Envío <span class="etapa">opcional · se suma al costo de los celulares</span></h3>
      <div class="dos"><label>Costo del envío<input data-plata name="envio"></label>
        <label>¿Cómo se pagó?<select name="envio_pago"><option value="">—</option>${S.cuentas.map((c) => `<option value="${c.id}">Desde ${esc(c.nombre)}</option>`).join('')}<option value="deuda">Lo debo</option></select></label></div>
      <div class="dos oculto" data-envio-deuda><label>¿A quién?<input name="envio_acreedor" placeholder="Ej: Servientrega"></label><label>Fecha de pago<input type="date" name="envio_fecha"></label></div>`;
  }
  function leerEnvio(r) {
    const envio = C.valPlata($('[name="envio"]', r)) || 0; const pago = $('[name="envio_pago"]', r).value;
    return { envio, envio_cuenta_id: pago && pago !== 'deuda' ? pago : '', envio_acreedor: $('[name="envio_acreedor"]', r).value.trim(), envio_fecha: $('[name="envio_fecha"]', r).value, _pago: pago };
  }
  function enlazarEnvio(r, alCambiar) {
    $('[name="envio_pago"]', r).onchange = () => { $('[data-envio-deuda]', r).classList.toggle('oculto', $('[name="envio_pago"]', r).value !== 'deuda'); alCambiar(); };
  }

  // ===================================================================
  // Nueva compra
  // ===================================================================
  function formCompra(yaAcepto = false) {
    const S = C.S(); const clave = 'compra:';
    if (!proveedores) cargarProveedores();
    const nuevoProd = () => ({ seccion: 'nuevo', modelo_txt: '', costo: null, bateria: '', colores: [{ color: '', cantidad: 1, imeis: '' }] });
    let f = { fecha: S.hoy, proveedor: '', llego: true, fecha_esperada: '', nota: '', items: [nuevoProd()], pagos: [{ cuenta_id: S.cuentas.find((c) => c.tipo === 'banco')?.id || S.cuentas[0]?.id, monto: null }], deuda_fecha: '' };
    const d = C.leerBorrador(clave);
    if (d && (yaAcepto || confirm('Tienes una compra sin terminar en este celular. ¿Continuar donde ibas?'))) f = { ...f, ...d };
    else if (d) C.borrarBorrador(clave);

    const r = C.abrirHoja('Nueva compra', `
      <div class="seg" id="c-dia"><button type="button" data-d="${S.hoy}">Hoy</button><button type="button" data-d="${sumarDias(S.hoy, -1)}">Ayer</button><input type="date" id="c-fecha" max="${S.hoy}"></div>
      <label>Proveedor<input name="proveedor" list="c-provs" autocomplete="off"><datalist id="c-provs"></datalist></label>
      <label>¿Ya llegó la mercancía?<select name="llego"><option value="si">Sí, ya la tengo</option><option value="no">No, está en camino (queda en otros lotes)</option></select></label>
      <label data-solo-camino class="oculto">¿Cuándo llega?<input type="date" name="fecha_esperada" min="${S.hoy}"></label>
      <div id="c-items"></div>
      <button type="button" class="btn" id="c-add">＋ Otro producto</button>
      <h3>Pago</h3>
      <div id="c-pagos"></div>
      <button type="button" class="btn" id="c-add-pago">＋ Otra cuenta</button>
      <div id="c-deuda"></div>
      <div id="c-envio">${htmlEnvio(S)}</div>
      <div id="c-resumen" class="bloque" style="margin-top:16px"></div>
      <label>Nota<input name="nota"></label>
      <button class="btn primario grande" id="c-guardar">Guardar compra</button>`);
    const campo = (n) => $(`[name="${n}"]`, r);
    campo('proveedor').value = f.proveedor; campo('llego').value = f.llego ? 'si' : 'no'; campo('fecha_esperada').value = f.fecha_esperada; campo('nota').value = f.nota;
    const llenarProv = () => { $('#c-provs', r).innerHTML = (proveedores || []).map((p) => `<option value="${esc(p)}">`).join(''); };
    llenarProv(); if (!proveedores) cargarProveedores().then(llenarProv);
    const pintarDia = () => { $$('#c-dia [data-d]', r).forEach((b) => b.classList.toggle('activo', b.dataset.d === f.fecha)); $('#c-fecha', r).value = f.fecha; $('#c-fecha', r).classList.toggle('activo', ![S.hoy, sumarDias(S.hoy, -1)].includes(f.fecha)); };
    $$('#c-dia [data-d]', r).forEach((b) => b.onclick = () => { f.fecha = b.dataset.d; pintarDia(); cambio(); });
    $('#c-fecha', r).onchange = (e) => { if (e.target.value) { f.fecha = e.target.value; pintarDia(); cambio(); } };
    pintarDia();

    // IMEIs que ya están en el inventario (para avisar repetidos)
    const enInventario = new Map();
    for (const i of S.inventario) for (const c of i.colores) for (const im of c.imeis) enInventario.set(im, nombreCorto(i.modelo, i.capacidad));

    const pintarItems = () => {
      $('#c-items', r).innerHTML = f.items.map((x, k) => `<div class="color-fila" data-it="${k}">
        <div class="cab-sec"><b>Producto ${k + 1}</b>${f.items.length > 1 ? `<button type="button" class="btn-link" data-q="${k}">Quitar</button>` : ''}</div>
        <div class="dos"><label>Sección<select data-f="seccion">${Object.entries(SECC).map(([v, t]) => `<option value="${v}" ${v === x.seccion ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>Costo por unidad<input data-plata data-f="costo" value="${x.costo ?? ''}"></label></div>
        <label>Modelo<input data-f="modelo_txt" value="${esc(x.modelo_txt)}" placeholder="${x.seccion === 'accesorio' ? 'Nombre del accesorio' : 'Ej: 15 pro max 256'}" autocomplete="off"></label>
        <p class="ayuda" data-ayuda></p>
        ${x.seccion === 'usado' ? `<label>Batería<input data-f="bateria" value="${esc(x.bateria)}" placeholder="Ej: 88%"></label>` : ''}
        ${x.colores.map((c, j) => `<div class="dos" data-col="${j}" style="margin-top:4px">
          <label>Color<input data-c="color" value="${esc(c.color)}"></label>
          <label>Cantidad${x.colores.length > 1 ? ` <button type="button" class="btn-link" data-cq="${j}" style="padding:0;float:right">Quitar</button>` : ''}<input type="number" min="1" inputmode="numeric" data-c="cantidad" value="${c.cantidad}"></label></div>
          ${x.seccion !== 'accesorio' ? `<label data-col-imei="${j}">IMEI (uno por línea, opcional)<textarea data-c="imeis" rows="2" inputmode="numeric">${esc(c.imeis)}</textarea></label>` : ''}
          <p class="ayuda warn" data-col-aviso="${j}"></p>`).join('')}
        <button type="button" class="btn-link" data-add-color>＋ Otro color</button></div>`).join('');
      C.camposPlata($('#c-items', r));
      $$('[data-it]', r).forEach((el) => {
        const k = +el.dataset.it, x = f.items[k];
        $$('[data-f]', el).forEach((inp) => {
          const h = () => { const n = inp.dataset.f; x[n] = n === 'costo' ? C.valPlata(inp) : inp.value; if (n === 'seccion') { pintarItems(); } cambio(); };
          inp.addEventListener('input', h); if (inp.tagName === 'SELECT') inp.addEventListener('change', h);
        });
        $$('[data-col]', el).forEach((row) => {
          const j = +row.dataset.col;
          $$('[data-c]', row).forEach((inp) => inp.addEventListener('input', () => { x.colores[j][inp.dataset.c] = inp.dataset.c === 'cantidad' ? Math.max(0, parseInt(inp.value, 10) || 0) : inp.value; cambio(); }));
          $$('[data-cq]', row).forEach((b) => b.onclick = () => { x.colores.splice(j, 1); pintarItems(); cambio(); });
        });
        $$('[data-col-imei]', el).forEach((lab) => $('textarea', lab).addEventListener('input', (e) => { x.colores[+lab.dataset.colImei].imeis = e.target.value; cambio(); }));
        $('[data-add-color]', el).onclick = () => { x.colores.push({ color: '', cantidad: 1, imeis: '' }); pintarItems(); cambio(); };
        $$('[data-q]', el).forEach((b) => b.onclick = () => { f.items.splice(k, 1); pintarItems(); cambio(); });
      });
    };
    $('#c-add', r).onclick = () => { f.items.push(nuevoProd()); pintarItems(); cambio(); };

    const pintarPagos = () => {
      $('#c-pagos', r).innerHTML = f.pagos.map((p, k) => `<div class="dos"><label>Sale de<select data-pc="${k}">${S.cuentas.map((c) => `<option value="${c.id}" ${c.id === p.cuenta_id ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}</select></label>
        <label>Monto ${f.pagos.length > 1 ? `<button type="button" class="btn-link" data-pq="${k}" style="padding:0;float:right">Quitar</button>` : ''}<input data-plata data-pm="${k}" value="${p.monto ?? ''}"></label></div>`).join('');
      C.camposPlata($('#c-pagos', r));
      $$('[data-pc]', r).forEach((el) => el.onchange = () => { f.pagos[+el.dataset.pc].cuenta_id = el.value; cambio(); });
      $$('[data-pm]', r).forEach((el) => el.addEventListener('input', () => { f.pagos[+el.dataset.pm].monto = C.valPlata(el); cambio(); }));
      $$('[data-pq]', r).forEach((b) => b.onclick = () => { f.pagos.splice(+b.dataset.pq, 1); pintarPagos(); cambio(); });
    };
    $('#c-add-pago', r).onclick = () => { const u = f.pagos.map((p) => p.cuenta_id); f.pagos.push({ cuenta_id: (S.cuentas.find((c) => !u.includes(c.id)) || S.cuentas[0]).id, monto: null }); pintarPagos(); cambio(); };
    enlazarEnvio(r, () => cambio());

    const totales = () => {
      let total = 0, und = 0, cel = 0;
      for (const x of f.items) for (const c of x.colores) { total += (x.costo || 0) * (c.cantidad || 0); und += c.cantidad || 0; if (x.seccion !== 'accesorio') cel += c.cantidad || 0; }
      const pagado = f.pagos.reduce((a, p) => a + (p.monto || 0), 0);
      return { total, und, cel, pagado, deuda: total - pagado };
    };
    const cambio = () => {
      f.proveedor = campo('proveedor').value; f.llego = campo('llego').value === 'si'; f.fecha_esperada = campo('fecha_esperada').value; f.nota = campo('nota').value;
      $('[data-solo-camino]', r).classList.toggle('oculto', f.llego);
      $('#c-envio', r).classList.toggle('oculto', !f.llego);
      // ayudas por producto
      $$('[data-it]', r).forEach((el) => {
        const x = f.items[+el.dataset.it]; const ay = $('[data-ayuda]', el);
        if (x.seccion === 'accesorio' || !x.modelo_txt.trim()) ay.textContent = '';
        else { const n = normalizarModelo(x.modelo_txt); ay.textContent = n.reconocido ? `Se guardará como ${nombreCorto(n.modelo, n.capacidad)}${n.falta_capacidad ? ' · ⚠ Falta la capacidad' : ''}` : 'No reconozco el modelo; se guardará tal cual.'; ay.className = 'ayuda' + (n.falta_capacidad || !n.reconocido ? ' warn' : ''); }
        x.colores.forEach((c, j) => {
          const av = $(`[data-col-aviso="${j}"]`, el); if (!av) return;
          const ims = leerImeis(c.imeis); const m = [];
          for (const im of ims) { if (!imeiValido(im)) m.push(`IMEI ${im} no parece válido`); if (enInventario.has(im)) m.push(`IMEI ${im} ya está en ${enInventario.get(im)}`); }
          if (ims.length && ims.length !== c.cantidad) m.push(`${ims.length} IMEI para ${c.cantidad} unidades`);
          av.textContent = m.join(' · ');
        });
      });
      const t = totales(); const e = leerEnvio(r);
      $('#c-deuda', r).innerHTML = t.deuda > 0 ? `<div class="dos"><p class="ayuda" style="margin-top:14px">Quedas debiendo <b>${pesos(t.deuda)}</b> a ${esc(f.proveedor || 'el proveedor')}.</p><label>Fecha de pago<input type="date" id="c-df" value="${f.deuda_fecha}"></label></div>` : '';
      if ($('#c-df', r)) $('#c-df', r).onchange = (ev) => { f.deuda_fecha = ev.target.value; guardarB(); };
      const filas = [['Total', pesos(t.total)], ['Unidades', t.und], ['Pagado', pesos(t.pagado)], [t.deuda < 0 ? 'Pagado de más (revisa)' : 'Queda como deuda', pesos(t.deuda)]];
      if (f.llego && e.envio) filas.push(['Envío por celular', pesos(t.cel ? e.envio / t.cel : (t.und ? e.envio / t.und : 0))]);
      $('#c-resumen', r).innerHTML = filas.map(([a, b]) => `<div class="fila"><div class="izq">${a}</div><div class="der">${b}</div></div>`).join('');
      guardarB();
    };
    const guardarB = () => C.guardarBorrador(clave, { ...f });
    r.addEventListener('input', (e) => { if (e.target.name) cambio(); });
    r.addEventListener('change', (e) => { if (e.target.name) cambio(); });
    pintarItems(); pintarPagos(); cambio();

    $('#c-guardar', r).onclick = (ev) => {
      const t = totales(); const e = leerEnvio(r);
      const items = [];
      for (const x of f.items) {
        let modelo = x.modelo_txt.trim(), capacidad = '';
        if (!modelo) return C.toast('A un producto le falta el modelo.', true);
        if (x.seccion !== 'accesorio') { const n = normalizarModelo(modelo); if (n.reconocido) { modelo = n.modelo; capacidad = n.capacidad; } else modelo = modelo.toUpperCase(); }
        if (x.costo == null) return C.toast(`Falta el costo de ${modelo}.`, true);
        const colores = x.colores.filter((c) => c.cantidad > 0).map((c) => ({ color: c.color.trim(), cantidad: c.cantidad, imeis: x.seccion === 'accesorio' ? [] : leerImeis(c.imeis) }));
        if (!colores.length) return C.toast(`Pon la cantidad de ${modelo}.`, true);
        items.push({ seccion: x.seccion, modelo, capacidad, costo: x.costo, bateria: x.bateria || '', colores });
      }
      if (t.deuda < 0) return C.toast('Pagaste más que el total. Revisa los montos.', true);
      if (!f.llego && !f.fecha_esperada) return C.toast('Pon la fecha en que llega la mercancía.', true);
      if (f.llego && e.envio && !e._pago) return C.toast('Elige cómo se pagó el envío.', true);
      const sinCap = items.filter((x) => x.seccion !== 'accesorio' && !x.capacidad);
      if (sinCap.length && !confirm(`Falta la capacidad en ${sinCap.map((x) => x.modelo).join(', ')}. ¿Guardar así?`)) return;
      const p = { fecha: f.fecha, proveedor: f.proveedor.trim(), llego: f.llego, fecha_esperada: f.fecha_esperada, nota: f.nota.trim(), items,
        pagos: f.pagos.filter((x) => x.monto).map((x) => ({ cuenta_id: x.cuenta_id, monto: x.monto })), deuda_fecha: t.deuda > 0 ? f.deuda_fecha : '',
        ...(f.llego ? { envio: e.envio, envio_cuenta_id: e.envio_cuenta_id, envio_acreedor: e.envio_acreedor, envio_fecha: e.envio_fecha } : {}) };
      C.guardar(ev.currentTarget, () => C.rpc('registrar_compra', { p }), { borrador: clave, alTerminar: () => { proveedores = null; C.cerrarHoja(); C.irTab('balance'); } });
    };
  }

  // ===================================================================
  // Recibir mercancía de "otros lotes"
  // ===================================================================
  function formRecibir(preId = null) {
    const S = C.S();
    const lotes = S.inventario.filter((i) => i.seccion === 'lote' && i.colores.some((c) => c.cantidad > 0));
    if (!lotes.length) return C.toast('No hay mercancía pendiente por recibir.');
    const r = C.abrirHoja('Recibir mercancía', `
      <p class="ayuda">Marca lo que llegó. Si llegó menos de lo esperado, cambia la cantidad: lo que falta se queda en otros lotes.</p>
      <div class="bloque">${lotes.map((i) => `<div class="color-fila" data-lote="${i.id}" style="margin:8px">
        <label style="display:flex;gap:10px;align-items:center;color:var(--txt);font-weight:600;margin:4px 0"><input type="checkbox" data-sel style="width:24px;min-height:24px" ${!preId || preId === i.id ? 'checked' : ''}>
          ${esc(nombreCorto(i.modelo, i.capacidad))} → ${SECC[i.destino] || 'Nuevo'}</label>
        <p class="ayuda">${esc(i.proveedor || i.persona || '')}${i.fecha_esperada ? ' · llegaba ' + fechaCorta(i.fecha_esperada) : ''} · costo ${pesos(i.costo)}</p>
        ${i.colores.filter((c) => c.cantidad > 0).map((c) => `<div data-color="${c.id}" data-max="${c.cantidad}">
          <label>${esc(c.color || 'Sin color')} · esperadas ${c.cantidad} · ¿cuántas llegaron?<input type="number" min="0" max="${c.cantidad}" inputmode="numeric" data-cant value="${c.cantidad}"></label>
          ${i.destino !== 'accesorio' ? `<label>IMEI de las que llegaron (uno por línea)<textarea data-imeis rows="2" inputmode="numeric">${esc(c.imeis.join('\n'))}</textarea></label>` : ''}
          <p class="ayuda warn" data-aviso></p></div>`).join('')}</div>`).join('')}</div>
      ${htmlEnvio(S)}
      <div id="r-resumen" class="ayuda"></div>
      <button class="btn primario grande" id="r-guardar">Recibir</button>`);
    C.camposPlata(r);
    const leer = () => $$('[data-lote]', r).filter((el) => $('[data-sel]', el).checked).map((el) => ({
      id: el.dataset.lote,
      colores: $$('[data-color]', el).map((c) => ({ id: c.dataset.color, cantidad: Math.min(+c.dataset.max, Math.max(0, parseInt($('[data-cant]', c).value, 10) || 0)), ...($('[data-imeis]', c) ? { imeis: leerImeis($('[data-imeis]', c).value) } : {}) })),
    }));
    const revisar = () => {
      const sel = leer(); let cel = 0, und = 0;
      for (const x of sel) { const i = lotes.find((l) => l.id === x.id); for (const c of x.colores) { und += c.cantidad; if (i.destino !== 'accesorio') cel += c.cantidad; } }
      $$('[data-color]', r).forEach((c) => {
        const ims = $('[data-imeis]', c) ? leerImeis($('[data-imeis]', c).value) : []; const n = parseInt($('[data-cant]', c).value, 10) || 0; const m = [];
        for (const im of ims) if (!imeiValido(im)) m.push(`IMEI ${im} no parece válido`);
        if (ims.length && ims.length !== n) m.push(`${ims.length} IMEI para ${n} unidades`);
        $('[data-aviso]', c).textContent = m.join(' · ');
      });
      const e = leerEnvio(r);
      $('#r-resumen', r).textContent = `Llegan ${und} unidades` + (e.envio ? ` · envío ${pesos(e.envio)} = ${pesos(cel ? e.envio / cel : und ? e.envio / und : 0)} por ${cel ? 'celular' : 'unidad'}` : '');
    };
    enlazarEnvio(r, revisar); r.addEventListener('input', revisar); r.addEventListener('change', revisar); revisar();
    $('#r-guardar', r).onclick = (ev) => {
      const items = leer().filter((x) => x.colores.some((c) => c.cantidad > 0));
      if (!items.length) return C.toast('Marca qué llegó.', true);
      const e = leerEnvio(r);
      if (e.envio && !e._pago) return C.toast('Elige cómo se pagó el envío.', true);
      C.guardar(ev.currentTarget, () => C.rpc('recibir_lote', { p: { items, envio: e.envio, envio_cuenta_id: e.envio_cuenta_id, envio_acreedor: e.envio_acreedor, envio_fecha: e.envio_fecha } }), { alTerminar: () => C.cerrarHoja() });
    };
  }

  return { formCompra, formRecibir, ofrecerBorrador: () => formCompra(true) };
}
