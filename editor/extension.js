const vscode = require('vscode');
const {execFile} = require('node:child_process');

function store(args, data) {
  return new Promise((resolve, reject) => {
    const proc = execFile('/usr/local/bin/ce-store', args, {timeout: 60000}, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || 'Market is unavailable.'));
      try { resolve(JSON.parse(stdout)) } catch (e) { reject(e) }
    });
    proc.stdin.end(data ? JSON.stringify(data) : '');
  });
}
exports.activate = context => {
  const ui = vscode.window;
  const app = process.env.CE_MARKET_PROJECT;
  async function localTurn(question) {
    const r=await fetch('http://127.0.0.1:19743/copilot',{method:'POST',headers:{Origin:'http://127.0.0.1:19743','Content-Type':'application/json'},body:JSON.stringify({id:app,question})});
    const result=await r.json();
    if(!r.ok)throw Error(result.error||'Market unavailable');
    return result;
  }
  const log = ui.createOutputChannel('Market assistant');
  const status = ui.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  status.command = 'ceMarket.ask';
  status.text = app?'$(comment-discussion) Pi · '+app.split(':').pop():'$(comment-discussion) Ask locally';
  status.show();
  context.subscriptions.push(log, status);
  const command = (id, handler) => context.subscriptions.push(vscode.commands.registerCommand('ceMarket.' + id, async () => {
    try { await handler() } catch(e) { ui.showErrorMessage(e.message) }
  }));
  for (const mode of ['ask','draft']) command(mode, async () => {
    const ed = ui.activeTextEditor;
    if (mode === 'draft' && !ed) return;
    const selection = ed?.selection, revision = ed?.document.version;
    const selected = ed && !selection.isEmpty ? ed.document.getText(selection).slice(0,850) : '';
    const input = await ui.showInputBox({title:mode === 'ask' ? 'Ask the local assistant' : 'Draft at cursor', prompt: selected ? 'Include the first 850 selected characters with this question' : 'Only your question goes to the local model'});
    if (!input) return;
    const {answer} = await ui.withProgress({location:vscode.ProgressLocation.Notification,title:'Working locally'},() =>
      app ? localTurn((mode==='draft'?'Draft text for the editor. ':'')+input+(selected?'\nSelected text:\n'+selected:'')) :
      store(['assist','-'],{id:'system:code',mode,question:input+(selected?'\nSelected text:\n'+selected:'')}));
    log.appendLine(answer); log.show(true);
    if (mode !== 'draft' || await ui.showInformationMessage('Insert this draft after the selection?', 'Insert') !== 'Insert') return;
    if (ed.document.isClosed || ed.document.version !== revision || ui.activeTextEditor !== ed) return ui.showWarningMessage('The editor changed. Your draft is in Output.');
    await ed.edit(b => b.insert(selection.end, answer));
  });
  command('find',async()=>{
    const q=await ui.showInputBox({title:'Search Market'}); if(!q)return;
    const items=await store(['search',q]);
    const a=await ui.showQuickPick(items.map(row=>({label:row.name,description:row.id,detail:row.summary})));
    if(a)await vscode.env.openExternal(vscode.Uri.parse('http://127.0.0.1:19743/#item/'+encodeURIComponent(a.description)));
  });
  command('tasks', async()=>{
    const r=await fetch('http://127.0.0.1:19743/tools',{method:'POST',headers:{Origin:'http://127.0.0.1:19743','Content-Type':'application/json'},body:JSON.stringify({id:'agents'})});
    const data=await r.json();log.appendLine(data.result||data.error||'No tasks');log.show(true);
  });
  command('terminal',()=>{if(!vscode.workspace.isTrusted)return ui.showInformationMessage('Review workspace trust before starting a project terminal.');ui.createTerminal({name:'Market',cwd:vscode.workspace.workspaceFolders?.[0]?.uri}).show()});
};
