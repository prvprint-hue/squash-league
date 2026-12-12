import React, { useEffect, useMemo, useState } from 'react';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const supabase =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null;

const MAX_GAMES = 5;
const DEFAULT_GAMES_COUNT = 2;

function pickDistinctPair(playersList = [], preferredA = '', preferredB = '') {
  if (playersList.length === 0) {
    return { playerA: '', playerB: '' };
  }
  if (playersList.length === 1) {
    return { playerA: playersList[0].id, playerB: playersList[0].id };
  }

  const ids = playersList.map((p) => p.id);
  const a = ids.includes(preferredA) ? preferredA : ids[0];
  let b = ids.includes(preferredB) ? preferredB : ids[1];

  if (a === b) {
    b = ids.find((id) => id !== a) || a;
  }

  return { playerA: a, playerB: b };
}

function createGameRow(playersList = []) {
  const { playerA, playerB } = pickDistinctPair(playersList);
  return {
    playerA,
    playerB,
    gamesA: '3',
    gamesB: '1',
  };
}

function createInitialGames(playersList = []) {
  return Array.from({ length: DEFAULT_GAMES_COUNT }, () =>
    createGameRow(playersList)
  );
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

export default function App() {
  const [players, setPlayers] = useState([]);
  const [matches, setMatches] = useState([]);
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [gameRows, setGameRows] = useState(() => createInitialGames());
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({
    playerA: '',
    playerB: '',
    gamesA: '3',
    gamesB: '1',
  });

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const isAdmin =
    !!session?.user?.app_metadata?.role &&
    session.user.app_metadata.role === 'admin';

  async function loadData() {
    if (!supabase) {
      setError('Відсутні змінні VITE_SUPABASE_URL або VITE_SUPABASE_ANON_KEY.');
      setLoading(false);
      return;
    }

    const [{ data: playersData, error: pErr }, { data: matchesData, error: mErr }] =
      await Promise.all([
        supabase.from('players').select('id, name').order('name'),
        supabase
          .from('matches')
          .select('id, player_a_id, player_b_id, games_a, games_b, played_at')
          .order('played_at', { ascending: false }),
      ]);

    if (pErr || mErr) {
      setError(pErr?.message || mErr?.message || 'Помилка завантаження даних');
    } else {
      const list = playersData || [];
      setPlayers(list);
      setMatches(matchesData || []);
      if (list.length >= 2) {
        setGameRows((prev) =>
          prev.map((row) => {
            const pair = pickDistinctPair(list, row.playerA, row.playerB);
            return { ...row, ...pair };
          })
        );
      }
    }
    setLoading(false);
  }

  useEffect(() => {
    loadData();

    if (!supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session || null);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession || null);
    });

    const channel = supabase
      .channel('matches-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matches' },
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

  const standings = useMemo(
    () => computeStandings(players, matches),
    [players, matches]
  );

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    if (!supabase) return;
    const { error: loginErr } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (loginErr) setError(loginErr.message);
  }

  async function handleLogout() {
    if (!supabase) return;
    await supabase.auth.signOut();
    setEditingId(null);
  }

  function updateGameRow(index, patch) {
    setGameRows((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const nextA = patch.playerA !== undefined ? patch.playerA : item.playerA;
        const nextB = patch.playerB !== undefined ? patch.playerB : item.playerB;

        if (nextA && nextB && nextA === nextB && players.length > 1) {
          if (patch.playerA !== undefined) {
            const altB = players.find((p) => p.id !== nextA)?.id || nextB;
            return { ...item, ...patch, playerA: nextA, playerB: altB };
          }
          if (patch.playerB !== undefined) {
            const altA = players.find((p) => p.id !== nextB)?.id || nextA;
            return { ...item, ...patch, playerA: altA, playerB: nextB };
          }
        }

        return { ...item, ...patch };
      })
    );
  }

  function updateEditPlayer(field, value) {
    setEditForm((prev) => {
      const nextA = field === 'playerA' ? value : prev.playerA;
      const nextB = field === 'playerB' ? value : prev.playerB;

      if (nextA && nextB && nextA === nextB && players.length > 1) {
        if (field === 'playerA') {
          const altB = players.find((p) => p.id !== nextA)?.id || nextB;
          return { ...prev, playerA: nextA, playerB: altB };
        }
        const altA = players.find((p) => p.id !== nextB)?.id || nextA;
        return { ...prev, playerA: altA, playerB: nextB };
      }

      return { ...prev, [field]: value };
    });
  }

  function addGameRow() {
    setError('');
    setGameRows((prev) =>
      prev.length >= MAX_GAMES ? prev : [...prev, createGameRow(players)]
    );
  }

  function removeGameRow(index) {
    setError('');
    setGameRows((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((_, idx) => idx !== index);
    });
  }

  function validateScoreInput(pA, pB, gAStr, gBStr, labelPrefix = '') {
    const gA = Number(gAStr);
    const gB = Number(gBStr);

    if (!pA || !pB || pA === pB) {
      return `${labelPrefix}Оберіть двох різних гравців.`;
    }
    if (!Number.isInteger(gA) || !Number.isInteger(gB) || gA < 0 || gB < 0 || gA === gB) {
      return `${labelPrefix}Введіть коректний рахунок без нічиєї (наприклад, 3 і 1).`;
    }
    return null;
  }

  async function handleCreateGames(e) {
    e.preventDefault();
    setError('');
    if (!supabase || !isAdmin) return;

    if (gameRows.length === 0) {
      setError('Додайте хоча б один гейм.');
      return;
    }

    const payloads = [];
    for (let i = 0; i < gameRows.length; i += 1) {
      const row = gameRows[i];
      const prefix = gameRows.length > 1 ? `Гейм ${i + 1}: ` : '';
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

    setGameRows(createInitialGames(players));
    await loadData();
  }

  function startEdit(match) {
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
        ) : null}
      </header>

      {error ? <div className="error">{error}</div> : null}

      <section className="card">
        <h2 className="card-title">Турнірна таблиця</h2>
        {loading ? (
          <p className="muted">Завантаження...</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Гравець</th>
                  <th>Ігри</th>
                  <th>Перемога</th>
                  <th>Поразка</th>
                  <th>Рахунок</th>
                  <th>Очки</th>
                  <th>Місце</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((row, idx) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.played}</td>
                    <td>{row.wins}</td>
                    <td>{row.losses}</td>
                    <td>{row.gamesWon}:{row.gamesLost}</td>
                    <td className="pts">{row.points}</td>
                    <td className="place">{idx + 1}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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

      {isAdmin ? (
        editingId ? (
          <section className="card">
            <h2 className="card-title">Редагувати гейм</h2>
            <form onSubmit={handleSaveEdit} className="form-grid">
              <label>
                Гравець 1
                <select
                  value={editForm.playerA}
                  onChange={(e) => updateEditPlayer('playerA', e.target.value)}
                >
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
                  value={editForm.gamesA}
                  onChange={(e) => setEditForm((f) => ({ ...f, gamesA: e.target.value }))}
                />
              </label>
              <label>
                Рахунок (Гравець 2)
                <input
                  type="number"
                  min="0"
                  value={editForm.gamesB}
                  onChange={(e) => setEditForm((f) => ({ ...f, gamesB: e.target.value }))}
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
            <h2 className="card-title">Додати гейми</h2>
            <form onSubmit={handleCreateGames}>
              <div className="batch-list">
                {gameRows.map((row, idx) => (
                  <div key={idx} className="batch-slot">
                    <div className="batch-slot-head">
                      <strong>Гейм {idx + 1}</strong>
                      {gameRows.length > 1 ? (
                        <button
                          type="button"
                          className="danger"
                          onClick={() => removeGameRow(idx)}
                          aria-label="Відмінити гейм"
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
                          onChange={(e) => updateGameRow(idx, { playerA: e.target.value })}
                        >
                          {players.map((p) => (
                            <option key={p.id} value={p.id} disabled={p.id === row.playerB}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label>
                        Гравець 2
                        <select
                          value={row.playerB}
                          onChange={(e) => updateGameRow(idx, { playerB: e.target.value })}
                        >
                          {players.map((p) => (
                            <option key={p.id} value={p.id} disabled={p.id === row.playerA}>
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
                          value={row.gamesA}
                          onChange={(e) => updateGameRow(idx, { gamesA: e.target.value })}
                        />
                      </label>

                      <label>
                        Рахунок (Гравець 2)
                        <input
                          type="number"
                          min="0"
                          value={row.gamesB}
                          onChange={(e) => updateGameRow(idx, { gamesB: e.target.value })}
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              <div className="row-actions">
                <button type="submit" disabled={saving || gameRows.length === 0}>
                  {saving ? 'Збереження...' : 'Зберегти'}
                </button>
                {gameRows.length < MAX_GAMES ? (
                  <button
                    type="button"
                    className="secondary"
                    onClick={addGameRow}
                  >
                    + Додати гейм
                  </button>
                ) : null}
              </div>
            </form>
          </section>
        )
      ) : (
        <section className="card">
          <h2 className="card-title">Вхід для адміністратора</h2>
          <form onSubmit={handleLogin} className="form-grid">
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
            <div style={{ gridColumn: '1 / -1' }}>
              <button type="submit">Увійти</button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
