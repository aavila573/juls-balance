import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { instalarVentas } from './ventas.js?v=8';
import { instalarCompras } from './compras.js?v=8';
import { instalarMas } from './mas.js?v=8';
import { instalarMes } from './mes.js?v=8';
import { instalarExtras } from './extras.js?v=8';
import { pesos, leerPesos, hoyBogota, sumarDias, diasEntre, horaBogota, fechaLarga, fechaCorta,
  normalizarModelo, nombreCompleto, nombreCorto, imeiValido, esc } from './util.js?v=8';

const CFG = window.JULS_CONFIG || {};
const sb = createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true } });
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let S = null;            // estado completo traído de la base
let tab = 'balance';
let diaMov = hoyBogota();

const SECCIONES = {
  nuevo: 'Nuevos', usado: 'Usados', accesorio: 'Accesorios', lote: 'Otros lotes',
  garantia: 'Garantías', consulta: 'En consulta', consignacion: 'Consignación (no suma)'
};

// =====================================================================
// Red, guardado seguro y mensajes
// =====================================================================
function toast(msg, mal = false, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (mal ? ' mal' : '');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('oculto'), ms);
}
function marcarRed() { $('#red').classList.toggle('oculto', navigator.onLine); }
addEventListener('online', () => { marcarRed(); cargar(); });
addEventListener('offline', marcarRed);

const conTiempo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('TIEMPO')), ms))]);

function mensajeError(e) {
  const m = String(e?.message || e || '');
  if (!navigator.onLine || /Failed to fetch|NetworkError|Load failed|TIEMPO/i.test(m))
    return 'No se guardó: falló el internet o la conexión tardó demasiado. Lo que escribiste sigue aquí; intenta de nuevo.';
  if (m.includes('CONFLICTO')) return 'No se guardó: otra persona guardó un cambio mientras escribías. Ya actualicé el balance; revisa y vuelve a guardar. Lo que escribiste sigue aquí.';
  if (m.includes('NO_AUTORIZADO')) return 'Tu usuario no tiene permiso para guardar. Pídele acceso al dueño.';
  if (/JWT|session/i.test(m)) return 'Tu sesión se venció. Vuelve a entrar; lo que escribiste queda guardado en este celular.';
  return 'No se guardó: ' + m.replace(/^.*?ERROR:\s*/, '');
}

// Llama una función de la base con la versión actual. Nunca se queda colgada.
async function rpc(fn, args = {}) {
  if (!navigator.onLine) throw new Error('Sin conexión');
  const { data, error } = await conTiempo(sb.rpc(fn, { p_version: S?.config?.version ?? null, ...args }), 20000);
  if (error) throw new Error(error.message);
  return data;
}

// Botón de guardar: muestra que está trabajando, siempre responde, conserva lo escrito si falla.
async function guardar(btn, accion, { alTerminar, borrador } = {}) {
  if (btn.disabled) return;
  const txt = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Guardando…';
  try {
    const r = await accion();
    if (borrador) borrarBorrador(borrador);
    await cargar(true);
    toast('Guardado ✓');
    alTerminar?.(r);
  } catch (e) {
    const msg = mensajeError(e);
    toast(msg, true, 7000);
    if (String(e.message).includes('CONFLICTO')) await cargar(true).catch(() => {});
  } finally {
    btn.disabled = false; btn.innerHTML = txt;
  }
}

// =====================================================================
// Borradores (solo en este celular)
// =====================================================================
const BKEY = (k) => 'juls-borrador:' + k;
function guardarBorrador(k, datos) { try { localStorage.setItem(BKEY(k), JSON.stringify({ t: Date.now(), datos })); } catch {} }
function leerBorrador(k) { try { return JSON.parse(localStorage.getItem(BKEY(k)))?.datos ?? null; } catch { return null; } }
function borrarBorrador(k) { try { localStorage.removeItem(BKEY(k)); } catch {} }
function hayBorradores() {
  try { return Object.keys(localStorage).filter((k) => k.startsWith('juls-borrador:')).map((k) => k.slice(14)); } catch { return []; }
}

// =====================================================================
// Sesión y carga
// =====================================================================
async function iniciar() {
  aplicarTema(localStorage.getItem('juls-tema') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro'));
  marcarRed();
  if (!CFG.supabaseUrl) { $('#cargando').classList.add('oculto'); $('#login').classList.remove('oculto'); $('#l-error').textContent = 'Falta configurar la conexión (config.js).'; return; }
  const { data } = await sb.auth.getSession();
  try { if (data.session) await entrar(); else $('#login').classList.remove('oculto'); }
  finally { $('#cargando').classList.add('oculto'); }
}

$('#form-login').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const b = ev.submitter || $('#form-login button'); b.disabled = true; $('#l-error').textContent = '';
  try {
    const { error } = await conTiempo(sb.auth.signInWithPassword({ email: $('#l-email').value.trim(), password: $('#l-pass').value }), 20000);
    if (error) throw error;
    await entrar();
  } catch (e) {
    $('#l-error').textContent = /Invalid login/i.test(e.message) ? 'Correo o contraseña incorrectos.' : mensajeError(e).replace('No se guardó: ', '');
  } finally { b.disabled = false; }
});

async function entrar() {
  try { await cargar(true); }
  catch (e) {
    $('#login').classList.remove('oculto'); $('#app').classList.add('oculto');
    $('#l-error').textContent = String(e.message).includes('NO_AUTORIZADO') ? 'Este usuario todavía no está autorizado. Pídele al dueño que te dé acceso.' : mensajeError(e).replace('No se guardó: ', '');
    await sb.auth.signOut(); return;
  }
  $('#login').classList.add('oculto'); $('#app').classList.remove('oculto');
  const pend = hayBorradores();
  if (pend.length) setTimeout(() => ofrecerBorrador(pend[0]), 300);
}

async function cargar(forzar = false) {
  const { data, error } = await conTiempo(sb.rpc('estado'), 20000);
  if (error) throw new Error(error.message);
  const cambio = !S || S.config.version !== data.config.version;
  S = data;
  if (cambio || forzar) pintar();
}
// Revisa cambios de otras personas
setInterval(() => { if (S && document.visibilityState === 'visible' && navigator.onLine) cargar().catch(() => {}); }, 30000);
document.addEventListener('visibilitychange', () => { if (S && document.visibilityState === 'visible') cargar().catch(() => {}); });

function aplicarTema(t) { document.documentElement.dataset.tema = t; localStorage.setItem('juls-tema', t); }
$('#btn-tema').onclick = () => aplicarTema(document.documentElement.dataset.tema === 'oscuro' ? 'claro' : 'oscuro');

// =====================================================================
// Pintar
// =====================================================================
function pintar() {
  const b = S.balance;
  $('#h-patrimonio').textContent = pesos(b.patrimonio);
  $('#h-activos').textContent = pesos(b.activos);
  $('#h-deudas').textContent = pesos(b.deudas);
  const tarjetas = [
    ['Inventario', b.inventario, 'inv'], ['Otros lotes', b.lotes, 'lote'], ['Garantías', b.garantias, 'garantia'],
    ['Por cobrar', b.por_cobrar, 'cobrar'], ['Efectivo y bancos', b.cuentas, 'cuentas'], ['Deudas', b.deudas, 'deudas', true],
  ];
  if (Number(b.consulta)) tarjetas.splice(3, 0, ['En consulta', b.consulta, 'consulta']);
  $('#tarjetas').innerHTML = tarjetas.map(([t, v, ir, neg]) =>
    `<button class="tarjeta${neg ? ' neg' : ''}" data-ir="${ir}"><div class="t">${t}</div><div class="v">${pesos(v)}</div></button>`).join('');
  $$('#tarjetas .tarjeta').forEach((el) => el.onclick = () => { irTab('balance'); setTimeout(() => document.getElementById('sec-' + el.dataset.ir)?.scrollIntoView({ behavior: 'smooth' }), 50); });
  pintarTab();
}

