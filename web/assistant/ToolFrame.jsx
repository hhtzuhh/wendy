import {newUUID} from './uuid.mjs';
import React, { useEffect, useRef, useState } from 'react';
import {WidgetChart} from './WidgetChart.jsx';
import {chartData} from './chart-data.mjs';
import widgetStyles from './widget-frame.css' with {type:'text'};

// This function runs inside an opaque-origin iframe. Only its worker evaluates generated code.
function runFrame(validateChart) {
  const root = document.querySelector('main');
  new ResizeObserver(() => {
    parent.postMessage({type:'widget-height', height:Math.ceil(root.getBoundingClientRect().height)}, '*');
  }).observe(root);
  const tags = new Set(
    'h2 h3 p small strong em ul ol li div span table thead tbody tr th td label input button'.split(
      ' ',
    ),
  );
  let tool,
    context,
    state = {},
    worker,
    timeout;
  function report(error, action, chart = null) {
    parent.postMessage({ type: 'rendered', error, chart, initial: !action }, '*');
  }
  function stop() {
    clearTimeout(timeout);
    worker?.terminate();
  }
  function clean(node) {
    if (node.nodeType === 3) return document.createTextNode(node.textContent);
    if (!tags.has(node.localName)) return document.createTextNode('');
    const el = document.createElement(node.localName);
    for (const name of [
      'data-select',
      'data-action',
      'name',
      'value',
      'placeholder',
      'aria-label',
    ]) {
      if (node.hasAttribute(name))
        el.setAttribute(name, node.getAttribute(name));
    }
    if (el.localName === 'input')
      el.type = ['number', 'date'].includes(node.type) ? node.type : 'text';
    if (el.localName === 'button' || el.localName === 'input') el.disabled = node.disabled;
    for (const property of ['display','grid-template-columns','gap','flex-direction','flex-wrap','align-items','justify-content']) {
      const value = node.style?.getPropertyValue(property);
      if (value) el.style.setProperty(property, value);
    }
    if (/^[2-6]$/.test(node.getAttribute('data-columns'))) {
      el.dataset.columns = node.getAttribute('data-columns');
      el.style.display = 'grid';
      el.style.gridTemplateColumns = 'repeat(' + el.dataset.columns + ', minmax(0, 1fr))';
    }
    for (const child of node.childNodes) el.append(clean(child));
    return el;
  }
  function styleButtonMatrices() {
    // Older widgets may express a board as a table or a flat group of cell buttons.
    const isCell = el => el.localName === 'button' && el.textContent.trim().length <= 2;
    for (const parent of [root, ...root.querySelectorAll('div')]) {
      if (parent.dataset.columns || parent.style.display || (parent !== root && Array.from(parent.children).every(isCell))) continue;
      let run = [];
      for (const child of [...parent.childNodes, null]) {
        if (child?.nodeType === 3 && !child.textContent.trim()) continue;
        if (child?.nodeType === 1 && isCell(child)) {
          run.push(child);
          continue;
        }
        if (run.length >= 4 && run.length <= 36 && Number.isInteger(Math.sqrt(run.length))) {
          const board = document.createElement('div');
          run[0].before(board);
          board.append(...run);
        }
        run = [];
      }
    }
    for (const group of root.querySelectorAll('div,table')) {
      const table = group.localName === 'table';
      const rows = table ? Array.from(group.rows) : [];
      const cells = table ? rows.flatMap(row => Array.from(row.cells)) : Array.from(group.children);
      const buttons = table ? cells.map(cell => cell.childElementCount === 1 && cell.firstElementChild) : cells;
      const side = Math.sqrt(buttons.length);
      if (!Number.isInteger(side) || side < 2 || side > 6 || !buttons.every(button => button && isCell(button))) continue;
      if (table && (rows.length !== side || rows.some(row => row.cells.length !== side))) continue;
      if (!table && !group.dataset.columns && group.style.display && !group.style.display.includes('grid')) continue;
      if (group.dataset.columns && Number(group.dataset.columns) !== side) continue;
      group.classList.add('button-matrix');
      group.style.setProperty('--columns', side);
      if (!table && !group.style.gridTemplateColumns)
        group.style.gridTemplateColumns = 'repeat(' + side + ', minmax(0, 1fr))';
      buttons.forEach((button,index) => {
        if (!button.getAttribute('aria-label')) button.setAttribute('aria-label',
          'Row ' + (Math.floor(index / side) + 1) + ', column ' + (index % side + 1) +
          (button.textContent.trim() ? ': ' + button.textContent.trim() : ''));
      });
    }
  }
  function resultText(summary) {
    if (typeof summary === 'string' && summary.trim()) return summary.trim().slice(0, 4000);
    const copy = root.cloneNode(true);
    for (const input of copy.querySelectorAll('input')) input.replaceWith(' ' + input.value);
    for (const button of copy.querySelectorAll('button')) button.remove();
    for (const cell of copy.querySelectorAll('th,td')) cell.append('  ');
    for (const block of copy.querySelectorAll('h2,h3,div,p,li,tr,label')) block.append('\n');
    return copy.textContent.trim().slice(0, 4000);
  }
  function render(action = '', fields = {}) {
    stop();
    const script =
      tool.code +
      `\n;self.onmessage = ({data}) => {
        try {
          const output = render(data.context, data.state, data.action, data.fields);
          self.postMessage({output});
        } catch (error) {
          self.postMessage({error: String(error).slice(0, 500)});
        }
      };`;
    const url = URL.createObjectURL(
      new Blob([script], { type: 'text/javascript' }),
    );
    worker = new Worker(url);
    URL.revokeObjectURL(url);
    function fail(message) {
      stop();
      root.textContent = message;
      report(message, action);
    }
    worker.onerror = event => {
      const line = event.lineno ? ' (line ' + event.lineno + ')' : '';
      fail('Widget error' + line + ': ' + (event.message || 'The worker could not start.').slice(0, 500));
    };
    worker.onmessage = ({ data: message }) => {
      stop();
      if (message?.error) return fail('Widget error: ' + message.error);
      const data = message?.output;
      try {
        const chart = validateChart(data?.chart);
        const html = data?.html ?? (chart ? '' : null);
        if (typeof html !== 'string' || html.length > 100000)
          throw Error();
        const template = document.createElement('template');
        template.innerHTML = html;
        root.replaceChildren(...Array.from(template.content.childNodes, clean));
        styleButtonMatrices();
        if (!chart && !root.textContent.trim() && !root.querySelector('input,button'))
          throw Error();
        state = data.state || {};
        if (action && tool.placement === 'case') {
          parent.postMessage({type:'widget-state', state, summary:resultText(data.summary)}, '*');
        }
        if (tool.placement === 'case' && !action)
          parent.postMessage({type:'widget-preview', summary:resultText(data.summary)}, '*');
        report('', action, chart);
      } catch (err) {
        fail(err.message || 'The tool returned an empty or invalid screen.');
      }
    };
    timeout = setTimeout(() => fail('The tool took too long to run.'), 4000);
    worker.postMessage({ context, state, action, fields });
  }
  window.addEventListener('message', (e) => {
    if (e.source !== parent || e.data?.type !== 'run') return;
    if (tool?.code !== e.data.tool.code) state = e.data.initialState || {};
    tool = e.data.tool;
    context = e.data.context;
    render();
  });
  root.onclick = (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.select)
      parent.postMessage({ type: 'select', id: button.dataset.select }, '*');
    else if (button.dataset.action)
      render(
        button.dataset.action,
        Object.fromEntries(
          Array.from(root.querySelectorAll('input[name]'), (el) => [
            el.name,
            el.value,
          ]),
        ),
      );
  };
}

