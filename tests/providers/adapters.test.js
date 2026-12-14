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

  test('Anthropic and Gemini adapters normalize text and usage', async () => {
    const server = http.createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      if (request.url === '/messages') {
        assert.equal(request.headers['x-api-key'], 'test-key');
        response.end(JSON.stringify({
          content: [{ type: 'text', text: 'anthropic answer' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 10, output_tokens: 5 }
        }));
      } else {
        assert.equal(request.url, '/models/mock-model:generateContent');
        assert.equal(request.headers['x-goog-api-key'], 'test-key');
        response.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'gemini answer' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4 }
        }));
      }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = server.address().port;
      const baseUrl = `http://127.0.0.1:${port}`;
      const anthropic = await ADAPTERS.anthropic({
        displayName: 'Mock Anthropic',
        baseUrl,
        modelId: 'mock-model'
      }, 'test-key', {
        system: 'system',
        user: 'user',
        timeoutMs: 5000
      });
      const gemini = await ADAPTERS.gemini({
        displayName: 'Mock Gemini',
        baseUrl,
        modelId: 'mock-model'
      }, 'test-key', {
        system: 'system',
        user: 'user',
        timeoutMs: 5000
      });
      assert.equal(anthropic.text, 'anthropic answer');
      assert.equal(anthropic.usage.input_tokens, 10);
      assert.equal(gemini.text, 'gemini answer');
      assert.equal(gemini.usage.promptTokenCount, 8);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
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
