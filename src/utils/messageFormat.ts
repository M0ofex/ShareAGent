export type ParsedSegment =
  | { kind: "think"; text: string; streaming: boolean }
  | { kind: "code"; lang: string; code: string }
  | { kind: "text"; text: string };

export type CodeToken = {
  kind:
    | "plain"
    | "comment"
    | "string"
    | "keyword"
    | "type"
    | "function"
    | "number"
    | "tag"
    | "property";
  text: string;
};

const LANG_KEYWORDS: Record<string, Set<string>> = {
  js: new Set([
    "const", "let", "var", "function", "return", "if", "else", "for", "while",
    "do", "switch", "case", "break", "continue", "default", "async", "await",
    "import", "export", "from", "class", "extends", "new", "try", "catch",
    "finally", "throw", "typeof", "instanceof", "in", "of", "true", "false",
    "null", "undefined", "this", "super", "yield", "type", "interface", "as",
    "implements", "enum", "readonly", "keyof",
  ]),
  rust: new Set([
    "fn", "pub", "let", "mut", "const", "static", "struct", "enum", "impl",
    "trait", "type", "where", "match", "if", "else", "for", "while", "loop",
    "in", "return", "break", "continue", "async", "await", "use", "mod",
    "crate", "self", "Self", "super", "ref", "move", "as", "dyn", "unsafe",
    "true", "false",
  ]),
  python: new Set([
    "def", "class", "return", "if", "elif", "else", "for", "while", "break",
    "continue", "pass", "import", "from", "as", "with", "try", "except",
    "finally", "raise", "async", "await", "yield", "lambda", "in", "is",
    "not", "and", "or", "True", "False", "None", "self", "global", "nonlocal",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
    "DELETE", "CREATE", "TABLE", "ALTER", "DROP", "JOIN", "LEFT", "RIGHT",
    "INNER", "ON", "GROUP", "BY", "ORDER", "ASC", "DESC", "LIMIT", "AND",
    "OR", "NOT", "NULL", "AS", "DISTINCT", "HAVING",
    "select", "from", "where", "insert", "into", "values", "update", "set",
    "delete", "create", "table", "alter", "drop", "join", "left", "right",
    "inner", "on", "group", "by", "order", "asc", "desc", "limit", "and",
    "or", "not", "null", "as", "distinct", "having",
  ]),
  shell: new Set([
    "if", "then", "else", "elif", "fi", "for", "do", "done", "while", "case",
    "esac", "function", "return", "exit", "export", "local", "echo", "cd",
    "npm", "npx", "cargo", "git", "true", "false",
  ]),
  json: new Set(["true", "false", "null"]),
  html: new Set(),
  css: new Set(),
};

const PRIMITIVE_TYPES = new Set([
  "string", "number", "boolean", "void", "never", "unknown", "any", "object",
  "u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize",
  "f32", "f64", "bool", "str", "char", "int", "float", "dict", "list", "tuple",
]);

function normalizeLang(lang?: string): string {
  const l = (lang ?? "").trim().toLowerCase();
  if (["ts", "tsx", "typescript", "js", "jsx", "javascript", "mjs", "cjs"].includes(l)) return "js";
  if (["rs", "rust"].includes(l)) return "rust";
  if (["py", "python"].includes(l)) return "python";
  if (["sh", "bash", "zsh", "shell", "powershell", "ps1"].includes(l)) return "shell";
  if (["json", "jsonc"].includes(l)) return "json";
  if (["sql", "postgres", "sqlite"].includes(l)) return "sql";
  if (["html", "xml", "svg"].includes(l)) return "html";
  if (["css", "scss"].includes(l)) return "css";
  return "generic";
}

const GENERIC_KEYWORDS = new Set([
  ...LANG_KEYWORDS.js,
  ...LANG_KEYWORDS.rust,
  ...LANG_KEYWORDS.python,
]);

const CODE_TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?<![0-9a-fA-F])#[^\n]*|--[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\\n])*`)|(<\/?[A-Za-z][A-Za-z0-9._-]*)|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

