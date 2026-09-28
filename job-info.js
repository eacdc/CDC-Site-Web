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
      if (hostname === 'localhost' || hostname === '127.0.0.1') return LOCAL_API_BASE_URL;
      if (protocol === 'file:') return LOCAL_API_BASE_URL;
    } catch (e) {}
    return PROD_API_BASE_URL;
  }

  const API_BASE_URL = resolveApiBaseUrl();

  // The three conditions GetPendingProcesses_ForMachineAndContent applies. A row
  // the app never shows fails at least one of them, and saying which one is the
  // whole point of this page.
  const VISIBLE_STATUSES = ['in queue', 'part complete', 'running'];

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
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

  function hiddenReason(row) {
    if (Number(row.IsDeleted) === 1) return 'Row is marked deleted';
    if (Number(row.IsOnlineProcess) === 1) return 'Marked as an online process';
    const status = String(row.Status || '').trim().toLowerCase();
    if (!VISIBLE_STATUSES.includes(status)) return `Status is "${row.Status || '(blank)'}"`;
    return 'Unknown — check the process master';
  }

  const form = document.getElementById('job-info-form');
  const input = document.getElementById('job-info-input');
  const submitBtn = document.getElementById('job-info-submit');
  const messageEl = document.getElementById('job-info-message');
  const summaryEl = document.getElementById('job-info-summary');
  const legendEl = document.getElementById('job-info-legend');
  const resultsWrap = document.getElementById('job-info-results-wrap');
  const tbody = document.getElementById('job-info-body');
  const emptyEl = document.getElementById('job-info-empty');
  const userInfo = document.getElementById('user-info');
  const linkBack = document.getElementById('link-back-home');

  const session = getSession();
  if (!session || !session.database) {
    const qs = window.location.search || '';
    window.location.replace('index.html' + qs);
    return;
  }

  if (linkBack) {
    linkBack.href = 'index.html' + (window.location.search || '');
  }

  if (userInfo) {
    userInfo.textContent = `${session.username || 'User'} (${session.database || ''})`;
    userInfo.classList.remove('hidden');
  }

  function showMessage(text, isError) {
    if (!messageEl) return;
    messageEl.textContent = text || '';
    messageEl.classList.toggle('hidden', !text);
    messageEl.classList.toggle('production-error', !!isError);
  }

  function hideResults() {
    resultsWrap.classList.add('hidden');
    emptyEl.classList.add('hidden');
    summaryEl.classList.add('hidden');
    legendEl.classList.add('hidden');
    tbody.innerHTML = '';
  }

  async function runSearch(jobNumber) {
    const q = new URLSearchParams({
      jobNumber: jobNumber,
      database: String(session.database).toUpperCase(),
    });
    const res = await fetch(`${API_BASE_URL}/jobs/diagnostics?${q.toString()}`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    if (!data.status) throw new Error(data.error || 'Search failed');
    return Array.isArray(data.rows) ? data.rows : [];
  }

  function renderSummary(rows) {
    const components = new Set();
    const forms = new Set();
    const processes = new Set();
    let visible = 0;

    rows.forEach((row) => {
      components.add(row.JobCardContentNo || '');
      forms.add(row.JobCardFormNo || '');
      processes.add(String(row.ProcessID));
      if (Number(row.ShowsInApp) === 1) visible++;
    });

    const hidden = rows.length - visible;
    const jobName = rows[0] ? rows[0].JobName : '';
    const pwo = rows[0] ? rows[0].JobBookingNo : '';

    const cards = [
      { label: 'Job', value: escapeHtml(pwo || '-'), cls: '' },
      { label: 'Components', value: components.size, cls: '' },
      { label: 'Forms', value: forms.size, cls: '' },
      { label: 'Processes', value: processes.size, cls: '' },
      { label: 'Shows in app', value: visible, cls: 'good' },
      { label: 'Hidden', value: hidden, cls: hidden > 0 ? 'bad' : '' },
    ];

    summaryEl.innerHTML =
      cards
        .map(
          (c) => `
        <div class="job-summary-card ${c.cls}">
          <div class="job-summary-label">${c.label}</div>
          <div class="job-summary-value">${c.value}</div>
        </div>`
        )
        .join('') +
      (jobName
        ? `<div class="job-summary-card" style="flex:2 1 260px">
             <div class="job-summary-label">Job name</div>
             <div class="job-summary-value" style="font-size:1rem">${escapeHtml(jobName)}</div>
           </div>`
        : '');

    summaryEl.classList.remove('hidden');
  }

  function renderRows(rows) {
    tbody.innerHTML = rows
      .map((row) => {
        const shows = Number(row.ShowsInApp) === 1;
        const online = Number(row.IsOnlineProcess) === 1;
        const reason = shows ? '' : hiddenReason(row);
        const machines = row.Machines || '';

        return `
          <tr class="${shows ? '' : 'job-row-hidden'}">
            <td title="${escapeHtml(row.ComponentName || '')}">${escapeHtml(row.JobCardContentNo || '')}</td>
            <td>${escapeHtml(row.JobCardFormNo || '')}</td>
            <td>${escapeHtml(row.ProcessName || `#${row.ProcessID}`)}</td>
            <td>${escapeHtml(row.Status || '')}</td>
            <td>${escapeHtml(row.ScheduleQty != null ? row.ScheduleQty : '')}</td>
            <td>${escapeHtml(row.ProducedQty != null ? row.ProducedQty : '')}</td>
            <td><span class="job-badge ${online ? 'no' : 'neutral'}">${online ? 'Yes' : 'No'}</span></td>
            <td><span class="job-badge ${shows ? 'yes' : 'no'}">${shows ? 'Yes' : 'No'}</span></td>
            <td class="job-reason">${escapeHtml(reason)}</td>
            <td class="job-machines" title="${escapeHtml(machines)}">${escapeHtml(machines || '— none allocated —')}</td>
          </tr>`;
      })
      .join('');

    resultsWrap.classList.remove('hidden');
    legendEl.classList.remove('hidden');
    emptyEl.classList.add('hidden');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = input && input.value ? input.value.trim() : '';
    if (raw.length < 3) {
      showMessage('Enter at least 3 characters.', true);
      return;
    }

    submitBtn.disabled = true;
    showMessage('Searching…', false);
    hideResults();

    try {
      const rows = await runSearch(raw);
      if (!rows.length) {
        emptyEl.classList.remove('hidden');
        showMessage('', false);
        return;
      }
      renderSummary(rows);
      renderRows(rows);
      showMessage('', false);
    } catch (err) {
      console.error(err);
      showMessage(err.message || 'Search failed', true);
      hideResults();
    } finally {
      submitBtn.disabled = false;
    }
  });
})();