function documentForTool() {
  const nonce = newUUID().replaceAll('-', '');
  const policy =
    "default-src 'none'; script-src 'nonce-" +
    nonce +
    "'; worker-src blob:; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'";
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><style>' + widgetStyles + '</style><main></main><script nonce="' +
    nonce +
    '">(' +
    runFrame.toString() +
    ')(' + chartData.toString() + ');<\/script></html>'
  );
}

export function ToolFrame({ tool, context, onSelect, onStatus, initialState, onState, onPreview }) {
  const frame = useRef(null);
  const [srcDoc] = useState(documentForTool);
  const [loaded, setLoaded] = useState(false);
  const [chart, setChart] = useState(null);
  const [height, setHeight] = useState(null);
  const handlers = useRef();
  handlers.current = {onState, onStatus, onSelect, onPreview};
  const startingState = useRef(initialState);
  useEffect(() => {
    if (!loaded) return;
    const receive = (event) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== 'null'
      )
        return;
      if (event.data?.type === 'rendered') {
        setChart(event.data.chart);
        handlers.current.onStatus(event.data.error, event.data.initial);
      }
      if (event.data?.type === 'widget-height' && Number.isFinite(event.data.height) && event.data.height > 0)
        setHeight(Math.min(720, event.data.height));
      if (event.data?.type === 'widget-state') handlers.current.onState?.(event.data.state, event.data.summary);
      if (event.data?.type === 'widget-preview') handlers.current.onPreview?.(event.data.summary);
      if (
        event.data?.type === 'select' &&
        context.job?.quotes.some((q) => q.id === event.data.id)
      )
        handlers.current.onSelect?.(event.data.id);
    };
    window.addEventListener('message', receive);
    frame.current.contentWindow.postMessage(
      { type: 'run', tool, context, initialState: startingState.current },
      '*',
    );
    return () => window.removeEventListener('message', receive);
  }, [tool, context, loaded]);
  return (
    <>
    {chart && <WidgetChart chart={chart}/>}
    <iframe
      ref={frame}
      title={tool.title}
      sandbox="allow-scripts"
      style={height ? {height} : undefined}
      srcDoc={srcDoc}
      onLoad={() => setLoaded(true)}
    />
    </>
  );
}