export function tokenizeCode(code: string, lang?: string): CodeToken[] {
  if (!code) return [];
  const norm = normalizeLang(lang);
  const kwSet = LANG_KEYWORDS[norm] ?? GENERIC_KEYWORDS;
  const tokens: CodeToken[] = [];

  const pushPlain = (text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === "plain") {
      prev.text += text;
    } else {
      tokens.push({ kind: "plain", text });
    }
  };

  CODE_TOKEN_RE.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CODE_TOKEN_RE.exec(code)) !== null) {
    if (match.index > lastIndex) {
      pushPlain(code.slice(lastIndex, match.index));
    }
    const endIdx = match.index + match[0].length;
    if (match[1] !== undefined) {
      tokens.push({ kind: "comment", text: match[1] });
    } else if (match[2] !== undefined) {
      const after = code.slice(endIdx).trimStart();
      if ((norm === "json" || norm === "generic") && after.startsWith(":")) {
        tokens.push({ kind: "property", text: match[2] });
      } else {
        tokens.push({ kind: "string", text: match[2] });
      }
    } else if (match[3] !== undefined) {
      tokens.push({ kind: "tag", text: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ kind: "number", text: match[4] });
    } else if (match[5] !== undefined) {
      const word = match[5];
      const nextChar = code[endIdx];
      const afterColon = code.slice(endIdx).startsWith(":");
      if (kwSet.has(word)) {
        tokens.push({ kind: "keyword", text: word });
      } else if ((norm === "css" && afterColon) || (norm === "html" && nextChar === "=")) {
        tokens.push({ kind: "property", text: word });
      } else if (nextChar === "(") {
        tokens.push({ kind: "function", text: word });
      } else if (PRIMITIVE_TYPES.has(word) || /^[A-Z][A-Za-z0-9_]*$/.test(word)) {
        tokens.push({ kind: "type", text: word });
      } else {
        pushPlain(word);
      }
    }
    lastIndex = endIdx;
  }

  if (lastIndex < code.length) {
    pushPlain(code.slice(lastIndex));
  }

  return tokens;
}

export type InlineToken =
  | { kind: "text" | "bold" | "italic" | "code"; text: string }
  | { kind: "link"; text: string; href: string };

export type TextBlock =
  | { kind: "h1" | "h2" | "h3"; text: string }
  | { kind: "hr" }
  | { kind: "blockquote"; lines: string[] }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }
  | { kind: "p"; lines: string[] };

