const emptyData = () => ({ users: [], trucks: [], silos: [], nfs: [], mov: [], revs: [] });
let db = emptyData();
let me = null, view = 'dash', flash = null;
let modalTrigger = null;
const $ = (selector) => document.querySelector(selector);
const val = (id) => document.getElementById(id).value.trim();
const esc = (value) => String(value ?? '').replace(/[&<>\"]/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;'
}[char]));
const fmt = (value) => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const fdt = (value) => new Date(value).toLocaleString('pt-BR');
const fd = (value) => value.split('-').reverse().join('/');
const today = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
};
const BASES = ['Rio Verde', 'Ribas do Rio Pardo'];
const PRODS = ['Soja', 'Milho', 'Fertilizantes', 'Insumos', 'Outro'];
const TIPOS = ['Preventiva', 'Corretiva', 'Troca de óleo', 'Freios', 'Pneus', 'Elétrica', 'Suspensão'];
const ITENS = ['Óleo e filtros', 'Freios', 'Pneus', 'Elétrica', 'Suspensão', 'Luzes'];
const ST = ['Concluída', 'Em andamento', 'Atenção / manutenção pendente'];
const BRAND_LOGO = '<img class="brand-logo" src="/images/logo.png" alt="AMAGGI" width="1396" height="146">';

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  let payload = null;
  if (response.status !== 204) {
    const body = await response.text();
    if (body.trim()) {
      try {
        payload = JSON.parse(body);
      } catch {
        throw new Error(`O servidor retornou uma resposta inválida (HTTP ${response.status}).`);
      }
    } else if (response.ok) {
      throw new Error(`O servidor retornou uma resposta vazia (HTTP ${response.status}).`);
    }
  }
  if (!response.ok) {
    const error = new Error(
      payload?.error || `Não foi possível concluir a operação (HTTP ${response.status}).`,
    );
    if (response.status === 401 && path !== '/api/auth/login') {
      error.sessionExpired = true;
      expireSession(error.message);
    }
    throw error;
  }
  return payload;
}

function expireSession(message) {
  me = null;
  db = emptyData();
  view = 'dash';
  flash = null;
  render();
  const loginError = $('#le');
  if (loginError) loginError.textContent = message;
}

async function refreshData() {
  const data = await api('/api/bootstrap');
  me = data.user;
  db = data;
}

async function mutate(path, method, data, successMessage) {
  const options = { method };
  if (data !== undefined) options.body = JSON.stringify(data);
  let result;
  try {
    result = await api(path, options);
  } catch (error) {
    msg('err', error.message);
    return;
  }
  try {
    await refreshData();
  } catch (error) {
    const message = error.sessionExpired
      ? error.message
      : `Operação concluída, mas não foi possível atualizar os dados: ${error.message}`;
    msg('err', message);
    return;
  }
  flash = {
    t: 'ok',
    m: typeof successMessage === 'function' ? successMessage(result) : successMessage
  };
  cm();
  render();
}

async function initApp() {
  try {
    const session = await api('/api/auth/session');
    me = session.user;
    if (me) await refreshData();
    render();
  } catch (error) {
    if (error.sessionExpired) return;
    $('#app').innerHTML = '<main class="card"><h1>Sistema indisponível</h1><p>' + esc(error.message) + '</p><button class="btn" data-action="retry">Tentar novamente</button></main>';
  }
}