function irTab(t) { tab = t; $$('#pestanas button').forEach((b) => b.classList.toggle('activa', b.dataset.tab === t)); pintarTab(); }
$$('#pestanas button').forEach((b) => b.onclick = () => irTab(b.dataset.tab));

function pintarTab() {
  const c = $('#contenido');
  if (tab === 'balance') c.innerHTML = vistaBalance();
  else if (tab === 'movimientos') { c.innerHTML = '<p class="vacio">Cargando…</p>'; vistaMovimientos(); return; }
  else if (tab === 'nota') { c.innerHTML = vistaNota(); notaMes(c); }
  else if (tab === 'ventas') { V.vistaVentas(c); return; }
  else if (tab === 'mes') { MS.vistaMes(c); return; }
  enlazar(c);
}

// ---------- Avisos ----------
function avisos() {
  const hoy = S.hoy, out = [];
  for (const r of S.por_cobrar) {
    const atr = r.fecha_pago && r.fecha_pago < hoy;
    if (atr) out.push(['mal', `Vencido: ${r.persona} debe ${pesos(r.saldo)} desde el ${fechaCorta(r.fecha_pago)} (${diasEntre(r.fecha_pago, hoy)} días)`]);
    else if (r.fecha_pago === hoy) out.push(['', `Hoy paga: ${r.persona} · ${pesos(r.cuotas.length ? proximaCuota(r)?.resta ?? r.saldo : r.saldo)}`]);
    else if (r.cuotas.length) {
      const q = proximaCuota(r);
      if (q && q.fecha > hoy && diasEntre(hoy, q.fecha) <= 3) out.push(['', `Cuota próxima: ${r.persona} · ${pesos(q.resta)} el ${fechaCorta(q.fecha)}`]);
    }
  }
  for (const i of S.inventario) {
    const und = i.colores.reduce((s, c) => s + c.cantidad, 0);
    if (!und) continue;
    const dias = diasEntre(i.fecha_ingreso, hoy);
    if ((i.seccion === 'nuevo' || i.seccion === 'usado') && dias > 30) out.push(['', `${nombreCorto(i.modelo, i.capacidad)} lleva ${dias} días quieto (${und} und)`]);
    if (i.seccion === 'garantia' && dias > 15) out.push(['mal', `Garantía con ${dias} días: ${nombreCorto(i.modelo, i.capacidad)}${i.persona ? ' de ' + i.persona : ''}`]);
    if (i.seccion === 'consulta') out.push(['', `En consulta sin devolver: ${nombreCorto(i.modelo, i.capacidad)}${i.persona ? ' · lo tiene ' + i.persona : ''} (${dias} días)`]);
  }
  for (const e of S.por_entregar) if (e.fecha <= hoy) out.push([e.fecha < hoy ? 'mal' : '', `Por entregar${e.fecha < hoy ? ' (atrasado)' : ' hoy'}: ${e.equipo} a ${e.cliente}`]);
  return out;
}
const proximaCuota = (r) => { const q = r.cuotas.find((q) => Number(q.pagado) < Number(q.monto)); return q && { ...q, resta: q.monto - q.pagado }; };

// ---------- Balance ----------
function vistaBalance() {
  const av = avisos();
  let h = av.length ? `<div class="avisos">${av.map(([k, t]) => `<div class="aviso ${k}">${esc(t)}</div>`).join('')}</div>` : '';
  const vacio = !S.inventario.length && !S.por_cobrar.length && !S.deudas.length && !Number(S.balance.cuentas);
  if (vacio) h += `<div class="aviso">La app está vacía. Empieza cargando tu balance inicial: saldos de cuentas, inventario, por cobrar y deudas.<br><button class="btn primario grande" data-a="inicial">Cargar balance inicial</button></div>`;

  h += `<div class="cab-sec" id="sec-cuentas"><h3>Efectivo y bancos</h3><button class="btn-link" data-a="saldos">Editar saldos</button></div><div class="bloque">`;
  h += S.cuentas.map((c) => `<div class="fila"><div class="izq"><div class="tit">${esc(c.nombre)}</div></div><div class="der">${pesos(c.saldo)}</div></div>`).join('') + '</div>';

  const grupos = [['inv', ['nuevo', 'usado', 'accesorio']], ['lote', ['lote']], ['garantia', ['garantia']], ['consulta', ['consulta']], ['consig', ['consignacion']]];
  for (const [ancla, secs] of grupos) for (const s of secs) {
    const items = S.inventario.filter((i) => i.seccion === s);
    if (!items.length && !['nuevo', 'usado', 'accesorio'].includes(s)) continue;
    const tot = items.reduce((a, i) => a + i.costo * i.colores.reduce((x, c) => x + c.cantidad, 0), 0);
    const und = items.reduce((a, i) => a + i.colores.reduce((x, c) => x + c.cantidad, 0), 0);
    h += `<div class="cab-sec" ${s === secs[0] ? `id="sec-${ancla}"` : ''}><h3>${SECCIONES[s]}</h3><span class="total-sec">${und} und · ${pesos(tot)}</span></div><div class="bloque">`;
    h += items.length ? items.map(filaItem).join('') : '<div class="vacio">Sin equipos.</div>';
    if (s === 'lote' && items.length) h += `<button class="fila btn-link" data-a="recibir">⇣ Recibir mercancía que llegó</button>`;
    h += `<button class="fila btn-link" data-a="item-nuevo" data-sec="${s}">＋ Agregar a ${SECCIONES[s].split(' (')[0].toLowerCase()}</button></div>`;
  }

  h += `<div class="cab-sec"><h3>Por entregar</h3></div><div class="bloque">`;
  h += S.por_entregar.length ? S.por_entregar.map((e) => `<button class="fila" data-a="entrega" data-id="${e.id}"><div class="izq"><div class="tit">${esc(e.equipo)}</div><div class="det">${esc(e.cliente)}${e.nota ? ' · ' + esc(e.nota) : ''}</div></div><div class="der">${fechaCorta(e.fecha)}</div></button>`).join('') : '<div class="vacio">Nada pendiente.</div>';
  h += `<button class="fila btn-link" data-a="entrega">＋ Agregar equipo por entregar</button></div>`;

  h += `<div class="cab-sec" id="sec-cobrar"><h3>Por cobrar</h3><span class="total-sec">${pesos(S.balance.por_cobrar)}</span></div><div class="bloque">`;
  h += S.por_cobrar.length ? S.por_cobrar.map((r) => {
    const venc = r.fecha_pago && r.fecha_pago < S.hoy;
    const q = r.cuotas.length ? `${r.cuotas.filter((q) => q.pagado >= q.monto).length}/${r.cuotas.length} cuotas` : '';
    return `<button class="fila" data-a="cobro-ver" data-id="${r.id}"><div class="izq"><div class="tit">${esc(r.persona)}</div><div class="det">${[r.concepto, q, r.fecha_pago ? 'paga ' + fechaCorta(r.fecha_pago) : 'sin fecha'].filter(Boolean).map(esc).join(' · ')} ${venc ? '<span class="chip mal">vencido</span>' : ''}</div></div><div class="der">${pesos(r.saldo)}</div></button>`;
  }).join('') : '<div class="vacio">Nadie te debe.</div>';
  h += `<button class="fila btn-link" data-a="cobro-nuevo">＋ Agregar cuenta por cobrar</button></div>`;

  h += `<div class="cab-sec" id="sec-deudas"><h3>Deudas</h3><span class="total-sec">${pesos(S.balance.deudas)}</span></div><div class="bloque">`;
  h += S.deudas.length ? S.deudas.map((d) => `<button class="fila" data-a="deuda" data-id="${d.id}"><div class="izq"><div class="tit">${esc(d.acreedor)}</div><div class="det">${[d.concepto, d.fecha_pago ? 'pagar ' + fechaCorta(d.fecha_pago) : ''].filter(Boolean).map(esc).join(' · ')}</div></div><div class="der">${pesos(d.saldo)}</div></button>`).join('') : '<div class="vacio">Sin deudas.</div>';
  h += `<button class="fila btn-link" data-a="deuda">＋ Agregar deuda</button></div>`;
  return h;
}

