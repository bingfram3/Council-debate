const { validate } = require('./validation');

function parseJson(text) {
  const cleaned = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  for (const candidate of [match[0], match[0].replace(/,\s*([}\]])/g, '$1')]) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next bounded repair.
    }
  }
  return null;
}

function validateParsed(schemaName, value) {
  const validation = validate(schemaName, value);
  return {
    valid: validation.valid,
    value,
    errors: validation.errors
  };
}

async function parseAndRepair({
  text,
  schemaName,
  normalize,
  repair,
  rawLimit = 1500
}) {
  let value = parseJson(text);
  if (normalize) value = normalize(value);
  let validation = validateParsed(schemaName, value);
  if (validation.valid) {
    return { value, repaired: false, diagnostics: null };
  }

  const original = String(text || '').slice(0, rawLimit);
  const initialErrors = [...validation.errors];
  if (repair) {
    const repairedText = await repair({
      original,
      schemaName,
      errors: validation.errors
    });
    value = parseJson(repairedText);
    if (normalize) value = normalize(value);
    validation = validateParsed(schemaName, value);
    if (validation.valid) {
      return {
        value,
        repaired: true,
        diagnostics: {
          original,
          initialErrors,
          repairAttempted: true
        }
      };
    }
  }

  throw Object.assign(new Error(`Structured ${schemaName} output failed validation.`), {
    code: 'INVALID_STRUCTURED_OUTPUT',
    diagnostics: {
      original,
      initialErrors,
      errors: validation.errors,
      repairAttempted: Boolean(repair)
    }
  });
}

module.exports = { parseJson, validateParsed, parseAndRepair };
