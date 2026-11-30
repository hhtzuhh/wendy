// Runs in the iPhone host's isolated WKContentWorld, in the workspace's main frame.
(() => {
  if (window !== window.top || !/^\/workspace\/?$/.test(location.pathname)) return;
  document.documentElement.setAttribute('data-wendy-arkit', 'true');
  document.dispatchEvent(new Event('wendy-arkit-ready', {bubbles:true}));
  let pending = false;
  document.addEventListener('click', async event => {
    const button = event.target.closest?.('button[data-wendy-survey]');
    if (!button || !event.isTrusted || button.disabled || pending) return;
    const {mode, photos, unit, instructions, keepSpace, caseId, workspaceKey, surfaceOrientation} = button.dataset;
    pending = true;
    let detail;
    try {
      const result = await window.webkit.messageHandlers.captureSurvey.postMessage({
        mode, photos, unit, surfaceOrientation:surfaceOrientation || 'any',
        instructions:instructions || '', keepSpace:keepSpace === 'true', caseId, workspaceKey,
      });
      detail = {result:result ?? null};
    } catch (error) {
      detail = {error:error.message || 'Camera capture failed.'};
    } finally {
      pending = false;
    }
    if (button.isConnected && button.dataset.caseId === caseId && button.dataset.workspaceKey === workspaceKey) {
      // The shared DOM carries the reply across WebKit's isolated and page worlds.
      const json = JSON.stringify(detail);
      button.setAttribute('data-wendy-survey-result', json);
      try {
        button.dispatchEvent(new CustomEvent('wendy-survey-result', {bubbles:true, detail:json}));
      } finally {
        button.removeAttribute('data-wendy-survey-result');
      }
    }
  }, true);
})();
