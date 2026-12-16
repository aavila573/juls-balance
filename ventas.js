// Etapa 2 · Ventas: formulario, lista, factura, corregir, anular, devoluciones y garantías.
import { precioDe } from './extras.js?v=7';
import { pesos, leerPesos, hoyBogota, sumarDias, horaBogota, fechaLarga, fechaCorta,
  normalizarModelo, nombreCompleto, nombreCorto, imeiValido, esc } from './util.js?v=7';

const ORIGENES = ['Instagram', 'TikTok', 'Facebook', 'WhatsApp', 'Referido', 'Ya era cliente', 'Pasó por el local', 'Otro'];
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const num4 = (n) => String(n).padStart(4, '0');

export function instalarVentas(C) {
  // C: { sb, S(), rpc, guardar, abrirHoja, cerrarHoja, toast, camposPlata, valPlata, opciones,
  //      guardarBorrador, leerBorrador, borrarBorrador, conTiempo, mensajeError, irTab, copiar }
  let diaVentas = hoyBogota();
  let busqueda = '';
  let clientes = null;

  async function cargarClientes() {
    try { const { data } = await C.conTiempo(C.sb.rpc('clientes_conocidos'), 15000); clientes = data || []; } catch { clientes = clientes || []; }
  }

  // ===================================================================
  // Formulario de venta (nueva o corrección)
  // ===================================================================
  async function formVenta(venta = null, yaAcepto = false) {
    const S = C.S();
    const clave = 'venta:' + (venta?.id || '');
    if (!clientes) cargarClientes();
    // estado del formulario
    let f = {
      fecha: venta?.fecha || S.hoy, cliente: venta?.cliente || '', cedula: venta?.cedula || '', telefono: venta?.telefono || '',
      tipo_cliente: venta?.tipo_cliente || 'detal', origen: venta?.origen || '', nota: venta?.nota || '',
      items: (venta?.venta_items || []).map((vi) => ({ venta_item_id: vi.id, nombre: nombreCorto(vi.modelo, vi.capacidad), color: vi.color,
        seccion: vi.seccion, costo: Number(vi.costo), imei: vi.imei, cantidad: vi.cantidad, precio: Number(vi.precio), imeis: vi.imei ? [vi.imei] : [], max: vi.cantidad })),
      pagos: venta ? venta.pagos.map((p) => ({ cuenta_id: p.cuenta_id, monto: Number(p.monto) })) : [{ cuenta_id: S.cuentas[0]?.id, monto: null }],
      comision_bold: venta ? Number(venta.comision_bold) : null, comision_manual: !!venta,
      financieras: venta?.financieras || [], partes: venta?.partes || [],
      pendiente_fecha: venta?.pendiente_fecha || '', cuotas: 1,
    };
    if (!venta) {
      const d = C.leerBorrador(clave);
      if (d && (yaAcepto || confirm('Tienes una venta sin terminar en este celular. ¿Continuar donde ibas?'))) f = { ...f, ...d };
      else if (d) C.borrarBorrador(clave);
    }
    let avisosConfirmados = null; // firma de la venta cuando se aceptaron los avisos

    const r = C.abrirHoja(venta ? `Corregir factura ${num4(venta.numero)}` : 'Nueva venta', `
      <div class="seg" id="v-dia">
        <button type="button" data-d="${S.hoy}">Hoy</button><button type="button" data-d="${sumarDias(S.hoy, -1)}">Ayer</button>
        <input type="date" id="v-fecha" max="${S.hoy}" aria-label="Otra fecha">
      </div>
      <h3>Cliente</h3>
      <label>Nombre<input name="cliente" list="v-clientes" autocomplete="off"><datalist id="v-clientes"></datalist></label>
      <div class="dos"><label>Cédula<input name="cedula" inputmode="numeric"></label><label>Teléfono<input name="telefono" inputmode="tel"></label></div>
      <div class="dos"><label>Tipo<select name="tipo_cliente"><option value="detal">Detal</option><option value="mayor">Por mayor</option></select></label>
        <label>¿De dónde llegó?<select name="origen"><option value="">—</option>${ORIGENES.map((o) => `<option>${o}</option>`).join('')}</select></label></div>
      <h3>Equipos y accesorios</h3>
      <div id="v-items"></div>
      <label>Agregar del inventario<input id="v-buscar" placeholder="Busca: 15 pro max, cargador, IMEI…" autocomplete="off"></label>
      <div id="v-res" class="bloque oculto"></div>
      <h3>Pago</h3>
      <div id="v-pagos"></div>
      <div class="dos"><button type="button" class="btn" id="v-add-pago">＋ Otra cuenta</button><button type="button" class="btn" id="v-add-fin">＋ Financiera</button></div>
      <div id="v-bold"></div>
      <div id="v-fins"></div>
      <h3>Equipo recibido en parte de pago</h3>
      <div id="v-partes"></div>
      <button type="button" class="btn" id="v-add-parte">＋ Recibir equipo en parte de pago</button>
      <div id="v-resumen" class="bloque" style="margin-top:16px"></div>
      <div id="v-pend"></div>
      <label>Nota<input name="nota"></label>
      <div id="v-avisos" class="avisos"></div>
      <button class="btn primario grande" id="v-guardar">${venta ? 'Guardar corrección' : 'Guardar venta'}</button>`);

    // ---- cliente y fecha
    const campo = (n) => $(`[name="${n}"]`, r);
    for (const k of ['cliente', 'cedula', 'telefono', 'tipo_cliente', 'origen', 'nota']) campo(k).value = f[k] || '';
    const pintarDia = () => {
      $$('#v-dia [data-d]', r).forEach((b) => b.classList.toggle('activo', b.dataset.d === f.fecha));
      $('#v-fecha', r).value = f.fecha; $('#v-fecha', r).classList.toggle('activo', ![S.hoy, sumarDias(S.hoy, -1)].includes(f.fecha));
    };
    $$('#v-dia [data-d]', r).forEach((b) => b.onclick = () => { f.fecha = b.dataset.d; pintarDia(); cambio(); });
    $('#v-fecha', r).onchange = (e) => { if (e.target.value) { f.fecha = e.target.value; pintarDia(); cambio(); } };
    pintarDia();
    const llenarClientes = () => { $('#v-clientes', r).innerHTML = (clientes || []).map((c) => `<option value="${esc(c.cliente)}">${esc([c.cedula, c.telefono].filter(Boolean).join(' · '))}</option>`).join(''); };
    llenarClientes(); if (!clientes) cargarClientes().then(llenarClientes);
    campo('cliente').addEventListener('change', () => {
      const c = (clientes || []).find((x) => x.cliente.toLowerCase() === campo('cliente').value.trim().toLowerCase());
      if (c) { if (!campo('cedula').value) campo('cedula').value = c.cedula; if (!campo('telefono').value) campo('telefono').value = c.telefono; if (!campo('origen').value && c.origen) campo('origen').value = 'Ya era cliente'; }
      cambio();
    });

    // ---- buscar en inventario
    const disponibles = () => {
      const out = [];
      for (const i of C.S().inventario) {
        if (!['nuevo', 'usado', 'accesorio'].includes(i.seccion)) continue;
        for (const c of i.colores) {
          const usados = f.items.filter((x) => x.color_id === c.id).reduce((a, x) => a + x.cantidad, 0);
          const quedan = c.cantidad - usados;
          if (quedan > 0) out.push({ i, c, quedan });
        }
      }
      return out;
    };
    const buscar = () => {
      const q = $('#v-buscar', r).value.trim().toLowerCase(); const box = $('#v-res', r);
      if (!q) { box.classList.add('oculto'); return; }
      const n = normalizarModelo(q); const soloNum = q.replace(/\D/g, '');
      const res = disponibles().filter(({ i, c }) => {
        if (soloNum.length >= 5 && c.imeis.some((im) => im.includes(soloNum))) return true;
        const corto = nombreCorto(i.modelo, i.capacidad).toLowerCase();
        if (n.reconocido && i.modelo === n.modelo && (!n.capacidad || i.capacidad === n.capacidad)) return true;
        return corto.includes(q) || (c.color || '').toLowerCase().includes(q) || i.modelo.toLowerCase().includes(q);
      }).slice(0, 12);
      box.classList.remove('oculto');
      box.innerHTML = res.length ? res.map(({ i, c, quedan }, k) => `<button type="button" class="fila" data-k="${k}"><div class="izq"><div class="tit">${esc(nombreCorto(i.modelo, i.capacidad))} · ${esc(c.color || 'sin color')}</div>
        <div class="det">${({ nuevo: 'Nuevo', usado: 'Usado', accesorio: 'Accesorio' })[i.seccion]} · quedan ${quedan}${i.bateria ? ' · bat ' + esc(i.bateria) : ''}</div></div><div class="der">${pesos(i.costo)}<div class="det">costo</div></div></button>`).join('')
        : '<div class="vacio">No hay unidades disponibles con eso.</div>';
      $$('[data-k]', box).forEach((b) => b.onclick = () => {
        const { i, c } = res[+b.dataset.k];
        const imeisLibres = c.imeis.filter((im) => !f.items.some((x) => x.imei === im));
        const imeiBuscado = imeisLibres.find((im) => soloNum.length >= 5 && im.includes(soloNum));
        f.items.push({ color_id: c.id, nombre: nombreCorto(i.modelo, i.capacidad), color: c.color, seccion: i.seccion, costo: Number(i.costo),
          imei: i.seccion === 'accesorio' ? '' : (imeiBuscado || (imeisLibres.length === 1 ? imeisLibres[0] : '')), imeis: imeisLibres,
          cantidad: 1, precio: precioDe(C.S(), i.seccion, i.modelo, i.capacidad, campo('tipo_cliente').value), precio_auto: true, modelo: i.modelo, capacidad: i.capacidad, max: c.cantidad });
        $('#v-buscar', r).value = ''; box.classList.add('oculto'); pintarItems(); cambio();
        setTimeout(() => $$('[data-precio]', r).at(-1)?.focus(), 50);
      });
    };
    $('#v-buscar', r).addEventListener('input', buscar);

    // ---- líneas de la venta
    const pintarItems = () => {
      $('#v-items', r).innerHTML = f.items.length ? f.items.map((x, k) => `<div class="color-fila" data-i="${k}">
        <div class="cab-sec"><b>${esc(x.nombre)} · ${esc(x.color || 'sin color')}</b><button type="button" class="btn-link" data-quitar="${k}">Quitar</button></div>
        <div class="dos">
          ${x.seccion === 'accesorio'
            ? `<label>Cantidad<input type="number" min="1" max="${x.max}" inputmode="numeric" data-cant="${k}" value="${x.cantidad}"></label>`
            : `<label>IMEI${x.imeis.length > 1 ? `<select data-imei-sel="${k}"><option value="">Elegir…</option>${x.imeis.map((im) => `<option ${im === x.imei ? 'selected' : ''}>${im}</option>`).join('')}<option value="__otro">Otro…</option></select>` : ''}
                <input data-imei="${k}" inputmode="numeric" value="${esc(x.imei)}" placeholder="15 dígitos" ${x.imeis.length > 1 && x.imeis.includes(x.imei) ? 'class="oculto"' : ''}></label>`}
          <label>Precio${x.seccion === 'accesorio' && x.cantidad > 1 ? ' c/u' : ''}<input data-plata data-precio="${k}" value="${x.precio ?? ''}"></label>
        </div>
        <p class="ayuda" data-linea="${k}"></p></div>`).join('') : '<p class="vacio">Busca abajo el equipo que vas a vender.</p>';
      C.camposPlata($('#v-items', r));
      $$('[data-quitar]', r).forEach((b) => b.onclick = () => { f.items.splice(+b.dataset.quitar, 1); pintarItems(); cambio(); });
      $$('[data-precio]', r).forEach((el) => el.addEventListener('input', () => { f.items[+el.dataset.precio].precio = C.valPlata(el); f.items[+el.dataset.precio].precio_auto = false; cambio(); }));
      $$('[data-cant]', r).forEach((el) => el.addEventListener('input', () => { f.items[+el.dataset.cant].cantidad = Math.max(1, parseInt(el.value, 10) || 1); cambio(); }));
      $$('[data-imei]', r).forEach((el) => el.addEventListener('input', () => { f.items[+el.dataset.imei].imei = el.value.replace(/\D/g, ''); cambio(); }));
      $$('[data-imei-sel]', r).forEach((el) => el.onchange = () => {
        const k = +el.dataset.imeiSel; const inp = $(`[data-imei="${k}"]`, r);
        if (el.value === '__otro') { inp.classList.remove('oculto'); inp.value = ''; f.items[k].imei = ''; inp.focus(); }
        else { inp.classList.add('oculto'); inp.value = el.value; f.items[k].imei = el.value; }
        cambio();
      });
    };

    // ---- pagos
    const esBold = (id) => C.S().cuentas.find((c) => c.id === id)?.tipo === 'datafono';
    const pintarPagos = () => {
      $('#v-pagos', r).innerHTML = f.pagos.map((p, k) => `<div class="dos" data-p="${k}">
        <label>Cuenta<select data-pc="${k}">${C.S().cuentas.map((c) => `<option value="${c.id}" ${c.id === p.cuenta_id ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}</select></label>
        <label>Monto ${f.pagos.length > 1 ? `<button type="button" class="btn-link" data-pq="${k}" style="padding:0;float:right">Quitar</button>` : ''}<input data-plata data-pm="${k}" value="${p.monto ?? ''}"></label></div>`).join('');
      C.camposPlata($('#v-pagos', r));
      $$('[data-pc]', r).forEach((el) => el.onchange = () => { f.pagos[+el.dataset.pc].cuenta_id = el.value; cambio(); });
      $$('[data-pm]', r).forEach((el) => el.addEventListener('input', () => { f.pagos[+el.dataset.pm].monto = C.valPlata(el); cambio(); }));
      $$('[data-pq]', r).forEach((b) => b.onclick = () => { f.pagos.splice(+b.dataset.pq, 1); pintarPagos(); cambio(); });
    };
    $('#v-add-pago', r).onclick = () => { const usadas = f.pagos.map((p) => p.cuenta_id); f.pagos.push({ cuenta_id: (C.S().cuentas.find((c) => !usadas.includes(c.id)) || C.S().cuentas[0]).id, monto: null }); pintarPagos(); cambio(); };
    const pintarFins = () => {
      $('#v-fins', r).innerHTML = f.financieras.map((x, k) => `<div class="color-fila"><div class="dos">
        <label>Financiera<input data-fn="${k}" value="${esc(x.nombre || '')}" placeholder="Ej: Addi, Sistecrédito"></label>
        <label>Monto<input data-plata data-fm="${k}" value="${x.monto ?? ''}"></label></div>
        <div class="dos"><label>Fecha en que paga<input type="date" data-ff="${k}" value="${x.fecha || ''}"></label>
        <button type="button" class="btn-link" data-fq="${k}">Quitar financiera</button></div><p class="ayuda">Este monto queda por cobrar a la financiera.</p></div>`).join('');
      C.camposPlata($('#v-fins', r));
      $$('[data-fn]', r).forEach((el) => el.addEventListener('input', () => { f.financieras[+el.dataset.fn].nombre = el.value; cambio(); }));
      $$('[data-fm]', r).forEach((el) => el.addEventListener('input', () => { f.financieras[+el.dataset.fm].monto = C.valPlata(el); cambio(); }));
      $$('[data-ff]', r).forEach((el) => el.addEventListener('change', () => { f.financieras[+el.dataset.ff].fecha = el.value; cambio(); }));
      $$('[data-fq]', r).forEach((b) => b.onclick = () => { f.financieras.splice(+b.dataset.fq, 1); pintarFins(); cambio(); });
    };
    $('#v-add-fin', r).onclick = () => { f.financieras.push({ nombre: '', monto: null, fecha: '' }); pintarFins(); cambio(); };

    // ---- parte de pago
    const pintarPartes = () => {
      $('#v-partes', r).innerHTML = f.partes.map((x, k) => `<div class="color-fila">
        <label>Modelo<input data-pt="modelo" data-k="${k}" value="${esc(x.modelo_txt ?? nombreCorto(x.modelo, x.capacidad))}" placeholder="Ej: 13 128"></label>
        <p class="ayuda" data-pt-ayuda="${k}"></p>
        <div class="dos"><label>Color<input data-pt="color" data-k="${k}" value="${esc(x.color || '')}"></label>
          <label>Batería<input data-pt="bateria" data-k="${k}" value="${esc(x.bateria || '')}" placeholder="Ej: 86%"></label></div>
        <div class="dos"><label>IMEI<input data-pt="imei" data-k="${k}" inputmode="numeric" value="${esc(x.imei || '')}"></label>
          <label>Valor que le reconoces<input data-plata data-pt="valor" data-k="${k}" value="${x.valor ?? ''}"></label></div>
        <label>¿Ya lo recibiste?<select data-pt="recibido" data-k="${k}"><option value="si" ${x.recibido !== false ? 'selected' : ''}>Sí, ya lo tengo (entra a usados)</option><option value="no" ${x.recibido === false ? 'selected' : ''}>No, está pendiente (queda en otros lotes)</option></select></label>
        <label data-pt-llega="${k}" class="${x.recibido === false ? '' : 'oculto'}">¿Cuándo llega?<input type="date" data-pt="fecha_llega" data-k="${k}" value="${x.fecha_llega || ''}"></label>
        <button type="button" class="btn-link" data-ptq="${k}">Quitar</button></div>`).join('');
      C.camposPlata($('#v-partes', r));
      $$('[data-pt]', r).forEach((el) => {
        const h = () => {
          const k = +el.dataset.k, campo = el.dataset.pt, x = f.partes[k];
          if (campo === 'valor') x.valor = C.valPlata(el);
          else if (campo === 'recibido') { x.recibido = el.value === 'si'; $(`[data-pt-llega="${k}"]`, r).classList.toggle('oculto', x.recibido); }
          else if (campo === 'modelo') {
            x.modelo_txt = el.value; const n = normalizarModelo(el.value);
            x.modelo = n.reconocido ? n.modelo : el.value.trim().toUpperCase(); x.capacidad = n.capacidad;
            const ay = $(`[data-pt-ayuda="${k}"]`, r);
            ay.textContent = !el.value.trim() ? '' : n.reconocido ? `Se guardará como ${nombreCorto(n.modelo, n.capacidad)}${n.falta_capacidad ? ' · ⚠ Falta la capacidad' : ''}` : 'No reconozco el modelo; se guardará tal cual.';
            ay.className = 'ayuda' + (n.falta_capacidad || !n.reconocido ? ' warn' : '');
          } else x[campo] = campo === 'imei' ? el.value.replace(/\D/g, '') : el.value;
          cambio();
        };
        el.addEventListener('input', h); el.addEventListener('change', h);
      });
      $$('[data-ptq]', r).forEach((b) => b.onclick = () => { f.partes.splice(+b.dataset.ptq, 1); pintarPartes(); cambio(); });
    };
    $('#v-add-parte', r).onclick = () => { f.partes.push({ modelo: '', capacidad: '', color: '', bateria: '', imei: '', valor: null, recibido: true, fecha_llega: '' }); pintarPartes(); cambio(); };

    // ---- cálculos
    const totales = () => {
      const total = f.items.reduce((a, x) => a + (x.precio || 0) * x.cantidad, 0);
      const costo = f.items.reduce((a, x) => a + x.costo * x.cantidad, 0);
      const enCuentas = f.pagos.reduce((a, p) => a + (p.monto || 0), 0);
      const fin = f.financieras.reduce((a, x) => a + (x.monto || 0), 0);
      const partes = f.partes.reduce((a, x) => a + (x.valor || 0), 0);
      const bold = f.pagos.filter((p) => esBold(p.cuenta_id)).reduce((a, p) => a + (p.monto || 0), 0);
      if (!f.comision_manual) f.comision_bold = Math.round(bold * Number(C.S().config.bold_comision) / 100);
      if (!bold) f.comision_bold = 0;
      return { total, costo, enCuentas, fin, partes, bold, pagado: enCuentas + fin + partes, pend: total - enCuentas - fin - partes };
    };
    const pintarResumen = () => {
      const t = totales();
      $('#v-bold', r).innerHTML = t.bold ? `<div class="color-fila"><div class="dos"><label>Comisión Bold (${C.S().config.bold_comision}%)<input data-plata id="v-com" value="${f.comision_bold}"></label>
        <div><p class="ayuda" style="margin-top:34px">Bold te entrega <b>${pesos(t.bold - f.comision_bold)}</b>. La comisión queda como gasto.</p></div></div></div>` : '';
      if (t.bold) { C.camposPlata($('#v-bold', r)); $('#v-com', r).addEventListener('input', (e) => { f.comision_manual = true; f.comision_bold = C.valPlata(e.target) || 0; guardarB(); pintarResumenSolo(); }); }
      pintarResumenSolo();
    };
    const pintarResumenSolo = () => {
      const t = totales();
      const filas = [['Total', pesos(t.total)], ['Pagado ahora', pesos(t.enCuentas)]];
      if (t.fin) filas.push(['Financiera (por cobrar)', pesos(t.fin)]);
      if (t.partes) filas.push(['Parte de pago', pesos(t.partes)]);
      filas.push([t.pend < 0 ? 'Sobra (revisa los pagos)' : 'Queda debiendo', pesos(t.pend)]);
      filas.push(['Ganancia', pesos(t.total - t.costo)]);
      if (f.comision_bold) filas.push(['Comisión Bold', pesos(f.comision_bold)]);
      $('#v-resumen', r).innerHTML = filas.map(([a, b]) => `<div class="fila"><div class="izq">${a}</div><div class="der" ${a.startsWith('Sobra') ? 'style="color:var(--mal)"' : ''}>${b}</div></div>`).join('');
      const pend = $('#v-pend', r);
      if (t.pend > 0) {
        if (!pend.dataset.on) {
          pend.dataset.on = '1';
          pend.innerHTML = `<div class="dos"><label>Fecha de pago de lo pendiente<input type="date" id="v-pf" min="${C.S().hoy}"></label>
            <label>Cuotas<input type="number" id="v-nq" min="1" max="24" inputmode="numeric"></label></div><p class="ayuda" id="v-q-ayuda"></p>`;
          $('#v-pf', r).value = f.pendiente_fecha || ''; $('#v-nq', r).value = f.cuotas || 1;
          $('#v-pf', r).onchange = (e) => { f.pendiente_fecha = e.target.value; cambio(); };
          $('#v-nq', r).oninput = (e) => { f.cuotas = Math.max(1, parseInt(e.target.value, 10) || 1); cambio(); };
        }
        $('#v-q-ayuda', r).textContent = f.cuotas > 1 && f.pendiente_fecha ? `${f.cuotas} cuotas mensuales desde el ${fechaCorta(f.pendiente_fecha)}, de unos ${pesos(Math.round(t.pend / f.cuotas))}` : 'Queda en cuentas por cobrar.';
      } else { pend.innerHTML = ''; delete pend.dataset.on; }
    };
    const guardarB = () => { if (!venta) C.guardarBorrador(clave, { ...f }); };
    const cambio = () => {
      for (const k of ['cliente', 'cedula', 'telefono', 'tipo_cliente', 'origen', 'nota']) f[k] = campo(k).value;
      avisosConfirmados = null; $('#v-guardar', r).textContent = venta ? 'Guardar corrección' : 'Guardar venta';
      $('#v-avisos', r).innerHTML = '';
      f.items.forEach((x, k) => {
        const el = $(`[data-linea="${k}"]`, r); if (!el) return;
        const avs = [`costo ${pesos(x.costo)}`];
        if (x.precio != null) avs.push(`ganancia ${pesos((x.precio - x.costo) * x.cantidad)}`);
        if (x.seccion !== 'accesorio' && x.imei && !imeiValido(x.imei)) avs.push('⚠ IMEI no válido');
        if (x.precio != null && x.precio < x.costo) avs.push('⚠ por debajo del costo');
        el.textContent = avs.join(' · '); el.className = 'ayuda' + (avs.some((a) => a.startsWith('⚠')) ? ' warn' : '');
      });
      pintarResumen(); guardarB();
    };
    r.addEventListener('input', (e) => { if (e.target.name) cambio(); });
    r.addEventListener('change', (e) => { if (e.target.name) cambio(); });
    campo('tipo_cliente').addEventListener('change', () => {
      let cambiado = false;
      for (const x of f.items) if (x.precio_auto && x.modelo) { const p = precioDe(C.S(), x.seccion, x.modelo, x.capacidad, campo('tipo_cliente').value); if (p != null) { x.precio = p; cambiado = true; } }
      if (cambiado) { pintarItems(); cambio(); }
    });

    pintarItems(); pintarPagos(); pintarFins(); pintarPartes(); cambio();
    if (f.partes.length) $$('[data-pt="modelo"]', r).forEach((el) => el.dispatchEvent(new Event('input')));

    // ---- guardar
    const payload = () => {
      const t = totales();
      const cuotas = [];
      if (t.pend > 0 && f.cuotas > 1 && f.pendiente_fecha) {
        const base = Math.floor(t.pend / f.cuotas / 1000) * 1000;
        for (let k = 0; k < f.cuotas; k++) cuotas.push({ fecha: sumarDias(f.pendiente_fecha, 30 * k), monto: k === f.cuotas - 1 ? t.pend - base * (f.cuotas - 1) : base });
      }
      return {
        id: venta?.id, fecha: f.fecha, cliente: f.cliente.trim(), cedula: f.cedula.trim(), telefono: f.telefono.trim(),
        tipo_cliente: f.tipo_cliente, origen: f.origen, nota: f.nota.trim(),
        items: f.items.map((x) => ({ color_id: x.color_id, venta_item_id: x.venta_item_id, nombre: `${x.nombre} ${x.color}`.trim(), imei: x.imei || '', cantidad: x.cantidad, precio: x.precio })),
        pagos: f.pagos.filter((p) => p.monto).map((p) => ({ cuenta_id: p.cuenta_id, monto: p.monto })),
        comision_bold: t.bold ? (f.comision_bold || 0) : 0,
        financieras: f.financieras.filter((x) => x.monto).map((x) => ({ nombre: x.nombre.trim() || 'Financiera', monto: x.monto, fecha: x.fecha || '' })),
        partes: f.partes.filter((x) => x.valor || x.modelo).map(({ modelo_txt, ...x }) => x),
        pendiente_fecha: t.pend > 0 ? f.pendiente_fecha : '', cuotas,
      };
    };
    $('#v-guardar', r).onclick = async (ev) => {
      const btn = ev.currentTarget; const t = totales(); const p = payload();
      // errores que impiden guardar
      if (!p.items.length) return C.toast('Agrega al menos un equipo.', true);
      if (p.items.some((x) => x.precio == null)) return C.toast('Falta el precio de un equipo.', true);
      if (t.pend < 0) return C.toast('Los pagos suman más que el total. Revisa los montos.', true);
      if (t.pend > 0 && !f.pendiente_fecha) { $('#v-pf', r)?.focus(); return C.toast(`Queda debiendo ${pesos(t.pend)}: pon la fecha de pago.`, true); }
      if (f.partes.some((x) => !x.modelo || !x.valor)) return C.toast('Al equipo en parte de pago le falta el modelo o el valor.', true);
      if (f.partes.some((x) => x.recibido === false && !x.fecha_llega)) return C.toast('Pon la fecha en que llega el equipo de parte de pago.', true);
      // avisos (no bloquean): se muestran y hay que tocar de nuevo
      const firma = JSON.stringify(p);
      if (avisosConfirmados !== firma) {
        const avs = [];
        if (!p.cedula || !p.telefono) avs.push(`Falta ${[!p.cedula && 'la cédula', !p.telefono && 'el teléfono'].filter(Boolean).join(' y ')}. La factura quedará marcada "faltan datos".`);
        for (const x of f.items) if (x.seccion !== 'accesorio' && x.imei && !imeiValido(x.imei)) avs.push(`El IMEI ${x.imei} no parece válido.`);
        for (const x of f.partes) if (x.imei && !imeiValido(x.imei)) avs.push(`El IMEI ${x.imei} del equipo recibido no parece válido.`);
        btn.disabled = true; const txt = btn.textContent; btn.innerHTML = '<span class="spinner"></span>Revisando…';
        try {
          const { data, error } = await C.conTiempo(C.sb.rpc('revisar_venta', { p }), 15000);
          if (error) throw new Error(error.message);
          for (const a of data || []) avs.push(a.replace(/\b\d{5,}(\.\d+)?\b/g, (n) => n.length === 15 ? n : pesos(n)));
        } catch (e) { avs.push('No pude revisar IMEI y deudas del cliente (' + C.mensajeError(e).replace('No se guardó: ', '') + ').'); }
        finally { btn.disabled = false; btn.textContent = txt; }
        if (avs.length) {
          avisosConfirmados = firma;
          $('#v-avisos', r).innerHTML = avs.map((a) => `<div class="aviso">${esc(a)}</div>`).join('');
          btn.textContent = 'Guardar de todas formas';
          $('#v-avisos', r).scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
      C.guardar(btn, () => C.rpc('guardar_venta', { p }), {
        borrador: venta ? null : clave,
        alTerminar: async (res) => { clientes = null; diaVentas = p.fecha; const v = await traerVenta(res.venta_id); if (v) verVenta(v); else C.cerrarHoja(); },
      });
    };
  }

  // ===================================================================
  // Pestaña Ventas
  // ===================================================================
  async function traerVenta(id) {
    const { data } = await C.conTiempo(C.sb.from('ventas').select('*, venta_items(*), devoluciones(*)').eq('id', id).maybeSingle(), 15000);
    return data;
  }
  async function vistaVentas(c) {
    c.innerHTML = `<div class="dos" style="align-items:end"><label>Día<input type="date" id="vt-dia" value="${diaVentas}" max="${hoyBogota()}"></label>
      <button class="btn primario" id="vt-nueva">＋ Nueva venta</button></div>
      <label>Buscar<input id="vt-q" placeholder="IMEI, cliente, cédula o número de factura" value="${esc(busqueda)}"></label>
      <div id="vt-lista"><p class="vacio">Cargando…</p></div>`;
    $('#vt-dia', c).onchange = (e) => { diaVentas = e.target.value || hoyBogota(); busqueda = ''; vistaVentas(c); };
    $('#vt-nueva', c).onclick = () => formVenta();
    let t; $('#vt-q', c).oninput = (e) => { clearTimeout(t); t = setTimeout(() => { busqueda = e.target.value.trim(); listar(c); }, 350); };
    listar(c);
  }
  async function listar(c) {
    const box = $('#vt-lista', c); if (!box) return;
    try {
      let q = C.sb.from('ventas').select('*, venta_items(*), devoluciones(*)').order('numero', { ascending: false });
      const b = busqueda;
      if (!b) q = q.eq('fecha', diaVentas);
      else if (/^\d{1,6}$/.test(b)) q = q.or(`numero.eq.${parseInt(b, 10)},cedula.eq.${b}`);
      else if (/^\d{7,}$/.test(b)) {
        const { data: its } = await C.sb.from('venta_items').select('venta_id').ilike('imei', `%${b}%`).limit(50);
        const ids = [...new Set((its || []).map((x) => x.venta_id))];
        q = ids.length ? q.or(`id.in.(${ids.join(',')}),cedula.eq.${b},telefono.eq.${b}`) : q.or(`cedula.eq.${b},telefono.eq.${b}`);
      } else q = q.ilike('cliente', `%${b.replace(/[%,()]/g, ' ')}%`);
      const { data, error } = await C.conTiempo(q.limit(100), 15000);
      if (error) throw new Error(error.message);
      const activas = data.filter((v) => v.estado === 'activa');
      const equipos = activas.reduce((a, v) => a + v.venta_items.filter((x) => x.seccion !== 'accesorio' && !x.devuelto).reduce((s, x) => s + x.cantidad, 0), 0);
      let h = !b ? `<div class="bloque"><div class="fila"><div class="izq">Ventas del ${fechaCorta(diaVentas)}</div><div class="der">${pesos(activas.reduce((a, v) => a + Number(v.total), 0))}</div></div>
        <div class="fila"><div class="izq">Equipos vendidos <span class="det">(sin accesorios)</span></div><div class="der">${equipos}</div></div>
        <div class="fila"><div class="izq">Ganancia bruta</div><div class="der">${pesos(activas.reduce((a, v) => a + Number(v.ganancia), 0))}</div></div></div>` : `<p class="ayuda">${data.length} resultado(s)</p>`;
      h += '<h3>Facturas</h3><div class="bloque">' + (data.length ? data.map((v) => `<button class="fila" data-v="${v.id}"><div class="izq">
        <div class="tit">${num4(v.numero)} · ${esc(v.cliente || 'Sin nombre')}</div>
        <div class="det">${esc(v.venta_items.map((x) => nombreCorto(x.modelo, x.capacidad) + (x.cantidad > 1 ? ' x' + x.cantidad : '')).join(', '))}${b ? ' · ' + fechaCorta(v.fecha) : ' · ' + horaBogota(v.creado)}</div>
        <div>${v.estado === 'anulada' ? '<span class="chip mal">anulada</span>' : ''}${v.faltan_datos && v.estado === 'activa' ? '<span class="chip mal">faltan datos</span>' : ''}${Number(v.pendiente) > 0 && v.estado === 'activa' ? `<span class="chip">debe ${pesos(v.pendiente)}</span>` : ''}${v.devoluciones?.length ? '<span class="chip">devolución/garantía</span>' : ''}</div></div>
        <div class="der" ${v.estado === 'anulada' ? 'style="text-decoration:line-through;opacity:.6"' : ''}>${pesos(v.total)}</div></button>`).join('') : '<div class="vacio">No hay ventas.</div>') + '</div>';
      box.innerHTML = h;
      $$('[data-v]', box).forEach((el) => el.onclick = () => verVenta(data.find((v) => v.id === el.dataset.v)));
    } catch (e) { box.innerHTML = `<p class="error">No pude cargar las ventas: ${esc(C.mensajeError(e).replace('No se guardó: ', ''))}</p>`; }
  }

  // ===================================================================
  // Detalle, factura y acciones
  // ===================================================================
  function textoFactura(v) {
    const cfg = C.S().config, L = [];
    L.push(`*${cfg.nombre}*`, `NIT ${cfg.nit}`, cfg.direccion);
    if (cfg.whatsapp) L.push(`WhatsApp ${cfg.whatsapp}`); if (cfg.instagram) L.push(`Instagram ${cfg.instagram}`);
    L.push('', `*Factura N° ${num4(v.numero)}*${v.estado === 'anulada' ? ' (ANULADA)' : ''}`, `Fecha: ${fechaLarga(v.fecha)}`);
    L.push(`Cliente: ${v.cliente || '—'}`); if (v.cedula) L.push(`Cédula: ${v.cedula}`); if (v.telefono) L.push(`Teléfono: ${v.telefono}`);
    L.push('');
    for (const x of v.venta_items) {
      L.push(`• ${nombreCompleto(x.modelo, x.capacidad)}${x.color ? ' ' + x.color : ''}${x.cantidad > 1 ? ' x' + x.cantidad : ''}: ${pesos(x.precio * x.cantidad)}${x.devuelto ? ' (devuelto)' : ''}`);
      if (x.imei) L.push(`  IMEI ${x.imei}`);
    }
    L.push('', `*Total: ${pesos(v.total)}*`);
    for (const p of v.pagos) L.push(`Pago ${p.cuenta}: ${pesos(p.monto)}`);
    for (const x of v.financieras) L.push(`Financiera ${x.nombre}: ${pesos(x.monto)}`);
    for (const x of v.partes) L.push(`Recibido en parte de pago: ${nombreCompleto(x.modelo, x.capacidad)}${x.color ? ' ' + x.color : ''}: ${pesos(x.valor)}`);
    if (Number(v.pendiente) > 0) L.push(`Saldo pendiente: ${pesos(v.pendiente)}${v.pendiente_fecha ? ' (paga ' + fechaCorta(v.pendiente_fecha) + ')' : ''}`);
    if (cfg.garantia) L.push('', '*Garantía*', cfg.garantia);
    if (cfg.condiciones) L.push('', '*Condiciones*', cfg.condiciones);
    L.push('', '¡Gracias por tu compra!');
    return L.join('\n');
  }

  async function imagenFactura(v) {
    const cfg = C.S().config, W = 1080, P = 64;
    const cv = document.createElement('canvas'); const g = cv.getContext('2d');
    const lineas = []; // [texto, tamaño, peso, color, alinear, espacio]
    const add = (t, s = 34, w = 400, col = '#1a1d23', al = 'left', sp = 12) => lineas.push([t, s, w, col, al, sp]);
    add(cfg.nombre, 60, 800, '#111', 'left', 6); add(`NIT ${cfg.nit}`, 30, 400, '#555', 'left', 4); add(cfg.direccion, 30, 400, '#555', 'left', 4);
    const redes = [cfg.whatsapp && `WhatsApp ${cfg.whatsapp}`, cfg.instagram && `Instagram ${cfg.instagram}`].filter(Boolean).join('  ·  ');
    if (redes) add(redes, 30, 400, '#555', 'left', 4);
    add('', 20); add(`FACTURA N° ${num4(v.numero)}${v.estado === 'anulada' ? '  ·  ANULADA' : ''}`, 44, 800, v.estado === 'anulada' ? '#c62828' : '#1f6feb', 'left', 8);
    add(fechaLarga(v.fecha), 30, 400, '#555');
    add(`Cliente: ${v.cliente || '—'}`, 34, 600, '#111', 'left', 4);
    if (v.cedula || v.telefono) add([v.cedula && `C.C. ${v.cedula}`, v.telefono && `Tel. ${v.telefono}`].filter(Boolean).join('   '), 30, 400, '#555');
    add('—', 20, 400, '#ddd');
    for (const x of v.venta_items) {
      lineas.push([`${nombreCompleto(x.modelo, x.capacidad)}${x.color ? ' ' + x.color : ''}${x.cantidad > 1 ? ' x' + x.cantidad : ''}${x.devuelto ? ' (devuelto)' : ''}`, 36, 600, '#111', 'item', 2, pesos(x.precio * x.cantidad)]);
      if (x.imei) add(`IMEI ${x.imei}`, 28, 400, '#666', 'left', 14);
    }
    add('—', 20, 400, '#ddd');
    lineas.push(['TOTAL', 46, 800, '#111', 'item', 12, pesos(v.total)]);
    for (const p of v.pagos) lineas.push([`Pago ${p.cuenta}`, 30, 400, '#444', 'item', 4, pesos(p.monto)]);
    for (const x of v.financieras) lineas.push([`Financiera ${x.nombre}`, 30, 400, '#444', 'item', 4, pesos(x.monto)]);
    for (const x of v.partes) lineas.push([`Parte de pago: ${nombreCompleto(x.modelo, x.capacidad)}`, 30, 400, '#444', 'item', 4, pesos(x.valor)]);
    if (Number(v.pendiente) > 0) lineas.push([`Saldo pendiente${v.pendiente_fecha ? ' (paga ' + fechaCorta(v.pendiente_fecha) + ')' : ''}`, 32, 700, '#b26a00', 'item', 4, pesos(v.pendiente)]);
    const parrafo = (titulo, txt) => { if (!txt) return; add('', 10); add(titulo, 30, 700, '#111', 'left', 4); for (const l of txt.split('\n')) add(l, 26, 400, '#444', 'wrap', 4); };
    parrafo('Garantía', cfg.garantia); parrafo('Condiciones', cfg.condiciones);
    add('', 10); add('¡Gracias por tu compra!', 32, 600, '#1f6feb', 'center');
    // medir alto (con ajuste de párrafos largos)
    const fuente = (s, w) => `${w} ${s}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
    const partir = (t, s, w) => { g.font = fuente(s, w); const out = []; let cur = ''; for (const pal of t.split(' ')) { const tr = cur ? cur + ' ' + pal : pal; if (g.measureText(tr).width > W - 2 * P && cur) { out.push(cur); cur = pal; } else cur = tr; } out.push(cur); return out; };
    let H = P; for (const [t, s, w, , al, sp] of lineas) H += (al === 'wrap' ? partir(t, s, w).length : 1) * s * 1.3 + sp;
    cv.width = W; cv.height = Math.ceil(H + P);
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, cv.height);
    let y = P;
    for (const [t, s, w, col, al, sp, der] of lineas) {
      g.font = fuente(s, w); g.fillStyle = col; g.textBaseline = 'top';
      if (t === '—') { g.fillStyle = '#e3e6ea'; g.fillRect(P, y + s / 2, W - 2 * P, 2); y += s * 1.3 + sp; continue; }
      if (al === 'wrap') { for (const l of partir(t, s, w)) { g.fillText(l, P, y); y += s * 1.3; } y += sp; continue; }
      if (al === 'center') { g.textAlign = 'center'; g.fillText(t, W / 2, y); g.textAlign = 'left'; }
      else if (al === 'item') { g.fillText(t, P, y, W - 2 * P - 300); g.textAlign = 'right'; g.fillText(der, W - P, y); g.textAlign = 'left'; }
      else g.fillText(t, P, y, W - 2 * P);
      y += s * 1.3 + sp;
    }
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
    const archivo = new File([blob], `Factura ${num4(v.numero)} ${cfg.nombre}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [archivo] })) {
      try { await navigator.share({ files: [archivo], title: `Factura ${num4(v.numero)}` }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = archivo.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    C.toast('Factura descargada como imagen ✓');
  }

  function enviarWhatsApp(v) {
    const txt = textoFactura(v);
    let tel = (v.telefono || '').replace(/\D/g, '');
    if (tel.length === 10) tel = '57' + tel;
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(txt)}`, '_blank');
  }

  function verVenta(v) {
    const anulada = v.estado === 'anulada';
    const devs = v.devoluciones || [];
    const r = C.abrirHoja(`Factura ${num4(v.numero)}`, `
      ${anulada ? `<div class="aviso mal">Factura anulada${v.anulada_motivo ? ': ' + esc(v.anulada_motivo) : ''}. Conserva su número.</div>` : ''}
      ${v.faltan_datos && !anulada ? '<div class="aviso">Faltan datos del cliente (cédula o teléfono).<br><button class="btn grande" id="vv-datos">Completar datos</button></div>' : ''}
      <pre class="nota">${esc(textoFactura(v).replace(/\*/g, ''))}</pre>
      <p class="ayuda">Registrada por ${esc(v.usuario)} · ${horaBogota(v.creado)}${v.editada ? ' · corregida' : ''} · Ganancia ${pesos(v.ganancia)}${Number(v.comision_bold) ? ' · Comisión Bold ' + pesos(v.comision_bold) : ''}${v.origen ? ' · Llegó por ' + esc(v.origen) : ''} · ${v.tipo_cliente === 'mayor' ? 'Por mayor' : 'Detal'}</p>
      ${devs.length ? `<h3>Devoluciones y garantías</h3><div class="bloque">${devs.map((d) => { const it = v.venta_items.find((x) => x.id === d.venta_item_id); return `<div class="fila"><div class="izq"><div class="tit">${d.tipo === 'devolucion' ? 'Devolución' : 'Garantía'}: ${esc(it ? nombreCorto(it.modelo, it.capacidad) + ' ' + it.color : '')}</div><div class="det">${fechaCorta(d.fecha)}${d.descripcion ? ' · ' + esc(d.descripcion) : ''}</div></div><div class="der">${Number(d.monto) ? pesos(d.monto) : ''}</div></div>`; }).join('')}</div>` : ''}
      <div class="menu-mas">
        <button class="btn" id="vv-img">🖼 Factura en imagen</button>
        <button class="btn" id="vv-wa">WhatsApp</button>
        <button class="btn" id="vv-copiar">Copiar texto</button>
        ${!anulada ? `<button class="btn" id="vv-dev">Devolución o garantía</button>
        <button class="btn" id="vv-corr" ${devs.length ? 'disabled' : ''}>Corregir</button>
        <button class="btn peligro" id="vv-anular" ${devs.length ? 'disabled' : ''}>Anular</button>` : ''}
      </div>
      ${devs.length && !anulada ? '<p class="ayuda">Con devoluciones o garantías registradas ya no se puede corregir ni anular.</p>' : ''}`);
    $('#vv-img', r).onclick = () => imagenFactura(v).catch((e) => C.toast('No pude crear la imagen: ' + e.message, true));
    $('#vv-wa', r).onclick = () => enviarWhatsApp(v);
    $('#vv-copiar', r).onclick = () => C.copiar(textoFactura(v));
    if ($('#vv-datos', r)) $('#vv-datos', r).onclick = () => formDatos(v);
    if (anulada) return;
    $('#vv-dev', r).onclick = () => formDevolucion(v);
    if (!devs.length) {
      $('#vv-corr', r).onclick = () => formVenta(v);
      $('#vv-anular', r).onclick = () => formAnular(v);
    }
  }

  function formDatos(v) {
    const r = C.abrirHoja(`Completar datos · ${num4(v.numero)}`, `
      <label>Nombre<input name="cliente" value="${esc(v.cliente)}"></label>
      <div class="dos"><label>Cédula<input name="cedula" inputmode="numeric" value="${esc(v.cedula)}"></label><label>Teléfono<input name="telefono" inputmode="tel" value="${esc(v.telefono)}"></label></div>
      <label>¿De dónde llegó?<select name="origen"><option value="">—</option>${ORIGENES.map((o) => `<option ${o === v.origen ? 'selected' : ''}>${o}</option>`).join('')}</select></label>
      <button class="btn primario grande" id="g">Guardar</button>`);
    $('#g', r).onclick = (ev) => {
      const p = Object.fromEntries($$('[name]', r).map((x) => [x.name, x.value.trim()]));
      C.guardar(ev.currentTarget, () => C.rpc('completar_datos_venta', { p_id: v.id, p }), { alTerminar: async () => { clientes = null; const n = await traerVenta(v.id); n ? verVenta(n) : C.cerrarHoja(); } });
    };
  }

  function formAnular(v) {
    const conAbono = Number(v.pendiente) > 0;
    const r = C.abrirHoja(`Anular factura ${num4(v.numero)}`, `
      <p>Al anular, la factura conserva su número y todo vuelve a como estaba:</p>
      <ul class="ayuda" style="margin:0 0 8px 18px;padding:0">
        <li>Los equipos vuelven al inventario.</li>
        <li>La plata recibida sale de ${esc(v.pagos.map((p) => `${p.cuenta} (${pesos(p.monto)})`).join(', ') || 'ninguna cuenta')}.</li>
        ${Number(v.comision_bold) ? `<li>La comisión de Bold (${pesos(v.comision_bold)}) se borra de los gastos.</li>` : ''}
        ${v.partes.length ? '<li>El equipo recibido en parte de pago sale del inventario.</li>' : ''}
        ${conAbono || v.financieras.length ? '<li>Se borran las cuentas por cobrar de esta factura. Si el cliente ya había abonado algo, queda como deuda para devolvérselo.</li>' : ''}
      </ul>
      <label>Motivo<input name="motivo" placeholder="Ej: el cliente se arrepintió"></label>
      <button class="btn peligro grande" id="g">Anular factura ${num4(v.numero)}</button>`);
    $('#g', r).onclick = (ev) => C.guardar(ev.currentTarget, () => C.rpc('anular_venta', { p_id: v.id, p_motivo: $('[name="motivo"]', r).value.trim() }), {
      alTerminar: async (res) => { if (Number(res?.abonos_a_devolver) > 0) C.toast(`Anulada. El cliente había abonado ${pesos(res.abonos_a_devolver)}: quedó en Deudas para devolvérselo.`, false, 8000); const n = await traerVenta(v.id); n ? verVenta(n) : C.cerrarHoja(); },
    });
  }

  function formDevolucion(v) {
    const S = C.S();
    const items = v.venta_items.filter((x) => !x.devuelto);
    if (!items.length) return C.toast('Todos los equipos de esta factura ya fueron devueltos.');
    const r = C.abrirHoja(`Devolución o garantía · ${num4(v.numero)}`, `
      <label>Equipo<select name="item">${items.map((x) => `<option value="${x.id}">${esc(nombreCorto(x.modelo, x.capacidad))} ${esc(x.color)}${x.cantidad > 1 ? ' x' + x.cantidad : ''} · ${pesos(x.precio * x.cantidad)}${x.imei ? ' · ' + x.imei : ''}</option>`).join('')}</select></label>
      <label>¿Qué pasó?<select name="tipo"><option value="devolucion">Devolución: el cliente lo regresa</option><option value="garantia">Garantía: el equipo tiene una falla</option></select></label>
      <div data-solo="devolucion">
        <label>¿A qué sección vuelve?<select name="seccion_regreso"><option value="">La misma de donde salió</option><option value="usado">Usados</option><option value="nuevo">Nuevos</option><option value="accesorio">Accesorios</option></select></label>
        <label>Plata que le devuelves<input name="monto" data-plata></label>
        <p class="ayuda" id="d-ayuda"></p>
        <label>Sale de la cuenta<select name="cuenta_id"><option value="">—</option>${S.cuentas.map((c) => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('')}</select></label>
      </div>
      <div data-solo="garantia" class="oculto">
        <label>¿Le entregas otro equipo a cambio?<select name="cambio"><option value="no">No, el suyo queda en revisión</option><option value="si">Sí, le doy otro del inventario</option></select></label>
        <p class="ayuda" id="g-ayuda">El equipo queda en Garantías a nombre del cliente. Como sigue siendo de él, no suma al patrimonio.</p>
        <div id="g-rep" class="oculto"><label>Equipo que le entregas<select name="reemplazo"></select></label>
          <label>IMEI del equipo que le entregas<input name="rep_imei" inputmode="numeric"></label></div>
      </div>
      <label>Descripción<input name="descripcion" placeholder="Ej: no carga, pantalla rayada…"></label>
      <button class="btn primario grande" id="g">Guardar</button>`);
    C.camposPlata(r);
    const q = (n) => $(`[name="${n}"]`, r);
    const pend = Number(v.pendiente) > 0 ? Number(v.pendiente) : 0;
    const act = () => {
      const tipo = q('tipo').value; const it = items.find((x) => x.id === q('item').value);
      $$('[data-solo]', r).forEach((el) => el.classList.toggle('oculto', el.dataset.solo !== tipo));
      if (tipo === 'devolucion') {
        if (!q('monto').dataset.tocado) { q('monto').value = pesos(it.precio * it.cantidad).replace('$', ''); }
        $('#d-ayuda', r).textContent = pend ? 'Si el cliente aún debe en esta factura, primero se descuenta de lo que debe; lo demás sale de la cuenta.' : '';
      } else {
        const si = q('cambio').value === 'si';
        $('#g-rep', r).classList.toggle('oculto', !si);
        $('#g-ayuda', r).textContent = si ? 'El equipo dañado entra a Garantías con su costo (para reclamarlo al proveedor) y el que le das sale del inventario.' : 'El equipo queda en Garantías a nombre del cliente. Como sigue siendo de él, no suma al patrimonio.';
        const opts = [];
        for (const i of S.inventario) if (['nuevo', 'usado'].includes(i.seccion)) for (const c of i.colores) if (c.cantidad > 0) opts.push(`<option value="${c.id}" ${i.modelo === it.modelo && i.capacidad === it.capacidad && c.color === it.color ? 'selected' : ''}>${esc(nombreCorto(i.modelo, i.capacidad))} ${esc(c.color)} (${({ nuevo: 'nuevo', usado: 'usado' })[i.seccion]}, quedan ${c.cantidad})</option>`);
        if (!q('reemplazo').options.length) q('reemplazo').innerHTML = opts.join('') || '<option value="">No hay equipos en inventario</option>';
      }
    };
    q('monto').addEventListener('input', () => { q('monto').dataset.tocado = '1'; });
    r.addEventListener('change', act); act();
    $('#g', r).onclick = (ev) => {
      const tipo = q('tipo').value;
      const p = { venta_item_id: q('item').value, tipo, descripcion: q('descripcion').value.trim() };
      if (tipo === 'devolucion') {
        p.monto = C.valPlata(q('monto')) || 0; p.cuenta_id = q('cuenta_id').value; p.seccion_regreso = q('seccion_regreso').value;
        if (p.monto > pend && !p.cuenta_id) return C.toast('Elige de qué cuenta sale la plata que devuelves.', true);
      } else if (q('cambio').value === 'si') {
        if (!q('reemplazo').value) return C.toast('No hay equipo para entregar a cambio.', true);
        p.reemplazo = { color_id: q('reemplazo').value, imei: q('rep_imei').value.replace(/\D/g, '') };
      }
      C.guardar(ev.currentTarget, () => C.rpc('registrar_devolucion', { p }), { alTerminar: async () => { const n = await traerVenta(v.id); n ? verVenta(n) : C.cerrarHoja(); } });
    };
  }

  return { formVenta, vistaVentas, verVenta, ofrecerBorrador: () => formVenta(null, true) };
}