function filaItem(i) {
  const und = i.colores.reduce((a, c) => a + c.cantidad, 0);
  const colores = i.colores.map((c) => `${c.color || 'sin color'} ${c.cantidad}`).join(', ');
  const extra = [i.seccion === 'lote' && i.fecha_esperada ? 'llega ' + fechaCorta(i.fecha_esperada) : '', i.persona, i.bateria ? 'bat ' + i.bateria : '', i.proveedor].filter(Boolean).map(esc).join(' · ');
  return `<button class="fila" data-a="item" data-id="${i.id}"><div class="izq"><div class="tit">${esc(nombreCorto(i.modelo, i.capacidad))} <span class="chip">${und}</span></div><div class="det">${esc(colores)}${extra ? '<br>' + extra : ''}</div></div><div class="der">${pesos(i.costo)}<div class="det">c/u</div></div></button>`;
}

function enlazar(c) {
  $$('[data-a]', c).forEach((el) => el.onclick = () => {
    const a = el.dataset.a, id = el.dataset.id;
    if (a === 'item') formItem(S.inventario.find((x) => x.id === id));
    else if (a === 'item-nuevo') formItem(null, el.dataset.sec);
    else if (a === 'saldos') formSaldos();
    else if (a === 'entrega') formEntrega(S.por_entregar.find((x) => x.id === id));
    else if (a === 'cobro-ver') formCobroCuenta(S.por_cobrar.find((x) => x.id === id));
    else if (a === 'cobro-nuevo') formCobroCuenta(null);
    else if (a === 'deuda') formDeuda(S.deudas.find((x) => x.id === id));
    else if (a === 'inicial') menuInicial();
    else if (a === 'recibir') K.formRecibir();
    else if (a === 'copiar') copiar(document.getElementById(el.dataset.obj).textContent);
    else if (a === 'deshacer') deshacer(el);
    else if (a === 'dia') { diaMov = el.dataset.dia; vistaMovimientos(); }
  });
  const fd = $('#f-dia', c); if (fd) fd.onchange = () => { diaMov = fd.value || hoyBogota(); vistaMovimientos(); };
}

// ---------- Movimientos ----------
async function vistaMovimientos() {
  const c = $('#contenido');
  try {
    const [{ data: movs, error: e1 }, { data: cierre, error: e2 }] = await conTiempo(Promise.all([
      sb.from('movimientos').select('*').eq('fecha', diaMov).order('id', { ascending: false }),
      sb.from('cierres').select('*').lte('fecha', diaMov).order('fecha', { ascending: false }).limit(1),
    ]), 20000);
    if (e1 || e2) throw new Error((e1 || e2).message);
    if (tab !== 'movimientos') return;
    const cb = cierre?.[0];
    let h = `<div class="dos" style="align-items:end"><label>Día<input type="date" id="f-dia" value="${diaMov}" max="${hoyBogota()}"></label>
      <button class="btn" data-a="deshacer">↶ Deshacer último</button></div>`;
    h += `<p class="ayuda">${fechaLarga(diaMov)}. "Deshacer" revierte el último cambio de toda la app, uno por uno.</p>`;
    if (cb) {
      const b = cb.balance;
      h += `<h3>${diaMov === hoyBogota() ? 'Balance de hoy (hasta ahora)' : 'Así cerró el día'}${cb.fecha !== diaMov ? ` <span class="chip">sin cambios desde ${fechaCorta(cb.fecha)}</span>` : ''}</h3>
        <div class="bloque">${[['Patrimonio', b.patrimonio], ['Inventario', b.inventario], ['Otros lotes', b.lotes], ['Garantías', b.garantias], ['En consulta', b.consulta], ['Por cobrar', b.por_cobrar], ['Efectivo y bancos', b.cuentas], ['Deudas', b.deudas]]
          .map(([t, v]) => `<div class="fila"><div class="izq">${t}</div><div class="der">${pesos(v)}</div></div>`).join('')}</div>`;
    }
    h += `<h3>Movimientos</h3><div class="bloque">`;
    h += movs.length ? movs.map((m) => `<div class="fila"><div class="izq"><div class="tit" ${m.deshecho ? 'style="text-decoration:line-through;opacity:.6"' : ''}>${esc(m.descripcion.replace(/\b[1-9]\d{3,11}(\.\d+)?\b/g, (n) => pesos(n)))}</div>
      <div class="det">${horaBogota(m.creado)} · ${esc(m.usuario)}${m.deshecho ? ' · <span class="chip mal">deshecho por ' + esc(m.deshecho_por || '') + '</span>' : ''}${m.marca ? ' · <span class="chip mal">' + esc(m.marca) + '</span>' : ''}</div></div></div>`).join('') : '<div class="vacio">Sin movimientos este día.</div>';
    c.innerHTML = h + '</div>';
    enlazar(c);
  } catch (e) { c.innerHTML = `<p class="error">No pude cargar los movimientos: ${esc(mensajeError(e).replace('No se guardó: ', ''))}</p>`; }
}

async function deshacer(btn) {
  const { data: ult } = await sb.from('movimientos').select('descripcion').eq('deshecho', false).neq('tipo', 'deshacer').order('id', { ascending: false }).limit(1);
  if (!ult?.length) return toast('No hay nada para deshacer.');
  if (!confirm('¿Deshacer este cambio?\n\n' + ult[0].descripcion)) return;
  await guardar(btn, () => rpc('deshacer_ultimo'), { alTerminar: () => irTab('movimientos') });
}

