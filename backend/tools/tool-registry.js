const { calculate } = require('./calculator');
const { runSandboxedCode } = require('./sandbox-manager');

const TOOL_REGISTRY = {
  calculator: {
    name: 'calculator',
    description: 'Evaluate bounded arithmetic expressions.',
    inputSchema: {
      type: 'object',
      required: ['expression'],
      properties: { expression: { type: 'string', maxLength: 300 } }
    },
    permissionScope: 'read-only',
    run: async input => ({ result: calculate(input.expression) })
  },
  'sandboxed-node': {
    name: 'sandboxed-node',
    description: 'Run JavaScript in a bubblewrap operating-system sandbox.',
    inputSchema: {
      type: 'object',
      required: ['code'],
      properties: {
        code: { type: 'string', minLength: 1, maxLength: 20000 },
        timeoutMs: { type: 'integer', minimum: 100, maximum: 5000 }
      }
    },
    permissionScope: 'sandboxed-code',
    run: async input => runSandboxedCode(input.code, {
      timeoutMs: input.timeoutMs || 3000,
      outputLimit: 20000
    })
  }
};

function validateInput(tool, input) {
  const schema = tool.inputSchema;
  if (!input || typeof input !== 'object') throw new Error('Tool input must be an object.');
  for (const required of schema.required || []) {
    if (!(required in input)) throw new Error(`Missing tool input: ${required}`);
  }
  for (const [key, rule] of Object.entries(schema.properties || {})) {
    if (!(key in input)) continue;
    const value = input[key];
    if (rule.type === 'string' && typeof value !== 'string') throw new Error(`${key} must be a string.`);
    if (rule.type === 'integer' && (!Number.isInteger(value) || value < rule.minimum || value > rule.maximum)) {
      throw new Error(`${key} is outside its allowed range.`);
    }
    if (typeof rule.maxLength === 'number' && value.length > rule.maxLength) {
      throw new Error(`${key} exceeds maximum length.`);
    }
  }
}

async function runTool(name, input) {
  const tool = TOOL_REGISTRY[name];
  if (!tool) throw Object.assign(new Error('Tool is not registered.'), { code: 'UNKNOWN_TOOL' });
  validateInput(tool, input);
  return tool.run(input);
}

module.exports = { TOOL_REGISTRY, runTool, validateInput };
