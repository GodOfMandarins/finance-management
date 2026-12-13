import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, BarChart3, Check, ChevronDown, CircleHelp, CreditCard, Edit3, LayoutDashboard, LogOut, Menu, Plus, Search, Shield, Trash2, Users, Wallet, X } from 'lucide-react';

const euro = (value) => new Intl.NumberFormat('lt-LT', { style: 'currency', currency: 'EUR' }).format(Number(value || 0));
const day = (value) => value ? new Intl.DateTimeFormat('lt-LT', { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(value)) : '';
const errorText = { 'Invalid credentials': 'Neteisingas el. paštas arba slaptažodis.', 'Email already registered': 'Šis el. paštas jau užregistruotas.', 'Account is blocked': 'Paskyra užblokuota.', 'User not found': 'Naudotojas nerastas.', 'User is already a member': 'Naudotojas jau yra šios erdvės narys.' };

function readSession() { try { return JSON.parse(sessionStorage.getItem('finance-session') || 'null'); } catch { return null; } }
function saveSession(value) { if (value) sessionStorage.setItem('finance-session', JSON.stringify(value)); else sessionStorage.removeItem('finance-session'); }
let refreshInFlight = null;

export default function App() {
  const [session, setSession] = useState(readSession);
  const [spaces, setSpaces] = useState([]);
  const [spaceId, setSpaceId] = useState(null);
  const [space, setSpace] = useState(null);
  const [summary, setSummary] = useState(null);
  const [incomes, setIncomes] = useState([]);
  const [members, setMembers] = useState([]);
  const [users, setUsers] = useState([]);
  const [view, setView] = useState('overview');
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [budgetFilter, setBudgetFilter] = useState('ALL');
  const [loadingSpace, setLoadingSpace] = useState(false);

  const notify = (message, kind = 'success') => setToast({ message, kind });
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 4200); return () => clearTimeout(timer); }, [toast]);

  async function api(path, options = {}, retry = true) {
    const current = readSession();
    const headers = { 'Content-Type': 'application/json', ...options.headers };
    if (current?.accessToken) headers.Authorization = `Bearer ${current.accessToken}`;
    const response = await fetch(`/api${path}`, { ...options, headers });
    if (response.status === 401 && retry && current?.refreshToken && path !== '/auth/refresh') {
      try {
        if (!refreshInFlight) {
          refreshInFlight = (async () => {
            const refresh = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: readSession()?.refreshToken }) });
            if (!refresh.ok) throw new Error('Sesija baigėsi. Prisijunkite dar kartą.');
            const next = { ...readSession(), ...await refresh.json() };
            saveSession(next); setSession(next);
          })().finally(() => { refreshInFlight = null; });
        }
        await refreshInFlight;
        return api(path, options, false);
      } catch (error) {
        saveSession(null); setSession(null); throw error;
      }
    }
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(errorText[data.error] || data.error || 'Nepavyko atlikti veiksmo.');
    return data;
  }

  async function loadSpaces(preferred) {
    const first = await api('/spaces?limit=100&page=1');
    const allSpaces = [...first.data];
    for (let page = 2; page <= first.pagination.totalPages; page++) {
      const result = await api(`/spaces?limit=100&page=${page}`);
      allSpaces.push(...result.data);
    }
    setSpaces(allSpaces);
    setSpaceId(previous => {
      const wanted = preferred ?? previous;
      return allSpaces.some(item => item.id === wanted) ? wanted : allSpaces[0]?.id ?? null;
    });
  }
  async function loadIncomes() { setIncomes(await api('/incomes')); }
  useEffect(() => { if (session) Promise.all([loadSpaces(), loadIncomes()]).catch(error => notify(error.message, 'error')); }, [session?.user?.id]);
  useEffect(() => {
    if (!session || !spaceId) { setSpace(null); setSummary(null); setMembers([]); setLoadingSpace(false); return; }
    let active = true;
    setLoadingSpace(true);
    setSpace(null);
    Promise.all([api(`/spaces/${spaceId}`), api(`/spaces/${spaceId}/summary`), api(`/spaces/${spaceId}/members`)]).then(([detail, totals, people]) => {
      if (active) { setSpace(detail); setSummary(totals); setMembers(people); }
    }).catch(error => { if (active) notify(error.message, 'error'); }).finally(() => { if (active) setLoadingSpace(false); });
    return () => { active = false; };
  }, [spaceId, session?.user?.id]);
  useEffect(() => { if (session?.user?.role === 'ADMIN' && view === 'admin') api('/users').then(setUsers).catch(error => notify(error.message, 'error')); }, [view, session?.user?.role]);

  async function refreshData(preferred) {
    await Promise.all([loadSpaces(preferred), loadIncomes()]);
    if (preferred === null) { setSpace(null); setSummary(null); setMembers([]); return; }
    const id = preferred ?? spaceId;
    if (id) {
      const [detail, totals, people] = await Promise.all([api(`/spaces/${id}`), api(`/spaces/${id}/summary`), api(`/spaces/${id}/members`)]);
      setSpace(detail); setSummary(totals); setMembers(people);
    }
  }
  async function signIn(payload) {
    const result = await api('/auth/login', { method: 'POST', body: JSON.stringify(payload) });
    saveSession(result); setSession(result); notify('Prisijungta.');
  }
  async function register(payload) {
    await api('/auth/register', { method: 'POST', body: JSON.stringify(payload) });
    await signIn({ email: payload.email, password: payload.password });
  }
  async function signOut() {
    try { await api('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken: readSession()?.refreshToken }) }, false); } catch { /* Local session is cleared regardless. */ }
    saveSession(null); setSession(null); setSpaces([]); setIncomes([]); setSpaceId(null); setView('overview'); setMenuOpen(false);
  }
  async function submit(action, payload) {
    setBusy(true);
    try {
      let preferred = spaceId;
      if (action.kind === 'space') {
        const result = await api(action.item ? `/spaces/${action.item.id}` : '/spaces', { method: action.item ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
        preferred = result.id;
      } else if (action.kind === 'budget') {
        await api(action.item ? `/budgets/${action.item.id}` : `/spaces/${spaceId}/budgets`, { method: action.item ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      } else if (action.kind === 'transaction') {
        await api(action.item ? `/transactions/${action.item.id}` : `/budgets/${payload.budgetId}/transactions`, { method: action.item ? 'PATCH' : 'POST', body: JSON.stringify({ type: 'EXPENSE', amount: payload.amount, date: payload.date, comment: payload.comment }) });
      } else if (action.kind === 'income') {
        await api(action.item ? `/incomes/${action.item.id}` : '/incomes', { method: action.item ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      } else if (action.kind === 'member') {
        await api(`/spaces/${spaceId}/members`, { method: 'POST', body: JSON.stringify(payload) });
      }
      setModal(null); await refreshData(preferred); notify(action.item ? 'Pakeitimai išsaugoti.' : 'Įrašas sukurtas.');
    } catch (error) { notify(error.message, 'error'); } finally { setBusy(false); }
  }
  async function remove(action) {
    setBusy(true);
    try {
      const path = action.kind === 'space' ? `/spaces/${action.item.id}` : action.kind === 'budget' ? `/budgets/${action.item.id}` : action.kind === 'member' ? `/spaces/${spaceId}/members/${action.item.user.id}` : action.kind === 'income' ? `/incomes/${action.item.id}` : `/transactions/${action.item.id}`;
      await api(path, { method: 'DELETE' });
      const leftSpace = action.kind === 'member' && action.item.user.id === session.user.id;
      if (action.kind === 'budget') setBudgetFilter('ALL');
      setModal(null); await refreshData(action.kind === 'space' || leftSpace ? null : spaceId); notify('Įrašas pašalintas.');
    } catch (error) { notify(error.message, 'error'); } finally { setBusy(false); }
  }
  const changeView = (next) => { setView(next); setMenuOpen(false); };
  if (!session) return <AuthPage onLogin={signIn} onRegister={register} notify={notify} toast={toast} />;

  const budgets = space?.budgets || [];
  const transactions = budgets.flatMap(budget => budget.transactions.filter(item => item.type === 'EXPENSE').map(item => ({ ...item, budgetName: budget.name, budgetId: budget.id }))).sort((a, b) => new Date(b.date) - new Date(a.date));
  const visibleTransactions = transactions.filter(item => (budgetFilter === 'ALL' || item.budgetId === Number(budgetFilter)) && `${item.comment || ''} ${item.budgetName}`.toLowerCase().includes(query.toLowerCase()));
  const incomeTotal = incomes.reduce((sum, item) => sum + Number(item.amount), 0);
  const allocatedTotal = incomes.reduce((sum, item) => sum + item.allocations.reduce((subtotal, allocation) => subtotal + Number(allocation.amount), 0), 0);
  const owner = space?.userID === session.user.id;
  const readOnly = session.user.role === 'AUDITOR';
  const canEditTransaction = (item) => !readOnly && (owner || item.createdById === session.user.id);

  return <div className={readOnly ? 'app-shell auditor-view' : 'app-shell'}>
    <header className="site-header">
      <div className="header-inner">
        <button className="brand" onClick={() => changeView('overview')} aria-label="Pradžia"><span className="brand-mark"><Wallet size={21} strokeWidth={2.2} /></span></button>
        <nav className={menuOpen ? 'main-nav open' : 'main-nav'} aria-label="Pagrindinis meniu">
          <button className={view === 'overview' ? 'nav-item active' : 'nav-item'} onClick={() => changeView('overview')}><LayoutDashboard size={17} /> Apžvalga</button>
          <button className={view === 'budgets' ? 'nav-item active' : 'nav-item'} onClick={() => changeView('budgets')}><CreditCard size={17} /> Biudžetai</button>
          <button className={view === 'income' ? 'nav-item active' : 'nav-item'} onClick={() => changeView('income')}><ArrowDownLeft size={17} /> Pajamos</button><button className={view === 'transactions' ? 'nav-item active' : 'nav-item'} onClick={() => changeView('transactions')}><ArrowUpRight size={17} /> Išlaidos</button>
          <button className={view === 'members' ? 'nav-item active' : 'nav-item'} onClick={() => changeView('members')}><Users size={17} /> Nariai</button>
          {session.user.role === 'ADMIN' && <button className={view === 'admin' ? 'nav-item active' : 'nav-item'} onClick={() => changeView('admin')}><Shield size={17} /> Administravimas</button>}
        </nav>
        <div className="header-actions"><span className="user-avatar" title={session.user.email}>{session.user.name.slice(0, 1).toUpperCase()}</span><span className="user-name">{session.user.name}</span><button className="icon-button logout-button" onClick={signOut} title="Atsijungti" aria-label="Atsijungti"><LogOut size={18} /></button><button className="icon-button menu-button" onClick={() => setMenuOpen(!menuOpen)} aria-label={menuOpen ? 'Uždaryti meniu' : 'Atidaryti meniu'} aria-expanded={menuOpen}>{menuOpen ? <X size={21} /> : <Menu size={21} />}</button></div>
      </div>
    </header>
    <main className="main-content">
      {readOnly && <p className="auditor-note">Auditoriaus peržiūra · duomenų keisti negalima</p>}
      <div className="page-top"><div><h1>{view === 'overview' ? 'Finansų apžvalga' : view === 'budgets' ? 'Biudžetai' : view === 'income' ? 'Pajamos' : view === 'transactions' ? 'Išlaidos' : view === 'members' ? 'Erdvės nariai' : 'Administravimas'}</h1></div>{view !== 'income' && <div className="top-controls"><label className="space-select-label">Erdvė <span className="select-wrap"><select value={spaceId || ''} onChange={event => { setBudgetFilter('ALL'); setLoadingSpace(true); setSpace(null); setSummary(null); setMembers([]); setSpaceId(Number(event.target.value)); }} aria-label="Pasirinkti finansų erdvę">{spaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}{!spaces.length && <option value="">Nėra erdvių</option>}</select><ChevronDown size={16} /></span></label><button className="button button-soft" onClick={() => setModal({ kind: 'space' })}><Plus size={17} /> Nauja erdvė</button>{space && owner && <div className="space-actions"><button className="space-action-button" onClick={() => setModal({ kind: 'space', item: space })}><Edit3 size={17} /> Redaguoti</button><button className="space-action-button danger" onClick={() => setModal({ kind: 'delete', target: 'space', item: space })}><Trash2 size={17} /> Trinti</button></div>}</div>}</div>
      {!space && view !== 'admin' && view !== 'income' ? loadingSpace ? <div className="empty-state" role="status">Kraunama…</div> : <div className="empty-state"><h2>Erdvių nėra</h2><button className="button button-primary" onClick={() => setModal({ kind: 'space' })}><Plus size={18} /> Sukurti erdvę</button></div> : <>
        {view === 'overview' && <><section className="space-overview"><div><h2>{space?.name}</h2>{space?.description && <p>{space.description}</p>}</div><div className="quick-actions"><button className="button button-soft" onClick={() => setModal({ kind: 'income' })}><Plus size={18} /> Pajamos</button>{owner && <button className="button button-soft" onClick={() => setModal({ kind: 'budget' })}><Plus size={18} /> Biudžetas</button>}{budgets.length > 0 && <button className="button button-primary" onClick={() => setModal({ kind: 'transaction' })}><Plus size={18} /> Išlaida</button>}</div></section><div className="stat-grid"><Stat icon={<Wallet size={20} />} label="Erdvės likutis" value={euro(summary?.totals.balance)} tone="green" /><Stat icon={<ArrowDownLeft size={20} />} label="Paskirta pajamų" value={euro(summary?.totals.income)} tone="blue" /><Stat icon={<ArrowUpRight size={20} />} label="Išlaidos" value={euro(summary?.totals.expenses)} tone="sand" /></div><div className="two-column"><section className="panel"><PanelHeading title="Biudžetų eiga" action="Visi biudžetai" onAction={() => changeView('budgets')} />{budgets.length ? budgets.slice(0, 4).map(budget => <BudgetProgress key={budget.id} budget={budget} summary={summary?.budgets.find(item => item.id === budget.id)} />) : <div className="small-empty">Biudžetų nėra. {owner && <button className="inline-action" onClick={() => setModal({ kind: 'budget' })}>Sukurti biudžetą</button>}</div>}</section><section className="panel"><PanelHeading title="Naujausios išlaidos" action="Visos išlaidos" onAction={() => changeView('transactions')} />{transactions.length ? transactions.slice(0, 4).map(item => <TransactionRow key={item.id} item={item} />) : <div className="small-empty">Išlaidų nėra. {budgets.length > 0 && <button className="inline-action" onClick={() => setModal({ kind: 'transaction' })}>Pridėti išlaidą</button>}</div>}</section></div></>}
        {view === 'budgets' && <section className="panel full-panel"><div className="section-heading"><div><h2>Biudžetai</h2></div>{owner && <button className="button button-primary" onClick={() => setModal({ kind: 'budget' })}><Plus size={18} /> Naujas biudžetas</button>}</div>{budgets.length ? <div className="budget-grid">{budgets.map(budget => <div className="budget-card" key={budget.id}><div className="budget-card-head"><span className="budget-icon"><CreditCard size={21} /></span>{owner && <div className="row-actions"><button className="icon-button" onClick={() => setModal({ kind: 'budget', item: budget })} aria-label={`Redaguoti ${budget.name}`}><Edit3 size={16} /></button><button className="icon-button danger" onClick={() => setModal({ kind: 'delete', target: 'budget', item: budget })} aria-label={`Trinti ${budget.name}`}><Trash2 size={16} /></button></div>}</div><h3>{budget.name}</h3><BudgetProgress budget={budget} summary={summary?.budgets.find(item => item.id === budget.id)} /><div className="budget-card-actions"><button className="text-action" onClick={() => { setView('transactions'); setBudgetFilter(String(budget.id)); setQuery(''); }}>Išlaidos <ArrowRight size={15} /></button><button className="button button-soft compact" onClick={() => setModal({ kind: 'transaction', budgetId: budget.id })}><Plus size={16} /> Įrašyti</button></div></div>)}</div> : <div className="small-empty">Biudžetų nėra. {owner && <button className="inline-action" onClick={() => setModal({ kind: 'budget' })}>Sukurti biudžetą</button>}</div>}</section>}
        {view === 'transactions' && <section className="panel full-panel"><div className="section-heading"><div><h2>Išlaidos</h2></div>{budgets.length ? <button className="button button-primary" onClick={() => setModal({ kind: 'transaction' })}><Plus size={18} /> Nauja išlaida</button> : owner && <button className="button button-primary" onClick={() => setModal({ kind: 'budget' })}><Plus size={18} /> Naujas biudžetas</button>}</div><div className="filter-bar"><label className="budget-filter-label">Biudžetas <select value={budgetFilter} onChange={event => setBudgetFilter(event.target.value)}><option value="ALL">Visi biudžetai</option>{budgets.map(budget => <option key={budget.id} value={budget.id}>{budget.name}</option>)}</select></label><div className="search-box"><Search size={18} /><input placeholder="Ieškoti pagal pastabą ar biudžetą" value={query} onChange={event => setQuery(event.target.value)} aria-label="Ieškoti operacijų" /></div></div>{visibleTransactions.length ? <div className="transaction-list">{visibleTransactions.map(item => <TransactionRow key={item.id} item={item} actions={canEditTransaction(item) ? <div className="row-actions"><button className="icon-button" onClick={() => setModal({ kind: 'transaction', item })} aria-label="Redaguoti išlaidą"><Edit3 size={16} /></button><button className="icon-button danger" onClick={() => setModal({ kind: 'delete', target: 'transaction', item })} aria-label="Trinti išlaidą"><Trash2 size={16} /></button></div> : null} />)}</div> : <div className="small-empty">{budgets.length ? 'Išlaidų pagal šį filtrą nėra.' : 'Pirmiausia reikia biudžeto.'}</div>}</section>}
        {view === 'income' && <section className="panel full-panel"><div className="section-heading"><h2>Pajamos</h2><button className="button button-primary" onClick={() => setModal({ kind: 'income' })}><Plus size={18} /> Naujos pajamos</button></div><div className="stat-grid income-stats"><Stat icon={<ArrowDownLeft size={20} />} label="Visos pajamos" value={euro(incomeTotal)} tone="green" /><Stat icon={<CreditCard size={20} />} label="Paskirstyta biudžetams" value={euro(allocatedTotal)} tone="blue" /><Stat icon={<Wallet size={20} />} label="Nepaskirstyta" value={euro(incomeTotal - allocatedTotal)} tone="sand" /></div>{incomes.length ? <div className="income-list">{incomes.map(item => <IncomeRow key={item.id} item={item} onEdit={() => setModal({ kind: 'income', item })} onDelete={() => setModal({ kind: 'delete', target: 'income', item })} />)}</div> : <div className="small-empty">Pajamų nėra. <button className="inline-action" onClick={() => setModal({ kind: 'income' })}>Įvesti pajamas</button></div>}</section>}
        {view === 'members' && <section className="panel full-panel"><div className="section-heading"><div><h2>Nariai</h2></div>{owner && <button className="button button-primary" onClick={() => setModal({ kind: 'member' })}><Plus size={18} /> Pridėti narį</button>}</div><div className="member-row"><span className="member-avatar">{owner ? session.user.name[0] : 'S'}</span><div><strong>{owner ? session.user.name : 'Erdvės savininkas'}</strong><small>Savininkas</small></div><span className="pill">Valdo erdvę</span></div>{members.map(member => <div className="member-row" key={member.user.id}><span className="member-avatar secondary">{member.user.name[0]}</span><div><strong>{member.user.name}</strong><small>{member.user.email}</small></div>{(owner || member.user.id === session.user.id) && <button className="icon-button danger" onClick={() => setModal({ kind: 'delete', target: 'member', item: member })} aria-label={`Pašalinti ${member.user.name}`}><Trash2 size={17} /></button>}</div>)}</section>}
        {view === 'admin' && <section className="panel full-panel"><div className="section-heading"><div><h2>Naudotojai</h2></div></div>{users.map(user => <div className="member-row" key={user.id}><span className="member-avatar secondary">{user.name[0]}</span><div><strong>{user.name} {user.id === session.user.id ? '(jūs)' : ''}</strong><small>{user.email} · {user.role}</small></div>{user.id !== session.user.id && <div className="row-actions">{user.role !== 'ADMIN' && <label className="role-select-label">Sistemos rolė<select value={user.role} aria-label={`${user.name} sistemos rolė`} onChange={async event => { const role = event.target.value; try { await api(`/users/${user.id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }); setUsers(await api('/users')); notify('Rolė pakeista. Naudotojas turės prisijungti iš naujo.'); } catch (error) { notify(error.message, 'error'); } }}><option value="USER">Naudotojas</option><option value="AUDITOR">Auditorius</option></select></label>}<button className="button button-soft compact" onClick={async () => { try { await api(`/users/${user.id}/block`, { method: 'PATCH', body: JSON.stringify({ isBlocked: !user.isBlocked }) }); setUsers(await api('/users')); notify(user.isBlocked ? 'Paskyra atblokuota.' : 'Paskyra užblokuota.'); } catch (error) { notify(error.message, 'error'); } }}>{user.isBlocked ? 'Atblokuoti' : 'Blokuoti'}</button><button className="icon-button danger" onClick={() => setModal({ kind: 'deleteUser', item: user })} aria-label={`Trinti ${user.name}`}><Trash2 size={17} /></button></div>}</div>)}</section>}
      </>}
    </main>
    <footer className="site-footer"><div className="footer-inner"><div className="footer-mark" aria-hidden="true"><Wallet size={21} /></div><div className="footer-links"><button onClick={() => setModal({ kind: 'help' })}><CircleHelp size={15} /> Pagalba</button><button onClick={() => changeView('members')}><Users size={15} /> Nariai</button></div></div></footer>
    {modal && <Modal action={modal} budgets={budgets} spaces={spaces.filter(item => item.userID === session.user.id || item.members?.some(member => member.userId === session.user.id))} busy={busy} onClose={() => setModal(null)} onSubmit={submit} onDelete={remove} onDeleteUser={async user => { try { await api(`/users/${user.id}`, { method: 'DELETE' }); setUsers(await api('/users')); setModal(null); notify('Naudotojas pašalintas.'); } catch (error) { notify(error.message, 'error'); } }} />}
    {toast && <div role="status" className={`toast ${toast.kind}`}><span>{toast.kind === 'success' ? <Check size={18} /> : <CircleHelp size={18} />}</span>{toast.message}<button onClick={() => setToast(null)} aria-label="Uždaryti pranešimą"><X size={16} /></button></div>}
  </div>;
}

function AuthPage({ onLogin, onRegister, notify, toast }) {
  const [mode, setMode] = useState('login'); const [busy, setBusy] = useState(false);
  async function submit(event) { event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget)); setBusy(true); try { if (mode === 'login') await onLogin(data); else await onRegister(data); } catch (error) { notify(error.message, 'error'); } finally { setBusy(false); } }
  return <div className="auth-page"><header className="auth-header"><div className="auth-header-inner"><div className="brand static"><span className="brand-mark"><Wallet size={21} /></span></div></div></header><main className="auth-main"><div className="auth-story"><div className="auth-image"><img src="/finance-illustration.svg" alt="Finansų diagrama" /></div></div><section className="auth-card"><div className="auth-card-top"><h2>{mode === 'login' ? 'Prisijungti' : 'Sukurkite paskyrą'}</h2></div><form onSubmit={submit}>{mode === 'register' && <label>Vardas<input name="name" type="text" minLength="2" required placeholder="Jūsų vardas" autoComplete="name" /></label>}<label>El. paštas<input name="email" type="email" required placeholder="vardas@pastas.lt" autoComplete="email" /></label><label>Slaptažodis<input name="password" type="password" minLength={mode === 'register' ? 12 : 1} required placeholder={mode === 'register' ? 'Bent 12 simbolių' : 'Įveskite slaptažodį'} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} /></label><button className="button button-primary auth-submit" disabled={busy}>{busy ? 'Palaukite…' : mode === 'login' ? 'Prisijungti' : 'Užsiregistruoti'} <ArrowRight size={18} /></button></form><div className="auth-switch">{mode === 'login' ? 'Dar neturite paskyros?' : 'Jau turite paskyrą?'} <button onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Registruotis' : 'Prisijungti'}</button></div></section></main>{toast && <div role="status" className={`toast ${toast.kind}`}>{toast.message}</div>}</div>;
}

function Stat({ icon, label, value, tone }) { return <div className="stat-card"><span className={`stat-icon ${tone}`}>{icon}</span><div><span className="stat-label">{label}</span><strong>{value}</strong></div><BarChart3 size={19} className="stat-decoration" /></div>; }
function PanelHeading({ title, action, onAction }) { return <div className="panel-heading"><h2>{title}</h2><button onClick={onAction}>{action} <ArrowRight size={15} /></button></div>; }
function BudgetProgress({ budget, summary }) { const spent = Number(summary?.spent || 0); const limit = Number(budget.limit); const allocated = Number(summary?.allocated || 0); const percent = limit > 0 ? Math.min(100, Math.round(spent / limit * 100)) : 0; return <div className="budget-progress"><div className="budget-line"><strong>{budget.name}</strong><span>{euro(spent)} <small>/ {euro(limit)}</small></span></div><div className="progress-track"><div className={spent > limit ? 'progress-fill over' : 'progress-fill'} style={{ width: `${percent}%` }} /></div><small className={spent > limit ? 'budget-warning' : ''}>{spent > limit ? `Limitas viršytas ${euro(spent - limit)}` : `${percent}% limito panaudota`}</small><div className="budget-funding"><span>Paskirta {euro(allocated)}</span><span className={allocated - spent < 0 ? 'budget-warning' : ''}>Likutis {euro(allocated - spent)}</span></div></div>; }
function TransactionRow({ item, actions }) { return <div className="transaction-row"><span className="transaction-icon expense"><ArrowUpRight size={19} /></span><div className="transaction-main"><strong>{item.comment || 'Išlaidos'}</strong><small>{item.budgetName} · {day(item.date)}</small></div><strong className="amount">−{euro(item.amount)}</strong>{actions}</div>; }

function IncomeRow({ item, onEdit, onDelete }) {
  const allocated = item.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0);
  return <div className="income-row"><span className="transaction-icon income"><ArrowDownLeft size={19} /></span><div className="income-details"><strong>{item.source}</strong><small>{day(item.date)}{item.comment && item.comment !== item.source ? ` · ${item.comment}` : ''}</small><div className="allocation-chips">{item.allocations.map(allocation => <span key={allocation.id}>{allocation.budget.space.name} / {allocation.budget.name}: {euro(allocation.amount)}</span>)}{allocated < Number(item.amount) && <span className="unallocated-chip">Nepaskirstyta: {euro(Number(item.amount) - allocated)}</span>}</div></div><strong className="amount income">+{euro(item.amount)}</strong><div className="row-actions"><button className="icon-button" onClick={onEdit} aria-label={`Redaguoti ${item.source}`}><Edit3 size={16} /></button><button className="icon-button danger" onClick={onDelete} aria-label={`Trinti ${item.source}`}><Trash2 size={16} /></button></div></div>;
}

function Modal({ action, budgets, spaces, busy, onClose, onSubmit, onDelete, onDeleteUser }) {
  const modalRef = useRef(null);
  const [incomeAmount, setIncomeAmount] = useState(action.item?.amount || '');
  const [allocationAmounts, setAllocationAmounts] = useState(Object.fromEntries(action.item?.allocations?.map(allocation => [allocation.budgetId, allocation.amount]) || []));
  const [formError, setFormError] = useState('');
  const [allocationSearch, setAllocationSearch] = useState('');
  const budgetChoices = spaces.flatMap(space => space.budgets.map(budget => ({ ...budget, spaceName: space.name }))).sort((a, b) => Number(Boolean(allocationAmounts[b.id])) - Number(Boolean(allocationAmounts[a.id])) || a.spaceName.localeCompare(b.spaceName, 'lt') || a.name.localeCompare(b.name, 'lt'));
  const visibleBudgetChoices = budgetChoices.filter(budget => `${budget.spaceName} ${budget.name}`.toLocaleLowerCase('lt').includes(allocationSearch.toLocaleLowerCase('lt')));
  const allocatedAmount = budgetChoices.reduce((sum, budget) => sum + Number(allocationAmounts[budget.id] || 0), 0);
  useEffect(() => {
    const previousFocus = document.activeElement;
    const focusable = () => [...modalRef.current.querySelectorAll('button, input, select, textarea')].filter(element => !element.disabled && element.getClientRects().length > 0);
    (focusable()[0] || modalRef.current).focus();
    const onKey = event => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab') return;
      const elements = focusable();
      if (!elements.length) { event.preventDefault(); return; }
      const first = elements[0]; const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); previousFocus?.focus?.(); };
  }, []);
  const titles = { space: action.item ? 'Redaguoti erdvę' : 'Nauja finansų erdvė', budget: action.item ? 'Redaguoti biudžetą' : 'Naujas biudžetas', transaction: action.item ? 'Redaguoti išlaidą' : 'Nauja išlaida', income: action.item ? 'Redaguoti pajamas' : 'Naujos pajamos', member: 'Pridėti narį', help: 'Pagalba', delete: 'Patvirtinkite šalinimą', deleteUser: 'Pašalinti naudotoją' };
  const submit = event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (action.kind === 'budget') data.limit = Number(data.limit);
    if (action.kind === 'transaction') { data.amount = Number(data.amount); data.budgetId = Number(data.budgetId); }
    if (action.kind === 'income') {
      data.amount = Number(data.amount);
      data.allocations = budgetChoices.filter(budget => Number(allocationAmounts[budget.id]) > 0).map(budget => ({ budgetId: budget.id, amount: Number(allocationAmounts[budget.id]) }));
      if (allocatedAmount > data.amount + 0.001) { setFormError('Paskirstyta suma negali viršyti pajamų sumos.'); return; }
    }
    onSubmit(action, data);
  };
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><div className="modal" ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-head"><div><h2 id="modal-title">{titles[action.kind]}</h2></div><button className="icon-button" onClick={onClose} aria-label="Uždaryti"><X size={20} /></button></div>{action.kind === 'help' ? <div className="modal-body help-text"><p><strong>1.</strong> Sukurkite finansų erdvę ir joje pridėkite biudžetus su planuojamais limitais.</p><p><strong>2.</strong> Įveskite pajamas vieną kartą ir paskirstykite jas bet kurios prieinamos erdvės biudžetams. Išlaidas registruokite pasirinktame biudžete.</p><p><strong>3.</strong> Erdvės savininkas gali pridėti jau užsiregistravusį narį pagal el. paštą. Narys gali kurti ir taisyti savo operacijas.</p><button className="button button-primary" onClick={onClose}>Supratau</button></div> : action.kind === 'delete' || action.kind === 'deleteUser' ? <div className="modal-body"><p>Ar tikrai norite pašalinti <strong>{action.item.name || action.item.source || action.item.user?.name || action.item.comment || 'šią operaciją'}</strong>? Šio veiksmo atšaukti negalėsite.</p>{action.target === 'space' && <p className="warning-note">Kartu bus pašalinti visi šios erdvės biudžetai ir operacijos.</p>}<div className="modal-actions"><button className="button button-soft" onClick={onClose}>Atšaukti</button><button className="button button-danger solid" disabled={busy} onClick={() => action.kind === 'deleteUser' ? onDeleteUser(action.item) : onDelete({ kind: action.target, item: action.item })}>{busy ? 'Šalinama…' : 'Pašalinti'}</button></div></div> : <form className="modal-body" onSubmit={submit}>
    {action.kind === 'space' && <><label>Erdvės pavadinimas<input name="name" defaultValue={action.item?.name || ''} minLength="2" maxLength="80" placeholder="Erdvės pavadinimas" required autoFocus /></label><label>Aprašymas <span className="optional">(neprivaloma)</span><textarea name="description" defaultValue={action.item?.description || ''} rows="3" placeholder="" /></label></>}
    {action.kind === 'budget' && <><label>Biudžeto pavadinimas<input name="name" defaultValue={action.item?.name || ''} minLength="2" maxLength="80" placeholder="Biudžeto pavadinimas" required autoFocus /></label><label>Planuojamas limitas (€)<input name="limit" type="number" min="0.01" step="0.01" defaultValue={action.item?.limit || ''} placeholder="0,00" required /></label></>}
    {action.kind === 'member' && <><p className="form-intro">Įveskite jau užsiregistravusio naudotojo el. paštą.</p><label>El. paštas<input name="email" type="email" placeholder="narys@pastas.lt" required autoFocus /></label></>}
    {action.kind === 'income' && <>
      <label>Pajamų šaltinis<input name="source" defaultValue={action.item?.source || ''} minLength="2" placeholder="Pvz., atlyginimas" required autoFocus /></label>
      <div className="form-grid"><label>Suma (€)<input name="amount" type="number" min="0.01" step="0.01" value={incomeAmount} onChange={event => { setIncomeAmount(event.target.value); setFormError(''); }} required /></label><label>Data<input name="date" type="date" defaultValue={action.item?.date?.slice(0, 10) || new Date().toISOString().slice(0, 10)} required /></label></div>
      <label>Pastaba <span className="optional">(neprivaloma)</span><textarea name="comment" defaultValue={action.item?.comment || ''} rows="2" /></label>
      <div className="allocation-section"><div className="allocation-head"><strong>Paskirstymas biudžetams</strong><span>Nepaskirstyta: {euro(Math.max(0, Number(incomeAmount || 0) - allocatedAmount))}</span></div>
        {budgetChoices.length > 5 && <input className="allocation-search" type="search" value={allocationSearch} onChange={event => setAllocationSearch(event.target.value)} placeholder="Ieškoti erdvės ar biudžeto" aria-label="Ieškoti erdvės ar biudžeto" />}
        <div className="allocation-list">{budgetChoices.length ? visibleBudgetChoices.length ? visibleBudgetChoices.map(budget => <label className="allocation-row" key={budget.id}><span>{budget.spaceName} / {budget.name}</span><input type="number" min="0" step="0.01" value={allocationAmounts[budget.id] ?? ''} onChange={event => { setAllocationAmounts(previous => ({ ...previous, [budget.id]: event.target.value })); setFormError(''); }} aria-label={`Suma biudžetui ${budget.name}, erdvė ${budget.spaceName}`} placeholder="0,00" /></label>) : <p>Biudžetų nerasta.</p> : <p>Biudžetų nėra. Pajamas galėsite paskirstyti vėliau.</p>}</div>
        {formError && <p className="form-error" role="alert">{formError}</p>}
      </div>
    </>}
    {action.kind === 'transaction' && <><div className="form-grid"><label>Suma (€)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={action.item?.amount || ''} placeholder="0,00" required /></label><label>Data<input name="date" type="date" defaultValue={action.item?.date?.slice(0, 10) || new Date().toISOString().slice(0, 10)} required /></label></div><label>Biudžetas<select name="budgetId" defaultValue={action.item?.budgetId || action.budgetId || budgets[0]?.id} disabled={Boolean(action.item)} required>{budgets.map(budget => <option key={budget.id} value={budget.id}>{budget.name}</option>)}</select></label><label>Pastaba <span className="optional">(neprivaloma)</span><textarea name="comment" defaultValue={action.item?.comment || ''} rows="2" placeholder="" /></label></>}
    <div className="modal-actions"><button type="button" className="button button-soft" onClick={onClose}>Atšaukti</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Saugoma…' : action.item ? 'Išsaugoti' : 'Sukurti'}</button></div>
  </form>}</div></div>;
}
