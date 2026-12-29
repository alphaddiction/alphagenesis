export interface IWidgetCalcInput {
  id: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

export interface AlphaLiveWidgetSpec {
  type: 'calculator' | 'comparison_table' | 'checklist' | 'kanban';
  title: string;
  inputs?: IWidgetCalcInput[];
  formula?: {
    label: string;
    expr: string;
    unit?: string;
  };
  columns?: string[];
  rows?: Array<Array<string | number>>;
  items?: Array<{ text: string; done?: boolean }>;
  columnsKanban?: Record<string, string[]>;
}

const WIDGET_PREFIX = '[ALPHA_WIDGET|';

export function stripAndParseAlphaWidgets(rawContent: string): {
  cleanText: string;
  widgets: AlphaLiveWidgetSpec[];
} {
  const source = String(rawContent || '');
  const widgets: AlphaLiveWidgetSpec[] = [];
  if (!source.includes(WIDGET_PREFIX)) {
    return { cleanText: source.trim(), widgets };
  }

  let cleanParts = '';
  let cursor = 0;

  while (cursor < source.length) {
    const start = source.indexOf(WIDGET_PREFIX, cursor);
    if (start === -1) {
      cleanParts += source.slice(cursor);
      break;
    }
    const jsonStart = source.indexOf('{', start + WIDGET_PREFIX.length);
    if (jsonStart === -1) {
      cleanParts += source.slice(cursor);
      break;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;
    let jsonEnd = -1;

    for (let i = jsonStart; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            jsonEnd = i;
            break;
          }
        }
      }
    }

    if (jsonEnd > jsonStart) {
      let closeBracket = jsonEnd + 1;
      while (closeBracket < source.length && /\s/.test(source[closeBracket])) {
        closeBracket += 1;
      }
      if (closeBracket < source.length && source[closeBracket] === ']') {
        const rawJson = source.slice(jsonStart, jsonEnd + 1);
        let parsedWidget: AlphaLiveWidgetSpec | null = null;
        try {
          const parsed = JSON.parse(rawJson);
          if (
            parsed &&
            typeof parsed === 'object' &&
            (parsed.type === 'calculator' ||
              parsed.type === 'comparison_table' ||
              parsed.type === 'checklist' ||
              parsed.type === 'kanban')
          ) {
            parsedWidget = {
              ...parsed,
              title: String(parsed.title || 'Lienzo Interactivo')
            };
          }
        } catch {}

        cleanParts += source.slice(cursor, start);
        if (parsedWidget) {
          widgets.push(parsedWidget);
        } else {
          cleanParts += source.slice(start, closeBracket + 1);
        }
        cursor = closeBracket + 1;
        continue;
      }
    }

    cleanParts += source.slice(cursor, start + WIDGET_PREFIX.length);
    cursor = start + WIDGET_PREFIX.length;
  }

  return { cleanText: cleanParts.trim(), widgets };
}

/**
 * Evaluador aritmético seguro (recursive-descent parser, sin eval ni Function)
 * para fórmulas simples de Lienzo Vivo (ej: "precio * 1.21 + envio").
 */
export function evaluateSafeArithmetic(expr: string, vars: Record<string, number>): number | null {
  const tokens = String(expr || '').match(/[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|[+\-*/()]/g);
  if (!tokens || tokens.length === 0) return null;
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/' && right === 0) return 0;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parseFactor = (): number | null => {
    const tok = peek();
    if (!tok) return null;
    if (tok === '-') {
      consume();
      const v = parseFactor();
      return v === null ? null : -v;
    }
    if (tok === '(') {
      consume();
      const inner = parseExpr();
      if (peek() === ')') consume();
      return inner;
    }
    consume();
    if (/^\d/.test(tok)) {
      const n = Number(tok);
      return Number.isFinite(n) ? n : null;
    }
    const val = vars[tok];
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  };

  const res = parseExpr();
  return res !== null && Number.isFinite(res) ? res : null;
}
