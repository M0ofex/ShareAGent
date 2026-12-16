export type SlashCommandName =
  | "plan"
  | "build"
  | "compact"
  | "switch"
  | "undo"
  | "retry"
  | "stop"
  | "clear";

export interface SlashCommandSpec {
  name: SlashCommandName;
  command: `/${SlashCommandName}`;
  usage: string;
  description: string;
  hostOnly: boolean;
}

export interface ParsedSlashCommand {
  name: SlashCommandName;
  command: `/${SlashCommandName}`;
  args: string;
  hostOnly: boolean;
}

export const SLASH_COMMANDS: readonly SlashCommandSpec[] = [
  {
    name: "plan",
    command: "/plan",
    usage: "/plan",
    description: "Switch to read-only Plan mode (inspect and propose only)",
    hostOnly: false,
  },
  {
    name: "build",
    command: "/build",
    usage: "/build",
    description: "Switch to Build mode (enable file edits and terminal tools)",
    hostOnly: false,
  },
  {
    name: "compact",
    command: "/compact",
    usage: "/compact",
    description: "Compact older conversation turns into a concise summary",
    hostOnly: false,
  },
  {
    name: "switch",
    command: "/switch",
    usage: "/switch [slot-label-or-id]",
    description: "Switch active provider key slot (or cycle to next available)",
    hostOnly: false,
  },
  {
    name: "undo",
    command: "/undo",
    usage: "/undo",
    description: "Roll back workspace files to the last checkpoint",
    hostOnly: true,
  },
  {
    name: "retry",
    command: "/retry",
    usage: "/retry",
    description: "Retry the last failed or paused agent turn",
    hostOnly: false,
  },
  {
    name: "stop",
    command: "/stop",
    usage: "/stop",
    description: "Immediately stop active generation",
    hostOnly: false,
  },
  {
    name: "clear",
    command: "/clear",
    usage: "/clear",
    description: "Clear active error banner and local preview selection",
    hostOnly: false,
  },
];

const COMMAND_BY_NAME = new Map<string, SlashCommandSpec>(
  SLASH_COMMANDS.map((spec) => [spec.name, spec]),
);

export function parseSlashCommand(rawInput: string): ParsedSlashCommand | null {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return null;
  }

  const firstWhitespace = trimmed.search(/\s/);
  const token = (firstWhitespace === -1 ? trimmed.slice(1) : trimmed.slice(1, firstWhitespace)).toLowerCase();
  const spec = COMMAND_BY_NAME.get(token);
  if (!spec) {
    return null;
  }

  const args = firstWhitespace === -1 ? "" : trimmed.slice(firstWhitespace).trim();
  return {
    name: spec.name,
    command: spec.command,
    args,
    hostOnly: spec.hostOnly,
  };
}

export function filterSlashCommands(rawInput: string, isHost = true): SlashCommandSpec[] {
  const trimmedStart = rawInput.trimStart();
  if (!trimmedStart.startsWith("/") || trimmedStart.startsWith("//") || trimmedStart.includes("\n")) {
    return [];
  }
  if (/\s/.test(trimmedStart)) {
    return [];
  }

  const query = trimmedStart.slice(1).toLowerCase();
  return SLASH_COMMANDS.filter(
    (spec) => (!spec.hostOnly || isHost) && spec.name.startsWith(query),
  );
}
