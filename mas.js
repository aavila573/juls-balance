// Etapa 4 · Botón "Más": plata que entra y sale sin ser venta ni compra, y cuadre de caja.
import { pesos, sumarDias, fechaCorta, horaBogota, esc } from './util.js?v=7';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function instalarMas(C) {
  const S = () => C.S();
  const optCuentas = (sel) => S().cuentas.map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.nombre)} · ${pesos(c.saldo)}</option>`).join('');
  const val = (r, n) => $(`[name="${n}"]`, r)?.value?.trim() ?? '';
  const plata = (r, n) => C.valPlata($(`[name="${n}"]`, r));
  const listo = { alTerminar: () => C.cerrarHoja() };

  // ---------- Pagar deuda ----------
  function formPagarDeuda(preId = null) {
    const ds = S().deudas;
    if (!ds.length) return C.toast('No tienes deudas pendientes.');
    const r = C.abrirHoja('Pagar deuda', `
      <label>¿A quién le pagas?<select name="deuda_id">${ds.map((d) => `<option value="${d.id}" ${d.id === preId ? 'selected' : ''}>${esc(d.acreedor)} · debes ${pesos(d.saldo)}${d.concepto ? ' · ' + esc(d.concepto) : ''}</option>`).join('')}</select></label>
      <label>Cuánto pagas<input name="monto" data-plata></label>
      <label>Sale de<select name="cuenta_id">${optCuentas(S().cuentas.find((c) => c.tipo === 'banco')?.id)}</select></label>
      <label>Nota<input name="nota"></label>
      <p class="ayuda" id="pd-ayuda"></p>
      <button class="btn primario grande" id="g">Guardar pago</button>`);
    C.camposPlata(r);
    const act = () => { const d = ds.find((x) => x.id === val(r, 'deuda_id')); const m = plata(r, 'monto') || 0; $('#pd-ayuda', r).textContent = m ? (m >= d.saldo ? 'Queda saldada.' : `Queda debiendo ${pesos(d.saldo - m)}.`) : ''; };
    const llenar = () => { const d = ds.find((x) => x.id === val(r, 'deuda_id')); $('[name="monto"]', r).value = pesos(d.saldo).replace('$', ''); act(); };
    $('[name="deuda_id"]', r).onchange = llenar; r.addEventListener('input', act); llenar();
    $('#g', r).onclick = (ev) => C.guardar(ev.currentTarget, () => C.rpc('pagar_deuda', { p: { deuda_id: val(r, 'deuda_id'), cuenta_id: val(r, 'cuenta_id'), monto: plata(r, 'monto'), nota: val(r, 'nota') } }), listo);
  }

  // ---------- Recibir préstamo o anticipo ----------
  function formRecibirPrestamo() {
    const r = C.abrirHoja('Recibir préstamo o anticipo', `
      <label>¿Qué es?<select name="tipo"><option value="prestamo">Préstamo que me hacen</option><option value="anticipo">Anticipo de un cliente</option></select></label>
      <label>¿De quién?<input name="acreedor"></label>
      <label>Monto<input name="monto" data-plata></label>
      <label>Entra a<select name="cuenta_id">${optCuentas()}</select></label>
      <div class="dos"><label>Fecha para devolver<input type="date" name="fecha_pago"></label><label>Concepto<input name="concepto" placeholder="Opcional"></label></div>
      <p class="ayuda">Queda en Deudas hasta que lo devuelvas (o entregues lo que se anticipó).</p>
      <button class="btn primario grande" id="g">Guardar</button>`);
    C.camposPlata(r);
    $('#g', r).onclick = (ev) => C.guardar(ev.currentTarget, () => C.rpc('recibir_prestamo', { p: { tipo: val(r, 'tipo'), acreedor: val(r, 'acreedor'), monto: plata(r, 'monto'), cuenta_id: val(r, 'cuenta_id'), fecha_pago: val(r, 'fecha_pago'), concepto: val(r, 'concepto') } }), listo);
  }

  // ---------- Prestar plata ----------
  function formPrestar() {
    const r = C.abrirHoja('Prestar plata', `
      <label>¿A quién?<input name="persona"></label>
      <div class="dos"><label>Teléfono<input name="telefono" inputmode="tel"></label><label>Monto<input name="monto" data-plata></label></div>
      <label>Sale de<select name="cuenta_id">${optCuentas()}</select></label>
      <div class="dos"><label>Fecha de pago<input type="date" name="fecha_pago"></label><label>Cuotas<input type="number" name="cuotas" min="1" max="24" value="1" inputmode="numeric"></label></div>
      <p class="ayuda" id="pr-ayuda">Queda en Por cobrar.</p>
      <button class="btn primario grande" id="g">Guardar</button>`);
    C.camposPlata(r);
    const cuotas = () => {
      const n = Math.max(1, parseInt(val(r, 'cuotas'), 10) || 1), m = plata(r, 'monto') || 0, f = val(r, 'fecha_pago');
      if (n < 2 || !f || !m) return [];
      const base = Math.floor(m / n / 1000) * 1000;
      return Array.from({ length: n }, (_, k) => ({ fecha: sumarDias(f, 30 * k), monto: k === n - 1 ? m - base * (n - 1) : base }));
    };
    r.addEventListener('input', () => { const q = cuotas(); $('#pr-ayuda', r).textContent = q.length ? `${q.length} cuotas de unos ${pesos(q[0].monto)} desde el ${fechaCorta(q[0].fecha)}. Queda en Por cobrar.` : 'Queda en Por cobrar.'; });
    $('#g', r).onclick = (ev) => C.guardar(ev.currentTarget, () => C.rpc('prestar_plata', { p: { persona: val(r, 'persona'), telefono: val(r, 'telefono'), monto: plata(r, 'monto'), cuenta_id: val(r, 'cuenta_id'), fecha_pago: val(r, 'fecha_pago'), cuotas: cuotas() } }), listo);
  }

  // ---------- Traslado ----------
  function formTraslado() {
    const cs = S().cuentas;
    const r = C.abrirHoja('Traslado entre cuentas', `
      <div class="dos"><label>Desde<select name="desde">${optCuentas(cs[0]?.id)}</select></label><label>Hacia<select name="hacia">${optCuentas(cs[1]?.id)}</select></label></div>
      <label>Monto<input name="monto" data-plata></label>
      <label>Nota<input name="nota" placeholder="Ej: consignación del efectivo"></label>
      <button class="btn primario grande" id="g">Guardar traslado</button>`);
    C.camposPlata(r);
    $('#g', r).onclick = (ev) => {
      if (val(r, 'desde') === val(r, 'hacia')) return C.toast('Elige dos cuentas distintas.', true);
      C.guardar(ev.currentTarget, () => C.rpc('trasladar', { p: { desde: val(r, 'desde'), hacia: val(r, 'hacia'), monto: plata(r, 'monto'), nota: val(r, 'nota') } }), listo);
    };
  }

  // ---------- Cruce de cuentas ----------
  function formCruce() {
    const rs = S().por_cobrar, ds = S().deudas;
    if (!rs.length || !ds.length) return C.toast('Para cruzar necesitas tener alguien que te deba y alguien a quien le debas.');
    const r = C.abrirHoja('Cruce de cuentas', `
      <p class="ayuda">Cuando alguien te debe y tú también le debes, se descuenta de los dos lados sin mover plata.</p>
      <label>Me debe<select name="cobro_id">${rs.map((x) => `<option value="${x.id}">${esc(x.persona)} · ${pesos(x.saldo)}</option>`).join('')}</select></label>
      <label>Le debo<select name="deuda_id">${ds.map((x) => `<option value="${x.id}">${esc(x.acreedor)} · ${pesos(x.saldo)}</option>`).join('')}</select></label>
      <label>Monto a cruzar<input name="monto" data-plata></label>
      <p class="ayuda" id="cr-ayuda"></p>
      <button class="btn primario grande" id="g">Guardar cruce</button>`);
    C.camposPlata(r);
    const sug = () => {
      const a = rs.find((x) => x.id === val(r, 'cobro_id')), b = ds.find((x) => x.id === val(r, 'deuda_id'));
      $('[name="monto"]', r).value = pesos(Math.min(a.saldo, b.saldo)).replace('$', '');
      $('#cr-ayuda', r).textContent = a.persona.trim().toLowerCase() !== b.acreedor.trim().toLowerCase() ? '⚠ Son personas distintas. Revisa que el cruce esté acordado.' : '';
    };
    // si hay una misma persona en los dos lados, se propone
    const par = rs.map((a) => [a, ds.find((b) => b.acreedor.trim().toLowerCase() === a.persona.trim().toLowerCase())]).find(([, b]) => b);
    if (par) { $('[name="cobro_id"]', r).value = par[0].id; $('[name="deuda_id"]', r).value = par[1].id; }
    r.addEventListener('change', sug); sug();
    $('#g', r).onclick = (ev) => C.guardar(ev.currentTarget, () => C.rpc('cruzar_cuentas', { p: { cobro_id: val(r, 'cobro_id'), deuda_id: val(r, 'deuda_id'), monto: plata(r, 'monto') } }), listo);
  }

  // ---------- Gasto del local ----------
  function formGasto() {
    const cats = S().categorias.filter((c) => !c.sistema);
    const r = C.abrirHoja('Gasto del local', `
      <label>Categoría<select name="categoria">${cats.map((c) => `<option>${esc(c.nombre)}</option>`).join('')}<option value="__otra">Otra categoría…</option></select></label>
      <label class="oculto" id="g-otra">Nombre de la categoría nueva<input name="otra"></label>
      <label>Monto<input name="monto" data-plata></label>
      <label>Sale de<select name="cuenta_id">${optCuentas()}</select></label>
      <div class="dos"><label>Fecha<input type="date" name="fecha" value="${S().hoy}" max="${S().hoy}"></label><label>Descripción<input name="descripcion" placeholder="Ej: arriendo diciembre"></label></div>
      <button class="btn primario grande" id="g">Guardar gasto</button>`);
    C.camposPlata(r);
    $('[name="categoria"]', r).onchange = (e) => $('#g-otra', r).classList.toggle('oculto', e.target.value !== '__otra');
    $('#g', r).onclick = (ev) => {
      const cat = val(r, 'categoria') === '__otra' ? val(r, 'otra') : val(r, 'categoria');
      if (!cat) return C.toast('Escribe el nombre de la categoría.', true);
      C.guardar(ev.currentTarget, () => C.rpc('registrar_gasto', { p: { categoria: cat, monto: plata(r, 'monto'), cuenta_id: val(r, 'cuenta_id'), fecha: val(r, 'fecha'), descripcion: val(r, 'descripcion') } }), listo);
    };
  }

  // ---------- Otro ingreso ----------
  function formIngreso() {
    const r = C.abrirHoja('Otro ingreso', `
      <p class="ayuda">Plata que entra y no es una venta de equipos: reparaciones, comisiones, etc.</p>
      <label>¿De qué es?<input name="descripcion"></label>
      <label>Monto<input name="monto" data-plata></label>
      <label>Entra a<select name="cuenta_id">${optCuentas()}</select></label>
      <label>Fecha<input type="date" name="fecha" value="${S().hoy}" max="${S().hoy}"></label>
      <button class="btn primario grande" id="g">Guardar ingreso</button>`);
    C.camposPlata(r);
    $('#g', r).onclick = (ev) => C.guardar(ev.currentTarget, () => C.rpc('registrar_ingreso', { p: { descripcion: val(r, 'descripcion'), monto: plata(r, 'monto'), cuenta_id: val(r, 'cuenta_id'), fecha: val(r, 'fecha') } }), listo);
  }

  // ---------- Cuadre de caja ----------
  function formCuadre() {
    const cs = S().cuentas;
    const r = C.abrirHoja('Cuadre de caja', `
      <p class="ayuda">Escribe la plata que hay de verdad en cada cuenta. La app solo te muestra la diferencia: no cambia nada sola.</p>
      ${cs.map((c) => `<div class="color-fila" data-cc="${c.id}">
        <div class="cab-sec"><b>${esc(c.nombre)}</b><span class="total-sec">la app dice ${pesos(c.saldo)}</span></div>
        <label>Plata real<input data-plata data-real></label>
        <p class="ayuda" data-dif></p>
        <div data-acc class="oculto"><button type="button" class="btn grande" data-ver>Ver movimientos de ${esc(c.nombre)}</button><div data-movs></div></div></div>`).join('')}
      <div id="cq-res" class="aviso oculto" style="margin-top:12px"></div>`);
    C.camposPlata(r);
    const act = () => {
      let todas = true, alguna = false;
      $$('[data-cc]', r).forEach((el) => {
        const c = cs.find((x) => x.id === el.dataset.cc); const real = C.valPlata($('[data-real]', el));
        const dif = real == null ? null : real - Number(c.saldo);
        if (real == null) todas = false; else alguna = true;
        $('[data-dif]', el).innerHTML = dif == null ? '' : dif === 0 ? '<b style="color:var(--ok)">Cuadra ✓</b>' : `<b style="color:var(--mal)">${dif > 0 ? 'Sobran' : 'Faltan'} ${pesos(Math.abs(dif))}</b>`;
        $('[data-acc]', el).classList.toggle('oculto', !dif);
      });
      const res = $('#cq-res', r);
      const difs = $$('[data-cc]', r).map((el) => { const real = C.valPlata($('[data-real]', el)); return real == null ? null : real - Number(cs.find((x) => x.id === el.dataset.cc).saldo); });
      res.classList.toggle('oculto', !alguna);
      res.className = 'aviso' + (difs.some((d) => d) ? ' mal' : '') + (alguna ? '' : ' oculto');
      res.textContent = todas && difs.every((d) => d === 0) ? 'Todo cuadra ✓' : difs.some((d) => d) ? 'Hay diferencias. Revisa los movimientos de esa cuenta antes de decidir.' : 'Escribe la plata real de las demás cuentas.';
    };
    r.addEventListener('input', act);
    $$('[data-cc]', r).forEach((el) => {
      $('[data-ver]', el).onclick = async (ev) => {
        const c = cs.find((x) => x.id === el.dataset.cc); const box = $('[data-movs]', el); const b = ev.currentTarget;
        b.disabled = true; box.innerHTML = '<p class="vacio">Cargando…</p>';
        try {
          const { data, error } = await C.conTiempo(C.sb.rpc('movimientos_cuenta', { p_cuenta: c.id, p_desde: sumarDias(S().hoy, -7) }), 15000);
          if (error) throw new Error(error.message);
          box.innerHTML = `<p class="ayuda">Últimos 7 días en ${esc(c.nombre)}:</p><div class="bloque">${data.length ? data.map((m) => `<div class="fila"><div class="izq"><div class="tit">${esc(m.descripcion.replace(/\b[1-9]\d{3,11}(\.\d+)?\b/g, (n) => pesos(n)))}</div>
            <div class="det">${fechaCorta(m.fecha)} ${horaBogota(m.creado)} · ${esc(m.usuario)}${m.marca ? ' · <span class="chip mal">' + esc(m.marca) + '</span>' : ''}</div></div>
            <div class="der" style="color:${m.valor < 0 ? 'var(--mal)' : 'var(--ok)'}">${m.valor > 0 ? '+' : ''}${pesos(m.valor)}<div class="det">queda ${pesos(m.saldo)}</div></div></div>`).join('') : '<div class="vacio">Sin movimientos en 7 días.</div>'}</div>
            <p class="ayuda">Si encontraste lo que falta, regístralo (gasto, cobro, venta…) y vuelve a cuadrar. Si no, puedes ajustar:</p>
            <label>Nota del ajuste<input data-nota placeholder="Ej: no sé de dónde salió"></label>
            <button type="button" class="btn peligro grande" data-ajustar>Ajustar ${esc(c.nombre)} a la plata real</button>
            <p class="ayuda">Quedará marcado en Movimientos como "diferencia sin explicar".</p>`;
          $('[data-ajustar]', box).onclick = (e2) => {
            const real = C.valPlata($('[data-real]', el));
            if (!confirm(`¿Ajustar ${c.nombre} de ${pesos(c.saldo)} a ${pesos(real)}? Quedará como "diferencia sin explicar".`)) return;
            C.guardar(e2.currentTarget, () => C.rpc('ajustar_cuenta', { p: { cuenta_id: c.id, saldo_real: real, nota: $('[data-nota]', box).value.trim() } }), { alTerminar: () => formCuadre() });
          };
        } catch (e) { box.innerHTML = `<p class="error">${esc(C.mensajeError(e).replace('No se guardó: ', ''))}</p>`; }
        finally { b.disabled = false; }
      };
    });
  }

  return { formPagarDeuda, formRecibirPrestamo, formPrestar, formTraslado, formCruce, formGasto, formIngreso, formCuadre };
}