// ---------- Nota ----------
function textoBalance() {
  const b = S.balance, L = [];
  L.push(`BALANCE ${S.config.nombre.toUpperCase()}`, fechaLarga(S.hoy), '');
  L.push(`Patrimonio neto: ${pesos(b.patrimonio)}`, `Activos: ${pesos(b.activos)}`, `Deudas: ${pesos(b.deudas)}`, '');
  L.push(`Inventario: ${pesos(b.inventario)}`, `  Nuevos: ${pesos(b.nuevos)}`, `  Usados: ${pesos(b.usados)}`, `  Accesorios: ${pesos(b.accesorios)}`);
  L.push(`Otros lotes: ${pesos(b.lotes)}`, `Garantías: ${pesos(b.garantias)}`);
  if (Number(b.consulta)) L.push(`En consulta: ${pesos(b.consulta)}`);
  L.push(`Por cobrar: ${pesos(b.por_cobrar)}`);
  for (const r of S.por_cobrar) L.push(`  ${r.persona}: ${pesos(r.saldo)}${r.fecha_pago ? ' (paga ' + fechaCorta(r.fecha_pago) + ')' : ''}`);
  L.push(`Efectivo y bancos: ${pesos(b.cuentas)}`);
  for (const c of S.cuentas) L.push(`  ${c.nombre}: ${pesos(c.saldo)}`);
  L.push(`Deudas: ${pesos(b.deudas)}`);
  for (const d of S.deudas) L.push(`  ${d.acreedor}: ${pesos(d.saldo)}`);
  if (Number(b.consignacion)) L.push('', `Consignación (no suma): ${pesos(b.consignacion)}`);
  return L.join('\n');
}
function textoInventario() {
  const L = [`INVENTARIO ${S.config.nombre.toUpperCase()} · ${fechaCorta(S.hoy)}`];
  for (const s of Object.keys(SECCIONES)) {
    const items = S.inventario.filter((i) => i.seccion === s && i.colores.some((c) => c.cantidad));
    if (!items.length) continue;
    L.push('', SECCIONES[s].toUpperCase());
    for (const i of items) {
      const und = i.colores.reduce((a, c) => a + c.cantidad, 0);
      L.push(`${nombreCorto(i.modelo, i.capacidad)} (${und})`);
      for (const c of i.colores) if (c.cantidad) L.push(`  ${c.color || 'Sin color'}: ${c.cantidad}`);
    }
  }
  return L.join('\n');
}
function vistaNota() {
  return `<div class="cab-sec"><h3>Balance en texto</h3><button class="btn-link" data-a="copiar" data-obj="n-bal">Copiar</button></div><pre class="nota" id="n-bal">${esc(textoBalance())}</pre>
    <div class="cab-sec"><h3>Inventario con colores</h3><button class="btn-link" data-a="copiar" data-obj="n-inv">Copiar</button></div><pre class="nota" id="n-inv">${esc(textoInventario())}</pre>`;
}
async function notaMes(c) {
  try {
    const { data, error } = await conTiempo(sb.rpc('resumen_mes', { p_mes: S.hoy.slice(0, 7) }), 15000);
    if (error || tab !== 'nota') return;
    const a = data.actual;
    const L = [`RESUMEN DEL MES · ${S.hoy.slice(0, 7)}`, `Ventas: ${pesos(a.ventas)} (${a.facturas} ${a.facturas == 1 ? 'factura' : 'facturas'})`, `Equipos vendidos: ${a.equipos}`,
      `Ganancia bruta: ${pesos(a.ganancia_bruta)}`, `Gastos: ${pesos(a.gastos)}`, ...a.gastos_categoria.map((g) => `  ${g.categoria}: ${pesos(g.total)}`)];
    if (Number(a.otros_ingresos)) L.push(`Otros ingresos: ${pesos(a.otros_ingresos)}`);
    L.push(`Ganancia neta: ${pesos(a.ganancia_neta)}`);
    c.insertAdjacentHTML('beforeend', `<div class="cab-sec"><h3>Resumen del mes</h3><button class="btn-link" data-a="copiar" data-obj="n-mes">Copiar</button></div><pre class="nota" id="n-mes">${esc(L.join('\n'))}</pre>`);
    enlazar(c);
  } catch {}
}
async function copiar(t) {
  try { await navigator.clipboard.writeText(t); toast('Copiado ✓'); }
  catch { const a = document.createElement('textarea'); a.value = t; document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); toast('Copiado ✓'); }
}

// =====================================================================
// Hoja modal y formularios
// =====================================================================
function abrirHoja(titulo, html) {
  // Cada formulario abre en un contenedor nuevo: así no quedan escuchas del formulario anterior.
  const viejo = $('#hoja-cuerpo'); const nuevo = document.createElement('div');
  nuevo.id = 'hoja-cuerpo'; nuevo.className = viejo.className; nuevo.innerHTML = html;
  viejo.replaceWith(nuevo);
  $('#hoja-titulo').textContent = titulo;
  $('#hoja').classList.remove('oculto'); $('#fondo').classList.remove('oculto');
  return nuevo;
}
function cerrarHoja() { $('#hoja').classList.add('oculto'); $('#fondo').classList.add('oculto'); }
$('#hoja-cerrar').onclick = cerrarHoja; $('#fondo').onclick = cerrarHoja;

