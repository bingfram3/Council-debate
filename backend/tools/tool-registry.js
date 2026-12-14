const { calculate } = require('./calculator');
const { runSandboxedCode } = require('./sandbox-manager');
const { safeFetch } = require('../research/url-safety');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

function statisticalMean(data) {
  if (!Array.isArray(data) || !data.length) throw new Error('Data array required.');
  return data.reduce((a, b) => a + Number(b), 0) / data.length;
}

function statisticalMedian(data) {
  if (!Array.isArray(data) || !data.length) throw new Error('Data array required.');
  const sorted = [...data].map(Number).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function statisticalStdDev(data) {
  if (!Array.isArray(data) || data.length < 2) throw new Error('At least 2 data points required.');
  const mean = statisticalMean(data);
  const variance = data.reduce((a, b) => a + Math.pow(Number(b) - mean, 2), 0) / (data.length - 1);
  return Math.sqrt(variance);
}

function statisticalMin(data) {
  if (!Array.isArray(data) || !data.length) throw new Error('Data array required.');
  return Math.min(...data.map(Number));
}

function statisticalMax(data) {
  if (!Array.isArray(data) || !data.length) throw new Error('Data array required.');
  return Math.max(...data.map(Number));
}

function statisticalPercentile(data, p) {
  if (!Array.isArray(data) || !data.length) throw new Error('Data array required.');
  if (p < 0 || p > 100) throw new Error('Percentile must be 0-100.');
  const sorted = [...data].map(Number).sort((a, b) => a - b);
  const index = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return lower === upper ? sorted[lower] : sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function parseJsonTool(input) {
  const { json, path } = input;
  let parsed;
  try {
    parsed = typeof json === 'string' ? JSON.parse(json) : json;
  } catch (e) {
    throw new Error(`Invalid JSON: ${e.message}`);
  }
  if (path) {
    const keys = String(path).split('.');
    for (const key of keys) {
      if (parsed && typeof parsed === 'object' && key in parsed) {
        parsed = parsed[key];
      } else {
        throw new Error(`Path not found: ${path}`);
      }
    }
  }
  return { result: parsed };
}

function parseCsvTool(input) {
  const { csv, delimiter = ',', hasHeader = true } = input;
  if (typeof csv !== 'string') throw new Error('CSV must be a string.');
  const lines = csv.trim().split('\n').filter(l => l.trim());
  if (!lines.length) return { result: [] };
  const headers = hasHeader ? lines[0].split(delimiter).map(h => h.trim()) : null;
  const start = hasHeader ? 1 : 0;
  const result = lines.slice(start).map(line => {
    const values = line.split(delimiter).map(v => v.trim());
    if (headers) {
      const obj = {};
      headers.forEach((h, i) => { obj[h] = values[i]; });
      return obj;
    }
    return values;
  });
  return { result };
}

async function fetchTool(input) {
  const { url, timeoutMs = 10000, maxBytes = 1000000 } = input;
  if (!url || typeof url !== 'string') throw new Error('URL is required.');
  const result = await safeFetch(url, { timeoutMs, maxBytes });
  return { result: { url: result.url, contentType: result.contentType, bytes: result.bytes, text: result.text.slice(0, 5000) } };
}

function fileReadTool(input) {
  const { filepath, encoding = 'utf8', maxBytes = 100000 } = input;
  if (!filepath || typeof filepath !== 'string') throw new Error('Filepath is required.');
  const resolved = path.resolve(filepath);
  if (!resolved.startsWith(os.tmpdir()) && !resolved.startsWith(path.join(__dirname, '../../data/artifacts'))) {
    throw new Error('File access restricted to tmp and artifacts directories.');
  }
  if (!fs.existsSync(resolved)) throw new Error('File not found.');
  const stats = fs.statSync(resolved);
  if (stats.size > maxBytes) throw new Error(`File exceeds size limit of ${maxBytes} bytes.`);
  const content = fs.readFileSync(resolved, encoding);
  return { result: { path: resolved, size: stats.size, content: content.slice(0, maxBytes) } };
}

function fileWriteTool(input) {
  const { filepath, content, encoding = 'utf8' } = input;
  if (!filepath || typeof filepath !== 'string') throw new Error('Filepath is required.');
  if (typeof content !== 'string') throw new Error('Content must be a string.');
  const resolved = path.resolve(filepath);
  const artifactsDir = path.join(__dirname, '../../data/artifacts');
  if (!resolved.startsWith(artifactsDir)) {
    throw new Error('File writes restricted to artifacts directory.');
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, encoding);
  return { result: { path: resolved, bytes: Buffer.byteLength(content, encoding) } };
}

function uuidTool() {
  return { result: crypto.randomUUID() };
}

function hashTool(input) {
  const { data, algorithm = 'sha256' } = input;
  if (!data) throw new Error('Data is required.');
  const hash = crypto.createHash(algorithm).update(String(data)).digest('hex');
  return { result: { hash, algorithm } };
}

const TOOL_REGISTRY = {
  calculator: {
    name: 'calculator',
    version: '1.0.0',
    description: 'Evaluate bounded arithmetic expressions (+, -, *, /, parentheses).',
    inputSchema: {
      type: 'object',
      required: ['expression'],
      properties: { expression: { type: 'string', maxLength: 300 } }
    },
    outputSchema: {
      type: 'object',
      properties: { result: { type: 'number' } }
    },
    permissionScope: 'read-only',
    run: async input => ({ result: calculate(input.expression) })
  },
  'sandboxed-node': {
    name: 'sandboxed-node',
    version: '1.0.0',
    description: 'Run JavaScript in a bubblewrap operating-system sandbox.',
    inputSchema: {
      type: 'object',
      required: ['code'],
      properties: {
        code: { type: 'string', minLength: 1, maxLength: 20000 },
        timeoutMs: { type: 'integer', minimum: 100, maximum: 5000 }
      }
    },
    outputSchema: {
      type: 'object',
      properties: {
        stdout: { type: 'string' },
        stderr: { type: 'string' },
        exitCode: { type: 'integer' }
      }
    },
    permissionScope: 'sandboxed-code',
    run: async input => runSandboxedCode(input.code, {
      timeoutMs: input.timeoutMs || 3000,
      outputLimit: 20000
    })
  },
  statistics: {
    name: 'statistics',
    version: '1.0.0',
    description: 'Compute statistical measures on numeric arrays.',
    inputSchema: {
      type: 'object',
      required: ['data', 'operation'],
      properties: {
        data: { type: 'array', items: { type: 'number' }, minItems: 1, maxItems: 10000 },
        operation: { type: 'string', enum: ['mean', 'median', 'stddev', 'min', 'max', 'percentile'] },
        percentile: { type: 'number', minimum: 0, maximum: 100 }
      }
    },
    outputSchema: {
      type: 'object',
      properties: { result: { type: 'number' } }
    },
    permissionScope: 'read-only',
    run: async input => {
      const { data, operation, percentile } = input;
      switch (operation) {
        case 'mean': return { result: statisticalMean(data) };
        case 'median': return { result: statisticalMedian(data) };
        case 'stddev': return { result: statisticalStdDev(data) };
        case 'min': return { result: statisticalMin(data) };
        case 'max': return { result: statisticalMax(data) };
        case 'percentile': return { result: statisticalPercentile(data, percentile || 50) };
        default: throw new Error(`Unknown operation: ${operation}`);
      }
    }
  },
  'json-parse': {
    name: 'json-parse',
    version: '1.0.0',
    description: 'Parse and optionally query JSON data.',
    inputSchema: {
      type: 'object',
      required: ['json'],
      properties: {
        json: { type: ['string', 'object'] },
        path: { type: 'string', maxLength: 200 }
      }
    },
    outputSchema: {
      type: 'object',
      properties: { result: {} }
    },
    permissionScope: 'read-only',
    run: async input => parseJsonTool(input)
  },
  'csv-parse': {
    name: 'csv-parse',
    version: '1.0.0',
    description: 'Parse CSV data into structured objects.',
    inputSchema: {
      type: 'object',
      required: ['csv'],
      properties: {
        csv: { type: 'string', maxLength: 100000 },
        delimiter: { type: 'string', maxLength: 1, default: ',' },
        hasHeader: { type: 'boolean', default: true }
      }
    },
    outputSchema: {
      type: 'object',
      properties: { result: { type: 'array' } }
    },
    permissionScope: 'read-only',
    run: async input => parseCsvTool(input)
  },
  fetch: {
    name: 'fetch',
    version: '1.0.0',
    description: 'Fetch a URL with safety checks (no private IPs, size limits, redirect validation).',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: { type: 'string', format: 'uri', maxLength: 500 },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 30000, default: 10000 },
        maxBytes: { type: 'integer', minimum: 1000, maximum: 5000000, default: 1000000 }
      }
    },
    outputSchema: {
      type: 'object',
      properties: {
        result: {
          type: 'object',
          properties: {
            url: { type: 'string' },
            contentType: { type: 'string' },
            bytes: { type: 'integer' },
            text: { type: 'string' }
          }
        }
      }
    },
    permissionScope: 'network-read',
    run: async input => fetchTool(input)
  },
  'file-read': {
    name: 'file-read',
    version: '1.0.0',
    description: 'Read a file from the allowed artifacts or tmp directory.',
    inputSchema: {
      type: 'object',
      required: ['filepath'],
      properties: {
        filepath: { type: 'string', maxLength: 500 },
        encoding: { type: 'string', default: 'utf8' },
        maxBytes: { type: 'integer', minimum: 100, maximum: 1000000, default: 100000 }
      }
    },
    outputSchema: {
      type: 'object',
      properties: {
        result: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            size: { type: 'integer' },
            content: { type: 'string' }
          }
        }
      }
    },
    permissionScope: 'filesystem-read',
    run: async input => fileReadTool(input)
  },
  'file-write': {
    name: 'file-write',
    version: '1.0.0',
    description: 'Write a file to the artifacts directory.',
    inputSchema: {
      type: 'object',
      required: ['filepath', 'content'],
      properties: {
        filepath: { type: 'string', maxLength: 500 },
        content: { type: 'string', maxLength: 100000 },
        encoding: { type: 'string', default: 'utf8' }
      }
    },
    outputSchema: {
      type: 'object',
      properties: {
        result: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            bytes: { type: 'integer' }
          }
        }
      }
    },
    permissionScope: 'filesystem-write',
    run: async input => fileWriteTool(input)
  },
  uuid: {
    name: 'uuid',
    version: '1.0.0',
    description: 'Generate a random UUID v4.',
    inputSchema: { type: 'object', properties: {} },
    outputSchema: {
      type: 'object',
      properties: { result: { type: 'string' } }
    },
    permissionScope: 'read-only',
    run: async () => uuidTool()
  },
  hash: {
    name: 'hash',
    version: '1.0.0',
    description: 'Compute a cryptographic hash of input data.',
    inputSchema: {
      type: 'object',
      required: ['data'],
      properties: {
        data: { type: 'string', maxLength: 10000 },
        algorithm: { type: 'string', enum: ['sha256', 'sha512', 'md5', 'sha1'], default: 'sha256' }
      }
    },
    outputSchema: {
      type: 'object',
      properties: {
        result: {
          type: 'object',
          properties: { hash: { type: 'string' }, algorithm: { type: 'string' } }
        }
      }
    },
    permissionScope: 'read-only',
    run: async input => hashTool(input)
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
    if (rule.type === 'number' && (typeof value !== 'number' || value < rule.minimum || value > rule.maximum)) {
      throw new Error(`${key} is outside its allowed range.`);
    }
    if (rule.type === 'array' && !Array.isArray(value)) throw new Error(`${key} must be an array.`);
    if (rule.type === 'boolean' && typeof value !== 'boolean') throw new Error(`${key} must be a boolean.`);
    if (typeof rule.maxLength === 'number' && value.length > rule.maxLength) {
      throw new Error(`${key} exceeds maximum length.`);
    }
    if (rule.enum && !rule.enum.includes(value)) {
      throw new Error(`${key} must be one of: ${rule.enum.join(', ')}`);
    }
  }
}

async function runTool(name, input) {
  const tool = TOOL_REGISTRY[name];
  if (!tool) throw Object.assign(new Error('Tool is not registered.'), { code: 'UNKNOWN_TOOL' });
  validateInput(tool, input);
  return tool.run(input);
}

function getTool(name) {
  return TOOL_REGISTRY[name] || null;
}

function listTools() {
  return Object.values(TOOL_REGISTRY).map(t => ({
    name: t.name,
    version: t.version,
    description: t.description,
    permissionScope: t.permissionScope,
    inputSchema: t.inputSchema,
    outputSchema: t.outputSchema
  }));
}

module.exports = { TOOL_REGISTRY, runTool, validateInput, getTool, listTools };