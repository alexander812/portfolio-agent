import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildGraphTestServer } from './server.ts';

test('граф просит возраст и сохраняет возраст и имя между запросами одной сессии', async () => {
  const app = buildGraphTestServer();
  try {
    const sessionId = randomUUID();
    const agePrompt = 'Please enter you age';
    const namePrompt = 'Please enter your name';
    const ageResult = { nodeRuns: 0, age: 28, messages: ['Привет', agePrompt, '28', namePrompt] };
    const nameRetry = { ...ageResult, messages: [...ageResult.messages, namePrompt] };
    const examples = [
      { payload: { text: 'Привет', sessionId }, expected: { nodeRuns: 0, messages: ['Привет', agePrompt] } },
      { payload: { text: '28', sessionId }, expected: ageResult },
      { payload: { text: ' ', sessionId }, expected: nameRetry },
      { payload: { text: 'Александр', sessionId }, expected: { ...nameRetry, name: 'Александр', messages: [...nameRetry.messages, 'Александр'] } },
      { payload: { text: 'Александр', sessionId: randomUUID() }, expected: { nodeRuns: 0, messages: ['Александр', agePrompt] } },
      { payload: { text: '28' }, expected: { nodeRuns: 0, age: 28, messages: ['28', namePrompt] } },
      { payload: { text: 'Александр' }, expected: { nodeRuns: 0, messages: ['Александр', agePrompt] } },
    ];
    for (const { payload, expected } of examples) {
      const response = await app.inject({ method: 'POST', url: '/api/graph-test', payload });
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), { text: payload.text, ...expected });
    }
    const invalid = await app.inject({ method: 'POST', url: '/api/graph-test', payload: { text: 1 } });
    assert.equal(invalid.statusCode, 400);
  } finally {
    await app.close();
  }
});
