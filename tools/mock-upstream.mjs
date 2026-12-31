// Minimal mock OpenAI-compatible SSE upstream for testing the Blood gateway.
// Run: node tools/mock-upstream.mjs [port]   (default port 9000)
import http from 'node:http';

const port = Number(process.argv[2] ?? 9000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  const auth = req.headers.authorization ? 'present' : 'absent';
  console.log(new Date().toISOString(), req.method, req.url, 'auth=' + auth, 'bytes=' + body.length);

  const isChat = req.method === 'POST' && req.url.endsWith('/chat/completions');
  const isStream = req.method === 'GET' && req.url.includes('/stream');
  if (!isChat && !isStream) {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('mock upstream: ' + req.method + ' ' + req.url + '\n');
    return;
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    'connection': 'keep-alive',
  });
  const tokens = 5;
  for (let k = 0; k < tokens; k++) {
    const payload = isChat
      ? { id: 'mock-1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'tok-' + k + (k === tokens - 1 ? '\n' : ' ') } }] }
      : { chunk: 'tok-' + k };
    res.write('data: ' + JSON.stringify(payload) + '\n\n');
    await sleep(250);
  }
  res.write('data: [DONE]\n\n');
  res.end();
});

server.listen(port, '127.0.0.1', () => {
  console.log('mock upstream listening on http://127.0.0.1:' + port);
});