const CLOSE_FENCE_RE = /^[ \t]{0,3}```[ \t]*(?=\n|$)/m;

function findNextFence(
  input: string,
  from: number,
): { fenceStart: number; lang: string; bodyStart: number; hasNewline: boolean } | null {
  const re = /[ \t]{0,3}```([^\n`]*)(\n|$)/g;
  re.lastIndex = from;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input)) !== null) {
    const idx = match.index;
    if (idx === 0 || idx === from || input[idx - 1] === "\n") {
      return {
        fenceStart: idx,
        lang: match[1].trim(),
        bodyStart: idx + match[0].length,
        hasNewline: match[2] === "\n",
      };
    }
  }
  return null;
}

function findNextThinkOpen(
  input: string,
  from: number,
): { start: number; innerStart: number } | null {
  const re = /<think>/gi;
  re.lastIndex = from;
  const match = re.exec(input);
  if (!match) return null;
  return { start: match.index, innerStart: match.index + match[0].length };
}

export function parseMessageContent(raw: string): ParsedSegment[] {
  if (!raw) return [];
  const input = raw.replace(/\r\n/g, "\n");
  const segments: ParsedSegment[] = [];

  const pushText = (slice: string) => {
    const cleaned = slice.replace(/^\n+|\n+$/g, "");
    if (cleaned.trim().length > 0) {
      segments.push({ kind: "text", text: cleaned });
    }
  };

  let cursor = 0;
  while (cursor < input.length) {
    const nextThink = findNextThinkOpen(input, cursor);
    const nextFence = findNextFence(input, cursor);

    if (!nextThink && !nextFence) {
      pushText(input.slice(cursor));
      break;
    }

    const useThink =
      nextThink !== null &&
      (nextFence === null || nextThink.start < nextFence.fenceStart);

    if (useThink && nextThink) {
      pushText(input.slice(cursor, nextThink.start));
      const closeRe = /<\/think>/gi;
      closeRe.lastIndex = nextThink.innerStart;
      const closeMatch = closeRe.exec(input);

      if (!closeMatch) {
        segments.push({
          kind: "think",
          text: input.slice(nextThink.innerStart).trim(),
          streaming: true,
        });
        break;
      }

      const thinkText = input
        .slice(nextThink.innerStart, closeMatch.index)
        .trim();
      if (thinkText.length > 0) {
        segments.push({
          kind: "think",
          text: thinkText,
          streaming: false,
        });
      }
      cursor = closeMatch.index + closeMatch[0].length;
      continue;
    }

    if (nextFence) {
      pushText(input.slice(cursor, nextFence.fenceStart));
      if (!nextFence.hasNewline || nextFence.bodyStart >= input.length) {
        segments.push({
          kind: "code",
          lang: nextFence.lang,
          code: "",
        });
        break;
      }

      const rest = input.slice(nextFence.bodyStart);
      const closeMatch = CLOSE_FENCE_RE.exec(rest);
      if (!closeMatch) {
        segments.push({
          kind: "code",
          lang: nextFence.lang,
          code: rest.endsWith("\n") ? rest.slice(0, -1) : rest,
        });
        break;
      }

      const rawCode = rest.slice(0, closeMatch.index);
      const code = rawCode.endsWith("\n") ? rawCode.slice(0, -1) : rawCode;
      segments.push({
        kind: "code",
        lang: nextFence.lang,
        code,
      });

      cursor = nextFence.bodyStart + closeMatch.index + closeMatch[0].length;
      if (input[cursor] === "\n") {
        cursor += 1;
      }
    }
  }

  return segments;
}

export function tokenizeInline(line: string): InlineToken[] {
  if (!line) return [];
  const tokens: InlineToken[] = [];
  const pattern =
    /`([^`\n]+)`|\*\*([^*\n]+(?:\*(?!\*)[^*\n]+)*)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

  const pushPlain = (text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === "text") {
      prev.text += text;
    } else {
      tokens.push({ kind: "text", text });
    }
  };

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      pushPlain(line.slice(lastIndex, match.index));
    }
    if (match[1] !== undefined) {
      tokens.push({ kind: "code", text: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ kind: "bold", text: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ kind: "italic", text: match[3] });
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const href = match[5];
      if (/^https?:\/\//i.test(href)) {
        tokens.push({ kind: "link", text: match[4], href });
      } else {
        pushPlain(match[0]);
      }
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    pushPlain(line.slice(lastIndex));
  }

  return tokens;
}

const HR_RE = /^[-*_]{3,}\s*$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*(?:\s*:?-{3,}:?\s*\|?)?\s*$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^(#{1,3})\s+.+$/.test(trimmed)) return true;
  if (HR_RE.test(trimmed)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (/^\s*[-*]\s+.+$/.test(line)) return true;
  if (/^\s*\d+\.\s+.+$/.test(line)) return true;
  if (
    line.includes("|") &&
    idx + 1 < lines.length &&
    TABLE_SEP_RE.test(lines[idx + 1])
  ) {
    return true;
  }
  return false;
}

export function parseTextBlocks(raw: string): TextBlock[] {
  const lines = raw.split("\n");
  const blocks: TextBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const hMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      blocks.push({
        kind: level === 1 ? "h1" : level === 2 ? "h2" : "h3",
        text: hMatch[2],
      });
      i += 1;
      continue;
    }

    if (HR_RE.test(trimmed)) {
      blocks.push({ kind: "hr" });
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "blockquote", lines: quoteLines });
      continue;
    }

    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ kind: "table", headers, rows });
      continue;
    }

    if (/^\s*[-*]\s+(.+)$/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^\s*[-*]\s+(.+)$/.exec(lines[i]);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }

    if (/^\s*\d+\.\s+(.+)$/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^\s*\d+\.\s+(.+)$/.exec(lines[i]);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      blocks.push({ kind: "ol", items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length && !isBlockStarter(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: "p", lines: paraLines });
    }
  }

  return blocks;
}
