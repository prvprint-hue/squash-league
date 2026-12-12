import React, { useEffect, useMemo, useState } from 'react';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const supabase =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null;

const MAX_COURTS = 5;
const DEFAULT_COURTS_COUNT = 2;

function getDefaultMonthStartIso() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

function normalizeScoreInput(rawValue) {
  if (rawValue === '') return '';
  const digitsOnly = String(rawValue).replace(/[^\d]/g, '');
  if (digitsOnly === '') return '';
  if (/^0+$/.test(digitsOnly)) return '0';
  return digitsOnly.replace(/^0+/, '');
}

function createCourtRow() {
  return {
    playerA: '',
    playerB: '',
    gamesA: '',
    gamesB: '',
  };
}

function createInitialCourts() {
  return Array.from({ length: DEFAULT_COURTS_COUNT }, () => createCourtRow());
}

function hasAdminQueryParam() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.has('admin');
}

function computeStandings(players, matches) {
  const map = new Map();

  for (const p of players) {
    map.set(p.id, {
      id: p.id,
      name: p.name,
      played: 0,
      wins: 0,
      losses: 0,
      points: 0,
      gamesWon: 0,
      gamesLost: 0,
      gamesDiff: 0,
    });
  }

  for (const m of matches) {
    const a = map.get(m.player_a_id);
    const b = map.get(m.player_b_id);
    if (!a || !b) continue;

    a.played += 1;
    b.played += 1;

    a.gamesWon += m.games_a;
    a.gamesLost += m.games_b;
    a.gamesDiff = a.gamesWon - a.gamesLost;

    b.gamesWon += m.games_b;
    b.gamesLost += m.games_a;
    b.gamesDiff = b.gamesWon - b.gamesLost;

    if (m.games_a > m.games_b) {
      a.wins += 1;
      a.points += 1;
      b.losses += 1;
    } else if (m.games_b > m.games_a) {
      b.wins += 1;
      b.points += 1;
      a.losses += 1;
    }
  }

  return Array.from(map.values()).sort((x, y) => {
    if (y.points !== x.points) return y.points - x.points;
    if (y.gamesDiff !== x.gamesDiff) return y.gamesDiff - x.gamesDiff;
    if (y.gamesWon !== x.gamesWon) return y.gamesWon - x.gamesWon;
    return x.name.localeCompare(y.name, 'uk');
  });
}

