// Etapa 5 · Pestaña Mes: resumen, gastos por categoría y compromisos fijos
import { pesos, esc } from './util.js?v=8';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (m) => { const [a, n] = m.split('-').map(Number); return `${MESES[n - 1]} ${a}`; };

export function instalarMes(C) {
  let mes = null;
  let ultimo = null;

  function comparar(act, ant, invertir = false) {
    if (!ant && !act) return '';
    if (!ant) return '<span class="det">sin datos del mes anterior</span>';
    const p = Math.round(((act - ant) / Math.abs(ant)) * 100);
    const bueno = invertir ? p <= 0 : p >= 0;
    return `<span class="det" style="color:${p === 0 ? 'var(--sub)' : bueno ? 'var(--ok)' : 'var(--mal)'}">${p > 0 ? '▲' : p < 0 ? '▼' : '='} ${Math.abs(p)}% vs mes anterior</span>`;
  }

  async function vistaMes(c) {
    const S = C.S(); mes = mes || S.hoy.slice(0, 7);
    c.innerHTML = `<label>Mes<input type="month" id="m-mes" value="${mes}" max="${S.hoy.slice(0, 7)}"></label><div id="m-cont"><p class="vacio">Cargando…</p></div>`;
    $('#m-mes', c).onchange = (e) => { mes = e.target.value || S.hoy.slice(0, 7); vistaMes(c); };
    try {
      const { data, error } = await C.conTiempo(C.sb.rpc('resumen_mes', { p_mes: mes }), 15000);
      if (error) throw new Error(error.message);
      ultimo = data; pintar(c, data);
    } catch (e) { $('#m-cont', c).innerHTML = `<p class="error">No pude cargar el mes: ${esc(C.mensajeError(e).replace('No se guardó: ', ''))}</p>`; }
  }

  function pintar(c, d) {
    const a = d.actual, b = d.anterior, S = C.S(); const esActual = mes === S.hoy.slice(0, 7);
    const fila = (t, v, ant, inv, fmt = pesos) => `<div class="fila"><div class="izq"><div class="tit">${t}</div>${comparar(Number(v), Number(ant), inv)}</div><div class="der">${fmt(v)}</div></div>`;
    let h = `<h3>Resumen de ${nombreMes(mes)}</h3><div class="bloque">
      ${fila('Ventas', a.ventas, b.ventas)}
      ${fila(`Equipos vendidos <span class="det">(${a.facturas} ${a.facturas == 1 ? 'factura' : 'facturas'} · ${a.accesorios} accesorios aparte)</span>`, a.equipos, b.equipos, false, (x) => String(x))}
      ${fila('Ganancia bruta', a.ganancia_bruta, b.ganancia_bruta)}
      ${fila('Gastos', a.gastos, b.gastos, true)}
      ${Number(a.otros_ingresos) || Number(b.otros_ingresos) ? fila('Otros ingresos', a.otros_ingresos, b.otros_ingresos) : ''}
      <div class="fila"><div class="izq"><div class="tit" style="font-size:18px">Ganancia neta</div>${comparar(Number(a.ganancia_neta), Number(b.ganancia_neta))}</div><div class="der" style="font-size:20px;color:${Number(a.ganancia_neta) < 0 ? 'var(--mal)' : 'var(--ok)'}">${pesos(a.ganancia_neta)}</div></div>
    </div>
    <p class="ayuda">Ganancia bruta = precio de venta − costo de lo vendido (sin devoluciones). Ganancia neta = bruta − gastos${Number(a.otros_ingresos) ? ' + otros ingresos' : ''}.</p>`;
    // gastos por categoría
    const tg = Number(a.gastos);
    h += `<h3>Gastos por categoría</h3><div class="bloque">${a.gastos_categoria.length ? a.gastos_categoria.map((g) => {
      const p = tg ? Math.round((g.total / tg) * 100) : 0;
      return `<div class="fila" style="display:block"><div style="display:flex;justify-content:space-between"><span class="tit">${esc(g.categoria)}</span><b>${pesos(g.total)} · ${p}%</b></div>
        <div style="height:8px;background:var(--chip);border-radius:4px;margin-top:6px"><div style="height:8px;width:${p}%;background:var(--pri);border-radius:4px"></div></div></div>`;
    }).join('') : '<div class="vacio">Sin gastos este mes.</div>'}</div>`;
    // compromisos
    const ks = d.compromisos;
    const dia = Number(S.hoy.slice(8, 10));
    const pend = ks.filter((k) => !k.pago);
    h += `<div class="cab-sec"><h3>Compromisos fijos</h3><span class="total-sec">${pend.length ? `faltan ${pesos(pend.reduce((s, k) => s + Number(k.monto), 0))}` : ks.length ? 'todo pagado' : ''}</span></div><div class="bloque">`;
    h += ks.length ? ks.map((k) => {
      const cuotas = k.cuotas_total ? ` · cuota ${Math.min(k.cuotas_pagadas + (k.pago ? 0 : 1), k.cuotas_total)} de ${k.cuotas_total}` : '';
      const quedan = k.tipo === 'deuda' && k.deuda ? ` · debes ${pesos(k.deuda.saldo)}` : '';
      let estado;
      if (k.pago) estado = `<span class="chip" style="color:var(--ok)">✓ pagado ${pesos(k.pago.monto)}</span>`;
      else if (esActual && k.dia < dia) estado = `<span class="chip mal">vencido el ${k.dia}</span>`;
      else if (esActual && k.dia === dia) estado = '<span class="chip mal">vence hoy</span>';
      else estado = `<span class="chip">día ${k.dia}</span>`;
      const terminado = k.cuotas_total && k.cuotas_pagadas >= k.cuotas_total && !k.pago;
      return `<div class="fila"><div class="izq"><div class="tit">${esc(k.nombre)}</div>
        <div class="det">${k.tipo === 'deuda' ? 'Abono a ' + esc(k.deuda?.acreedor || 'deuda') : esc(k.categoria)}${cuotas}${quedan}</div><div>${estado}${terminado ? '<span class="chip">cuotas completas</span>' : ''}</div></div>
        <div class="der">${pesos(k.monto)}<div style="margin-top:6px">${!k.pago && !terminado && k.activo ? `<button class="btn" data-pagar="${k.id}" style="min-height:40px;padding:6px 12px">Pagar</button>` : ''}
        ${k.activo ? `<button class="btn-link" data-editar="${k.id}">Editar</button>` : ''}</div></div></div>`;
    }).join('') : '<div class="vacio">Agrega arriendo, nómina, créditos… para verlos cada mes.</div>';
    h += `<button class="fila btn-link" id="m-nuevo">＋ Agregar compromiso fijo</button></div>`;
    $('#m-cont', c).innerHTML = h;
    $('#m-nuevo', c).onclick = () => formCompromiso(null, c);
    $$('[data-pagar]', c).forEach((b) => b.onclick = () => formPagar(ks.find((k) => k.id === b.dataset.pagar), c));
    $$('[data-editar]', c).forEach((b) => b.onclick = () => formCompromiso(ks.find((k) => k.id === b.dataset.editar), c));
  }

  function formCompromiso(k, c) {
    const S = C.S();
    const cats = S.categorias.filter((x) => !x.sistema);
    const r = C.abrirHoja(k ? 'Editar compromiso' : 'Nuevo compromiso fijo', `
      <label>Nombre<input name="nombre" value="${esc(k?.nombre || '')}" placeholder="Ej: Arriendo local, Nómina, Crédito Bancolombia"></label>
      <label>¿Qué es?<select name="tipo"><option value="gasto" ${k?.tipo !== 'deuda' ? 'selected' : ''}>Un gasto del mes (arriendo, nómina, servicios…)</option><option value="deuda" ${k?.tipo === 'deuda' ? 'selected' : ''}>Cuota de un crédito que ya está en Deudas</option></select></label>
      <label data-t="gasto">Categoría<select name="categoria">${cats.map((x) => `<option ${x.nombre === k?.categoria ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></label>
      <label data-t="deuda">Deuda<select name="deuda_id">${S.deudas.length ? S.deudas.map((x) => `<option value="${x.id}" ${x.id === k?.deuda_id ? 'selected' : ''}>${esc(x.acreedor)} · ${pesos(x.saldo)}</option>`).join('') : '<option value="">Primero registra el crédito en Deudas</option>'}</select></label>
      <div class="dos"><label>Monto mensual<input name="monto" data-plata value="${k?.monto ?? ''}"></label><label>Día de pago<input type="number" name="dia" min="1" max="31" inputmode="numeric" value="${k?.dia ?? ''}"></label></div>
      <div class="dos"><label>Cuotas en total <span class="etapa">opcional</span><input type="number" name="cuotas_total" min="1" inputmode="numeric" value="${k?.cuotas_total ?? ''}"></label>
        <label>Cuotas ya pagadas<input type="number" name="cuotas_pagadas" min="0" inputmode="numeric" value="${k?.cuotas_pagadas ?? 0}"></label></div>
      <label>Se paga normalmente desde<select name="cuenta_id"><option value="">—</option>${S.cuentas.map((x) => `<option value="${x.id}" ${x.id === k?.cuenta_id ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></label>
      <button class="btn primario grande" id="g">Guardar</button>
      ${k ? '<button class="btn peligro grande" id="del">Quitar este compromiso</button>' : ''}`);
    C.camposPlata(r);
    const act = () => { const t = $('[name="tipo"]', r).value; $$('[data-t]', r).forEach((el) => el.classList.toggle('oculto', el.dataset.t !== t)); };
    $('[name="tipo"]', r).onchange = act; act();
    const recargar = () => { C.cerrarHoja(); vistaMes(c); };
    $('#g', r).onclick = (ev) => {
      const p = Object.fromEntries($$('[name]', r).map((x) => [x.name, x.value.trim()]));
      p.monto = C.valPlata($('[name="monto"]', r)); p.id = k?.id;
      if (p.tipo === 'gasto') p.deuda_id = ''; else p.categoria = '';
      const dia = parseInt(p.dia, 10); if (!(dia >= 1 && dia <= 31)) return C.toast('Pon el día de pago (1 a 31).', true);
      C.guardar(ev.currentTarget, () => C.rpc('guardar_compromiso', { p }), { alTerminar: recargar });
    };
    if (k) $('#del', r).onclick = (ev) => confirm(`¿Quitar "${k.nombre}" de los compromisos fijos? Los pagos ya hechos se conservan.`) && C.guardar(ev.currentTarget, () => C.rpc('quitar_compromiso', { p_id: k.id }), { alTerminar: recargar });
  }

  function formPagar(k, c) {
    const S = C.S();
    const r = C.abrirHoja(`Pagar ${k.nombre}`, `
      <p class="ayuda">${k.tipo === 'deuda' ? `Se abona a la deuda con ${esc(k.deuda?.acreedor || '')}.` : `Queda como gasto en ${esc(k.categoria)}.`} Mes: ${nombreMes(mes)}.</p>
      <label>Monto<input name="monto" data-plata value="${k.monto}"></label>
      <label>Sale de<select name="cuenta_id">${S.cuentas.map((x) => `<option value="${x.id}" ${x.id === k.cuenta_id ? 'selected' : ''}>${esc(x.nombre)} · ${pesos(x.saldo)}</option>`).join('')}</select></label>
      <label>Fecha<input type="date" name="fecha" value="${S.hoy}" max="${S.hoy}"></label>
      <button class="btn primario grande" id="g">Pagar</button>`);
    C.camposPlata(r);
    $('#g', r).onclick = (ev) => C.guardar(ev.currentTarget, () => C.rpc('pagar_compromiso', { p: { compromiso_id: k.id, mes, monto: C.valPlata($('[name="monto"]', r)), cuenta_id: $('[name="cuenta_id"]', r).value, fecha: $('[name="fecha"]', r).value } }),
      { alTerminar: () => { C.cerrarHoja(); vistaMes(c); } });
  }

  // Texto del mes para la pestaña Nota
  function textoMes() {
    if (!ultimo) return '';
    const a = ultimo.actual;
    const L = [`RESUMEN ${nombreMes(a.mes).toUpperCase()}`, `Ventas: ${pesos(a.ventas)} (${a.facturas} facturas)`, `Equipos vendidos: ${a.equipos}`,
      `Ganancia bruta: ${pesos(a.ganancia_bruta)}`, `Gastos: ${pesos(a.gastos)}`];
    for (const g of a.gastos_categoria) L.push(`  ${g.categoria}: ${pesos(g.total)}`);
    if (Number(a.otros_ingresos)) L.push(`Otros ingresos: ${pesos(a.otros_ingresos)}`);
    L.push(`Ganancia neta: ${pesos(a.ganancia_neta)}`);
    return L.join('\n');
  }

  return { vistaMes, textoMes };
}
