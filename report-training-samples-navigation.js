/* Full-page sample preparation in the existing admin console. */
(function (root) {
  'use strict';
  let host = null, headings = [], previousHash = '';
  function mounted() { return !!host?.isConnected; }
  function leave() {
    if (!mounted()) return true;
    if (root.ReportTrainingSamplesUI.canLeave() === false) return false;
    root.ReportTrainingSamplesUI.dispose();
    host = null;
    for (const item of headings) item.node.style.display = item.display;
    headings = [];
    document.querySelector('.main')?.classList.remove('training-samples-main');
    if (location.hash === '#trainingSamples') history.replaceState(null, '', location.pathname + location.search + previousHash);
    return true;
  }
  function open() {
    if (mounted()) return true;
    if (!root.ReportTrainingSamplesUI) return false;
    if (root.FeasibilityFieldsNavigation?.leave() === false) return false;
    const main = document.querySelector('.main'), edit = document.getElementById('editBox');
    if (!main || !edit) return false;
    previousHash = location.hash === '#trainingSamples' ? '' : location.hash;
    headings = [...main.querySelectorAll(':scope > h1, :scope > .sub')].map(node => ({node, display:node.style.display}));
    headings.forEach(item => { item.node.style.display = 'none'; });
    main.classList.add('training-samples-main');
    document.getElementById('listBox').style.display = 'none';
    edit.style.display = 'block'; edit.replaceChildren();
    host = document.createElement('div'); host.id = 'trainingSamplesRoot'; edit.append(host);
    document.querySelectorAll('.side .nav-item').forEach(node => node.classList.toggle('active', node.id === 'btnTrainingSamples'));
    history.replaceState(null, '', location.pathname + location.search + '#trainingSamples');
    void root.ReportTrainingSamplesUI.open(host);
    return true;
  }
  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target.closest('.side .nav-item') : null;
    if (!target) return;
    if (target.id === 'btnTrainingSamples') {
      event.preventDefault(); event.stopImmediatePropagation(); open();
    } else if (!leave()) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }, true);
  root.ReportTrainingSamplesNavigation = Object.freeze({open, leave});
})(window);