function StandingsTable({ standings }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Гравець</th>
            <th>Очки</th>
            <th>Ігри</th>
            <th>Перемога</th>
            <th>Поразка</th>
            <th>Рахунок</th>
            <th>Місце</th>
          </tr>
        </thead>
        <tbody>
          {standings.map((row, idx) => (
            <tr key={row.id}>
              <td>{row.name}</td>
              <td className="pts">{row.points}</td>
              <td>{row.played}</td>
              <td>{row.wins}</td>
              <td>{row.losses}</td>
              <td>{row.gamesWon}:{row.gamesLost}</td>
              <td className="place">{idx + 1}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function App() {
  const [players, setPlayers] = useState([]);
  const [matches, setMatches] = useState([]);
  const [settings, setSettings] = useState(() => ({
    tournament_reset_at: '1970-01-01T00:00:00Z',
    monthly_reset_at: getDefaultMonthStartIso(),
  }));

  const [session, setSession] = useState(null);
  const [showLoginModal, setShowLoginModal] = useState(() => hasAdminQueryParam());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [courtRows, setCourtRows] = useState(() => createInitialCourts());
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(() => createCourtRow());

  const [error, setError] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const isAdmin =
    !!session?.user?.app_metadata?.role &&
    session.user.app_metadata.role === 'admin';

  async function loadData() {
    if (!supabase) {
      setError('Відсутні змінні VITE_SUPABASE_URL або VITE_SUPABASE_ANON_KEY.');
      setLoading(false);
      return;
    }

    const [
      { data: playersData, error: pErr },
      { data: matchesData, error: mErr },
      { data: settingsData, error: sErr },
    ] = await Promise.all([
      supabase.from('players').select('id, name').order('name'),
      supabase
        .from('matches')
        .select('id, player_a_id, player_b_id, games_a, games_b, played_at')
        .order('played_at', { ascending: false }),
      supabase
        .from('league_settings')
        .select('tournament_reset_at, monthly_reset_at')
        .eq('id', 1)
        .maybeSingle(),
    ]);

    if (pErr || mErr) {
      setError(pErr?.message || mErr?.message || 'Помилка завантаження даних');
    } else {
      setPlayers(playersData || []);
      setMatches(matchesData || []);
      if (!sErr && settingsData) {
        setSettings({
          tournament_reset_at:
            settingsData.tournament_reset_at || '1970-01-01T00:00:00Z',
          monthly_reset_at:
            settingsData.monthly_reset_at || getDefaultMonthStartIso(),
        });
      }
    }
    setLoading(false);
  }

  useEffect(() => {
    loadData();

    if (!supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session || null);
      if (data.session) setShowLoginModal(false);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        setSession(nextSession || null);
        if (nextSession) setShowLoginModal(false);
      }
    );

    const channel = supabase
      .channel('league-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matches' },
        () => {
          loadData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'league_settings' },
        () => {
          loadData();
        }
      )
      .subscribe();

    return () => {
      authListener?.subscription?.unsubscribe();
      supabase.removeChannel(channel);
    };
  }, []);

  const playerMap = useMemo(() => {
    const m = new Map();
    for (const p of players) m.set(p.id, p.name);
    return m;
  }, [players]);

  const tournamentMatches = useMemo(() => {
    const cutoff = new Date(settings.tournament_reset_at).getTime();
    return matches.filter((m) => new Date(m.played_at).getTime() >= cutoff);
  }, [matches, settings.tournament_reset_at]);

  const monthlyMatches = useMemo(() => {
    const cutoff = new Date(settings.monthly_reset_at).getTime();
    return matches.filter((m) => new Date(m.played_at).getTime() >= cutoff);
  }, [matches, settings.monthly_reset_at]);

  const tournamentStandings = useMemo(
    () => computeStandings(players, tournamentMatches),
    [players, tournamentMatches]
  );

  const monthlyStandings = useMemo(
    () => computeStandings(players, monthlyMatches),
    [players, monthlyMatches]
  );

  function closeLoginModal() {
    setShowLoginModal(false);
    setLoginError('');
    if (typeof window !== 'undefined' && hasAdminQueryParam()) {
      const url = new URL(window.location.href);
      url.searchParams.delete('admin');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    setLoginError('');
    if (!supabase) return;
    const { error: authErr } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (authErr) {
      setLoginError(authErr.message);
      return;
    }
    setEmail('');
    setPassword('');
    closeLoginModal();
  }

  async function handleLogout() {
    if (!supabase) return;
    await supabase.auth.signOut();
    setEditingId(null);
  }

  async function handleResetTournament() {
    if (!supabase || !isAdmin) return;
    const confirmed = window.confirm(
      'Скинути таблицю поточного турніру? Місячна таблиця та історія матчів залишаться без змін.'
    );
    if (!confirmed) return;

    setError('');
    setResetting(true);
    const nowIso = new Date().toISOString();
    const { error: updErr } = await supabase
      .from('league_settings')
      .update({ tournament_reset_at: nowIso })
      .eq('id', 1);
    setResetting(false);

    if (updErr) {
      setError(updErr.message);
      return;
    }

    await loadData();
  }

  async function handleResetMonthly() {
    if (!supabase || !isAdmin) return;
    const confirmed = window.confirm(
      'Скинути таблицю за 1 місяць? Усі очки в місячній таблиці обнуляться.'
    );
    if (!confirmed) return;

    setError('');
    setResetting(true);
    const nowIso = new Date().toISOString();
    const { error: updErr } = await supabase
      .from('league_settings')
      .update({ monthly_reset_at: nowIso })
      .eq('id', 1);
    setResetting(false);

    if (updErr) {
      setError(updErr.message);
      return;
    }

    await loadData();
  }

  function updateCourtRow(index, patch) {
    const normalizedPatch = { ...patch };
    if (normalizedPatch.gamesA !== undefined) {
      normalizedPatch.gamesA = normalizeScoreInput(normalizedPatch.gamesA);
    }
    if (normalizedPatch.gamesB !== undefined) {
      normalizedPatch.gamesB = normalizeScoreInput(normalizedPatch.gamesB);
    }

    setCourtRows((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const nextA =
          normalizedPatch.playerA !== undefined
            ? normalizedPatch.playerA
            : item.playerA;
        const nextB =
          normalizedPatch.playerB !== undefined
            ? normalizedPatch.playerB
            : item.playerB;

        if (nextA && nextB && nextA === nextB) {
          if (normalizedPatch.playerA !== undefined) {
            return { ...item, ...normalizedPatch, playerA: nextA, playerB: '' };
          }
          if (normalizedPatch.playerB !== undefined) {
            return { ...item, ...normalizedPatch, playerA: '', playerB: nextB };
          }
        }

        return { ...item, ...normalizedPatch };
      })
    );
  }

  function updateEditPlayer(field, value) {
    setEditForm((prev) => {
      const nextA = field === 'playerA' ? value : prev.playerA;
      const nextB = field === 'playerB' ? value : prev.playerB;

      if (nextA && nextB && nextA === nextB) {
        if (field === 'playerA') {
          return { ...prev, playerA: nextA, playerB: '' };
        }
        return { ...prev, playerA: '', playerB: nextB };
      }

      return { ...prev, [field]: value };
    });
  }

  function addCourtRow() {
    setError('');
    setCourtRows((prev) =>
      prev.length >= MAX_COURTS ? prev : [...prev, createCourtRow()]
    );
  }

  function removeCourtRow(index) {
    setError('');
    setCourtRows((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((_, idx) => idx !== index);
    });
  }

  function validateScoreInput(pA, pB, gAStr, gBStr, labelPrefix = '') {
    if (!pA || !pB) {
      return `${labelPrefix}Оберіть обох гравців.`;
    }
    if (pA === pB) {
      return `${labelPrefix}Оберіть двох різних гравців.`;
    }
    if (String(gAStr).trim() === '' || String(gBStr).trim() === '') {
      return `${labelPrefix}Введіть рахунок для обох гравців.`;
    }

    const gA = Number(gAStr);
    const gB = Number(gBStr);

    if (
      !Number.isInteger(gA) ||
      !Number.isInteger(gB) ||
      gA < 0 ||
      gB < 0 ||
      gA === gB
    ) {
      return `${labelPrefix}Введіть коректний рахунок без нічиєї (наприклад, 3 і 1).`;
    }
    return null;
  }

  async function handleCreateCourts(e) {
    e.preventDefault();
    setError('');
    if (!supabase) return;

    if (courtRows.length === 0) {
      setError('Додайте хоча б один корт.');
      return;
    }

    const payloads = [];
    for (let i = 0; i < courtRows.length; i += 1) {
      const row = courtRows[i];
      const prefix = courtRows.length > 1 ? `Корт ${i + 1}: ` : '';
      const msg = validateScoreInput(
        row.playerA,
        row.playerB,
        row.gamesA,
        row.gamesB,
        prefix
      );
      if (msg) {
        setError(msg);
        return;
      }
      payloads.push({
        player_a_id: row.playerA,
        player_b_id: row.playerB,
        games_a: Number(row.gamesA),
        games_b: Number(row.gamesB),
      });
    }

    setSaving(true);
    const { error: insErr } = await supabase.from('matches').insert(payloads);
    setSaving(false);

    if (insErr) {
      setError(insErr.message);
      return;
    }

    setCourtRows(createInitialCourts());
    await loadData();
  }

  function startEdit(match) {
    if (!isAdmin) return;
    setEditingId(match.id);
    setEditForm({
      playerA: match.player_a_id,
      playerB: match.player_b_id,
      gamesA: String(match.games_a),
      gamesB: String(match.games_b),
    });
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  }

  async function handleSaveEdit(e) {
    e.preventDefault();
    setError('');
    if (!supabase || !isAdmin || !editingId) return;

    const msg = validateScoreInput(
      editForm.playerA,
      editForm.playerB,
      editForm.gamesA,
      editForm.gamesB
    );
    if (msg) {
      setError(msg);
      return;
    }

    setSaving(true);
    const { error: updErr } = await supabase
      .from('matches')
      .update({
        player_a_id: editForm.playerA,
        player_b_id: editForm.playerB,
        games_a: Number(editForm.gamesA),
        games_b: Number(editForm.gamesB),
      })
      .eq('id', editingId);
    setSaving(false);

    if (updErr) {
      setError(updErr.message);
      return;
    }

    setEditingId(null);
    await loadData();
  }

  async function handleDelete(id) {
    if (!supabase || !isAdmin) return;
    setError('');
    const { error: delErr } = await supabase.from('matches').delete().eq('id', id);
    if (delErr) {
      setError(delErr.message);
      return;
    }
    if (editingId === id) setEditingId(null);
    await loadData();
  }

  const monthlyResetLabel = useMemo(() => {
    const d = new Date(settings.monthly_reset_at);
    if (Number.isNaN(d.getTime())) return '';
    return `з ${d.toLocaleDateString('uk-UA')}`;
  }, [settings.monthly_reset_at]);

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1 className="title">Squash League</h1>
          <p className="subtitle">Перемога = 1 очко, поразка = 0</p>
        </div>

        {session ? (
          <div className="row-actions">
            <span className="muted">
              {session.user.email} {isAdmin ? '(admin)' : '(не admin)'}
            </span>
            <button className="secondary" onClick={handleLogout}>
              Вийти
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="ghost-admin"
            onClick={() => setShowLoginModal(true)}
            aria-label="Вхід для адміністратора"
            title="Адмін"
          >
            🔒
          </button>
        )}
      </header>

      {error ? <div className="error">{error}</div> : null}

      <section className="card">
        <div className="batch-slot-head">
          <h2 className="card-title" style={{ margin: 0 }}>
            Турнірна таблиця (поточний турнір)
          </h2>
          {isAdmin ? (
            <button
              type="button"
              className="secondary"
              style={{ minHeight: 34, padding: '6px 10px', fontSize: '0.82rem' }}
              disabled={resetting}
              onClick={handleResetTournament}
            >
              Скинути турнір
            </button>
          ) : null}
        </div>
        {loading ? (
          <p className="muted">Завантаження...</p>
        ) : (
          <StandingsTable standings={tournamentStandings} />
        )}
      </section>

      <section className="card">
        <div className="batch-slot-head">
          <div>
            <h2 className="card-title" style={{ margin: 0 }}>
              Таблиця за 1 місяць
            </h2>
            {monthlyResetLabel ? (
              <div className="muted" style={{ marginTop: 2 }}>
                Період: {monthlyResetLabel}
              </div>
            ) : null}
          </div>
          {isAdmin ? (
            <button
              type="button"
              className="danger"
              disabled={resetting}
              onClick={handleResetMonthly}
            >
              Скинути місяць
            </button>
          ) : null}
        </div>
        {loading ? (
          <p className="muted">Завантаження...</p>
        ) : (
          <StandingsTable standings={monthlyStandings} />
        )}
      </section>

      <section className="card">
        <h2 className="card-title">Історія матчів</h2>
        {matches.length === 0 ? (
          <p className="muted">Матчів ще немає.</p>
        ) : (
          matches.map((m) => {
            const nameA = playerMap.get(m.player_a_id) || 'Гравець A';
            const nameB = playerMap.get(m.player_b_id) || 'Гравець B';
            const aWins = m.games_a > m.games_b;
            const bWins = m.games_b > m.games_a;

            return (
              <div className="match-item" key={m.id}>
                <div>
                  <div>
                    <span className={aWins ? 'winner-name' : ''}>{nameA}</span>
                    {' vs '}
                    <span className={bWins ? 'winner-name' : ''}>{nameB}</span>
                  </div>
                  <div className="muted">
                    {new Date(m.played_at).toLocaleString('uk-UA')}
                  </div>
                </div>
                <div className="row-actions">
                  <span className="match-score">
                    {m.games_a} : {m.games_b}
                  </span>
                  {isAdmin ? (
                    <>
                      <button className="secondary" onClick={() => startEdit(m)}>
                        Ред.
                      </button>
                      <button className="danger" onClick={() => handleDelete(m.id)}>
                        Вид.
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </section>

      {isAdmin && editingId ? (
        <section className="card">
          <h2 className="card-title">Редагувати корт</h2>
          <form onSubmit={handleSaveEdit} className="form-grid">
            <label>
              Гравець 1
              <select
                value={editForm.playerA}
                onChange={(e) => updateEditPlayer('playerA', e.target.value)}
              >
                <option value="">Оберіть гравця</option>
                {players.map((p) => (
                  <option key={p.id} value={p.id} disabled={p.id === editForm.playerB}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Гравець 2
              <select
                value={editForm.playerB}
                onChange={(e) => updateEditPlayer('playerB', e.target.value)}
              >
                <option value="">Оберіть гравця</option>
                {players.map((p) => (
                  <option key={p.id} value={p.id} disabled={p.id === editForm.playerA}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Рахунок (Гравець 1)
              <input
                type="number"
                min="0"
                placeholder="0"
                value={editForm.gamesA}
                onChange={(e) =>
                  setEditForm((f) => ({
                    ...f,
                    gamesA: normalizeScoreInput(e.target.value),
                  }))
                }
              />
            </label>
            <label>
              Рахунок (Гравець 2)
              <input
                type="number"
                min="0"
                placeholder="0"
                value={editForm.gamesB}
                onChange={(e) =>
                  setEditForm((f) => ({
                    ...f,
                    gamesB: normalizeScoreInput(e.target.value),
                  }))
                }
              />
            </label>
            <div className="row-actions" style={{ gridColumn: '1 / -1' }}>
              <button type="submit" disabled={saving}>
                {saving ? 'Збереження...' : 'Зберегти зміни'}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setEditingId(null)}
              >
                Скасувати
              </button>
            </div>
          </form>
        </section>
      ) : (
        <section className="card">
          <h2 className="card-title">Додати корти</h2>
          <form onSubmit={handleCreateCourts}>
            <div className="batch-list">
              {courtRows.map((row, idx) => (
                <div key={idx} className="batch-slot">
                  <div className="batch-slot-head">
                    <strong>Корт {idx + 1}</strong>
                    {courtRows.length > 1 ? (
                      <button
                        type="button"
                        className="danger"
                        onClick={() => removeCourtRow(idx)}
                        aria-label="Відмінити корт"
                      >
                        -
                      </button>
                    ) : null}
                  </div>

                  <div className="match-row-grid">
                    <label>
                      Гравець 1
                      <select
                        value={row.playerA}
                        onChange={(e) =>
                          updateCourtRow(idx, { playerA: e.target.value })
                        }
                      >
                        <option value="">Оберіть гравця</option>
                        {players.map((p) => (
                          <option
                            key={p.id}
                            value={p.id}
                            disabled={p.id === row.playerB}
                          >
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label>
                      Гравець 2
                      <select
                        value={row.playerB}
                        onChange={(e) =>
                          updateCourtRow(idx, { playerB: e.target.value })
                        }
                      >
                        <option value="">Оберіть гравця</option>
                        {players.map((p) => (
                          <option
                            key={p.id}
                            value={p.id}
                            disabled={p.id === row.playerA}
                          >
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label>
                      Рахунок (Гравець 1)
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={row.gamesA}
                        onChange={(e) =>
                          updateCourtRow(idx, { gamesA: e.target.value })
                        }
                      />
                    </label>

                    <label>
                      Рахунок (Гравець 2)
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={row.gamesB}
                        onChange={(e) =>
                          updateCourtRow(idx, { gamesB: e.target.value })
                        }
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <div className="row-actions">
              <button type="submit" disabled={saving || courtRows.length === 0}>
                {saving ? 'Збереження...' : 'Зберегти'}
              </button>
              {courtRows.length < MAX_COURTS ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={addCourtRow}
                >
                  + Додати корт
                </button>
              ) : null}
            </div>
          </form>
        </section>
      )}

      {showLoginModal && !session ? (
        <div className="modal-backdrop" onClick={closeLoginModal}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="batch-slot-head">
              <h2 className="card-title" style={{ margin: 0 }}>
                Вхід для адміністратора
              </h2>
              <button
                type="button"
                className="secondary"
                style={{ minHeight: 32, padding: '4px 10px' }}
                onClick={closeLoginModal}
              >
                ✕
              </button>
            </div>

            {loginError ? <div className="error">{loginError}</div> : null}

            <form
              onSubmit={handleLogin}
              className="batch-list"
              style={{ marginBottom: 0 }}
            >
              <label>
                Email
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label>
                Пароль
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button type="submit">Увійти</button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
