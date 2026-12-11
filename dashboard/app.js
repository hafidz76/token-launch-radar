// Token Launch Radar dashboard. Reads window.RADAR (data.js, written by
// main.ts from the same board as board.json) and renders it offline:
// sortable/filterable board, a detail drawer per protocol with the model
// breakdown and farm plan, and the token-trading comparators the model's
// multiples are calibrated on. No network, no framework.
(function () {
  'use strict';
  var D = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var money = function (n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
    if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + n;
  };
  var pct = function (x) { return x === null ? '—' : (x > 0 ? '+' : '') + x.toFixed(1) + '%'; };
  var age = function (r) {
    if (r.age_years === null) return 'unlisted date';
    if (r.age_years < 1) return Math.max(1, Math.round(r.age_years * 12)) + ' mo';
    return r.age_years.toFixed(1) + ' yrs';
  };

  // Header stats + model explainer (the formula, in the open).
  var watch = D.rows.filter(function (r) { return r.watchlist; }).length;
  $('stats').innerHTML =
    '<div class="stat"><b>' + D.rows.length + '</b><span>protocols ranked</span></div>' +
    '<div class="stat"><b>' + watch + '/' + D.watchlist_size + '</b><span>watchlist covered</span></div>' +
    '<div class="stat"><b>' + money(D.rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0)) + '</b><span>implied value, total</span></div>' +
    '<div class="stat"><b>' + D.as_of + '</b><span>snapshot date</span></div>';
  $('model').innerHTML =
    '<h2>How the radar prices a token that does not trade yet</h2>' +
    '<div class="formula">implied value = TVL × <code>family multiple</code> × growth × maturity × chain breadth</div>' +
    '<p>The <b>family multiple</b> is not invented: categories that monetize TVL the same way are pooled (curators, allocators and yield vaults together, for example), and the multiple is the median market-cap/TVL of the ' + D.multiple_sample +
    ' protocols in this same snapshot whose token already trades (TVL ≥ $20M, outliers winsorized), per family, ' +
    'shrunk toward the global median of <b>' + D.global_multiple.toFixed(2) + '×</b> when a family is thin, and clamped to 0.03–0.50×. ' +
    '<b>Growth</b> damps the 7-day TVL change to ±15%. <b>Maturity</b> rewards protocols that have run for years with no token recorded ' +
    '(0.88× brand-new, up to ~1.15× seasoned). <b>Breadth</b> adds 2% per extra chain, capped at +10%. ' +
    'No name is hardcoded: rename every protocol and the board is identical.</p>' +
    '<p>The board holds all ' + D.watchlist_size + ' watchlist protocols (≥' + money(D.floor_usd) + ' TVL, records no token, not a wrapped/staked product) ' +
    'plus the strongest pre-token protocols below that floor — the floor is where the house started reading, not where the radar stops. ' +
    'Protocols whose token already trades are never ranked here; they sit in the comparator table below, where the model is checked against reality.</p>' +
    '<div class="mult">' + D.category_multiples.slice(0, 14).map(function (c) {
      return '<span>' + esc(c.category) + ' <b>' + c.multiple.toFixed(2) + '×</b> (n=' + c.n + ')</span>';
    }).join('') + '</div>';

  // Filters.
  var cats = {}, chains = {};
  D.rows.forEach(function (r) { cats[r.category] = 1; r.chains.forEach(function (c) { chains[c] = 1; }); });
  $('cat').innerHTML = '<option value="">All categories</option>' + Object.keys(cats).sort()
    .map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('chain').innerHTML = '<option value="">All chains</option>' + Object.keys(chains).sort()
    .map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');

  var showAll = false, PAGE = 60;
  var maxVal = D.rows[0].implied_value_usd;
  function visible() {
    var q = $('q').value.trim().toLowerCase(), cat = $('cat').value,
        chain = $('chain').value, tier = $('tier').value, sort = $('sort').value;
    var rows = D.rows.filter(function (r) {
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) < 0) return false;
      if (tier === 'watch' && !r.watchlist) return false;
      if (tier === 'early' && r.watchlist) return false;
      if (q && (r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var by = {
      rank: function (a, b) { return a.rank - b.rank; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d || -999) - (a.change_7d || -999); },
      age: function (a, b) { return (b.age_years || -1) - (a.age_years || -1); },
      name: function (a, b) { return a.name.localeCompare(b.name); }
    };
    return rows.sort(by[sort]);
  }
  function render() {
    var rows = visible();
    var shown = showAll ? rows : rows.slice(0, PAGE);
    $('count').textContent = rows.length + ' of ' + D.rows.length + ' protocols';
    $('empty').hidden = rows.length > 0;
    $('more').hidden = showAll || rows.length <= PAGE;
    $('more').textContent = 'Show all ' + rows.length + ' rows';
    $('rows').innerHTML = shown.map(function (r) {
      var g = r.change_7d === null ? 'flat' : r.change_7d > 0.5 ? 'up' : r.change_7d < -0.5 ? 'down' : 'flat';
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top3"' : '') + '>' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' +
          '<span class="badge ' + (r.watchlist ? 'watch">watchlist' : 'early">off-watchlist') + '</span>' +
          '<div class="sub">' + esc(r.chains.slice(0, 3).join(' · ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</div></td>' +
        '<td class="cat">' + esc(r.category) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + g + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + age(r) + '</td>' +
        '<td class="num">' + r.multiple.toFixed(2) + '×</td>' +
        '<td class="num"><span class="value">' + money(r.implied_value_usd) + '</span>' +
          '<div class="bar"><i style="width:' + Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxVal))) + '%"></i></div></td>' +
        '<td><button class="farm-btn" data-slug="' + esc(r.slug) + '">Farm plan</button></td></tr>';
    }).join('');
  }
  ['q', 'cat', 'chain', 'tier', 'sort'].forEach(function (id) {
    $(id).addEventListener('input', function () { showAll = false; render(); });
  });
  $('more').addEventListener('click', function () { showAll = true; render(); });

  // Detail drawer: model breakdown + farm plan for one protocol.
  function openDetail(slug) {
    var r = D.rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    $('drawer').innerHTML =
      '<button class="close" id="close" aria-label="Close">×</button>' +
      '<div class="sub">Rank #' + r.rank + ' · ' + esc(r.category) + ' · ' + (r.watchlist ? 'watchlist' : 'off-watchlist (below the floor, or excluded by the house rule)') + '</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="chains">' + r.chains.map(function (c) { return '<span>' + esc(c) + '</span>'; }).join('') + '</div>' +
      '<div class="big">' + money(r.implied_value_usd) + '</div>' +
      '<p class="big-sub">implied launch value if a token launched at the ' + D.as_of + ' record — a claim, not a prediction</p>' +
      '<div class="factors">' +
        '<span>TVL (snapshot)</span><b>' + money(r.tvl_usd) + '</b>' +
        '<span>Family multiple (' + esc(r.category) + ' family' + (r.multiple_n ? ', n=' + r.multiple_n + ' trading peers' : ', global fallback') + ')</span><b>' + r.multiple.toFixed(3) + '×</b>' +
        '<span>Growth (7d ' + pct(r.change_7d) + ', damped)</span><b>' + r.growth_mult.toFixed(3) + '×</b>' +
        '<span>Maturity (' + age(r) + ' with no token recorded' + (r.listed_at ? ', listed ' + r.listed_at : '') + ')</span><b>' + r.maturity_mult.toFixed(3) + '×</b>' +
        '<span>Chain breadth (' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ')</span><b>' + r.breadth_mult.toFixed(3) + '×</b>' +
        '<span>Implied / TVL</span><b>' + (r.implied_value_usd / r.tvl_usd).toFixed(3) + '×</b>' +
      '</div>' +
      '<h3>Farm plan — concrete steps, cost and time</h3>' +
      '<ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<p class="sub">No token is promised by ' + esc(r.name) + '. This plan buys an option on a launch, sized so being wrong is cheap.</p>';
    $('drawer').hidden = false; $('backdrop').hidden = false;
    $('close').addEventListener('click', closeDetail);
    if (location.hash !== '#detail=' + slug) history.replaceState(null, '', '#detail=' + slug);
  }
  function closeDetail() {
    $('drawer').hidden = true; $('backdrop').hidden = true;
    history.replaceState(null, '', location.pathname + location.search);
  }
  $('backdrop').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });

  // Comparators: tokens that already trade, actual vs model-implied.
  $('live').innerHTML =
    '<h2>Calibration: tokens that already trade</h2>' +
    '<p>These protocols are <b>not</b> ranked above — their token exists. They are here so the model can be checked: ' +
    'the same formula, run on their snapshot record, beside their actual market cap. The family multiples come from rows like these.</p>' +
    '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Actual mcap</th>' +
    '<th class="num">Mcap/TVL</th><th class="num">Model would imply</th></tr></thead><tbody>' +
    D.live.map(function (r) {
      return '<tr><td><span class="name">' + esc(r.name) + '</span>' + (r.symbol ? ' <span class="sub">' + esc(r.symbol) + '</span>' : '') + '</td>' +
        '<td class="cat">' + esc(r.category) + '</td><td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + money(r.mcap_usd) + '</td><td class="num">' + r.ratio.toFixed(2) + '×</td>' +
        '<td class="num">' + money(r.model_usd) + '</td></tr>';
    }).join('') + '</tbody></table>';
  $('source').textContent = 'Snapshot: ' + D.source + ' · ' + D.protocols + ' protocols in the snapshot, ' +
    D.rows.length + ' ranked here. Board data and this page are generated together from the same model run.';

  render();
  // Deep links (also how the screenshots were taken): #detail=<slug>,
  // #filtered=<category> presets the category filter.
  var m = location.hash.match(/^#detail=(.+)$/);
  if (m) openDetail(decodeURIComponent(m[1]));
  var f = location.hash.match(/^#filtered=(.+)$/);
  if (f) { $('cat').value = decodeURIComponent(f[1]); showAll = true; render(); }
})();
