(function () {
  const POLL_MS = 5000;
  const tr = window.FI18N.t;

  function statusLabel(status) {
    return tr('status.' + status);
  }
  const state = { view: 'list', tournamentId: null, pollHandle: null, autoOpened: false, club: null, logos: [] };

  async function api(path) {
    const res = await fetch(path);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  // Hent klub-kontekst først så vi ved om vi er på apex eller et klub-subdomain
  async function loadClubContext() {
    try {
      const data = await api('/api/auth/club-info');
      state.club = data.club; // null på apex, ellers {id, name, subdomain}
    } catch (err) {
      console.warn('Failed to load club context', err);
      state.club = null;
    }
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }

  function logoUrl(p) { return p ? '/api/uploads/' + p : null; }

  function initial(name) {
    const trimmed = (name || '').trim();
    return trimmed ? trimmed.charAt(0).toUpperCase() : '?';
  }

  function teamLogoHtml(team, size) {
    const sizeClass = size === 'lg' ? ' lg' : '';
    if (!team) return `<div class="team-logo${sizeClass}">?</div>`;
    const url = window.FLogoMatch.resolveTeamLogoUrl(team, state.logos);
    if (url) {
      return `<div class="team-logo${sizeClass}"><img src="${logoUrl(url)}" alt="" /></div>`;
    }
    return `<div class="team-logo${sizeClass}">${escapeHtml(initial(team.name))}</div>`;
  }

  function tournamentLogoHtml(t) {
    if (t && t.logo_path) {
      return `<div class="logo"><img src="${logoUrl(t.logo_path)}" alt="" /></div>`;
    }
    return `<div class="logo"><span class="initial">${escapeHtml(initial(t && t.name))}</span></div>`;
  }

  function show(view) {
    state.view = view;
    const apex = document.getElementById('view-apex');
    if (apex) apex.classList.toggle('hidden', view !== 'apex');
    document.getElementById('view-list').classList.toggle('hidden', view !== 'list');
    document.getElementById('view-detail').classList.toggle('hidden', view !== 'detail');
    if (view !== 'detail') stopPolling();
    if (view === 'list') {
      // Brug klubnavn som brand-titel
      const title = (state.club && state.club.name) ? state.club.name : 'Football';
      document.getElementById('brandTitle').textContent = title;
    }
  }

  function startPolling() {
    stopPolling();
    state.pollHandle = setInterval(() => refreshDetail({ silent: true }), POLL_MS);
  }
  function stopPolling() {
    if (state.pollHandle) { clearInterval(state.pollHandle); state.pollHandle = null; }
  }

  async function loadList() {
    const container = document.getElementById('tournamentList');
    try {
      const list = await api('/api/tournaments');
      if (list.length === 1) {
        openTournament(list[0].id, { fromAutoOpen: true });
        return;
      }
      show('list');
      if (list.length === 0) {
        container.innerHTML = `
          <div class="empty">
            <div class="icon">
              <!-- footballapp-mærket: samme bold som salgssiden og faviconet -->
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <circle cx="12" cy="12" r="9"/>
                <path fill="currentColor" stroke="none" d="M12 8.5L15.33 10.92L14.06 14.83L9.94 14.83L8.67 10.92zM15.07 3.54L15.23 4.05L12 6.4L8.77 4.05L8.93 3.54A9 9 0 0 1 15.07 3.54zM20.99 12.3L20.56 12.62L17.33 10.27L18.56 6.47L19.1 6.47A9 9 0 0 1 20.99 12.3zM14.49 20.65L14.06 20.33L15.29 16.53L19.29 16.53L19.45 17.04A9 9 0 0 1 14.49 20.65zM4.55 17.04L4.71 16.53L8.71 16.53L9.94 20.33L9.51 20.65A9 9 0 0 1 4.55 17.04zM4.9 6.47L5.44 6.47L6.67 10.27L3.44 12.62L3.01 12.3A9 9 0 0 1 4.9 6.47z"/>
                <path stroke-width="1.2" stroke-linecap="round" d="M12 8.5L12 6.4M15.33 10.92L17.33 10.27M14.06 14.83L15.29 16.53M9.94 14.83L8.71 16.53M8.67 10.92L6.67 10.27M15.23 4.05L18.56 6.47M20.56 12.62L19.29 16.53M14.06 20.33L9.94 20.33M4.71 16.53L3.44 12.62M5.44 6.47L8.77 4.05"/>
              </svg>
            </div>
            <h3>${tr('public.noTournaments')}</h3>
            <p>${tr('public.noTournamentsHint')}</p>
          </div>`;
        return;
      }
      container.innerHTML = list.map((t, i) => `
        <button class="tournament-card fade-in" data-id="${t.id}" style="animation-delay: ${i * 40}ms">
          ${tournamentLogoHtml(t)}
          <div class="info">
            <div class="name">${escapeHtml(t.name)}</div>
            <div class="meta">${tr('public.meta', { pools: t.num_pools, teams: t.teams_per_pool })}</div>
            <span class="pill pill-${t.status}">${statusLabel(t.status)}</span>
          </div>
        </button>
      `).join('');
      container.querySelectorAll('.tournament-card').forEach((el) => {
        el.addEventListener('click', () => openTournament(parseInt(el.dataset.id, 10)));
      });
    } catch (err) {
      show('list');
      container.innerHTML = '<div class="alert">' + escapeHtml(err.message) + '</div>';
    }
  }

  function openTournament(id, opts) {
    state.tournamentId = id;
    state.autoOpened = !!(opts && opts.fromAutoOpen);
    document.getElementById('backToListBtn').classList.toggle('hidden', state.autoOpened);
    show('detail');
    refreshDetail();
    startPolling();
  }

  async function refreshDetail(opts) {
    const silent = opts && opts.silent;
    const id = state.tournamentId;
    if (!id) return;
    try {
      const [detail, standings, cups] = await Promise.all([
        api('/api/tournaments/' + id),
        api('/api/tournaments/' + id + '/standings'),
        api('/api/tournaments/' + id + '/cups'),
      ]);
      renderHero(detail.tournament);
      renderPools(detail, standings);
      renderCups(cups);
    } catch (err) {
      if (!silent) {
        document.getElementById('detail-pools').innerHTML =
          '<div class="alert">' + escapeHtml(err.message) + '</div>';
      }
    }
  }

  function renderHero(t) {
    const hero = document.getElementById('tournament-hero');
    hero.innerHTML = `
      ${tournamentLogoHtml(t)}
      <div class="info">
        <h1 class="name">${escapeHtml(t.name)}</h1>
        <span class="pill pill-${t.status}">${statusLabel(t.status)}</span>
      </div>
    `;
    document.getElementById('brandTitle').textContent = t.name;
  }

  function renderPools(detail, standingsData) {
    const container = document.getElementById('detail-pools');
    const qualifyingPlacements = computeQualifyingPlacements(detail);
    container.innerHTML = `
      <div class="eyebrow" style="margin-bottom: var(--sp-3);">${tr('public.poolStage')}</div>
      ${standingsData.map((s) => {
        const teamsById = new Map(detail.teams.filter((t) => t.pool_id === s.pool.id).map((t) => [t.id, t]));
        return `
          <div class="pool-block">
            <div class="pool-head">
              <div class="pool-name">${escapeHtml(s.pool.name)}</div>
              ${s.all_played ? '<span class="pill pill-completed">' + tr('status.completed') + '</span>' : ''}
            </div>
            <div class="standings">
              ${s.standings.map((r) => {
                const team = teamsById.get(r.team_id);
                // Står holdet lige med et andet, er det ikke afgjort, hvem der går videre
                const uafklaret = s.all_played && r.tie && !r.tie_resolved;
                const qualified = !uafklaret && qualifyingPlacements.has(r.position);
                return `
                  <div class="standing-row ${qualified ? 'qualified' : ''}">
                    <div class="pos">${r.position}</div>
                    <div class="team">
                      ${teamLogoHtml(team)}
                      <span class="team-name">${escapeHtml(team ? team.name : '')}</span>
                    </div>
                    <div class="stats">${tr('public.stats', { p: r.played, w: r.wins, d: r.draws, l: r.losses, gd: r.goal_diff > 0 ? '+' + r.goal_diff : r.goal_diff })}</div>
                    <div class="pts">${r.points}</div>
                  </div>
                `;
              }).join('')}
            </div>
            ${(s.ties || []).map((g) => `<p class="tie-note">${tr(g.resolved ? 'tie.publicResolved' : 'tie.publicOpen', {
              teams: g.team_ids.map((id) => escapeHtml((teamsById.get(id) || {}).name || '')).join(', '),
            })}</p>`).join('')}
            <div class="match-list">
              ${s.matches.map((m) => renderPoolMatch(m, teamsById)).join('')}
            </div>
          </div>
        `;
      }).join('')}
    `;
  }

  function renderPoolMatch(m, teamsById) {
    const home = teamsById.get(m.home_team_id);
    const away = teamsById.get(m.away_team_id);
    if (m.played) {
      const hWin = m.home_score > m.away_score;
      const aWin = m.away_score > m.home_score;
      return `
        <div class="match-public played">
          <div class="mp-side home ${hWin ? 'winner' : (aWin ? 'loser' : '')}">
            ${teamLogoHtml(home)}
            <span class="name">${escapeHtml(home ? home.name : '')}</span>
          </div>
          <div class="mp-result">
            <span>${m.home_score}</span>
            <span class="sep">–</span>
            <span>${m.away_score}</span>
          </div>
          <div class="mp-side away ${aWin ? 'winner' : (hWin ? 'loser' : '')}">
            <span class="name">${escapeHtml(away ? away.name : '')}</span>
            ${teamLogoHtml(away)}
          </div>
        </div>
      `;
    }
    return `
      <div class="match-public">
        <div class="mp-team-line">
          ${teamLogoHtml(home)}
          <span class="name">${escapeHtml(home ? home.name : '')}</span>
        </div>
        <div class="match-vs">${tr('common.vs')}</div>
        <div class="mp-team-line">
          ${teamLogoHtml(away)}
          <span class="name">${escapeHtml(away ? away.name : '')}</span>
        </div>
      </div>
    `;
  }

  function computeQualifyingPlacements(detail) {
    const set = new Set();
    (detail.cups || []).forEach((c) => {
      const placements = typeof c.source_placements === 'string'
        ? JSON.parse(c.source_placements)
        : c.source_placements;
      (placements || []).forEach((p) => set.add(p));
    });
    return set;
  }

  function renderCups(cupsData) {
    const section = document.getElementById('detail-cups-section');
    const container = document.getElementById('detail-cups');
    if (!cupsData || cupsData.length === 0) {
      section.classList.add('hidden');
      return;
    }
    section.classList.remove('hidden');
    container.innerHTML = cupsData.map((c) => {
      const rounds = groupByRound(c.matches);
      return `
        <div class="cup-block">
          <div class="cup-name">${escapeHtml(c.cup.name)}</div>
          <div class="bracket">
            ${rounds.map((round, ri) => `
              <div class="bracket-round">
                <div class="bracket-round-name">${roundName(ri, rounds.length)}</div>
                ${round.map((m) => renderBracketMatch(m)).join('')}
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }).join('');
  }

  function groupByRound(matches) {
    const map = new Map();
    matches.forEach((m) => {
      if (!map.has(m.round)) map.set(m.round, []);
      map.get(m.round).push(m);
    });
    const rounds = Array.from(map.keys()).sort((a, b) => a - b);
    return rounds.map((r) => map.get(r).sort((a, b) => a.bracket_position - b.bracket_position));
  }

  function roundName(idx, total) {
    const remaining = total - idx;
    if (remaining === 1) return tr('round.final');
    if (remaining === 2) return tr('round.semifinal');
    if (remaining === 3) return tr('round.quarterfinal');
    return tr('round.n', { n: idx + 1 });
  }

  function renderBracketMatch(m) {
    const hWin = m.played && m.home_score > m.away_score;
    const aWin = m.played && m.away_score > m.home_score;
    const home = m.home_team || null;
    const away = m.away_team || null;
    const homeCls = m.played ? (hWin ? 'winner' : 'loser') : '';
    const awayCls = m.played ? (aWin ? 'winner' : 'loser') : '';
    return `
      <div class="bracket-match ${m.played ? 'played' : ''}">
        <div class="bracket-team ${homeCls}">
          ${teamLogoHtml(home)}
          <span class="name">${home ? escapeHtml(home.name) : '<span class="dim">' + tr(m.bye && m.bye.home ? 'common.bye' : 'common.tbd') + '</span>'}</span>
          <span class="score">${m.home_score == null ? '' : m.home_score}</span>
        </div>
        <div class="bracket-team ${awayCls}">
          ${teamLogoHtml(away)}
          <span class="name">${away ? escapeHtml(away.name) : '<span class="dim">' + tr(m.bye && m.bye.away ? 'common.bye' : 'common.tbd') + '</span>'}</span>
          <span class="score">${m.away_score == null ? '' : m.away_score}</span>
        </div>
      </div>
    `;
  }

  document.querySelectorAll('[data-back="list"]').forEach((el) => {
    el.addEventListener('click', loadList);
  });

  // Re-render den aktive visning når sproget skiftes
  window.FI18N.onChange(() => {
    if (state.view === 'detail') refreshDetail({ silent: true });
    else if (state.view === 'list') loadList();
  });

  // Bootstrap: hent klub-kontekst først, så loadList kan reagere på apex vs klub
  (async () => {
    await loadClubContext();
    if (!state.club) {
      // Apex — vis landing, skjul "Admin"-knap (login giver ikke mening uden klub)
      show('apex');
      document.getElementById('brandTitle').textContent = 'FootballApp';
      const adminBtn = document.querySelector('.app-header-actions a[href="/login.html"]');
      if (adminBtn) adminBtn.style.display = 'none';
      return;
    }
    document.title = state.club.name + ' — Football';
    // Logo-biblioteket bruges til automatisk navne-matching af holdlogoer
    try { state.logos = await api('/api/logos'); } catch (err) { state.logos = []; }
    loadList();
  })();
})();