const isA = () => me?.perfil === 'ADMIN';
const roleLabel = (perfil) => perfil === 'ADMIN' ? 'Gestor' : perfil.toLowerCase();
const silo = (base) => db.silos.find((item) => item.base === base);
const uname = (id) => (db.users.find((user) => user.id === id) || {}).nome || '—';
const sel=(id, o, v='', x='')=>`<select id="${id}" ${x}>${o.map(a=>{const[k,t]=Array.isArray(a)?a:[a,a];return`<option value="${esc(k)}"${k==v?' selected':''}>${esc(t)}</option>`}).join('')}</select>`;
const F=(l, h, c='')=>`<label class="${c}">${l}${h}</label>`;
const trOpts=()=>db.trucks.map(t=>[t.placa, t.placa+' · '+t.modelo]);
const driverUsers=()=>db.users.filter(u=>u.perfil==='MOTORISTA'||u.perfil==='ADMIN');
const drOpts=()=>driverUsers().filter(u=>u.ativo).map(u=>[u.id, u.nome]);
const msg=(t, m)=>{
  const h=`<div class="al ${t}" role="${t==='err'?'alert':'status'}" aria-live="${t==='err'?'assertive':'polite'}">${esc(m)}</div>`,
  o=document.querySelector('.mf.open');
  if(o){
    let e=o.querySelector('.fe');
    if(!e){
      e=document.createElement('div');
      e.className='fe';
      o.querySelector('.mh').after(e)
    }
    e.innerHTML=h;
    o.scrollTop=0
  }
  else if ($('#fl')) {
    $('#fl').innerHTML=h;
    scrollTo(0, 0)
  } else if ($('#le')) {
    $('#le').textContent=m;
  } else {
    toast(t, m);
  }
};
function openM(id, r=1){
  const f=document.getElementById(id);
  if (!f) return;
  modalTrigger = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null;
  if(r)f.reset();
  if(!f.querySelector('.mh'))f.insertAdjacentHTML('afterbegin', `<div class="mh"><h3>${esc(f.dataset.t)}</h3><button type="button" class="btn s" data-action="close">Fechar</button></div>`);
  const title = f.querySelector('.mh h3');
  title.id = `${id}-title`;
  f.setAttribute('role', 'dialog');
  f.setAttribute('aria-modal', 'true');
  f.setAttribute('aria-labelledby', title.id);
  const e=f.querySelector('.fe');
  if(e)e.remove();
  f.classList.add('open');
  $('#bd').style.display='block';
  $('#bd').setAttribute('aria-hidden', 'false');
  if(id==='nfF')prev();
  if(id==='sF'&&r)fillA();
  const i=f.querySelector('input:not([type=hidden]),select');
  if(i)i.focus()
}
function cm(){
  document.querySelectorAll('.mf.open').forEach(f=>f.classList.remove('open'));
  const backdrop = $('#bd');
  if (backdrop) {
    backdrop.style.display='none';
    backdrop.setAttribute('aria-hidden', 'true');
  }
  if (modalTrigger?.isConnected) modalTrigger.focus();
  modalTrigger = null;
}
addEventListener('keydown', e=>{
  const modal = document.querySelector('.mf.open');
  if(e.key==='Escape') {
    cm();
    return;
  }
  if (e.key !== 'Tab' || !modal) return;
  const focusable = [...modal.querySelectorAll(
    'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
  )];
  if (!focusable.length) {
    e.preventDefault();
    modal.focus();
    return;
  }
  if (e.shiftKey && document.activeElement === focusable[0]) {
    e.preventDefault();
    focusable[focusable.length - 1].focus();
  } else if (!e.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
    e.preventDefault();
    focusable[0].focus();
  }
});
async function doLogin(e){
  e.preventDefault();
  try{
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        login: val('lg'),
        password: document.getElementById('pw').value
      })
    });
    await refreshData();
    view = 'dash';
    render();
  } catch(error) {
    $('#le').textContent = error.message;
  }
}
async function logout(){
  try{
    await api('/api/auth/logout', { method: 'POST' });
    me = null;
    db = { users: [], trucks: [], silos: [], nfs: [], mov: [], revs: [] };
    view = 'dash';
    render();
  } catch(error) {
    toast('err', error.message);
  }
}
function go(v){
  view=v;
  render()
}
const IC={
  dash:'<rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/>',
  nf:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h8"/>',
  rev:'<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.4 2.4-2.6-.6-.6-2.6z"/>',
  silo:'<path d="M6 21V7a6 6 0 0 1 12 0v14M6 21h12M6 11h12M6 16h12"/>',
  mot:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  cam:'<path d="M2 6h12v10H2zM14 9h5l3 3v4h-8"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>'
};
const ic=k=>`<svg class="ic" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${IC[k]}</svg>`;
function byProd(nf){
  const m={};
  nf.forEach(n=>m[n.prod]=(m[n.prod]||0)+n.peso);
  const mx=Math.max(1, ...Object.values(m));
  return Object.entries(m).sort((a, b)=>b[1]-a[1]).map(([k, v])=>`<div class="hb"><span>${esc(k)}</span><div><i style="width:${v/mx*100}%"></i></div><b>${fmt(v)} t</b></div>`).join('')||'<p class="hint">Sem dados ainda.</p>'
}
function alerts(rv){
  const a=[];
  db.silos.forEach(s=>{
    if(pct(s)>=85)a.push(['e', `${s.nome} com ${pct(s)}% de ocupação`])
  });
  rv.filter(r=>r.status!==ST[0]).slice(0, 4).forEach(r=>a.push([r.status===ST[1]?'':'e', `${r.placa} · ${r.tipo}: ${r.status}`]));
  return a.map(([c, t])=>`<div class="alr"><i class="dot ${c}"></i>${esc(t)}</div>`).join('')||'<div class="alr"><i class="dot k"></i>Nenhum alerta no momento.</div>'
}
const MENU=()=>[['dash', 'Painel'], ['nf', 'Notas Fiscais'], ['rev', 'Revisões'], ['silo', isA()?'Silos e auditoria':'Silos e histórico'], ...(isA()?[['mot', 'Motoristas'], ['cam', 'Caminhões']]:[])];
function render(){
  const A=$('#app');
  if(!me){
    A.innerHTML=`<div class="login"><div class="lh"><div class="brand">${BRAND_LOGO}</div><h1>Gestão integrada de frota, notas fiscais e armazenagem</h1><p>Consulte o saldo dos silos de Rio Verde e Ribas do Rio Pardo, com rastreabilidade de cada lançamento.</p><ul><li>Saldo dos silos atualizado após cada descarga</li><li>Histórico de revisões por caminhão</li><li>Auditoria completa de ajustes</li></ul></div><form class="lc" id="loginF"><div class="brand">${BRAND_LOGO}</div><h2>Acesso ao sistema</h2><div class="fg">${F('E-mail, CPF ou usuário','<input id="lg" autocomplete="username" required>')}${F('Senha','<input id="pw" type="password" autocomplete="current-password" required>')}</div><p id="le" role="alert"></p><button class="btn">Entrar</button><p class="hint">Acesso restrito a usuários autorizados. Contas são criadas apenas pelo administrador.</p></form></div>`;
    return
  }
  const V={
    dash:vDash,
    nf:vNF,
    rev:vRev,
    silo:vSilo,
    mot:vMot,
    cam:vCam
  } [view];
  const fh='',
  fk=flash;
  flash=null;
  A.innerHTML=`<div class="shell"><nav aria-label="Navegação principal"><div class="brand">${BRAND_LOGO}</div>${MENU().map(([k,t])=>`<button class="${k===view?'on':''}" data-view="${k}"${k===view?' aria-current="page"':''}>${ic(k)}${t}</button>`).join('')}<div class="sp"></div><div class="u"><i class="av">${esc(me.nome.split(' ').map(w=>w[0]).slice(0,2).join('').toUpperCase())}</i><span>${esc(me.nome)}<small>${roleLabel(me.perfil)}</small></span></div><button data-action="logout">Sair</button></nav><main><div class="top"><b>${(MENU().find(m=>m[0]===view)||[])[1]}</b><span>${new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long',year:'numeric'})} · ${roleLabel(me.perfil)}</span></div><div id="fl">${fh}</div>${V()}</main></div><div id="bd" data-action="close" aria-hidden="true"></div>`;
  if(view==='nf'){
    nfT();
    prev()
  }
  if(view==='rev')revT();
  if(view==='silo')movT();
  if(fk)toast(fk.t, fk.m)
}
function toast(t, m){
  const d=document.createElement('div');
  d.className='toast '+t;
  d.textContent=m;
  d.setAttribute('role', t === 'err' ? 'alert' : 'status');
  d.setAttribute('aria-live', t === 'err' ? 'assertive' : 'polite');
  document.body.appendChild(d);
  setTimeout(()=>d.remove(), 5500)
}
const pct=s=>s.cap>0?Math.round(s.vol/s.cap*100):0;
const siloCard=s=>`<div class="card sc"><div class="ring" style="--p:${Math.min(100,pct(s))};--c:${pct(s)>=85?'var(--gold)':'var(--g2)'}"><b>${pct(s)}%</b></div><div style="flex:1"><h3>${esc(s.nome)}</h3><div class="hint">${esc(s.base)}</div><div class="bar"><i class="${pct(s)>=85?'w':''}" style="width:${Math.min(100,pct(s))}%"></i></div><span class="hint">${fmt(s.vol)} t de ${fmt(s.cap)} t · livre ${fmt(s.cap-s.vol)} t</span></div></div>`;
const mine=a=>isA()?a:a.filter(x=>(x.mot||x.user)===me.id);
function vDash(){
  const nf=mine(db.nfs),
  unloaded=nf.filter(n=>n.status==='Descarregada'),
  rv=mine(db.revs),
  pend=rv.filter(r=>r.status!==ST[0]);
  return`<div class="hd"><div><h1>Painel operacional</h1><p>Olá, ${esc(me.nome.split(' ')[0])}. Visão geral das bases.</p></div></div>
<div class="grid">${db.silos.map(siloCard).join('')}</div>
<div class="grid"><div class="kpi"><b>${nf.length}</b><span>Notas fiscais lançadas</span></div><div class="kpi" style="border-left-color:var(--gold)"><b>${nf.filter(n=>n.status==='Em trânsito').length}</b><span>NFs em trânsito (aguardando descarga)</span></div><div class="kpi"><b>${fmt(unloaded.reduce((a,n)=>a+n.peso,0))} t</b><span>Peso descarregado nos silos</span></div><div class="kpi" style="border-left-color:var(--gold)"><b>${pend.length}</b><span>Revisões pendentes / em andamento</span></div>${isA()?`<div class="kpi"><b>${db.users.filter(u=>u.perfil==='MOTORISTA'&&u.ativo).length}</b><span>Motoristas ativos</span></div>`:''}</div>
<div class="two"><div class="card"><h3 style="margin-bottom:6px">Peso movimentado por produto</h3>${byProd(unloaded)}</div><div class="card"><h3 style="margin-bottom:6px">Alertas operacionais</h3>${alerts(rv)}</div></div>
<div class="card"><h3 style="margin-bottom:10px">Últimas notas fiscais</h3><div class="tw"><table><tr><th>NF</th><th>Data</th><th>Base</th><th>Produto</th><th>Peso (t)</th><th>Placa</th><th>Status</th></tr>${nf.slice(0,5).map(n=>`<tr><td>${esc(n.numero)}</td><td>${fd(n.data)}</td><td>${esc(n.base)}</td><td>${esc(n.prod)}</td><td>${fmt(n.peso)}</td><td>${esc(n.placa)}</td><td>${nfTag(n)}</td></tr>`).join('')||'<tr><td colspan="7" class="hint">Nenhuma NF lançada ainda.</td></tr>'}</table></div></div>
<div class="card"><h3 style="margin-bottom:10px">Revisões recentes</h3>${revTable(rv.slice(0,5))}</div>`
}
function vNF(){
  return`<div class="hd"><div><h1>Notas Fiscais</h1><p>Gere a NF no carregamento. O peso só entra no silo quando você confirmar a descarga.</p></div><button class="btn" data-action="open-modal" data-modal="nfF">+ Nova NF</button></div>
<form class="card mf" id="nfF" data-t="Gerar nota fiscal (carregamento)"><div class="fg">${F('Número da NF','<input id="nf_n" required>')}${F('Data de emissão',`<input id="nf_d" type="date" value="${today()}" required>`)}${F('Base de destino',sel('nf_b',BASES,me.base,'data-action="preview"'))}${F('Produto / carga',sel('nf_p',PRODS))}${F('Peso da carga (t)','<input id="nf_w" type="number" step="0.01" min="0.01" data-action="preview" required>')}${F('Caminhão / placa',sel('nf_t',trOpts(),me.placa))}${isA()?F('Motorista',sel('nf_m',[['','Selecione o motorista'],...drOpts()])):''}<div class="full hint" id="nf_pv"></div>${F('Observações','<textarea id="nf_o" rows="2"></textarea>','full')}</div><p><button id="nfb" class="btn">Gerar NF</button></p></form>
<div class="card"><h3 style="margin-bottom:10px">Histórico</h3><div class="fl">${F('Base',sel('f_b',[['','Todas'],...BASES],'','data-filter="invoices"'))}${isA()?F('Motorista',sel('f_m',[['','Todos'],...driverUsers().map(u=>[u.id,u.nome])],'','data-filter="invoices"')):''}${F('Data','<input id="f_d" type="date" data-filter="invoices">')}${F('Nº da NF','<input id="f_n" data-filter="invoices">')}</div><div class="tw" id="nft"></div></div>`
}
function nfT(){
  const g=id=>document.getElementById(id)?.value||'';
  const search=g('f_n').toLocaleLowerCase('pt-BR');
  const r=mine(db.nfs).filter(n=>(!g('f_b')||n.base===g('f_b'))&&(!g('f_m')||n.mot===g('f_m'))&&(!g('f_d')||n.data===g('f_d'))&&(!search||n.numero.toLocaleLowerCase('pt-BR').includes(search)));
  $('#nft').innerHTML=`<table><tr><th>NF</th><th>Data</th><th>Base</th><th>Produto</th><th>Peso (t)</th><th>Placa</th><th>Motorista</th><th>Obs.</th><th>Status</th><th></th></tr>${r.map(n=>`<tr><td>${esc(n.numero)}</td><td>${fd(n.data)}</td><td>${esc(n.base)}</td><td>${esc(n.prod)}</td><td>${fmt(n.peso)}</td><td>${esc(n.placa)}</td><td>${esc(uname(n.mot))}</td><td>${esc(n.obs)}</td><td>${nfTag(n)}</td><td>${n.status==='Em trânsito'?`<button class="btn s" data-action="confirm-invoice" data-id="${n.id}">Confirmar descarga</button> <button class="btn s" data-action="confirm-delete" data-kind="n" data-id="${n.id}">Cancelar NF</button>`:''}</td></tr>`).join('')||'<tr><td colspan="10" class="hint">Nenhum registro.</td></tr>'}</table>`
}
const nfTag=n=>n.status==='Em trânsito'
  ?'<span class="tag w">Em trânsito</span>'
  :n.status==='Cancelada'
    ?'<span class="tag e">Cancelada</span>'
    :'<span class="tag">Descarregada</span>';
