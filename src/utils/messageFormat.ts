export type ParsedSegment =
  | { kind: "think"; text: string; streaming: boolean }
  | { kind: "code"; lang: string; code: string }
  | { kind: "text"; text: string };

export type InlineToken = {
  kind: "text" | "bold" | "code";
  text: string;
};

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
  const pattern = /`([^`\n]+)`|\*\*([^*\n]+(?:\*(?!\*)[^*\n]+)*)\*\*/g;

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
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    pushPlain(line.slice(lastIndex));
  }

  return tokens;
}
