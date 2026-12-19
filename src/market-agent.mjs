// Pi runs inside an empty network namespace. Only the private bridge can reach Market.
import http from 'node:http';

function bridge(path, value) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(value);
    const req = http.request({socketPath:'/run/market.sock',method:'POST',path,
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}}, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)) } catch { reject(Error('Market bridge unavailable')) }
      });
    });
    req.on('error',reject);
    req.end(body);
  });
}

const actions = process.env.MARKET_ACTIONS.split(',');
let used = false;
function toolCall(message) {
  if (used) return;
  const native = message.tool_calls?.[0]?.function;
  try {
    // Some OpenAI-compatible servers serialize calls in message.content.
    const call = native || JSON.parse(message.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'').replace(/^<tool_call>\s*|\s*<\/tool_call>$/g,''));
    if (call.name !== 'market') return;
    const args = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments;
    if (!actions.includes(args?.action)) return;
    return {index:0,id:'market_'+Date.now(),type:'function',function:{name:'market',arguments:JSON.stringify({action:args.action})}};
  } catch { return }
}

export default async function(pi) {
  pi.registerTool({
    name:'market',label:'CE Market',
    description:'Act on the selected app only. edit prepares its source and opens VS Code. build tests the source offline. status checks its task.',
    parameters:{type:'object',properties:{action:{type:'string',enum:actions}},required:['action'],additionalProperties:false},
    async execute(id,{action}) {
      if (used || !actions.includes(action)) throw Error('Outside the current Market grant');
      used = true;
      const result = await bridge('/tool',{action});
      return {content:[{type:'text',text:result.answer || result.error}],details:{action,ticket:result.job?.ticket}};
    }
  });

  const server = http.createServer(async (request, response) => {
    try {
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions') throw Error();
      let body = '';
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      if (used) delete payload.tools;
      const result = await bridge('/infer',payload);
      const msg = result.choices?.[0]?.message;
      if (!msg) throw Error();
      const call = toolCall(msg);
      const delta = call ? {role:'assistant',tool_calls:[call]} : {role:'assistant',content:msg.content || ''};
      response.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
      const chunk = (delta,finish_reason) => response.write('data: '+JSON.stringify({
        id:result.id,object:'chat.completion.chunk',created:result.created,model:result.model,
        choices:[{index:0,delta,finish_reason}],usage:finish_reason ? result.usage : undefined
      })+'\n\n');
      chunk(delta,null);
      chunk({},call?'tool_calls':'stop');
      response.end('data: [DONE]\n\n');
    } catch { response.writeHead(502);response.end('Model unavailable') }
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(19653,'127.0.0.1',resolve));
  server.unref();
  pi.on('session_shutdown',()=>{server.close()});
}
