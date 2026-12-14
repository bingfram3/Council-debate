const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { ADAPTERS } = require('../../backend/providers/adapters');

test('OpenAI-compatible adapter normalizes text and usage', async () => {
  const server = http.createServer((request, response) => {
    assert.equal(request.url, '/chat/completions');
    assert.equal(request.headers.authorization, 'Bearer test-key');
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      choices: [{ message: { content: 'normalized answer' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 12, completion_tokens: 4 }
    }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const result = await ADAPTERS.openai({
      display_name: 'Mock',
      base_url: `http://127.0.0.1:${port}`,
      model_id: 'mock-model'
    }, 'test-key', {
      system: 'system',
      user: 'user',
      timeoutMs: 5000
    });
    assert.equal(result.text, 'normalized answer');
    assert.equal(result.finishReason, 'stop');
    assert.equal(result.usage.prompt_tokens, 12);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
