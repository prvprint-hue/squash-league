import React, { useEffect, useMemo, useState } from 'react';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const supabase =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null;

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
  const [playerA, setPlayerA] = useState('');
  const [playerB, setPlayerB] = useState('');
  const [gamesA, setGamesA] = useState('3');
  const [gamesB, setGamesB] = useState('1');
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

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
      setPlayers(playersData || []);
      setMatches(matchesData || []);
      if ((playersData || []).length >= 2) {
        setPlayerA((prev) => prev || playersData[0].id);
        setPlayerB((prev) => prev || playersData[1].id);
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

  async function handleSubmitMatch(e) {
    e.preventDefault();
    setError('');
    if (!supabase || !isAdmin) return;

    const gA = Number(gamesA);
    const gB = Number(gamesB);

    if (!playerA || !playerB || playerA === playerB) {
      setError('Оберіть двох різних гравців.');
      return;
    }
    if (!Number.isInteger(gA) || !Number.isInteger(gB) || gA < 0 || gB < 0 || gA === gB) {
      setError('Введіть коректний рахунок геймів без нічиєї (наприклад, 3 і 1).');
      return;
    }

    const payload = {
      player_a_id: playerA,
      player_b_id: playerB,
      games_a: gA,
      games_b: gB,
    };

    const res = editingId
      ? await supabase.from('matches').update(payload).eq('id', editingId)
      : await supabase.from('matches').insert(payload);

    if (res.error) {
      setError(res.error.message);
      return;
    }

    setEditingId(null);
    setGamesA('3');
    setGamesB('1');
    await loadData();
  }

  function startEdit(match) {
    setEditingId(match.id);
    setPlayerA(match.player_a_id);
    setPlayerB(match.player_b_id);
    setGamesA(String(match.games_a));
    setGamesB(String(match.games_b));
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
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
          <p className="subtitle">
            Перемога = 1 очко · Тайбрейк: різниця геймів → виграні гейми
          </p>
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
                  <th>#</th>
                  <th>Гравець</th>
                  <th>І</th>
                  <th>В</th>
                  <th>П</th>
                  <th>Гейми</th>
                  <th>+/-</th>
                  <th>Очки</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((row, idx) => (
                  <tr key={row.id}>
                    <td>{idx + 1}</td>
                    <td>{row.name}</td>
                    <td>{row.played}</td>
                    <td>{row.wins}</td>
                    <td>{row.losses}</td>
                    <td>{row.gamesWon}:{row.gamesLost}</td>
                    <td>{row.gamesDiff > 0 ? `+${row.gamesDiff}` : row.gamesDiff}</td>
                    <td className="pts">{row.points}</td>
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
          matches.map((m) => (
            <div className="match-item" key={m.id}>
              <div>
                <div>
                  <strong>{playerMap.get(m.player_a_id) || 'Гравець A'}</strong>
                  {' vs '}
                  <strong>{playerMap.get(m.player_b_id) || 'Гравець B'}</strong>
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
          ))
        )}
      </section>

      {isAdmin ? (
        <section className="card">
          <h2 className="card-title">
            {editingId ? 'Редагувати матч' : 'Додати результат матчу'}
          </h2>
          <form onSubmit={handleSubmitMatch} className="form-grid">
            <label>
              Гравець 1
              <select value={playerA} onChange={(e) => setPlayerA(e.target.value)}>
                {players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Гравець 2
              <select value={playerB} onChange={(e) => setPlayerB(e.target.value)}>
                {players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Гейми Гравця 1
              <input
                type="number"
                min="0"
                value={gamesA}
                onChange={(e) => setGamesA(e.target.value)}
              />
            </label>
            <label>
              Гейми Гравця 2
              <input
                type="number"
                min="0"
                value={gamesB}
                onChange={(e) => setGamesB(e.target.value)}
              />
            </label>
            <div className="row-actions" style={{ gridColumn: '1 / -1' }}>
              <button type="submit">
                {editingId ? 'Зберегти зміни' : 'Додати матч'}
              </button>
              {editingId ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setEditingId(null)}
                >
                  Скасувати
                </button>
              ) : null}
            </div>
          </form>
        </section>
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