// Campos de plata con puntos de miles mientras se escribe
function camposPlata(r) {
  $$('input[data-plata]', r).forEach((i) => {
    i.inputMode = 'numeric';
    const f = () => { const n = leerPesos(i.value); i.value = n === null ? '' : pesos(n).replace('$', ''); };
    i.addEventListener('input', f); f();
  });
}
const valPlata = (el) => leerPesos(el?.value);
const opciones = (obj, sel) => Object.entries(obj).map(([v, t]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${t}</option>`).join('');
// Guarda borrador mientras se escribe
function autoBorrador(r, clave, leer) { r.addEventListener('input', () => guardarBorrador(clave, leer())); r.addEventListener('change', () => guardarBorrador(clave, leer())); }
function preguntarBorrador(clave, aplicar) {
  const d = leerBorrador(clave);
  if (d && confirm('Tienes un borrador sin guardar de este formulario. ¿Continuar donde ibas?')) aplicar(d);
  else if (d) borrarBorrador(clave);
}
function ofrecerBorrador(clave) {
  const [tipo, id] = clave.split(':');
  if (!confirm('La app se cerró mientras llenabas un formulario. ¿Quieres continuar donde ibas?')) { borrarBorrador(clave); return; }
  if (tipo === 'item') formItem(id ? S.inventario.find((x) => x.id === id) : null, null, true);
  else if (tipo === 'cobrocta') formCobroCuenta(id ? S.por_cobrar.find((x) => x.id === id) : null, true);
  else if (tipo === 'deuda') formDeuda(id ? S.deudas.find((x) => x.id === id) : null, true);
  else if (tipo === 'entrega') formEntrega(id ? S.por_entregar.find((x) => x.id === id) : null, true);
  else if (tipo === 'cobro') formRecibirCobro(true);
  else if (tipo === 'venta') { if (id) borrarBorrador(clave); else V.ofrecerBorrador(); }
  else if (tipo === 'compra') K.ofrecerBorrador();
}

// ---------- Inventario ----------
function formItem(item, seccion = 'nuevo', yaAcepto = false) {
  const clave = 'item' + (item ? ':' + item.id : ':');
  const i = item || { seccion, modelo: '', capacidad: '', costo: '', proveedor: '', nota: '', bateria: '', fecha_ingreso: S.hoy, fecha_esperada: '', persona: '', destino: '', colores: [{ color: '', cantidad: 1, imeis: [] }] };
  const r = abrirHoja(item ? 'Editar ' + nombreCorto(i.modelo, i.capacidad) : 'Agregar al inventario', `
    <label>Sección<select name="seccion">${opciones(SECCIONES, i.seccion)}</select></label>
    <label>Modelo<input name="modelo" value="${esc(nombreCorto(i.modelo, i.capacidad))}" placeholder="Ej: 15 pro max 256 · o nombre del accesorio" autocomplete="off"></label>
    <p class="ayuda" id="m-ayuda"></p>
    <div class="dos"><label>Costo por unidad<input name="costo" data-plata value="${i.costo ?? ''}"></label>
      <label>Fecha de ingreso<input type="date" name="fecha_ingreso" value="${i.fecha_ingreso || S.hoy}"></label></div>
    <div id="colores"></div>
    <button class="btn" type="button" id="add-color">＋ Otro color</button>
    <p class="ayuda" id="tot-und"></p>
    <label>Proveedor<input name="proveedor" value="${esc(i.proveedor)}"></label>
    <div data-solo="usado"><label>Batería<input name="bateria" value="${esc(i.bateria)}" placeholder="Ej: 89%"></label></div>
    <div data-solo="lote" class="dos"><label>Llega el<input type="date" name="fecha_esperada" value="${i.fecha_esperada || ''}"></label>
      <label>Al llegar pasa a<select name="destino">${opciones({ nuevo: 'Nuevos', usado: 'Usados', accesorio: 'Accesorios' }, i.destino || 'nuevo')}</select></label></div>
    <div data-solo="consulta garantia consignacion"><label id="lbl-persona">Persona<input name="persona" value="${esc(i.persona)}"></label></div>
    <label>Nota<textarea name="nota">${esc(i.nota)}</textarea></label>
    <button class="btn primario grande" id="g-item">Guardar</button>
    ${item ? '<button class="btn peligro grande" id="b-item">Eliminar del inventario</button>' : ''}`);
  const f = (n) => $(`[name="${n}"]`, r);

  const pintarColores = (cols) => {
    $('#colores', r).innerHTML = cols.map((c) => `<div class="color-fila"><div class="dos">
      <label>Color<input data-c="color" value="${esc(c.color)}" placeholder="Ej: Negro"></label>
      <label>Cantidad<input data-c="cantidad" type="number" min="0" inputmode="numeric" value="${c.cantidad}"></label></div>
      <label>IMEI (uno por línea)<textarea data-c="imeis" rows="2" inputmode="numeric">${esc((c.imeis || []).join('\n'))}</textarea></label>
      <p class="ayuda warn" data-c="aviso"></p>
      ${cols.length > 1 ? '<button type="button" class="btn-link" data-c="quitar">Quitar este color</button>' : ''}</div>`).join('');
    $$('[data-c="quitar"]', r).forEach((b, k) => b.onclick = () => { const cs = leerColores(); cs.splice(k, 1); pintarColores(cs); revisar(); });
  };
  const leerColores = () => $$('.color-fila', r).map((el) => ({
    color: $('[data-c="color"]', el).value.trim(),
    cantidad: parseInt($('[data-c="cantidad"]', el).value, 10) || 0,
    imeis: $('[data-c="imeis"]', el).value.split(/[\s,;]+/).map((x) => x.replace(/\D/g, '')).filter(Boolean),
  }));
  const leer = () => ({ seccion: f('seccion').value, modelo: f('modelo').value, costo: f('costo').value, fecha_ingreso: f('fecha_ingreso').value,
    proveedor: f('proveedor').value, bateria: f('bateria').value, fecha_esperada: f('fecha_esperada').value, destino: f('destino').value,
    persona: f('persona').value, nota: f('nota').value, colores: leerColores() });

  // Revisa modelo, capacidad e IMEI mientras escribe (solo avisos)
  const otrosImeis = new Map();
  for (const it of S.inventario) if (it.id !== item?.id) for (const c of it.colores) for (const im of c.imeis) otrosImeis.set(im, nombreCorto(it.modelo, it.capacidad));
  const revisar = () => {
    const sec = f('seccion').value;
    $$('[data-solo]', r).forEach((el) => el.classList.toggle('oculto', !el.dataset.solo.split(' ').includes(sec)));
    $('#lbl-persona', r).firstChild.textContent = sec === 'consulta' ? 'Quién lo tiene' : sec === 'garantia' ? 'Cliente' : 'Dueño del equipo';
    const ay = $('#m-ayuda', r);
    if (sec === 'accesorio') ay.textContent = '';
    else {
      const n = normalizarModelo(f('modelo').value);
      if (!f('modelo').value.trim()) ay.textContent = 'Escribe por ejemplo: 15 pro max 256';
      else if (!n.reconocido) { ay.textContent = 'No reconozco ese modelo; se guardará tal como lo escribiste.'; ay.className = 'ayuda warn'; }
      else { ay.textContent = `Se guardará como ${nombreCorto(n.modelo, n.capacidad)} (${nombreCompleto(n.modelo, n.capacidad)})` + (n.falta_capacidad ? ' · ⚠ Falta la capacidad' : ''); ay.className = 'ayuda' + (n.falta_capacidad ? ' warn' : ''); }
    }
    let und = 0;
    $$('.color-fila', r).forEach((el) => {
      const c = leerColores()[$$('.color-fila', r).indexOf(el)]; und += c.cantidad;
      const avs = [];
      for (const im of c.imeis) { if (!imeiValido(im)) avs.push(`IMEI ${im} no parece válido`); if (otrosImeis.has(im)) avs.push(`IMEI ${im} ya está en ${otrosImeis.get(im)}`); }
      if (c.imeis.length && c.imeis.length !== c.cantidad && sec !== 'accesorio') avs.push(`Hay ${c.imeis.length} IMEI para ${c.cantidad} unidades`);
      $('[data-c="aviso"]', el).textContent = avs.join(' · ');
    });
    const costo = valPlata(f('costo')) || 0;
    $('#tot-und', r).textContent = `Total: ${und} unidades · ${pesos(costo * und)}`;
  };
  const aplicar = (d) => { for (const k of Object.keys(d)) if (k !== 'colores' && f(k)) f(k).value = d[k]; pintarColores(d.colores?.length ? d.colores : [{ color: '', cantidad: 1, imeis: [] }]); camposPlata(r); revisar(); };

  pintarColores(i.colores.length ? i.colores : [{ color: '', cantidad: 1, imeis: [] }]);
  camposPlata(r); revisar();
  if (!yaAcepto) preguntarBorrador(clave, aplicar); else { const d = leerBorrador(clave); if (d) aplicar(d); }
  r.addEventListener('input', revisar); r.addEventListener('change', revisar);
  autoBorrador(r, clave, leer);
  $('#add-color', r).onclick = () => { pintarColores([...leerColores(), { color: '', cantidad: 1, imeis: [] }]); revisar(); };

  $('#g-item', r).onclick = (ev) => {
    const d = leer();
    let modelo = d.modelo.trim(), capacidad = '';
    if (d.seccion !== 'accesorio') { const n = normalizarModelo(modelo); if (n.reconocido) { modelo = n.modelo; capacidad = n.capacidad; } else modelo = modelo.toUpperCase(); }
    if (!modelo) return toast('Escribe el modelo.', true);
    const costo = valPlata(f('costo'));
    if (costo === null) return toast('Escribe el costo por unidad.', true);
    if (d.seccion !== 'accesorio' && !capacidad && !confirm('Falta la capacidad (ej. 256). ¿Guardar así de todas formas?')) return;
    if (d.seccion === 'lote' && !d.fecha_esperada && !confirm('No pusiste la fecha en que llega. ¿Guardar así?')) return;
    guardar(ev.currentTarget, () => rpc('guardar_item', { p: { ...d, id: item?.id, modelo, capacidad, costo } }), { borrador: clave, alTerminar: cerrarHoja });
  };
  if (item) $('#b-item', r).onclick = (ev) => {
    if (!confirm(`¿Eliminar ${nombreCorto(item.modelo, item.capacidad)} del inventario? Usa esto solo para corregir errores de carga; las ventas llegan en la etapa 2.`)) return;
    guardar(ev.currentTarget, () => rpc('borrar_item', { p_id: item.id }), { borrador: clave, alTerminar: cerrarHoja });
  };
}

// ---------- Saldos de cuentas ----------
function formSaldos() {
  const r = abrirHoja('Saldos de las cuentas', `<p class="ayuda">Escribe el saldo actual de cada cuenta. Úsalo para cargar el balance inicial; el cuadre de caja (etapa 4) es para cuadrar después.</p>
    ${S.cuentas.map((c) => `<label>${esc(c.nombre)}<input data-plata data-cuenta="${c.id}" value="${c.saldo}"></label>`).join('')}
    <button class="btn primario grande" id="g-saldos">Guardar saldos</button>`);
  camposPlata(r);
  $('#g-saldos', r).onclick = (ev) => {
    const cambios = $$('[data-cuenta]', r).map((el) => ({ id: el.dataset.cuenta, saldo: valPlata(el) ?? 0 }))
      .filter((x) => Number(S.cuentas.find((c) => c.id === x.id).saldo) !== x.saldo);
    if (!cambios.length) return cerrarHoja();
    guardar(ev.currentTarget, () => rpc('fijar_saldos', { p: cambios }), { alTerminar: cerrarHoja });
  };
}

// ---------- Por entregar ----------
function formEntrega(e, yaAcepto = false) {
  const clave = 'entrega:' + (e?.id || '');
  const r = abrirHoja(e ? 'Equipo por entregar' : 'Nuevo equipo por entregar', `
    <label>Cliente<input name="cliente" value="${esc(e?.cliente || '')}"></label>
    <label>Equipo<input name="equipo" value="${esc(e?.equipo || '')}" placeholder="Ej: 15PM 256G Negro"></label>
    <label>Fecha<input type="date" name="fecha" value="${e?.fecha || S.hoy}"></label>
    <label>Nota<input name="nota" value="${esc(e?.nota || '')}"></label>
    <button class="btn primario grande" id="g">Guardar</button>
    ${e ? '<button class="btn grande" id="ent">✓ Ya se entregó</button><button class="btn peligro grande" id="del">Eliminar</button>' : ''}`);
  const leer = () => Object.fromEntries($$('[name]', r).map((x) => [x.name, x.value]));
  const aplicar = (d) => { for (const k in d) if ($(`[name="${k}"]`, r)) $(`[name="${k}"]`, r).value = d[k]; };
  yaAcepto ? aplicar(leerBorrador(clave) || {}) : preguntarBorrador(clave, aplicar);
  autoBorrador(r, clave, leer);
  $('#g', r).onclick = (ev) => { const d = leer(); if (!d.cliente.trim() || !d.equipo.trim()) return toast('Falta el cliente o el equipo.', true); guardar(ev.currentTarget, () => rpc('guardar_entrega', { p: { ...d, id: e?.id } }), { borrador: clave, alTerminar: cerrarHoja }); };
  if (e) {
    $('#ent', r).onclick = (ev) => guardar(ev.currentTarget, () => rpc('guardar_entrega', { p: { ...leer(), id: e.id, entregado: true } }), { borrador: clave, alTerminar: cerrarHoja });
    $('#del', r).onclick = (ev) => confirm('¿Eliminar?') && guardar(ev.currentTarget, () => rpc('borrar_entrega', { p_id: e.id }), { borrador: clave, alTerminar: cerrarHoja });
  }
}

// ---------- Cuenta por cobrar (con cuotas) ----------
const TIPOS_COBRO = { cliente: 'Cliente', financiera: 'Financiera', prestamo: 'Préstamo que hice', otro: 'Otro' };
function formCobroCuenta(c, yaAcepto = false) {
  const clave = 'cobrocta:' + (c?.id || '');
  const r = abrirHoja(c ? 'Cuenta por cobrar' : 'Nueva cuenta por cobrar', `
    ${c ? `<p class="ayuda">Debe <b>${pesos(c.saldo)}</b> de ${pesos(c.monto)}. Para registrar un pago usa <b>Cobro</b> abajo.</p><button class="btn primario grande" id="pagar">Registrar pago de ${esc(c.persona)}</button>` : ''}
    <label>Quién debe<input name="persona" value="${esc(c?.persona || '')}"></label>
    <div class="dos"><label>Teléfono<input name="telefono" inputmode="tel" value="${esc(c?.telefono || '')}"></label>
      <label>Tipo<select name="tipo">${opciones(TIPOS_COBRO, c?.tipo || 'cliente')}</select></label></div>
    <label>Concepto<input name="concepto" value="${esc(c?.concepto || '')}" placeholder="Ej: saldo 15PM 256G"></label>
    <div class="dos"><label>${c ? 'Monto original' : 'Monto'}<input name="monto" data-plata value="${c?.monto ?? ''}"></label>
      ${c ? `<label>Saldo que debe<input name="saldo" data-plata value="${c.saldo}"></label>` : `<label>Fecha de pago<input type="date" name="fecha_pago" value=""></label>`}</div>
    ${c ? `<label>Fecha de pago<input type="date" name="fecha_pago" value="${c.fecha_pago || ''}"></label>` : ''}
    <h3>Cuotas <span class="etapa">opcional: si paga en varias partes</span></h3>
    <div id="cuotas"></div>
    <div class="dos"><button class="btn" type="button" id="add-q">＋ Cuota</button><button class="btn" type="button" id="rep-q">Repartir en partes iguales</button></div>
    <p class="ayuda" id="q-ayuda"></p>
    <label>Nota<input name="nota" value="${esc(c?.nota || '')}"></label>
    <button class="btn primario grande" id="g">Guardar</button>
    ${c ? '<button class="btn peligro grande" id="del">Eliminar</button>' : ''}`);
  const pintarQ = (qs) => {
    $('#cuotas', r).innerHTML = qs.map((q, k) => `<div class="color-fila dos" data-q><label>Fecha cuota ${k + 1}<input type="date" data-qf value="${q.fecha || ''}"></label>
      <label>Monto${Number(q.pagado) ? ` <span class="chip">pagado ${pesos(q.pagado)}</span>` : ''}<input data-plata data-qm data-pagado="${q.pagado || 0}" value="${q.monto ?? ''}"></label></div>`).join('');
    camposPlata($('#cuotas', r)); revisarQ();
  };
  const leerQ = () => $$('[data-q]', r).map((el) => ({ fecha: $('[data-qf]', el).value, monto: valPlata($('[data-qm]', el)) ?? 0, pagado: Number($('[data-qm]', el).dataset.pagado) || 0 }));
  const revisarQ = () => {
    const qs = leerQ(); if (!qs.length) { $('#q-ayuda', r).textContent = ''; return; }
    const total = qs.reduce((a, q) => a + q.monto, 0), m = valPlata($('[name="monto"]', r)) || 0;
    $('#q-ayuda', r).textContent = `Suma de cuotas: ${pesos(total)}` + (total !== m ? ` · ⚠ no coincide con el monto (${pesos(m)})` : ' ✓');
    $('#q-ayuda', r).className = 'ayuda' + (total !== m ? ' warn' : '');
  };
  const leer = () => ({ ...Object.fromEntries($$('[name]', r).map((x) => [x.name, x.value])), cuotas: leerQ() });
  const aplicar = (d) => { for (const k in d) if (k !== 'cuotas' && $(`[name="${k}"]`, r)) $(`[name="${k}"]`, r).value = d[k]; pintarQ(d.cuotas || []); camposPlata(r); };
  camposPlata(r); pintarQ(c?.cuotas || []);
  yaAcepto ? aplicar(leerBorrador(clave) || {}) : preguntarBorrador(clave, aplicar);
  autoBorrador(r, clave, leer); r.addEventListener('input', revisarQ);
  $('#add-q', r).onclick = () => { const qs = leerQ(); const ult = qs.at(-1)?.fecha || S.hoy; pintarQ([...qs, { fecha: sumarDias(ult, 30), monto: '' }]); };
  $('#rep-q', r).onclick = () => {
    const m = valPlata($('[name="monto"]', r)) || 0; const n = parseInt(prompt('¿En cuántas cuotas?', String(Math.max(2, leerQ().length))), 10);
    if (!n || n < 1 || !m) return;
    const base = Math.floor(m / n / 1000) * 1000, ult = m - base * (n - 1);
    pintarQ(Array.from({ length: n }, (_, k) => ({ fecha: sumarDias(S.hoy, 30 * (k + 1)), monto: k === n - 1 ? ult : base })));
  };
  if (c) $('#pagar', r).onclick = () => { cerrarHoja(); formRecibirCobro(false, c.id); };
  $('#g', r).onclick = (ev) => {
    const d = leer(); const monto = valPlata($('[name="monto"]', r));
    if (!d.persona.trim()) return toast('Escribe quién debe.', true);
    if (monto === null) return toast('Escribe el monto.', true);
    if (d.cuotas.some((q) => !q.fecha)) return toast('Cada cuota necesita su fecha.', true);
    const p = { ...d, id: c?.id, monto, saldo: c ? valPlata($('[name="saldo"]', r)) : monto };
    guardar(ev.currentTarget, () => rpc('guardar_cobro', { p }), { borrador: clave, alTerminar: cerrarHoja });
  };
  if (c) $('#del', r).onclick = (ev) => confirm(`¿Eliminar la cuenta por cobrar de ${c.persona}?`) && guardar(ev.currentTarget, () => rpc('borrar_cobro', { p_id: c.id }), { borrador: clave, alTerminar: cerrarHoja });
}

// ---------- Recibir un cobro (botón Cobro) ----------
function formRecibirCobro(yaAcepto = false, preId = null) {
  if (!S.por_cobrar.length) return toast('No hay cuentas por cobrar.');
  const clave = 'cobro:';
  const r = abrirHoja('Recibir un cobro', `
    <label>Quién paga<select name="cobro">${S.por_cobrar.map((c) => `<option value="${c.id}" ${c.id === preId ? 'selected' : ''}>${esc(c.persona)} · debe ${pesos(c.saldo)}</option>`).join('')}</select></label>
    <p class="ayuda" id="c-info"></p>
    <label>Cuánto pagó<input name="monto" data-plata></label>
    <label>A qué cuenta entró<select name="cuenta">${S.cuentas.map((c) => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('')}</select></label>
    <label>Nota<input name="nota"></label>
    <button class="btn primario grande" id="g">Guardar cobro</button>`);
  const info = () => {
    const c = S.por_cobrar.find((x) => x.id === $('[name="cobro"]', r).value); const q = proximaCuota(c);
    $('#c-info', r).textContent = `Debe ${pesos(c.saldo)}` + (q ? ` · próxima cuota ${pesos(q.resta)} el ${fechaCorta(q.fecha)}` : c.fecha_pago ? ` · paga el ${fechaCorta(c.fecha_pago)}` : '');
  };
  const leer = () => Object.fromEntries($$('[name]', r).map((x) => [x.name, x.value]));
  const aplicar = (d) => { for (const k in d) if ($(`[name="${k}"]`, r)) $(`[name="${k}"]`, r).value = d[k]; camposPlata(r); info(); };
  camposPlata(r); info();
  yaAcepto ? aplicar(leerBorrador(clave) || {}) : preguntarBorrador(clave, aplicar);
  autoBorrador(r, clave, leer); $('[name="cobro"]', r).onchange = info;
  $('#g', r).onclick = (ev) => {
    const d = leer(), monto = valPlata($('[name="monto"]', r));
    if (!monto) return toast('Escribe cuánto pagó.', true);
    guardar(ev.currentTarget, () => rpc('registrar_cobro', { p_cobro: d.cobro, p_cuenta: d.cuenta, p_monto: monto, p_nota: d.nota }), { borrador: clave, alTerminar: cerrarHoja });
  };
}

// ---------- Deudas ----------
const TIPOS_DEUDA = { proveedor: 'Proveedor', prestamo: 'Préstamo recibido', anticipo: 'Anticipo de cliente', otro: 'Otro' };
function formDeuda(d, yaAcepto = false) {
  const clave = 'deuda:' + (d?.id || '');
  const r = abrirHoja(d ? 'Deuda' : 'Nueva deuda', `
    <label>A quién le debo<input name="acreedor" value="${esc(d?.acreedor || '')}"></label>
    <label>Tipo<select name="tipo">${opciones(TIPOS_DEUDA, d?.tipo || 'proveedor')}</select></label>
    <label>Concepto<input name="concepto" value="${esc(d?.concepto || '')}"></label>
    <div class="dos"><label>${d ? 'Monto original' : 'Monto'}<input name="monto" data-plata value="${d?.monto ?? ''}"></label>
      ${d ? `<label>Saldo que debo<input name="saldo" data-plata value="${d.saldo}"></label>` : '<label>Fecha de pago<input type="date" name="fecha_pago"></label>'}</div>
    ${d ? `<label>Fecha de pago<input type="date" name="fecha_pago" value="${d.fecha_pago || ''}"></label>` : ''}
    <label>Nota<input name="nota" value="${esc(d?.nota || '')}"></label>
    <button class="btn primario grande" id="g">Guardar</button>
    ${d ? `<p class="ayuda">Debes ${pesos(d.saldo)}. Usa "Pagar" para que la plata salga de una cuenta; editar el saldo aquí no mueve plata.</p><button class="btn grande" id="pagar">Pagar esta deuda</button><button class="btn peligro grande" id="del">Eliminar</button>` : ''}`);
  const leer = () => Object.fromEntries($$('[name]', r).map((x) => [x.name, x.value]));
  const aplicar = (x) => { for (const k in x) if ($(`[name="${k}"]`, r)) $(`[name="${k}"]`, r).value = x[k]; camposPlata(r); };
  camposPlata(r);
  yaAcepto ? aplicar(leerBorrador(clave) || {}) : preguntarBorrador(clave, aplicar);
  autoBorrador(r, clave, leer);
  $('#g', r).onclick = (ev) => {
    const x = leer(), monto = valPlata($('[name="monto"]', r));
    if (!x.acreedor.trim()) return toast('Escribe a quién le debes.', true);
    if (monto === null) return toast('Escribe el monto.', true);
    guardar(ev.currentTarget, () => rpc('guardar_deuda', { p: { ...x, id: d?.id, monto, saldo: d ? valPlata($('[name="saldo"]', r)) : monto } }), { borrador: clave, alTerminar: cerrarHoja });
  };
  if (d) $('#pagar', r).onclick = () => M.formPagarDeuda(d.id);
  if (d) $('#del', r).onclick = (ev) => confirm(`¿Eliminar la deuda con ${d.acreedor}?`) && guardar(ev.currentTarget, () => rpc('borrar_deuda', { p_id: d.id }), { borrador: clave, alTerminar: cerrarHoja });
}

// ---------- Configuración ----------
function formConfig() {
  const c = S.config;
  const r = abrirHoja('Configuración del negocio', `
    <label>Nombre<input name="nombre" value="${esc(c.nombre)}"></label>
    <label>NIT<input name="nit" value="${esc(c.nit)}"></label>
    <label>Dirección<input name="direccion" value="${esc(c.direccion)}"></label>
    <div class="dos"><label>WhatsApp<input name="whatsapp" inputmode="tel" value="${esc(c.whatsapp)}"></label>
      <label>Instagram<input name="instagram" value="${esc(c.instagram)}" placeholder="@"></label></div>
    <label>Comisión Bold (%)<input name="bold_comision" inputmode="decimal" value="${c.bold_comision}"></label>
    <label>Garantía (sale en la factura)<textarea name="garantia">${esc(c.garantia)}</textarea></label>
    <label>Condiciones (salen en la factura)<textarea name="condiciones">${esc(c.condiciones)}</textarea></label>
    <p class="ayuda">Usuario: ${esc(S.yo.nombre)} · ${esc(S.yo.rol)}</p>
    <button class="btn primario grande" id="g">Guardar</button>`);
  $('#g', r).onclick = (ev) => {
    const p = Object.fromEntries($$('[name]', r).map((x) => [x.name, x.value.trim()]));
    p.bold_comision = String(p.bold_comision).replace(',', '.');
    if (isNaN(Number(p.bold_comision))) return toast('La comisión de Bold debe ser un número.', true);
    guardar(ev.currentTarget, () => rpc('guardar_config', { p }), { alTerminar: cerrarHoja });
  };
}

// ---------- Menús ----------
function menuInicial() {
  const r = abrirHoja('Cargar balance inicial', `<p class="ayuda">Carga lo que tienes hoy. Cada cosa queda registrada en Movimientos y se puede deshacer.</p>
    <div class="menu-mas">
      <button class="btn" data-m="saldos">1. Saldos de cuentas</button>
      <button class="btn" data-m="inv">2. Inventario</button>
      <button class="btn" data-m="cobrar">3. Por cobrar</button>
      <button class="btn" data-m="deuda">4. Deudas</button>
      <button class="btn" data-m="entrega">5. Por entregar</button>
      <button class="btn" data-m="config">6. Datos del negocio</button>
    </div>`);
  menuAcciones(r);
}
function menuMas() {
  const r = abrirHoja('Más', `<div class="menu-mas">
    <div class="grupo">Clientes</div>
    <button class="btn" data-m="cobros">Cobros de hoy y próximos</button>
    <button class="btn" data-m="cotizacion">Cotización</button>
    <button class="btn" data-m="lista">Lista de precios</button>
    <button class="btn" data-m="precios">Precios de venta</button>
    <div class="grupo">Mercancía</div>
    <button class="btn" data-m="compra">Nueva compra</button>
    <button class="btn" data-m="recibir">Recibir mercancía</button>
    <button class="btn" data-m="pedir">Qué pedir</button>
    <div class="grupo">Balance</div>
    <button class="btn" data-m="inv">Agregar al inventario</button>
    <button class="btn" data-m="cobrar">Nueva cuenta por cobrar</button>
    <button class="btn" data-m="deuda">Nueva deuda</button>
    <button class="btn" data-m="entrega">Equipo por entregar</button>
    <button class="btn" data-m="saldos">Saldos de cuentas</button>
    <button class="btn" data-m="inicial">Balance inicial</button>
    <div class="grupo">Plata</div>
    <button class="btn" data-m="gasto">Gasto del local</button>
    <button class="btn" data-m="ingreso">Otro ingreso</button>
    <button class="btn" data-m="pagar">Pagar deuda</button>
    <button class="btn" data-m="prestamo">Recibir préstamo o anticipo</button>
    <button class="btn" data-m="prestar">Prestar plata</button>
    <button class="btn" data-m="traslado">Traslado entre cuentas</button>
    <button class="btn" data-m="cruce">Cruce de cuentas</button>
    <button class="btn" data-m="cuadre">Cuadre de caja</button>
    <div class="grupo">App</div>
    <button class="btn" data-m="cerrarmes">Cerrar el mes</button>
    <button class="btn" data-m="respaldo">Copia de seguridad</button>
    <button class="btn" data-m="config">Configuración</button>
    <button class="btn" data-m="clave">Cambiar mi contraseña</button>
    <button class="btn" data-m="salir">Cerrar sesión</button>
  </div>`);
  menuAcciones(r);
}
function formClave() {
  const r = abrirHoja('Cambiar mi contraseña', `<p class="ayuda">Usuario: ${esc(S.yo.nombre)}${S.yo.email ? ' · ' + esc(S.yo.email) : ''}</p>
    <label>Contraseña nueva<input type="password" name="c1" autocomplete="new-password"></label>
    <label>Repítela<input type="password" name="c2" autocomplete="new-password"></label>
    <p class="ayuda">Mínimo 8 caracteres.</p>
    <button class="btn primario grande" id="g">Cambiar contraseña</button>`);
  $('#g', r).onclick = async (ev) => {
    const a = $('[name="c1"]', r).value, b = $('[name="c2"]', r).value;
    if (a.length < 8) return toast('La contraseña debe tener al menos 8 caracteres.', true);
    if (a !== b) return toast('Las dos contraseñas no son iguales.', true);
    const btn = ev.currentTarget; btn.disabled = true;
    try { const { error } = await conTiempo(sb.auth.updateUser({ password: a }), 20000); if (error) throw error; toast('Contraseña cambiada ✓'); cerrarHoja(); }
    catch (e) { toast(/same/i.test(e.message) ? 'Esa ya es tu contraseña actual.' : 'No se cambió: ' + mensajeError(e).replace('No se guardó: ', ''), true, 7000); }
    finally { btn.disabled = false; }
  };
}
function menuAcciones(r) {
  $$('[data-m]', r).forEach((b) => b.onclick = async () => {
    const m = b.dataset.m;
    if (m === 'saldos') formSaldos(); else if (m === 'inv') formItem(null, 'nuevo'); else if (m === 'cobrar') formCobroCuenta(null);
    else if (m === 'deuda') formDeuda(null); else if (m === 'entrega') formEntrega(null); else if (m === 'config') formConfig();
    else if (m === 'inicial') menuInicial();
    else if (m === 'compra') K.formCompra();
    else if (m === 'cobros') X.vistaCobros(); else if (m === 'cotizacion') X.formCotizacion(); else if (m === 'lista') X.listaPrecios();
    else if (m === 'precios') X.formPrecios(); else if (m === 'pedir') X.quePedir(); else if (m === 'cerrarmes') X.formCerrarMes();
    else if (m === 'respaldo') X.respaldo(b);
    else if (m === 'clave') formClave();
    else if (m === 'gasto') M.formGasto(); else if (m === 'ingreso') M.formIngreso(); else if (m === 'pagar') M.formPagarDeuda();
    else if (m === 'prestamo') M.formRecibirPrestamo(); else if (m === 'prestar') M.formPrestar(); else if (m === 'traslado') M.formTraslado();
    else if (m === 'cruce') M.formCruce(); else if (m === 'cuadre') M.formCuadre();
    else if (m === 'recibir') K.formRecibir();
    else if (m === 'salir') { if (hayBorradores().length && !confirm('Tienes borradores sin guardar en este celular. Se conservan; ¿cerrar sesión?')) return; await sb.auth.signOut(); location.reload(); }
  });
}
$$('.barra-abajo button').forEach((b) => b.onclick = () => {
  const a = b.dataset.accion;
  if (!S) return;
  if (a === 'mas') menuMas();
  else if (a === 'cobro') formRecibirCobro();
  else if (a === 'venta') V.formVenta();
  else if (a === 'compra') K.formCompra();
});

// Errores inesperados: nunca dejar la app muda
addEventListener('unhandledrejection', (e) => toast(mensajeError(e.reason).replace('No se guardó: ', 'Error: '), true, 6000));

// Ventas (etapa 2)
const V = instalarVentas({
  sb, S: () => S, rpc, guardar, abrirHoja, cerrarHoja, toast, camposPlata, valPlata, opciones,
  guardarBorrador, leerBorrador, borrarBorrador, conTiempo, mensajeError, irTab, copiar,
});

// Compras (etapa 3)
const K = instalarCompras({
  sb, S: () => S, rpc, guardar, abrirHoja, cerrarHoja, toast, camposPlata, valPlata,
  guardarBorrador, leerBorrador, borrarBorrador, conTiempo, mensajeError, irTab,
});

// Botón Más (etapa 4)
const M = instalarMas({ sb, S: () => S, rpc, guardar, abrirHoja, cerrarHoja, toast, camposPlata, valPlata, conTiempo, mensajeError });

// Mes (etapa 5)
const MS = instalarMes({ sb, S: () => S, rpc, guardar, abrirHoja, cerrarHoja, toast, camposPlata, valPlata, conTiempo, mensajeError });

// Extras (etapa 6)
const X = instalarExtras({ sb, S: () => S, rpc, guardar, abrirHoja, cerrarHoja, toast, camposPlata, valPlata, conTiempo, mensajeError, copiar,
  formRecibirCobro: (a, id) => formRecibirCobro(a, id) });

iniciar();