async function confNF(id){
  const n=db.nfs.find(x=>x.id===id);
  if(!n||n.status!=='Em trânsito')return;
  try {
    const result = await api('/api/invoices/' + encodeURIComponent(id) + '/confirm', {
      method: 'POST'
    });
    try {
      await refreshData();
    } catch (error) {
      const message = error.sessionExpired
        ? error.message
        : `Descarga confirmada, mas não foi possível atualizar os dados: ${error.message}`;
      msg('err', message);
      return;
    }
    flash = {
      t: 'ok',
      m: `Descarga da NF ${n.numero} confirmada. Silo ${result.base}: ${fmt(result.before)} t → ${fmt(result.after)} t.`
    };
    render();
  } catch(error) {
    msg('err', error.message);
  }
}
function prev(){
  const s=silo(val('nf_b')),
  w=parseFloat(val('nf_w'));
  $('#nf_pv').innerHTML=s?`Saldo atual: <b>${fmt(s.vol)} t</b>`+(w>0?` → previsto: <b>${fmt(s.vol+w)} t</b> (${s.cap>0?Math.round((s.vol+w)/s.cap*100):0}%)${s.vol+w>s.cap?' <span style="color:var(--err)">— excede a capacidade</span>':''}`:''):''
}
async function subNF(e){
  e.preventDefault();
  const numero=val('nf_n'),
  base=val('nf_b'),
  peso=parseFloat(val('nf_w')),
  placa=val('nf_t'),
  mot=isA()?val('nf_m'):me.id;
  const er=[];
  if(!numero)er.push('Informe o número da NF.');
  if(!(peso>0))er.push('O peso deve ser maior que zero.');
  if(!placa)er.push('Selecione o caminhão.');
  if(!mot)er.push('Selecione o motorista.');
  if(er.length)return msg('err', er.join(' '));
  await mutate('/api/invoices', 'POST', {
    numero,
    data: val('nf_d'),
    base,
    prod: val('nf_p'),
    peso,
    placa,
    mot,
    obs: val('nf_o')
  }, 'NF registrada como Em trânsito. O saldo será atualizado após a descarga.');
}
const stTag=s=>`<span class="tag ${s===ST[0]?'':s===ST[1]?'w':'e'}">${esc(s)}</span>`;
const revStatusControl=x=>`<select class="status-select" data-action="revision-status" data-id="${esc(x.id)}" aria-label="Status da manutenção ${esc(x.placa)}">${ST.map(status=>`<option value="${esc(status)}"${status===x.status?' selected':''}>${esc(status)}</option>`).join('')}</select>`;
const revTable=r=>`<div class="tw"><table><tr><th>Data</th><th>Placa</th><th>Motorista</th><th>Base</th><th>Tipo</th><th>Km</th><th>Itens</th><th>Status</th><th>Obs.</th></tr>${r.map(x=>`<tr><td>${fd(x.data)}</td><td>${esc(x.placa)}</td><td>${esc(uname(x.mot))}</td><td>${esc(x.base)}</td><td>${esc(x.tipo)}</td><td>${fmt(x.km)}</td><td>${esc(x.itens.join(', '))}</td><td>${isA()?revStatusControl(x):stTag(x.status)}</td><td>${esc(x.obs)}</td></tr>`).join('')||'<tr><td colspan="9" class="hint">Nenhuma revisão.</td></tr>'}</table></div>`;
function vRev(){
  return`<div class="hd"><div><h1>Revisões de caminhão</h1><p>Registre manutenções preventivas e corretivas.</p></div><button class="btn" data-action="open-modal" data-modal="rF">+ Nova revisão</button></div>
<form class="card mf" id="rF" data-t="Registrar revisão de caminhão"><div class="fg">${F('Caminhão / placa',sel('r_t',trOpts(),me.placa))}${isA()?F('Motorista',sel('r_m',[['','Selecione o motorista'],...drOpts()])):''}${F('Data',`<input id="r_d" type="date" value="${today()}" required>`)}${F('Km atual','<input id="r_k" type="number" min="0" required>')}${F('Base',sel('r_b',BASES,me.base))}${F('Tipo de revisão',sel('r_p',TIPOS))}${F('Status',sel('r_s',ST))}<div class="full"><span class="hint">Itens revisados</span><div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:6px">${ITENS.map(i=>`<label class="chk"><input type="checkbox" name="ri" value="${i}">${i}</label>`).join('')}</div></div>${F('Observações','<textarea id="r_o" rows="2"></textarea>','full')}</div><p><button id="rb" class="btn">Registrar revisão</button></p></form>
<div class="card"><h3 style="margin-bottom:10px">Histórico</h3><div class="fl">${F('Placa',sel('g_t',[['','Todas'],...trOpts()],'','data-filter="revisions"'))}${isA()?F('Motorista',sel('g_m',[['','Todos'],...driverUsers().map(u=>[u.id,u.nome])],'','data-filter="revisions"')):''}</div><div id="rvt"></div></div>`
}
function revT(){
  const g=id=>document.getElementById(id)?.value||'';
  $('#rvt').innerHTML=revTable(mine(db.revs).filter(r=>(!g('g_t')||r.placa===g('g_t'))&&(!g('g_m')||r.mot===g('g_m'))))
}
async function updateRevisionStatus(select){
  const revision=db.revs.find(item=>item.id===select.dataset.id);
  if(!revision||revision.status===select.value)return;
  const previous=revision.status;
  select.disabled=true;
  try{
    await api(`/api/revisions/${encodeURIComponent(revision.id)}/status`,{
      method:'PATCH',
      body:JSON.stringify({status:select.value})
    });
  }catch(error){
    if(select.isConnected){
      select.value=previous;
      select.disabled=false;
    }
    msg('err',error.message);
    return;
  }
  try{
    await refreshData();
  }catch(error){
    if(select.isConnected)select.disabled=false;
    const message=error.sessionExpired
      ?error.message
      :`Status atualizado, mas não foi possível atualizar os dados: ${error.message}`;
    msg('err',message);
    return;
  }
  flash={t:'ok',m:'Status da manutenção atualizado.'};
  render();
}
async function subRev(e){
  e.preventDefault();
  const km=parseInt(val('r_k')),
  it=[...document.querySelectorAll('[name=ri]:checked')].map(c=>c.value),
  mot=isA()?val('r_m'):me.id,
  er=[];
  if(!(km>=0))er.push('Informe o km atual.');
  if(!mot)er.push('Selecione o motorista.');
  if(!it.length)er.push('Marque ao menos um item revisado.');
  if(er.length)return msg('err', er.join(' '));
  await mutate('/api/revisions', 'POST', {
    placa: val('r_t'),
    mot,
    data: val('r_d'),
    km,
    base: val('r_b'),
    tipo: val('r_p'),
    itens: it,
    status: val('r_s'),
    obs: val('r_o')
  }, 'Revisão registrada com sucesso.');
}
function vSilo(){
  return`<div class="hd"><div><h1>Silos${isA()?' e auditoria':''}</h1><p>Capacidade atual e histórico de movimentações.</p></div>${isA()?`<button class="btn" data-action="open-modal" data-modal="sF">Ajustar capacidade / saldo</button>`:''}</div><div class="grid">${db.silos.map(siloCard).join('')}</div>
${isA()?`<form class="card mf" id="sF" data-t="Ajuste de capacidade / correção de inventário"><div class="fg">${F('Silo',sel('a_s',db.silos.map(s=>[s.id,s.nome]),'','data-action="fill-silo"'))}${F('Capacidade máxima (t)','<input id="a_c" type="number" min="1" step="0.01" required>')}${F('Saldo atual (t)','<input id="a_v" type="number" min="0" step="0.01" required>')}${F('Motivo (obrigatório)','<input id="a_o" required>','full')}</div><p><button class="btn">Salvar ajuste</button></p></form>`:''}
<div class="card"><h3 style="margin-bottom:10px">Movimentações</h3><div class="fl">${F('Base',sel('m_b',[['','Todas'],...BASES],'','data-filter="movements"'))}</div><div class="tw" id="mvt"></div></div>`
}
function fillA(){
  const s=db.silos.find(x=>x.id===val('a_s'));
  if(s){
    document.getElementById('a_c').value=s.cap;
    document.getElementById('a_v').value=s.vol
  }
}
function movT(){
  if(isA())fillA();
  const b=document.getElementById('m_b')?.value||'';
  const r=mine(db.mov).filter(m=>!b||m.base===b);
  $('#mvt').innerHTML=`<table><tr><th>Data/hora</th><th>Base</th><th>Tipo</th><th>Usuário</th><th>NF</th><th>Placa</th><th>Variação (t)</th><th>Anterior</th><th>Novo</th><th>Obs.</th></tr>${r.map(m=>`<tr><td>${fdt(m.ts)}</td><td>${esc(m.base)}</td><td>${esc(m.tipo)}</td><td>${esc(uname(m.user))}</td><td>${esc(m.nf||'—')}</td><td>${esc(m.placa||'—')}</td><td>${m.delta>0?'+':''}${fmt(m.delta)}</td><td>${fmt(m.antes)}</td><td>${fmt(m.depois)}</td><td>${esc(m.obs)}</td></tr>`).join('')||'<tr><td colspan="10" class="hint">Sem movimentações.</td></tr>'}</table>`
}
async function adjSilo(e){
  e.preventDefault();
  const c=parseFloat(val('a_c')),
  v=parseFloat(val('a_v')),
  o=val('a_o');
  if(!(c>0)||!(v>=0)||!o)return msg('err', 'Preencha todos os campos.');
  if(v>c)return msg('err', 'O saldo não pode exceder a capacidade máxima.');
  await mutate('/api/silos/' + encodeURIComponent(val('a_s')) + '/adjust', 'POST', {
    capacidade: c,
    saldo: v,
    motivo: o
  }, 'Ajuste registrado na auditoria.');
}
function vMot(){
  return`<div class="hd"><div><h1>Motoristas e acessos</h1><p>Somente administradores criam e gerenciam contas.</p></div><button class="btn" data-action="open-modal" data-modal="uF">+ Novo usuário</button></div>
<form class="card mf" id="uF" data-t="Cadastro de usuário"><input type="hidden" id="u_id"><div class="fg">${F('Nome completo','<input id="u_n" required>')}${F('Senha','<input id="u_p" type="password" minlength="8" autocomplete="new-password">')}${F('Perfil',sel('u_f',[['MOTORISTA','motorista'],['ADMIN','Gestor']]))}${F('Base padrão',sel('u_b',BASES))}${F('Veículo padrão',sel('u_t',[['','—'],...trOpts()]))}</div><p><button class="btn">Salvar usuário</button></p></form>
<div class="card"><div class="tw"><table><tr><th>Nome</th><th>Login</th><th>Perfil</th><th>Base</th><th>Veículo</th><th>Status</th><th>Ações</th></tr>${db.users.map(u=>`<tr><td>${esc(u.nome)}</td><td>${esc(u.login)}</td><td>${roleLabel(u.perfil)}</td><td>${esc(u.base)}</td><td>${esc(u.placa||'—')}</td><td><span class="tag ${u.ativo?'':'e'}">${u.ativo?'Ativo':'Inativo'}</span></td><td><button class="btn s" data-action="edit-user" data-id="${u.id}">Editar</button> <button class="btn s" data-action="toggle-user" data-id="${u.id}">${u.ativo?'Desativar':'Ativar'}</button> <button class="btn s" data-action="reset-password" data-id="${u.id}">Redefinir senha</button> <button class="btn s" data-action="confirm-delete" data-kind="u" data-id="${u.id}">Excluir</button></td></tr>`).join('')}</table></div></div>`
}
function editU(i){
  const u=db.users.find(x=>x.id===i);
  if (!u) return;
  document.getElementById('u_id').value=i;
  document.getElementById('u_n').value=u.nome;
  document.getElementById('u_f').value=u.perfil;
  document.getElementById('u_b').value=u.base;
  document.getElementById('u_t').value=u.placa;
  openM('uF', 0)
}
async function subMot(e){
  e.preventDefault();
  const id=val('u_id'),
  p=document.getElementById('u_p').value;
  if((!id||p)&&p.length<8)return msg('err', 'A senha deve ter ao menos 8 caracteres.');
  const data={
    nome:val('u_n'),
    perfil:val('u_f'),
    base:val('u_b'),
    placa:val('u_t')
  };
  if(p)data.senha=p;
  await mutate(
    id ? '/api/users/' + encodeURIComponent(id) : '/api/users',
    id ? 'PUT' : 'POST',
    data,
    id ? 'Usuário atualizado.' : (result) => `Usuário criado. Login gerado: ${result.login}`
  );
}
let dp=null;
function delAsk(k, id, b){
  if(dp&&dp.k===k&&dp.id===id){
    dp=null;
    return({
      u:delU, c:delC, n:delN
    })[k](id)
  }
  const o=b.textContent;
  dp={
    k,
    id
  };
  b.textContent='Confirmar?';
  b.style.cssText='background:var(--err);color:#fff;border-color:var(--err)';
  setTimeout(()=>{
    if(dp&&dp.id===id)dp=null;
    if(b.isConnected){
      b.textContent=o;
      b.style.cssText=''
    }
  },4000)
}
async function delU(id){
  const u=db.users.find(x=>x.id===id);
  if(!u)return;
  if(u.id===me.id)return msg('err', 'Você não pode excluir o próprio usuário.');
  if(db.nfs.some(n=>n.mot===id||n.user===id)||db.revs.some(r=>r.mot===id||r.user===id)||db.mov.some(m=>m.user===id))return msg('err', 'Este usuário possui lançamentos no histórico. Para preservar a auditoria, desative o acesso em vez de excluir.');
  await mutate('/api/users/' + encodeURIComponent(id), 'DELETE', undefined, 'Usuário excluído.');
}
async function delC(p){
  if(db.nfs.some(n=>n.placa===p)||db.revs.some(r=>r.placa===p))return msg('err', 'Este caminhão possui lançamentos no histórico e não pode ser excluído.');
  await mutate('/api/trucks/' + encodeURIComponent(p), 'DELETE', undefined, 'Caminhão excluído.');
}
async function delN(id){
  const n=db.nfs.find(x=>x.id===id);
  if(!n||n.status!=='Em trânsito')return msg('err', 'Só é possível cancelar NF em trânsito.');
  await mutate('/api/invoices/' + encodeURIComponent(id), 'DELETE', undefined, `NF ${n.numero} cancelada.`);
}
async function togU(i){
  const u=db.users.find(x=>x.id===i);
  if(u.id===me.id)return msg('err', 'Você não pode desativar o próprio acesso.');
  await mutate('/api/users/' + encodeURIComponent(i) + '/active', 'PATCH', {
    ativo: !u.ativo
  }, u.ativo ? 'Usuário desativado.' : 'Usuário ativado.');
}
async function pwU(i){
  const p=prompt('Senha:');
  if(!p)return;
  if(p.length<8)return msg('err', 'A senha deve ter ao menos 8 caracteres.');
  await mutate('/api/users/' + encodeURIComponent(i) + '/password', 'PUT', {
    senha: p
  }, 'Senha redefinida.');
}
function vCam(){
  return`<div class="hd"><div><h1>Caminhões</h1><p>Cadastro da frota.</p></div><button class="btn" data-action="open-modal" data-modal="cF">+ Novo caminhão</button></div>
<form class="card mf" id="cF" data-t="Cadastro de caminhão"><input type="hidden" id="c_o"><div class="fg">${F('Placa','<input id="c_p" required maxlength="8">')}${F('Modelo','<input id="c_m" required>')}${F('Ano','<input id="c_a" type="number" min="1990" max="2100" required>')}${F('Base vinculada',sel('c_b',BASES))}</div><p><button class="btn">Salvar caminhão</button></p></form>
<div class="card"><div class="tw"><table><tr><th>Placa</th><th>Modelo</th><th>Ano</th><th>Base</th><th></th></tr>${db.trucks.map(t=>`<tr><td>${esc(t.placa)}</td><td>${esc(t.modelo)}</td><td>${t.ano}</td><td>${esc(t.base)}</td><td><button class="btn s" data-action="edit-truck" data-plate="${esc(t.placa)}">Editar</button> <button class="btn s" data-action="confirm-delete" data-kind="c" data-id="${esc(t.placa)}">Excluir</button></td></tr>`).join('')}</table></div></div>`
}
function editC(p){
  const t=db.trucks.find(x=>x.placa===p);
  if (!t) return;
  document.getElementById('c_o').value=p;
  document.getElementById('c_p').value=t.placa;
  document.getElementById('c_m').value=t.modelo;
  document.getElementById('c_a').value=t.ano;
  document.getElementById('c_b').value=t.base;
  openM('cF', 0)
}
async function subCam(e){
  e.preventDefault();
  const o=val('c_o'),
  p=val('c_p').toUpperCase(),
  d={
    placa:p,
    modelo:val('c_m'),
    ano:+val('c_a'),
    base:val('c_b')
  };
  if(db.trucks.some(t=>t.placa===p&&t.placa!==o))return msg('err', 'Placa já cadastrada.');
  await mutate(
    o ? '/api/trucks/' + encodeURIComponent(o) : '/api/trucks',
    o ? 'PUT' : 'POST',
    d,
    'Caminhão salvo.'
  );
}

