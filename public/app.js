/* The Apps Script web app URL is set in config.js after deployment. */
(function () {
  var API = window.CCA_API || '';
  var MAX_FILE = 6 * 1024 * 1024;
  var state = { classes: [] };
  var SVG = 'http://www.w3.org/2000/svg';

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function icon(kind) {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 20 20'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', kind === 'taken' ? 'M4 10.5l4 4 8-9' : 'M5 10h10');
    s.appendChild(p); return s;
  }

  function api(payload) {
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload), redirect: 'follow' })
      .then(function (r) { return r.json(); });
  }

  function loadStatus() {
    if (!API) { showBoardErr('The site is not connected yet.'); return Promise.resolve(); }
    return fetch(API + '?action=status', { redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (d) {
      if (!d.classes) throw new Error('bad');
      state.classes = d.classes;
      $('boardErr').hidden = true;
      renderFilter(); renderBoard(); syncClass(); renderStats();
    }).catch(function () { showBoardErr('Could not load the subject list. Refresh the page in a moment.'); });
  }

  function showBoardErr(t) {
    var b = $('boardErr'); b.textContent = t; b.hidden = false;
    var g = $('board-grid'); g.setAttribute('aria-busy', 'false'); g.innerHTML = '';
  }

  function renderStats() {
    var done = 0, total = 0;
    state.classes.forEach(function (c) { done += c.done; total += c.total; });
    $('statDone').textContent = done;
    $('statOpen').textContent = total - done;
    $('statBar').style.width = total ? Math.round(done / total * 100) + '%' : '0%';
  }

  var chosen = 'All';
  function renderFilter() {
    var box = $('filterBtns'); box.innerHTML = '';
    ['All'].concat(state.classes.map(function (c) { return c.name; })).forEach(function (n) {
      var short = n.replace(/\s*\(.*\)/, '');
      var b = el('button', 'fbtn', n === 'All' ? 'All classes' : short); b.type = 'button';
      b.setAttribute('aria-pressed', String(n === chosen));
      b.addEventListener('click', function () { chosen = n; renderFilter(); renderBoard(); syncClass(); });
      box.appendChild(b);
    });
  }
  function renderBoard() {
    var g = $('board-grid'); g.innerHTML = ''; g.setAttribute('aria-busy', 'false');
    g.classList.toggle('is-filtered', chosen !== 'All');
    state.classes.filter(function (c) { return chosen === 'All' || c.name === chosen; }).forEach(function (c) {
      var sec = el('section', 'reg-class'); sec.setAttribute('aria-label', c.name);
      var head = el('div', 'reg-head');
      head.appendChild(el('h3', null, c.name));
      head.appendChild(el('span', 'reg-count', c.done + ' of ' + c.total + ' submitted'));
      sec.appendChild(head);
      var ul = el('ul', 'slots');
      c.subjects.forEach(function (s) {
        var li = el('li', 'slot ' + (s.taken ? 'is-taken' : 'is-open'));
        li.appendChild(el('span', 'slot-name', s.name));
        var st = el('span', 'slot-state'); st.appendChild(icon(s.taken ? 'taken' : 'open'));
        st.appendChild(document.createTextNode(s.taken ? 'Submitted' : 'Open'));
        li.appendChild(st); ul.appendChild(li);
      });
      sec.appendChild(ul); g.appendChild(sec);
    });
  }

  /* The filter above is the only place the class is chosen. The form just shows it, locked. */
  function syncClass() {
    var inp = $('cls'), show = $('clsShow'), txt = $('clsText'), chg = $('clsChange');
    var valid = chosen !== 'All' && state.classes.some(function (c) { return c.name === chosen; });
    var prev = inp.value;
    inp.value = valid ? chosen : '';
    show.setAttribute('data-set', String(valid));
    txt.textContent = valid ? chosen : 'No class chosen yet';
    chg.textContent = valid ? 'Change class (scroll up)' : 'Choose your class (scroll up)';
    if (prev !== inp.value) { $('subject').value = ''; }
    if (prev !== inp.value) { $('subject').removeAttribute('aria-invalid'); $('err-subject').hidden = true; pruneSummary('subject'); }
    if (valid) { show.removeAttribute('aria-invalid'); $('err-cls').hidden = true; $('err-cls').textContent = ''; pruneSummary('cls'); }
    var go = $('goSend');
    go.setAttribute('data-ready', String(valid)); go.removeAttribute('data-nudge');
    $('goHint').textContent = valid ? 'Sending for ' + chosen + '.' : 'Pick your class above, then tap Send questions.';
    fillSubject();
  }

  function fillSubject() {
    var cname = $('cls').value, sel = $('subject'), keep = sel.value;
    sel.innerHTML = '';
    if (!cname) { sel.appendChild(new Option('Choose a class above first', '')); sel.disabled = true; $('subjHint').textContent = ''; return; }
    var c = state.classes.filter(function (x) { return x.name === cname; })[0];
    sel.disabled = false; sel.appendChild(new Option('Choose your subject', ''));
    var open = 0;
    c.subjects.forEach(function (s) {
      var o = new Option(s.name + (s.taken ? ' (already submitted)' : ''), s.name);
      if (s.taken) o.disabled = true; else open++;
      sel.appendChild(o);
    });
    if (keep) sel.value = keep;
    $('subjHint').textContent = open ? open + ' subject' + (open === 1 ? '' : 's') + ' still open in this class.' : 'Every subject in this class has been submitted.';
  }

  /* Errors: checked on submit, each under its own field, plus one focusable summary. */
  function clearErrors() {
    ['cls', 'subject', 'teacher', 'questions'].forEach(function (k) {
      var f = k === 'cls' ? $('clsShow') : $(k), e = $('err-' + k);
      f.removeAttribute('aria-invalid'); e.hidden = true; e.textContent = '';
    });
    $('errSummary').hidden = true; $('errList').innerHTML = '';
  }
  function fieldError(key, text, list) {
    var f = key === 'cls' ? $('clsShow') : $(key), e = $('err-' + key);
    f.setAttribute('aria-invalid', 'true'); e.textContent = text; e.hidden = false;
    list.push({ key: key, text: text });
  }
  function pruneSummary(key) {
    var ul = $('errList'); if (!ul) return;
    [].slice.call(ul.querySelectorAll('a')).forEach(function (a) { if (a.getAttribute('href') === '#' + key) a.parentNode.remove(); });
    if (!ul.children.length) { $('errSummary').hidden = true; }
  }
  function showSummary(list) {
    var ul = $('errList'); ul.innerHTML = '';
    list.forEach(function (it) {
      var li = document.createElement('li'), a = el('a', null, it.text);
      a.href = '#' + it.key;
      a.addEventListener('click', function (ev) { ev.preventDefault(); (it.key === 'cls' ? $('clsChange') : $(it.key)).focus(); });
      li.appendChild(a); ul.appendChild(li);
    });
    var box = $('errSummary'); box.hidden = false; box.focus();
    $('formMsg').textContent = list.length + (list.length === 1 ? ' thing needs fixing.' : ' things need fixing.');
  }
  function status(t) { $('formMsg').textContent = t; }

  function readFile(f) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { rej(new Error('read')); };
      r.readAsDataURL(f);
    });
  }

  /* Success pop-up: one Okay button, then back to the top of the page (class buttons). */
  function showDone(text) {
    var d = $('doneDlg'); $('doneMsg').textContent = text;
    if (d.showModal) { d.showModal(); } else { d.setAttribute('open', ''); }
    $('doneOk').focus();
  }
  function closeDone() {
    var d = $('doneDlg');
    if (d.close) { d.close(); } else { d.removeAttribute('open'); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  $('doneOk').addEventListener('click', closeDone);
  $('doneDlg').addEventListener('cancel', function (ev) { ev.preventDefault(); closeDone(); });
  $('doneDlg').addEventListener('click', function (ev) { if (ev.target === this) closeDone(); });

  $('goSend').addEventListener('click', function () {
    if (!$('cls').value) {
      $('goHint').textContent = 'Choose a class first (Basic 7 to SS 3), then tap Send questions.';
      $('goSend').setAttribute('data-nudge', 'true');
      return;
    }
    $('submit').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(function () { var s = $('subject'); if (s && !s.disabled) s.focus({ preventScroll: true }); }, 450);
  });
  $('clsChange').addEventListener('click', function () {
    var t = $('register'); t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(function () { var b = document.querySelector('#filterBtns .fbtn[aria-pressed="true"]') || document.querySelector('#filterBtns .fbtn'); if (b) b.focus({ preventScroll: true }); }, 450);
  });
  $('file').addEventListener('change', function () {
    var f = this.files[0], h = $('fileHint');
    if (!f) { h.textContent = ''; return; }
    h.textContent = f.size > MAX_FILE ? 'That file is over 6 MB. Choose a smaller one or paste the text.' : f.name + ' (' + Math.round(f.size / 1024) + ' KB)';
  });

  $('form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    clearErrors(); status('');
    var cls = $('cls').value, subject = $('subject').value, teacher = $('teacher').value.trim();
    var questions = $('questions').value.trim(), f = $('file').files[0], bad = [];
    if (!cls) fieldError('cls', 'Choose your class in Subjects by class above.', bad);
    if (cls && !subject) fieldError('subject', 'Choose a subject that is still open.', bad);
    if (teacher.length < 2) fieldError('teacher', 'Write your name.', bad);
    if (!questions && !f) fieldError('questions', 'Paste the questions here, or upload a file below.', bad);
    if (f && f.size > MAX_FILE) fieldError('questions', 'The file is over 6 MB. Choose a smaller one or paste the text.', bad);
    if (bad.length) { showSummary(bad); return; }
    if (!API) { status('The site is not connected yet.'); return; }

    var btn = $('send'); btn.disabled = true; btn.textContent = 'Sending...';
    var slow = setTimeout(function () { status('Sending'); }, 300);
    var p = { action: 'submit', cls: cls, subject: subject, teacher: teacher, questions: questions, website: document.querySelector('[name=website]').value };
    var go = f ? readFile(f).then(function (b64) { p.fileData = b64; p.fileName = f.name; }) : Promise.resolve();
    go.then(function () { return api(p); }).then(function (d) {
      clearTimeout(slow);
      if (d.ok) {
        status('');
        var doneText = 'Your ' + subject + ' questions for ' + cls + ' are in. The subject now shows as submitted.';
        var keepCls = chosen; $('form').reset(); $('fileHint').textContent = ''; chosen = keepCls; syncClass();
        return loadStatus().then(function () { showDone(doneText); });
      }
      var list = []; fieldError('questions', d.error || 'Could not save. Try again.', list); showSummary(list);
      return loadStatus();
    }).catch(function () { clearTimeout(slow); status('Could not reach the server. Your text is still here. Check the subject list before sending again so it is not sent twice.'); })
      .then(function () { btn.disabled = false; btn.textContent = 'Send questions'; });
  });

  loadStatus();
})();
