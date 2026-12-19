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
// Work on one unsaved buffer at a time. Never pass a file name or root to the parser.
function parseIssue(language, stderr) {
  const text=stderr.replace(/\x1b\[[0-9;]*m/g,'');
  if(language==='python'){
    try{return JSON.parse(text)}catch{return}
  }
  if(language==='rust'){
    const at=text.match(/<stdin>:(\d+):(\d+)/), msg=text.match(/^error(?:\[\w+\])?: (.+)$/m);
    if(at&&msg)return {line:+at[1],column:+at[2],message:msg[1]};
    return;
  }
  const msg=text.match(/^SyntaxError: (.+)$/m);
  const at=text.match(/\[stdin\]:(\d+)/);
  if(!msg||!at)return;
  const caret=text.split('\n').find(l=>/^\s*\^+\s*$/.test(l));
  return {line:+at[1],column:caret?Math.max(1,caret.indexOf('^')+1):1,message:msg[1]};
}

function watchSyntax(context,ui) {
  const marks=vscode.languages.createDiagnosticCollection('Market syntax');
  const badge=ui.createStatusBarItem(vscode.StatusBarAlignment.Right,89);
  badge.command='workbench.actions.view.problems';
  badge.tooltip='Offline syntax check of the active buffer. Click for Problems. Dependencies and types are not checked.';
  let timer,proc,sequence=0;
  function refresh(){
    const n=++sequence, doc=ui.activeTextEditor?.document;
    clearTimeout(timer);if(proc){proc.kill();proc=null}
    marks.clear();badge.hide();
    if(!doc||!['file','untitled'].includes(doc.uri.scheme)||!['rust','javascript','python'].includes(doc.languageId))return;
    const lang=doc.languageId==='javascript'&&doc.fileName.endsWith('.cjs')?'commonjs':doc.languageId;
    if(doc.lineCount>30000||doc.offsetAt(doc.lineAt(doc.lineCount-1).range.end)>512000)return;
    const version=doc.version;
    badge.text='$(sync~spin) Syntax';badge.show();
    timer=setTimeout(()=>{
      const started=Date.now();
      proc=execFile('/usr/local/bin/ce-store',['syntax',lang],{timeout:6000,maxBuffer:256*1024},(err,_,stderr)=>{
        if(n!==sequence||doc.isClosed||version!==doc.version)return;
        proc=null;
        if(!err){badge.text='$(check) Syntax · '+(Date.now()-started)+' ms';return}
        const issue=parseIssue(lang,stderr);
        if(!issue){badge.text='$(circle-slash) Syntax unavailable';return}
        const line=doc.lineAt(Math.min(Math.max(0,issue.line-1),doc.lineCount-1));
        const pos=Math.min(line.text.length,issue.column-1);
        const range=new vscode.Range(line.lineNumber,pos,line.lineNumber,Math.min(pos+1,line.text.length));
        const error=new vscode.Diagnostic(range,issue.message,vscode.DiagnosticSeverity.Error);
        error.source='Market syntax';marks.set(doc.uri,[error]);badge.text='$(error) Syntax';
      });
      proc.stdin.on('error',()=>{});proc.stdin.end(doc.getText());
    },400);
  }
  context.subscriptions.push(marks,badge,ui.onDidChangeActiveTextEditor(refresh),
    vscode.workspace.onDidChangeTextDocument(e=>{if(e.document===ui.activeTextEditor?.document)refresh()}),
    {dispose(){sequence++;clearTimeout(timer);proc?.kill()}});
  refresh();
}
exports.activate = context => {
  const ui = vscode.window;
  const app = process.env.CE_MARKET_PROJECT;
  if(app)watchSyntax(context,ui);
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
