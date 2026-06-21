/**
 * history.js — Recognition history from Python API
 */

const History = (() => {
  let _all = [];
  const $ = id => document.getElementById(id);

  function _confBadge(conf, isKnown) {
    if (!isKnown) return '<span class="conf-badge low">—</span>';
    const c = conf >= 75 ? 'high' : conf >= 50 ? 'med' : 'low';
    return `<span class="conf-badge ${c}">${Math.round(conf)}%</span>`;
  }

  function _statusBadge(isKnown) {
    return isKnown
      ? '<span class="status-badge known">✓ Recognized</span>'
      : '<span class="status-badge unknown">✗ Unknown</span>';
  }

  function _render(records) {
    const tbody = $('history-tbody');
    const label = $('history-count-label');
    label.textContent = `${records.length} record${records.length !== 1 ? 's' : ''}`;

    if (records.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="table-empty">No recognition history found</td></tr>';
      return;
    }

    tbody.innerHTML = records.map(r => `
      <tr>
        <td class="fw-bold">${r.student_name}</td>
        <td>${r.date}</td>
        <td style="font-family:'JetBrains Mono',monospace;font-size:0.8rem;">${r.time}</td>
        <td>${_confBadge(r.confidence, r.is_known)}</td>
        <td>${_statusBadge(r.is_known)}</td>
      </tr>`
    ).join('');
  }

  function _applyFilters() {
    const studentId = $('history-filter-student').value;
    const dateVal   = $('history-filter-date').value;
    let filtered    = [..._all];
    if (studentId) filtered = filtered.filter(r => r.student_id === studentId);
    if (dateVal)   filtered = filtered.filter(r => r.date_iso   === dateVal);
    _render(filtered);
  }

  async function load() {
    try {
      _all = await API.getHistory();
    } catch {
      _all = [];
      App.toast('Cannot reach backend — is Python server running?', 'error');
    }
    _applyFilters();
  }

  function init() {
    $('history-filter-student').addEventListener('change', _applyFilters);
    $('history-filter-date').addEventListener('change', _applyFilters);

    $('btn-clear-history').addEventListener('click', () => {
      if (_all.length === 0) { App.toast('History is already empty', 'info'); return; }
      App.showConfirm({
        icon: '🗑️',
        title: 'Clear All History?',
        body:  `Permanently delete ${_all.length} recognition records?`,
        confirmText: 'Clear All', danger: true,
        onConfirm: async () => {
          try {
            await API.clearHistory();
            _all = [];
            _render([]);
            App.toast('History cleared', 'info');
            Dashboard.refresh();
          } catch (err) {
            App.toast(`Error: ${err.message}`, 'error');
          }
        },
      });
    });
  }

  return { init, load };
})();
