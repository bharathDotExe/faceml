/**
 * students.js — Student management via Python API
 */

const Students = (() => {
  let _all = [];
  const $ = id => document.getElementById(id);

  function _initials(name) {
    return name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  }

  function _formatDate(isoString) {
    if (!isoString) return '—';
    try {
      return new Date(isoString).toLocaleDateString('en-GB', {
        day: '2-digit', month: 'short', year: 'numeric',
      });
    } catch { return isoString; }
  }

  function _render(students) {
    const grid  = $('students-grid');
    const count = $('students-count-label');
    count.textContent = `${students.length} student${students.length !== 1 ? 's' : ''}`;

    if (students.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">
            <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M32 28a12 12 0 1 0 0-24 12 12 0 0 0 0 24Z"/><path d="M8 60c0-13.25 10.75-24 24-24s24 10.75 24 24"/></svg>
          </div>
          <h3>No Students Found</h3>
          <p>No students match your search, or none are registered yet.</p>
          <button class="btn btn-primary" onclick="App.navigate('register')">Register First Student</button>
        </div>`;
      return;
    }

    grid.innerHTML = students.map(s => `
      <div class="student-card" id="scard-${s.id}" data-id="${s.id}">
        <div class="student-avatar">${_initials(s.name)}</div>
        <div class="student-name">${s.name}</div>
        <div class="student-meta">Registered ${_formatDate(s.registered_at)}</div>
        <div class="student-samples">
          <svg viewBox="0 0 16 16" fill="currentColor" width="11" height="11"><circle cx="8" cy="6" r="3"/><path d="M2 13c0-3.31 2.69-6 6-6s6 2.69 6 6"/></svg>
          ${s.sample_count || 0} samples
        </div>
        <div class="student-actions">
          <button class="btn btn-icon" title="Edit name" onclick="Students.editStudent('${s.id}')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="btn btn-icon" title="Re-register face" onclick="Students.reRegister('${s.id}', '${s.name.replace(/'/g, "\\'")}')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-4.95"/></svg>
          </button>
          <button class="btn btn-icon" title="Delete student" onclick="Students.deleteStudent('${s.id}', '${s.name.replace(/'/g, "\\'")}')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>
          </button>
        </div>
      </div>
    `).join('');
  }

  async function load() {
    try {
      _all = await API.getStudents();
    } catch {
      _all = [];
      App.toast('Cannot reach backend — is Python server running?', 'error');
    }
    _render(_all);
    _populateHistoryFilter();
  }

  function _populateHistoryFilter() {
    const sel = $('history-filter-student');
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = '<option value="">All Students</option>';
    _all.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name;
      sel.appendChild(opt);
    });
    sel.value = prev;
  }

  function _filter(query) {
    const q = query.toLowerCase().trim();
    _render(q ? _all.filter(s => s.name.toLowerCase().includes(q)) : _all);
  }

  function editStudent(id) {
    const s = _all.find(s => s.id === id);
    if (!s) return;
    $('edit-student-id').value   = s.id;
    $('edit-student-name').value = s.name;
    $('edit-modal').classList.remove('hidden');
    $('edit-student-name').focus();
  }

  function deleteStudent(id, name) {
    App.showConfirm({
      icon: '🗑️',
      title: `Delete ${name}?`,
      body:  'This permanently removes their face profile from the database.',
      confirmText: 'Delete', danger: true,
      onConfirm: async () => {
        try {
          await API.deleteStudent(id);
          App.toast(`${name} deleted`, 'info');
          await load();
          Dashboard.refresh();
        } catch (err) {
          App.toast(`Error: ${err.message}`, 'error');
        }
      },
    });
  }

  function reRegister(id, name) {
    App.showConfirm({
      icon: '🔄',
      title: `Re-register ${name}?`,
      body:  'This replaces existing face samples with new ones.',
      confirmText: 'Re-register', danger: false,
      onConfirm: () => {
        App.navigate('register');
        setTimeout(() => {
          $('student-name-input').value = name;
          Registration.startRegistration(name, id);
        }, 150);
      },
    });
  }

  function init() {
    $('student-search').addEventListener('input', e => _filter(e.target.value));

    $('edit-cancel').addEventListener('click', () => $('edit-modal').classList.add('hidden'));

    $('edit-save').addEventListener('click', async () => {
      const id   = $('edit-student-id').value;
      const name = $('edit-student-name').value.trim();
      if (!name || name.length < 2) {
        App.toast('Name must be at least 2 characters', 'error');
        return;
      }
      try {
        await API.updateStudent(id, name);
        $('edit-modal').classList.add('hidden');
        App.toast('Student name updated!', 'success');
        await load();
      } catch (err) {
        App.toast(`Error: ${err.message}`, 'error');
      }
    });

    $('edit-modal').addEventListener('click', e => {
      if (e.target === $('edit-modal')) $('edit-modal').classList.add('hidden');
    });
  }

  return { init, load, editStudent, deleteStudent, reRegister };
})();
