(function () {
  'use strict';

  const SESSION_KEY = 'cdc_session';
  const PROD_API_BASE_URL = 'https://cdcapi.onrender.com/api';
  const LOCAL_API_BASE_URL = 'http://localhost:3001/api';

  function resolveApiBaseUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const apiBase = params.get('apiBase') || params.get('api_base');
      if (apiBase) return apiBase.replace(/\/$/, '');
      const apiEnv = (params.get('apiEnv') || '').toLowerCase();
      if (apiEnv === 'local') return LOCAL_API_BASE_URL;
      if (apiEnv === 'prod' || apiEnv === 'production') return PROD_API_BASE_URL;
      const hostname = window.location.hostname || '';
      const protocol = window.location.protocol || '';
      if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || !hostname) return LOCAL_API_BASE_URL;
      if (protocol === 'file:') return LOCAL_API_BASE_URL;
    } catch (e) {}
    return PROD_API_BASE_URL;
  }

  const API_BASE_URL = resolveApiBaseUrl();

  // ── Column definitions per mode ─────────────────────────────────────────

  const DETAIL_COLS = [
    { key: 'ProductionDate', label: 'Production Date' },
    { key: 'ClientName', label: 'Client' },
    { key: 'JobName', label: 'Job Name' },
    { key: 'JobCardContentNo', label: 'Job Card Content No' },
    { key: 'FormNo', label: 'Form No' },
    { key: 'ProcessName', label: 'Process' },
    { key: 'MachineName', label: 'Machine' },
    { key: 'UserName', label: 'User' },
    { key: 'ScheduledQty', label: 'Sched. Qty', num: true },
    { key: 'ProductionQty', label: 'Prod. Qty', num: true },
    { key: 'Status', label: 'Status' },
  ];

  const SUMMARY_COLS = [
    { key: 'ClientName', label: 'Client' },
    { key: 'JobCards', label: 'Job Cards', num: true },
    { key: 'Forms', label: 'Forms', num: true },
    { key: 'ProductionEntries', label: 'Production Entries', num: true },
    { key: 'ScheduledQty', label: 'Sched. Qty', num: true },
    { key: 'ProductionQty', label: 'Prod. Qty', num: true },
    { key: 'AchievementPct', label: 'Achievement %', num: true },
    { key: 'FirstProductionDate', label: 'First Production' },
    { key: 'LastProductionDate', label: 'Last Production' },
  ];

  let currentMode = 'detail';
  let allRows = [];
  let filterValues = [];

  // ── Session ──────────────────────────────────────────────────────────────

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  const session = getSession();
  if (!session || !session.database) {
    window.location.replace('index.html' + (window.location.search || ''));
    return;
  }

  // ── DOM refs ─────────────────────────────────────────────────────────────

  const linkBack = document.getElementById('link-back-home');
  const userInfoEl = document.getElementById('user-info');
  const form = document.getElementById('cwp-form');
  const startInput = document.getElementById('cwp-start-date');
  const endInput = document.getElementById('cwp-end-date');
  const clientSelect = document.getElementById('cwp-client');
  const modeDetailBtn = document.getElementById('cwp-mode-detail');
  const modeSummaryBtn = document.getElementById('cwp-mode-summary');
  const submitBtn = document.getElementById('cwp-submit');
  const messageEl = document.getElementById('cwp-message');
  const loadingEl = document.getElementById('cwp-loading');
  const resultsWrap = document.getElementById('cwp-results-wrap');
  const thead = document.getElementById('cwp-thead');
  const tbody = document.getElementById('cwp-tbody');
  const emptyEl = document.getElementById('cwp-empty');
  const statusBar = document.getElementById('cwp-status-bar');
  const rowCountEl = document.getElementById('cwp-row-count');
  const filterCountEl = document.getElementById('cwp-filter-count');
  const exportBtn = document.getElementById('cwp-export-btn');
  const datePickerButtons = document.querySelectorAll('.cwp-date-picker-btn');

  // ── Init ─────────────────────────────────────────────────────────────────

  if (linkBack) {
    linkBack.href = 'index.html' + (window.location.search || '');
  }

  if (userInfoEl) {
    userInfoEl.textContent = `${session.username || 'User'} (${session.database || ''})`;
    userInfoEl.classList.remove('hidden');
  }

  // Default date range: last 30 days → today
  const today = new Date();
  const thirtyDaysAgo = new Date(today);
  thirtyDaysAgo.setDate(today.getDate() - 30);
  if (endInput) endInput.value = formatDateInput(today);
  if (startInput) startInput.value = formatDateInput(thirtyDaysAgo);

  datePickerButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-target-input');
      if (!targetId) return;
      const input = document.getElementById(targetId);
      if (!input || input.type !== 'date') return;
      if (typeof input.showPicker === 'function') {
        input.showPicker();
        return;
      }
      input.focus();
      input.click();
    });
  });

  // ── Mode toggle ──────────────────────────────────────────────────────────

  function setMode(mode) {
    if (mode !== 'detail' && mode !== 'summary') return;
    currentMode = mode;
    modeDetailBtn.classList.toggle('active', mode === 'detail');
    modeSummaryBtn.classList.toggle('active', mode === 'summary');
  }

  modeDetailBtn.addEventListener('click', () => setMode('detail'));
  modeSummaryBtn.addEventListener('click', () => setMode('summary'));

  // ── Helpers ───────────────────────────────────────────────────────────────

  function formatDateInput(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  // SQL Server sends this value as an IST wall-clock datetime. It must be
  // displayed exactly as received — never re-interpreted through the
  // browser's local timezone (which would shift it).
  function formatDateTime(val) {
    if (!val) return '';
    const str = String(val).trim();
    // Fast path: raw "YYYY-MM-DD HH:mm[:ss]" or ISO "YYYY-MM-DDTHH:mm[:ss]" text — no timezone math at all.
    const m = str.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
    // Fallback for Date-like values: use UTC getters so the original wall-clock
    // numbers are preserved regardless of the browser's timezone.
    try {
      const d = new Date(val);
      if (isNaN(d.getTime())) return str;
      const y = d.getUTCFullYear();
      const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      const h = String(d.getUTCHours()).padStart(2, '0');
      const min = String(d.getUTCMinutes()).padStart(2, '0');
      return `${y}-${mo}-${day} ${h}:${min}`;
    } catch (e) {
      return str;
    }
  }

  function escapeHtml(s) {
    if (s == null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function cellValue(row, col) {
    if (!row) return '';
    if (row[col] !== undefined && row[col] !== null) return row[col];
    const lower = col.charAt(0).toLowerCase() + col.slice(1);
    if (row[lower] !== undefined && row[lower] !== null) return row[lower];
    const match = Object.keys(row).find((k) => k.toLowerCase() === col.toLowerCase());
    return match != null ? row[match] : '';
  }

  function statusClass(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'complete' || s === 'completed') return 'cwp-status-complete';
    if (s === 'running' || s === 'in progress' || s === 'inprogress') return 'cwp-status-running';
    if (s === 'pending') return 'cwp-status-pending';
    return 'cwp-status-other';
  }

  function isDateCol(key) {
    return key === 'ProductionDate' || key === 'FirstProductionDate' || key === 'LastProductionDate';
  }

  function showMessage(text, isError) {
    if (!messageEl) return;
    messageEl.textContent = text || '';
    messageEl.classList.toggle('hidden', !text);
    messageEl.classList.toggle('cwp-message--error', !!isError);
    messageEl.classList.toggle('cwp-message--info', !isError && !!text);
  }

  function setLoading(on) {
    loadingEl && loadingEl.classList.toggle('hidden', !on);
    if (submitBtn) submitBtn.disabled = on;
  }

  // ── Filtering ─────────────────────────────────────────────────────────────

  function applyFilters() {
    if (!tbody) return;
    const rows = tbody.querySelectorAll('tr');
    let visible = 0;
    const hasFilter = filterValues.some((v) => v !== '');

    rows.forEach((tr) => {
      const cells = tr.querySelectorAll('td');
      let show = true;
      filterValues.forEach((fv, ci) => {
        if (!fv) return;
        const cellText = (cells[ci] ? cells[ci].textContent : '').toLowerCase();
        if (!cellText.includes(fv.toLowerCase())) show = false;
      });
      tr.classList.toggle('cwp-row-hidden', !show);
      if (show) visible++;
    });

    if (filterCountEl) {
      if (hasFilter) {
        filterCountEl.textContent = `${visible} of ${allRows.length} shown`;
        filterCountEl.classList.remove('hidden');
      } else {
        filterCountEl.classList.add('hidden');
      }
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  function activeCols() {
    return currentMode === 'summary' ? SUMMARY_COLS : DETAIL_COLS;
  }

  function renderHead() {
    const cols = activeCols();
    const labelCells = cols
      .map((c) => `<th scope="col"${c.num ? ' class="cwp-col-num"' : ''}>${escapeHtml(c.label)}</th>`)
      .join('');
    const filterCells = cols
      .map(
        (c, i) =>
          `<th><input class="cwp-col-filter" type="text" data-col="${i}" placeholder="Filter…" aria-label="Filter ${escapeHtml(c.label)}" /></th>`
      )
      .join('');
    thead.innerHTML = `
      <tr class="cwp-thead-labels">${labelCells}</tr>
      <tr class="cwp-thead-filters">${filterCells}</tr>
    `;
    filterValues = new Array(cols.length).fill('');
    thead.querySelectorAll('.cwp-col-filter').forEach((input) => {
      input.addEventListener('input', () => {
        const col = Number(input.getAttribute('data-col'));
        filterValues[col] = input.value;
        applyFilters();
      });
    });
  }

  function renderRows(rows) {
    if (!tbody) return;
    const cols = activeCols();

    tbody.innerHTML = rows
      .map((row) => {
        const tds = cols
          .map((c, i) => {
            let val = cellValue(row, c.key);
            let display = val != null ? String(val) : '';
            if (isDateCol(c.key)) display = formatDateTime(val);
            if (c.key === 'Status') {
              return `<td data-col="${i}"><span class="cwp-status-badge ${escapeHtml(statusClass(val))}">${escapeHtml(display)}</span></td>`;
            }
            if (c.key === 'AchievementPct' && val !== '' && val != null) {
              display = `${Number(val).toFixed(2)}%`;
            }
            const cls = c.num ? ' class="cwp-col-num"' : '';
            return `<td data-col="${i}"${cls} title="${escapeHtml(display)}">${escapeHtml(display)}</td>`;
          })
          .join('');
        return `<tr>${tds}</tr>`;
      })
      .join('');

    const hasRows = rows.length > 0;
    resultsWrap.classList.toggle('hidden', !hasRows);
    emptyEl.classList.toggle('hidden', hasRows);
    showMessage('', false);

    if (statusBar && rowCountEl) {
      const noun = currentMode === 'summary' ? 'client' : 'record';
      rowCountEl.textContent = `${rows.length} ${noun}${rows.length !== 1 ? 's' : ''}`;
      statusBar.classList.toggle('hidden', !hasRows);
    }

    if (filterCountEl) filterCountEl.classList.add('hidden');
  }

  // ── Export to Excel ──────────────────────────────────────────────────────

  function exportToExcel() {
    if (typeof XLSX === 'undefined') {
      showMessage('Excel export library failed to load. Check your internet connection and try again.', true);
      return;
    }
    if (!allRows.length || !tbody) return;

    const cols = activeCols();
    const trs = tbody.querySelectorAll('tr');
    const rowsToExport = allRows.filter((_, i) => !(trs[i] && trs[i].classList.contains('cwp-row-hidden')));
    if (!rowsToExport.length) return;

    const headers = cols.map((c) => c.label);
    const data = rowsToExport.map((row) =>
      cols.map((c) => {
        const val = cellValue(row, c.key);
        if (isDateCol(c.key)) return formatDateTime(val);
        if (c.key === 'AchievementPct' && val !== '' && val != null) return Number(val);
        return val != null ? val : '';
      })
    );

    const ws = XLSX.utils.aoa_to_sheet([headers, ...data]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, currentMode === 'summary' ? 'Client Summary' : 'Client Production');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const prefix = currentMode === 'summary' ? 'Client_Production_Summary' : 'Client_Production_Detail';
    XLSX.writeFile(wb, `${prefix}_${stamp}.xlsx`);
  }

  if (exportBtn) {
    exportBtn.addEventListener('click', exportToExcel);
  }

  // ── API calls ─────────────────────────────────────────────────────────────

  async function fetchData(startDate, endDate, clientName, isSummary) {
    const q = new URLSearchParams({
      startDate,
      endDate,
      clientName: clientName || '',
      summary: isSummary ? '1' : '0',
      database: String(session.database).toUpperCase(),
    });
    const url = `${API_BASE_URL}/production/search-by-client?${q.toString()}`;
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    if (!data.status) throw new Error(data.error || 'Fetch failed');
    return Array.isArray(data.rows) ? data.rows : [];
  }

  async function loadClientDropdown() {
    if (!clientSelect) return;
    clientSelect.disabled = true;
    const database = String(session.database || '').toUpperCase();
    const q = new URLSearchParams({ database });
    const url = `${API_BASE_URL}/clients/master-list?${q.toString()}`;
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    if (!data.status) throw new Error(data.error || 'Failed to load client list');

    const rows = Array.isArray(data.rows) ? data.rows : [];
    clientSelect.innerHTML = '<option value="">All Clients</option>';

    rows.forEach((c) => {
      const name = c.LedgerName ?? c.ledgername ?? '';
      if (!name) return;
      const opt = document.createElement('option');
      opt.value = String(name);
      opt.textContent = String(name);
      clientSelect.appendChild(opt);
    });
    clientSelect.disabled = false;
  }

  // ── Form submit ───────────────────────────────────────────────────────────

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const start = startInput.value.trim();
    const end = endInput.value.trim();
    const clientName = clientSelect.value;
    const isSummary = currentMode === 'summary';

    if (!start || !end) {
      showMessage('Please select a start and end date.', true);
      return;
    }
    if (new Date(start) > new Date(end)) {
      showMessage('Start date must be on or before end date.', true);
      return;
    }

    showMessage('', false);
    resultsWrap.classList.add('hidden');
    emptyEl.classList.add('hidden');
    statusBar && statusBar.classList.add('hidden');
    if (tbody) tbody.innerHTML = '';
    setLoading(true);

    try {
      renderHead();
      const rows = await fetchData(start, end, clientName, isSummary);
      allRows = rows;
      renderRows(rows);
    } catch (err) {
      console.error(err);
      showMessage(err.message || 'Failed to load data', true);
      resultsWrap.classList.add('hidden');
      emptyEl.classList.add('hidden');
    } finally {
      setLoading(false);
    }
  });

  renderHead();

  (async function initClients() {
    try {
      showMessage('Loading client list...', false);
      await loadClientDropdown();
      showMessage('', false);
    } catch (err) {
      console.error(err);
      showMessage(err.message || 'Failed to load client list', true);
    }
  })();
})();
