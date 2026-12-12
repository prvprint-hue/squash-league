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

  const [collapsedTournament, setCollapsedTournament] = useState(false);
  const [collapsedMonthly, setCollapsedMonthly] = useState(false);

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
      const row
