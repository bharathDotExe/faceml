/**
 * dashboard.js — Dashboard stats fetched from Python API
 */

const Dashboard = (() => {
  let _refreshTimer = null;
  const $ = id => document.getElementById(id);

  async function refresh() {
    try {
      const stats = await API.getStats();

      $('stat-total-students').textContent    = stats.total_students    || 0;
      $('stat-today-recognitions').textContent = stats.today_total      || 0;
      $('stat-success-rate').textContent       = (stats.success_rate    || 0) + '%';
      $('stat-unknown-count').textContent      = stats.today_unknown    || 0;

      _updateRateCircle(stats.success_rate || 0);
      _renderActivity(stats.recent || []);
    } catch {
      // Backend not reachable — show zeros quietly
    }

    // Date display
    const dateEl = $('dashboard-date');
    if (dateEl) {
      dateEl.textContent = new Date().toLocaleDateString('en-GB', {
        weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
      });
    }
  }

  function _updateRateCircle(rate) {
    const fill = $('rate-circle-fill');
    const big  = $('rate-big');
    if (!fill) return;
    const circumference = 2 * Math.PI * 50;
    fill.style.strokeDashoffset = circumference - (rate / 100) * circumference;
    if (big) big.textContent = rate + '%';
  }

  function _renderActivity(records) {
    const feed = $('activity-feed');
    if (!feed) return;

    if (!records.length) {
      feed.innerHTML = '<div class="empty-state-small">No recent activity</div>';
      return;
    }

    feed.innerHTML = records.map(r => {
      const initials = r.is_known
        ? r.student_name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
        : '?';
      const confStr = r.is_known ? `${Math.round(r.confidence)}% match` : 'Unknown';
      return `
        <div class="activity-item">
          <div class="activity-avatar" style="${r.is_known ? '' : 'background:linear-gradient(135deg,#EF4444,#DC2626)'}">
            ${initials}
          </div>
          <div>
            <div class="activity-name">${r.student_name}</div>
            <div class="activity-confidence">${confStr}</div>
          </div>
          <div class="activity-time">${r.time || '—'}</div>
        </div>`;
    }).join('');
  }

  // Called live from recognition.js when a face is identified
  function addActivityItem(name, confidence) {
    const feed = $('activity-feed');
    if (!feed) return;

    const empty = feed.querySelector('.empty-state-small');
    if (empty) empty.remove();

    const initials = name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    const item = document.createElement('div');
    item.className = 'activity-item';
    item.innerHTML = `
      <div class="activity-avatar">${initials}</div>
      <div>
        <div class="activity-name">${name}</div>
        <div class="activity-confidence">${confidence}% match</div>
      </div>
      <div class="activity-time">${new Date().toLocaleTimeString('en-GB')}</div>
    `;
    feed.insertBefore(item, feed.firstChild);
    while (feed.children.length > 10) feed.removeChild(feed.lastChild);

    // Update stat numbers quietly
    API.getStats().then(stats => {
      $('stat-today-recognitions').textContent = stats.today_total || 0;
      $('stat-success-rate').textContent       = (stats.success_rate || 0) + '%';
      $('stat-unknown-count').textContent      = stats.today_unknown || 0;
      _updateRateCircle(stats.success_rate || 0);
    }).catch(() => {});
  }

  function init() {
    refresh();
    _refreshTimer = setInterval(refresh, 15000);
  }

  return { init, refresh, addActivityItem };
})();
