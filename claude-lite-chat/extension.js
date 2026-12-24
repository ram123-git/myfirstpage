// Claude Lite Chat - lichtgewicht AI-chat voor VS Code.
// Geen dependencies, geen buildstap: gebruikt de ingebouwde fetch van de extension host.
const vscode = require('vscode');

const SECRET_KEY = 'claudeLite.apiKey';
const API_URL = 'https://api.anthropic.com/v1/messages';
const MAX_CONTEXT_CHARS = 20000;

class ChatProvider {
  constructor(context) {
    this.context = context;
    this.history = [];
    this.abort = null;
    this.view = null;
  }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.getHtml();
    view.webview.onDidReceiveMessage((m) => {
      switch (m.type) {
        case 'send':
          this.send(m.text, !!m.useContext);
          break;
        case 'stop':
          if (this.abort) this.abort.abort();
          break;
        case 'clear':
          this.clear();
          break;
        case 'setKey':
          vscode.commands.executeCommand('claudeLite.setApiKey');
          break;
        case 'copy':
          vscode.env.clipboard.writeText(String(m.text || ''));
          break;
      }
    });
  }

  post(msg) {
    if (this.view) this.view.webview.postMessage(msg);
  }

  clear() {
    if (this.abort) this.abort.abort();
    this.history = [];
    this.post({ type: 'cleared' });
  }

  editorContext() {
    const ed = vscode.window.activeTextEditor;
    if (!ed) return '';
    const doc = ed.document;
    const sel = ed.selection;
    let text = sel.isEmpty ? doc.getText() : doc.getText(sel);
    if (text.length > MAX_CONTEXT_CHARS) {
      text = text.slice(0, MAX_CONTEXT_CHARS) + '\n[...ingekort]';
    }
    const name = vscode.workspace.asRelativePath(doc.uri);
    const kind = sel.isEmpty ? '' : ' (selectie)';
    return 'Bestand: ' + name + kind + '\n```' + doc.languageId + '\n' + text + '\n```';
  }

  async send(text, useContext) {
    text = (text || '').trim();
    if (!text) return;
    if (this.abort) return; // er loopt al een antwoord

    const key = await this.context.secrets.get(SECRET_KEY);
    if (!key) {
      this.post({
        type: 'error',
        text: 'Geen API-sleutel ingesteld. Klik op "API-sleutel" bovenaan.'
      });
      return;
    }

    const cfg = vscode.workspace.getConfiguration('claudeLite');
    let content = text;
    if (useContext) {
      const ctx = this.editorContext();
      if (ctx) content = ctx + '\n\n' + text;
    }

    this.post({ type: 'user', text });
    this.history.push({ role: 'user', content });
    const max = Math.max(1, cfg.get('maxHistoryMessages', 20));
    while (this.history.length > max || (this.history.length && this.history[0].role !== 'user')) {
      this.history.shift();
    }

    const aborter = new AbortController();
    this.abort = aborter;
    let reply = '';
    this.post({ type: 'start' });

    const lastIsOurs = () => {
      const last = this.history[this.history.length - 1];
      return last && last.role === 'user' && last.content === content;
    };

    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        signal: aborter.signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: cfg.get('model', 'claude-sonnet-5-5'),
          max_tokens: cfg.get('maxTokens', 2048),
          system: cfg.get('systemPrompt', ''),
          stream: true,
          messages: this.history
        })
      });

      if (!res.ok) {
        const raw = await res.text();
        let msg = raw;
        try {
          msg = JSON.parse(raw).error.message;
        } catch (_) {}
        throw new Error(res.status + ': ' + msg);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          for (const line of block.split('\n')) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data) continue;
            let ev;
            try {
              ev = JSON.parse(data);
            } catch (_) {
              continue;
            }
            if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
              reply += ev.delta.text;
              this.post({ type: 'delta', text: ev.delta.text });
            } else if (ev.type === 'error') {
              throw new Error((ev.error && ev.error.message) || 'Onbekende fout van de API');
            }
          }
        }
      }
      this.history.push({ role: 'assistant', content: reply });
    } catch (e) {
      if (e && e.name === 'AbortError') {
        if (reply) {
          if (lastIsOurs()) this.history.push({ role: 'assistant', content: reply });
        } else if (lastIsOurs()) {
          this.history.pop();
        }
      } else {
        if (lastIsOurs()) this.history.pop();
        this.post({ type: 'error', text: String((e && e.message) || e) });
      }
    } finally {
      this.abort = null;
      this.post({ type: 'done' });
    }
  }

  getHtml() {
    const nonce = Array.from({ length: 24 }, () => Math.random().toString(36)[2]).join('');
    const ctxDefault = vscode.workspace
      .getConfiguration('claudeLite')
      .get('includeContextByDefault', false);
    return /* html */ `<!DOCTYPE html>
<html lang="nl">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; height: 100vh; display: flex; flex-direction: column;
         font-family: var(--vscode-font-family); font-size: var(--vscode-font-size);
         color: var(--vscode-foreground); }
  header { display: flex; gap: 6px; padding: 6px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
  header button { background: none; border: none; color: var(--vscode-textLink-foreground);
                  cursor: pointer; padding: 2px 4px; font: inherit; }
  header button:hover { text-decoration: underline; }
  #log { flex: 1; overflow-y: auto; padding: 8px; }
  .msg { margin: 0 0 10px; padding: 6px 8px; border-radius: 4px; line-height: 1.45; word-wrap: break-word; }
  .user { background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
  .assistant { background: transparent; }
  .error { color: var(--vscode-errorForeground); border: 1px solid var(--vscode-errorForeground); }
  code { font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); padding: 0 3px; border-radius: 3px; }
  .code { position: relative; margin: 6px 0; }
  .code pre { margin: 0; padding: 8px; overflow-x: auto; background: var(--vscode-textCodeBlock-background); border-radius: 4px; }
  .code pre code { padding: 0; background: none; }
  .copy { position: absolute; top: 4px; right: 4px; font-size: 11px; opacity: 0.7;
          background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground);
          border: none; border-radius: 3px; cursor: pointer; padding: 1px 6px; }
  .copy:hover { opacity: 1; }
  footer { padding: 8px; border-top: 1px solid var(--vscode-panel-border); display: flex; flex-direction: column; gap: 6px; }
  textarea { width: 100%; min-height: 56px; max-height: 160px; resize: vertical;
             background: var(--vscode-input-background); color: var(--vscode-input-foreground);
             border: 1px solid var(--vscode-input-border, transparent); border-radius: 4px;
             padding: 6px; font: inherit; }
  textarea:focus { outline: 1px solid var(--vscode-focusBorder); }
  .row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  label { font-size: 11px; opacity: 0.85; display: flex; align-items: center; gap: 4px; }
  #send { background: var(--vscode-button-background); color: var(--vscode-button-foreground);
          border: none; border-radius: 3px; padding: 4px 12px; cursor: pointer; }
  #send:hover { background: var(--vscode-button-hoverBackground); }
  .hint { opacity: 0.6; padding: 8px; }
</style>
</head>
<body>
<header>
  <button id="clear">Wissen</button>
  <button id="key">API-sleutel</button>
</header>
<div id="log"><div class="hint">Stel een vraag. Enter verstuurt, Shift+Enter geeft een nieuwe regel.</div></div>
<footer>
  <textarea id="input" placeholder="Vraag iets..."></textarea>
  <div class="row">
    <label><input type="checkbox" id="ctx" ${ctxDefault ? 'checked' : ''}> Actief bestand/selectie meesturen</label>
    <button id="send">Verstuur</button>
  </div>
</footer>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const log = document.getElementById('log');
  const input = document.getElementById('input');
  const sendBtn = document.getElementById('send');
  const ctx = document.getElementById('ctx');
  let busy = false, cur = null, raw = '';

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function render(text) {
    return text.split('\`\`\`').map(function (p, i) {
      if (i % 2 === 1) {
        var nl = p.indexOf('\\n');
        var code = nl >= 0 ? p.slice(nl + 1) : p;
        return '<div class="code"><button class="copy">Kopieer</button><pre><code>' +
               esc(code.replace(/\\n$/, '')) + '</code></pre></div>';
      }
      return esc(p)
        .replace(/\`([^\`\\n]+)\`/g, '<code>$1</code>')
        .replace(/\\*\\*([^*\\n]+)\\*\\*/g, '<strong>$1</strong>')
        .replace(/\\n/g, '<br>');
    }).join('');
  }
  function add(cls, html) {
    var hint = log.querySelector('.hint');
    if (hint) hint.remove();
    var d = document.createElement('div');
    d.className = 'msg ' + cls;
    d.innerHTML = html;
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  }
  function setBusy(b) {
    busy = b;
    sendBtn.textContent = b ? 'Stop' : 'Verstuur';
  }
  function submit() {
    if (busy) { vscode.postMessage({ type: 'stop' }); return; }
    var t = input.value.trim();
    if (!t) return;
    vscode.postMessage({ type: 'send', text: t, useContext: ctx.checked });
    input.value = '';
  }

  sendBtn.addEventListener('click', submit);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  });
  document.getElementById('clear').addEventListener('click', function () {
    vscode.postMessage({ type: 'clear' });
  });
  document.getElementById('key').addEventListener('click', function () {
    vscode.postMessage({ type: 'setKey' });
  });
  log.addEventListener('click', function (e) {
    if (e.target.classList.contains('copy')) {
      var code = e.target.parentElement.querySelector('code');
      vscode.postMessage({ type: 'copy', text: code.textContent });
      e.target.textContent = 'Gekopieerd';
      setTimeout(function () { e.target.textContent = 'Kopieer'; }, 1200);
    }
  });

  window.addEventListener('message', function (ev) {
    var m = ev.data;
    switch (m.type) {
      case 'user': add('user', esc(m.text).replace(/\\n/g, '<br>')); break;
      case 'start': setBusy(true); raw = ''; cur = add('assistant', '...'); break;
      case 'delta':
        raw += m.text;
        if (cur) { cur.innerHTML = render(raw); log.scrollTop = log.scrollHeight; }
        break;
      case 'done': setBusy(false); cur = null; break;
      case 'error': add('error', esc(m.text)); break;
      case 'cleared':
        log.innerHTML = '<div class="hint">Gesprek gewist.</div>';
        break;
    }
  });
</script>
</body>
</html>`;
  }
}

function activate(context) {
  const provider = new ChatProvider(context);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('claudeLite.chat', provider, {
      webviewOptions: { retainContextWhenHidden: true }
    }),

    vscode.commands.registerCommand('claudeLite.setApiKey', async () => {
      const key = await vscode.window.showInputBox({
        title: 'Anthropic API-sleutel',
        prompt: 'Wordt veilig opgeslagen in de geheimenopslag van VS Code.',
        password: true,
        ignoreFocusOut: true
      });
      if (key && key.trim()) {
        await context.secrets.store(SECRET_KEY, key.trim());
        vscode.window.showInformationMessage('Claude Lite: API-sleutel opgeslagen.');
      }
    }),

    vscode.commands.registerCommand('claudeLite.clear', () => provider.clear()),

    vscode.commands.registerCommand('claudeLite.askSelection', async () => {
      const q = await vscode.window.showInputBox({
        title: 'Claude Lite',
        prompt: 'Wat wil je weten over je selectie of het actieve bestand?',
        value: 'Leg deze code uit.'
      });
      if (!q) return;
      await vscode.commands.executeCommand('claudeLite.chat.focus');
      provider.send(q, true);
    })
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
