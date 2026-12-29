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

  // Matches the backend. Keep the two in step.
  const COMMENT_MIN = 10;

  function isAdminUsername(name) {
    return String(name || '').trim().toLowerCase() === 'admin';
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
  const successEl = document.getElementById('job-info-success');
  const summaryEl = document.getElementById('job-info-summary');
  const legendEl = document.getElementById('job-info-legend');
  const resultsWrap = document.getElementById('job-info-results-wrap');
  const tbody = document.getElementById('job-info-body');
  const emptyEl = document.getElementById('job-info-empty');
  const userInfo = document.getElementById('user-info');
  const linkBack = document.getElementById('link-back-home');
  const changeHead = document.getElementById('job-info-change-head');
  const historyWrap = document.getElementById('job-info-history-wrap');
  const historyList = document.getElementById('job-info-history');

  const flipModal = document.getElementById('job-flip-modal');
  const flipWhat = document.getElementById('job-flip-what');
  const flipComment = document.getElementById('job-flip-comment');
  const flipPin = document.getElementById('job-flip-pin');
  const flipError = document.getElementById('job-flip-error');
  const flipSave = document.getElementById('job-flip-save');
  const flipCancel = document.getElementById('job-flip-cancel');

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

  // Only an administrator sees the Change column. The browser check is cosmetic —
  // the server asks for the administrator PIN on every change, and that is what
  // actually protects the data.
  const isAdmin = isAdminUsername(session.username);
  if (isAdmin && changeHead) changeHead.classList.remove('hidden');

  // The rows of the last search, keyed by ScheduleSequenceID, so the modal knows
  // exactly which row it is about to change.
  const rowsBySequenceId = new Map();
  let pendingFlip = null;
  let lastSearchTerm = '';

  function showMessage(text, isError) {
    if (!messageEl) return;
    messageEl.textContent = text || '';
    messageEl.classList.toggle('hidden', !text);
    messageEl.classList.toggle('production-error', !!isError);
  }

  function showSuccess(text) {
    if (!successEl) return;
    successEl.textContent = text || '';
    successEl.classList.toggle('hidden', !text);
  }

  function hideResults() {
    resultsWrap.classList.add('hidden');
    emptyEl.classList.add('hidden');
    summaryEl.classList.add('hidden');
    legendEl.classList.add('hidden');
    historyWrap.classList.add('hidden');
    historyList.innerHTML = '';
    tbody.innerHTML = '';
    rowsBySequenceId.clear();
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
    return {
      rows: Array.isArray(data.rows) ? data.rows : [],
      changes: Array.isArray(data.changes) ? data.changes : [],
    };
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
    rowsBySequenceId.clear();

    tbody.innerHTML = rows
      .map((row) => {
        const shows = Number(row.ShowsInApp) === 1;
        const online = Number(row.IsOnlineProcess) === 1;
        const reason = shows ? '' : hiddenReason(row);
        const machines = row.Machines || '';
        const seqId = Number(row.ScheduleSequenceID);
        const canFlip = isAdmin && Number.isInteger(seqId) && seqId > 0 && Number(row.IsDeleted) !== 1;

        if (Number.isInteger(seqId) && seqId > 0) rowsBySequenceId.set(seqId, row);

        let changeCell = '';
        if (isAdmin) {
          changeCell = canFlip
            ? `<td><button type="button" class="btn-flip" data-seq="${seqId}" data-to="${online ? 0 : 1}">
                 Make ${online ? 'offline' : 'online'}
               </button></td>`
            : '<td class="job-reason">—</td>';
        }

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
            ${changeCell}
          </tr>`;
      })
      .join('');

    resultsWrap.classList.remove('hidden');
    legendEl.classList.remove('hidden');
    emptyEl.classList.add('hidden');
  }

  function renderHistory(changes) {
    if (!changes.length) {
      historyWrap.classList.add('hidden');
      historyList.innerHTML = '';
      return;
    }

    historyList.innerHTML = changes
      .map((c) => {
        const from = Number(c.OldIsOnlineProcess) === 1 ? 'online' : 'offline';
        const to = Number(c.NewIsOnlineProcess) === 1 ? 'online' : 'offline';
        const who = c.ChangedByUserName || 'unknown user';
        return `
          <li>
            <div><strong>${escapeHtml(c.ProcessName || `Process #${c.ProcessID || ''}`)}</strong>
              ${c.JobCardFormNo ? `form ${escapeHtml(c.JobCardFormNo)}` : ''}
              — changed from <strong>${from}</strong> to <strong>${to}</strong></div>
            <div>${escapeHtml(c.ChangeComment || '')}</div>
            <div class="job-history-meta">${escapeHtml(who)} · ${escapeHtml(c.ChangedOn || '')}</div>
          </li>`;
      })
      .join('');

    historyWrap.classList.remove('hidden');
  }

  async function doSearch(term) {
    submitBtn.disabled = true;
    showMessage('Searching…', false);
    hideResults();

    try {
      const { rows, changes } = await runSearch(term);
      lastSearchTerm = term;
      if (!rows.length) {
        emptyEl.classList.remove('hidden');
        showMessage('', false);
        return;
      }
      renderSummary(rows);
      renderRows(rows);
      renderHistory(changes);
      showMessage('', false);
    } catch (err) {
      console.error(err);
      showMessage(err.message || 'Search failed', true);
      hideResults();
    } finally {
      submitBtn.disabled = false;
    }
  }

  function showFlipError(text) {
    if (!flipError) return;
    flipError.textContent = text || '';
    flipError.classList.toggle('hidden', !text);
  }

  function closeFlipModal() {
    pendingFlip = null;
    flipModal.classList.add('hidden');
    flipComment.value = '';
    flipPin.value = '';
    showFlipError('');
    flipSave.disabled = false;
  }

  function openFlipModal(seqId, newValue) {
    const row = rowsBySequenceId.get(seqId);
    if (!row) return;

    pendingFlip = { seqId: seqId, newValue: newValue };
    flipWhat.innerHTML = `
      <div><strong>Component</strong> ${escapeHtml(row.JobCardContentNo || '')}</div>
      <div><strong>Form</strong> ${escapeHtml(row.JobCardFormNo || '—')}</div>
      <div><strong>Process</strong> ${escapeHtml(row.ProcessName || `#${row.ProcessID}`)}</div>
      <div><strong>Change</strong> online process
        ${Number(row.IsOnlineProcess) === 1 ? 'Yes' : 'No'} →
        <strong>${newValue === 1 ? 'Yes' : 'No'}</strong></div>`;

    showFlipError('');
    flipComment.value = '';
    flipPin.value = '';
    flipSave.disabled = false;
    flipModal.classList.remove('hidden');
    flipComment.focus();
  }

  async function submitFlip() {
    if (!pendingFlip) return;

    const comment = flipComment.value.trim();
    if (comment.length < COMMENT_MIN) {
      showFlipError(`Please write why this is being changed — at least ${COMMENT_MIN} characters.`);
      flipComment.focus();
      return;
    }

    const pin = flipPin.value.trim();
    if (!pin) {
      showFlipError('Enter the administrator PIN.');
      flipPin.focus();
      return;
    }

    showFlipError('');
    flipSave.disabled = true;

    try {
      const res = await fetch(`${API_BASE_URL}/jobs/online-flag`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          database: String(session.database).toUpperCase(),
          scheduleSequenceId: pendingFlip.seqId,
          newValue: pendingFlip.newValue,
          comment: comment,
          pin: pin,
          username: session.username || '',
          userId: session.userId != null ? session.userId : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.status) {
        throw new Error(data.error || `Change failed (${res.status})`);
      }

      const to = Number(data.newValue) === 1 ? 'online' : 'offline';
      closeFlipModal();
      showSuccess(`Saved. ${data.processName || 'The process'}`
        + `${data.jobCardFormNo ? ` (form ${data.jobCardFormNo})` : ''} is now marked ${to}.`);
      await doSearch(lastSearchTerm);
    } catch (err) {
      console.error(err);
      showFlipError(err.message || 'Change failed');
      flipSave.disabled = false;
    }
  }

  tbody.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('.btn-flip') : null;
    if (!btn) return;
    const seqId = Number(btn.getAttribute('data-seq'));
    const newValue = Number(btn.getAttribute('data-to'));
    if (!Number.isInteger(seqId) || (newValue !== 0 && newValue !== 1)) return;
    openFlipModal(seqId, newValue);
  });

  flipSave.addEventListener('click', submitFlip);
  flipCancel.addEventListener('click', closeFlipModal);
  flipModal.addEventListener('click', (e) => {
    if (e.target === flipModal) closeFlipModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !flipModal.classList.contains('hidden')) closeFlipModal();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = input && input.value ? input.value.trim() : '';
    if (raw.length < 3) {
      showMessage('Enter at least 3 characters.', true);
      return;
    }
    showSuccess('');
    await doSearch(raw);
  });
})();