const app = $('#app');
app.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest('[data-action], [data-view]') : null;
  if (!target || !app.contains(target)) return;

  if (target.dataset.view) {
    go(target.dataset.view);
    return;
  }

  const { action, modal, id, kind, plate } = target.dataset;
  switch (action) {
    case 'open-modal':
      openM(modal);
      break;
    case 'close':
      cm();
      break;
    case 'logout':
      logout();
      break;
    case 'retry':
      initApp();
      break;
    case 'confirm-invoice':
      confNF(id);
      break;
    case 'confirm-delete':
      delAsk(kind, id, target);
      break;
    case 'edit-user':
      editU(id);
      break;
    case 'toggle-user':
      togU(id);
      break;
    case 'reset-password':
      pwU(id);
      break;
    case 'edit-truck':
      editC(plate);
      break;
  }
});

app.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const handlers = {
    loginF: doLogin,
    nfF: subNF,
    rF: subRev,
    sF: adjSilo,
    uF: subMot,
    cF: subCam
  };
  const handler = handlers[form.id];
  if (!handler) return;
  event.preventDefault();
  if (form.dataset.pending === 'true') return;

  const button = form.querySelector('button[type="submit"], button:not([type])');
  const previousLabel = button?.textContent;
  form.dataset.pending = 'true';
  form.setAttribute('aria-busy', 'true');
  if (button) {
    button.disabled = true;
    button.textContent = form.id === 'loginF' ? 'Entrando…' : 'Salvando…';
  }

  Promise.resolve()
    .then(() => handler(event))
    .catch((error) => msg('err', error.message))
    .finally(() => {
      if (!form.isConnected) return;
      delete form.dataset.pending;
      form.removeAttribute('aria-busy');
      if (button) {
        button.disabled = false;
        button.textContent = previousLabel;
      }
    });
});

app.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.matches('[data-action="revision-status"]')) updateRevisionStatus(target);
  if (target.matches('[data-filter="invoices"]')) nfT();
  if (target.matches('[data-filter="revisions"]')) revT();
  if (target.matches('[data-filter="movements"]')) movT();
  if (target.matches('[data-action="fill-silo"]')) fillA();
  if (target.matches('[data-action="preview"]')) prev();
});

app.addEventListener('input', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.matches('[data-action="preview"]')) prev();
  if (target.matches('#lg, #pw')) {
    const loginError = $('#le');
    if (loginError) loginError.textContent = '';
  }
});

initApp();
