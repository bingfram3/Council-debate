const OPERATORS = new Set(['+', '-', '*', '/', '(', ')']);

function tokenize(expression) {
  const source = String(expression || '').replace(/\s+/g, '');
  if (!source || source.length > 300) throw new Error('Calculator expression is empty or too long.');
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index];
    if (OPERATORS.has(character)) {
      tokens.push(character);
      index += 1;
      continue;
    }
    const match = source.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (!match) throw new Error(`Unsupported calculator character: ${character}`);
    tokens.push(Number(match[0]));
    index += match[0].length;
  }
  return tokens;
}

function parseExpression(tokens) {
  function parseTerm() {
    let value = parseFactor();
    while (tokens[0] === '*' || tokens[0] === '/') {
      const operator = tokens.shift();
      const right = parseFactor();
      if (operator === '/' && right === 0) throw new Error('Division by zero.');
      value = operator === '*' ? value * right : value / right;
    }
    return value;
  }

  function parseFactor() {
    const token = tokens.shift();
    if (typeof token === 'number') return token;
    if (token === '(') {
      const value = parseSum();
      if (tokens.shift() !== ')') throw new Error('Unclosed calculator group.');
      return value;
    }
    if (token === '+' || token === '-') {
      const value = parseFactor();
      return token === '-' ? -value : value;
    }
    throw new Error('Invalid calculator expression.');
  }

  function parseSum() {
    let value = parseTerm();
    while (tokens[0] === '+' || tokens[0] === '-') {
      const operator = tokens.shift();
      const right = parseTerm();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  }

  const value = parseSum();
  if (tokens.length) throw new Error('Unexpected calculator token.');
  return value;
}

function calculate(expression) {
  return parseExpression(tokenize(expression));
}

module.exports = { calculate };
