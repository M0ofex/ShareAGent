# ShareAGent

**Collaborative AI coding room** — pair-program with teammates and AI agents in a shared desktop workspace powered by Tauri v2, Rust, and SolidJS.

![Version](https://img.shields.io/badge/version-0.1.5-blue)
![Tauri](https://img.shields.io/badge/Tauri-v2-24C8D8?logo=tauri&logoColor=white)
![SolidJS](https://img.shields.io/badge/SolidJS-1.9-2C4F7C?logo=solid&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)

---

## Overview

**ShareAGent** lets a **Host** open a local project workspace and invite a **Guest** into a synchronized AI coding room. Both participants can collaborate in real time, contribute API key slots to a shared provider pool, review unified diffs and terminal outputs inline, approve sensitive actions, and roll back workspace changes via checkpoints.

---

## Key Features

### Real-Time Collaborative Rooms
- **Multiple Transport Modes**:
  - **Local Host**: Solo desktop session running directly on the host machine.
  - **WebSocket Room (LAN / Local Network)**: Built-in Rust WebSocket hub (`tokio-tungstenite`, default port `4173`) for low-latency local network collaboration.
  - **P2P Room (WebRTC)**: Peer-to-peer rooms via `PeerJS` using shareable `SA-XXXXXX` room codes with automatic reconnection backoff.
- **Role-Based Controls**: Clear separation between **Host** (workspace owner, checkpoint rollback, server/preview control) and **Guest** (prompting, mode switching, slot contribution, and collaborative review).
- **Multi-Tab Sessions**: Create, switch, and close independent session tabs within the same app.

### Shared Multi-Provider Key Pool
- **OpenRouter & OpenAI-Compatible Support**: Connect OpenRouter or any OpenAI-compatible API endpoint with dynamic remote model discovery.
- **Pooled Key Slots**: Both Host and Guest can add provider slots (`active`, `standby`, `rate_limited`, `error`, `disabled`) with per-slot request and token counters.
- **Automatic Rate-Limit Recovery & Failover**: Rate-limited slots enter a cooldown (default `60s`) and automatically recover, or can be rotated manually with `/switch`.
- **In-Memory API Keys**: API keys are masked in UI views and are not persisted in plaintext to session files on disk.

### Plan & Build Agent Modes
- **Plan Mode**: Read-only inspection and architectural planning without modifying files or running destructive commands.
- **Build Mode**: Full agentic execution with workspace file edits, terminal command execution, inline unified diff cards, and live streaming responses.
- **Approval Gates**: Sensitive operations and potentially destructive git/terminal commands surface interactive approval cards before execution.

### Workspace, Checkpoints & Live Preview
- **Integrated File Explorer**: Browse the host workspace tree and inspect file contents directly from the side panel.
- **Checkpoints & Rollback**: Automatic checkpoints track touched files and change sources (`agent_prompt`, `auto_verify_fix`, `external_manual_edit`), allowing the Host to revert with `/undo`.
- **Local Preview Proxy & Auto-Verify**: Configure a local dev server port and an optional auto-verify command to test changes continuously.
- **Built-in Diagnostics**: View, filter, and export application and transport logs directly in-app.

---

## Slash Commands

| Command | Scope | Description |
| :--- | :--- | :--- |
| `/plan` | Host & Guest | Switch to read-only Plan mode (inspect and propose only) |
| `/build` | Host & Guest | Switch to Build mode (enable file edits and terminal tools) |
| `/compact` | Host & Guest | Compact older conversation turns into a concise summary |
| `/switch [slot]` | Host & Guest | Switch active provider key slot (or cycle to next available) |
| `/undo` | Host only | Roll back workspace files to the last checkpoint |
| `/retry` | Host & Guest | Retry the last failed or paused agent turn |
| `/stop` | Host & Guest | Immediately stop active generation |
| `/clear` | Host & Guest | Clear active error banner and local preview selection |

---

## Tech Stack

- **Desktop Shell & Backend**: [Tauri v2](https://v2.tauri.app/) (Rust 2021, Tokio, Reqwest, `tokio-tungstenite`, `notify`, `similar`)
- **Frontend**: [SolidJS](https://www.solidjs.com/), TypeScript, [Tailwind CSS v4](https://tailwindcss.com/), [Lucide Solid](https://lucide.dev/)
- **P2P Transport**: [PeerJS](https://peerjs.com/) (WebRTC DataChannels)
- **Build & Test**: [Vite 6](https://vite.dev/), [Vitest](https://vitest.dev/)

---

## Project Structure

```text
ShareAGent/
├── .github/workflows/
│   └── release.yml          # Automated Tauri release workflow (Windows)
├── src/                     # SolidJS frontend
│   ├── components/          # Chat timeline, composer, drawers, modals, side panel
│   ├── store/               # Reactive session state store
│   ├── transport/           # Local, WebSocket, and PeerJS P2P room transports
│   ├── utils/               # Message formatting, slash commands, unit tests
│   ├── App.tsx              # Main application layout
│   └── types.ts             # Shared TypeScript interfaces
├── src-tauri/               # Rust backend (Tauri v2)
│   ├── src/
│   │   ├── agent.rs         # Agent loop, tool execution, session state
│   │   ├── lib.rs           # Tauri command handlers and plugin setup
│   │   ├── logger.rs        # Structured app logging
│   │   ├── persistence.rs   # Session snapshot persistence
│   │   ├── pool.rs          # Provider slot pool, cooldowns, model listing
│   │   ├── transport.rs     # WebSocket hub and guest action dispatch
│   │   ├── types.rs         # Rust/Serde domain types
│   │   └── workspace.rs     # File watcher, diffs, checkpoints, preview proxy
│   ├── Cargo.toml
│   └── tauri.conf.json
├── package.json
└── vite.config.ts
```

---

## Getting Started

### Prerequisites

- **Node.js** `22+` and `npm`
- **Rust** (stable toolchain via [rustup](https://rustup.rs/))
- **Tauri v2 system dependencies** for your OS ([Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/))

### Installation

```bash
git clone https://github.com/M0ofex/ShareAGent.git
cd ShareAGent
npm install
```

### Development

Run the full desktop application (Vite frontend + Rust Tauri backend) in development mode:

```bash
npm run tauri dev
```

Or run the frontend dev server alone (for UI/transport testing in browser):

```bash
npm run dev
```

### Testing & Typechecking

Run the frontend unit tests with Vitest:

```bash
npm test
```

Run TypeScript typechecking and Vite production bundle:

```bash
npm run build
```

Run Rust backend checks/tests:

```bash
cd src-tauri
cargo test
```

### Production Build

Build the native desktop installer and updater artifacts:

```bash
npm run tauri build
```

---

## Releases & Auto-Updates

ShareAGent includes `tauri-plugin-updater` configured against GitHub Releases. Pushing a version tag (`v*`) triggers [`.github/workflows/release.yml`](.github/workflows/release.yml) to build and publish signed release artifacts.
