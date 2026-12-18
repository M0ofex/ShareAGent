<div align="center">

# ShareAGent

**Collaborative AI Coding Room**

Pair-program with teammates and AI agents inside a shared desktop workspace — complete with pooled API keys, live diffs, approval gates, and checkpoint rollbacks.

<p>
  <img src="https://img.shields.io/badge/version-0.1.9-2563EB?style=for-the-badge" alt="Version 0.1.9" />
  <img src="https://img.shields.io/badge/Tauri-v2-24C8D8?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/SolidJS-1.9-2C4F7C?style=for-the-badge&logo=solid&logoColor=white" alt="SolidJS" />
  <img src="https://img.shields.io/badge/Rust-2021-EA580C?style=for-the-badge&logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/License-Apache_2.0-10B981?style=for-the-badge" alt="License Apache-2.0" />
</p>

[![Release ShareAGent](https://github.com/M0ofex/ShareAGent/actions/workflows/release.yml/badge.svg)](https://github.com/M0ofex/ShareAGent/actions/workflows/release.yml)

[Features](#features) · [Architecture](#architecture) · [Slash Commands](#slash-commands) · [Getting Started](#getting-started) · [Project Structure](#project-structure) · [License](#license)

</div>

---

> **ShareAGent** turns solo AI coding into a multiplayer session. A **Host** opens a local workspace and invites a **Guest** over LAN or P2P WebRTC. Both share a synchronized timeline, contribute API key slots to a resilient pool, review unified diffs & terminal runs inline, and keep changes safe with checkpoints.

---

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Real-Time Collaborative Rooms</h3>
      <ul>
        <li><strong>Local Host</strong> — Solo desktop mode running directly on your machine.</li>
        <li><strong>WebSocket (LAN)</strong> — Built-in Rust hub (<code>tokio-tungstenite</code>, port <code>4173</code>) for fast local-network pairing.</li>
        <li><strong>P2P WebRTC</strong> — Shareable <code>SA-XXXXXX</code> room codes via <code>PeerJS</code> with automatic reconnection backoff.</li>
        <li><strong>Host &amp; Guest Roles</strong> — Clear boundaries for workspace ownership, rollbacks, and collaborative prompting.</li>
        <li><strong>Multi-Tab Sessions</strong> — Run and switch between independent session tabs.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>Shared Multi-Provider Key Pool</h3>
      <ul>
        <li><strong>OpenRouter &amp; OpenAI-Compatible</strong> — Connect any compatible endpoint with remote model discovery.</li>
        <li><strong>Pooled Slots</strong> — Both Host and Guest can contribute key slots with live usage &amp; token counters.</li>
        <li><strong>Auto-Cooldown &amp; Failover</strong> — Rate-limited slots enter a <code>60s</code> cooldown and recover automatically, or rotate on demand via <code>/switch</code>.</li>
        <li><strong>In-Memory Secrets</strong> — API keys are masked in the UI and never persisted in plaintext to session files.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Plan &amp; Build Agent Modes</h3>
      <ul>
        <li><strong>Plan Mode</strong> — Read-only exploration and architectural proposals without touching files.</li>
        <li><strong>Build Mode</strong> — Full agentic workflow with file edits, terminal execution, and streaming output.</li>
        <li><strong>Inline Cards</strong> — Review tool calls, unified diffs, and terminal outputs directly in the chat timeline.</li>
        <li><strong>Approval Gates</strong> — Interactive confirmation for sensitive actions and destructive git commands.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>Workspace, Checkpoints &amp; Preview</h3>
      <ul>
        <li><strong>File Explorer</strong> — Browse the host workspace tree and inspect file contents in the side panel.</li>
        <li><strong>Checkpoints &amp; Rollback</strong> — Track touched files by source (<code>agent_prompt</code>, <code>auto_verify_fix</code>, <code>external_manual_edit</code>) and revert with <code>/undo</code>.</li>
        <li><strong>Local Preview Proxy</strong> — Proxy a local dev server port and run an optional auto-verify command.</li>
        <li><strong>In-App Diagnostics</strong> — Inspect, filter, and clear application and transport logs.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Architecture

```mermaid
flowchart LR
    H["Host Desktop (Tauri + SolidJS)"] <-->|Tauri IPC & Events| B["Rust Backend (AppState)"]
    G["Guest Client"] <-->|WebSocket :4173 or PeerJS P2P| B
    B --> P["Provider Pool (OpenRouter / OpenAI-Compatible)"]
    B --> W["Workspace Engine (Files, Diffs, Checkpoints, Preview)"]
```

---

## Slash Commands

| Command | Who | Description |
| :--- | :---: | :--- |
| `/plan` | `Host` `Guest` | Switch to read-only **Plan** mode (inspect and propose only) |
| `/build` | `Host` `Guest` | Switch to **Build** mode (enable file edits and terminal tools) |
| `/compact` | `Host` `Guest` | Compact older conversation turns into a concise summary |
| `/switch [slot]` | `Host` `Guest` | Switch active provider key slot (or cycle to the next available) |
| `/undo` | `Host` | Roll back workspace files to the last checkpoint |
| `/retry` | `Host` `Guest` | Retry the last failed or paused agent turn |
| `/stop` | `Host` `Guest` | Immediately stop active generation |
| `/clear` | `Host` `Guest` | Clear active error banner and local preview selection |

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Desktop & Backend** | [Tauri v2](https://v2.tauri.app/), Rust 2021, Tokio, Reqwest, `tokio-tungstenite`, `notify`, `similar` |
| **Frontend** | [SolidJS](https://www.solidjs.com/), TypeScript, [Tailwind CSS v4](https://tailwindcss.com/), [Lucide Solid](https://lucide.dev/) |
| **P2P Networking** | [PeerJS](https://peerjs.com/) (WebRTC DataChannels) |
| **Tooling & Testing** | [Vite 6](https://vite.dev/), [Vitest](https://vitest.dev/) |

---

## Getting Started

### Prerequisites

- **Node.js** `22+` and `npm`
- **Rust** stable toolchain ([rustup](https://rustup.rs/))
- **Tauri v2** OS dependencies ([Prerequisites Guide](https://v2.tauri.app/start/prerequisites/))

### 1. Clone & Install

```bash
git clone https://github.com/M0ofex/ShareAGent.git
cd ShareAGent
npm install
```

### 2. Run in Development

```bash
# Full desktop app (Vite frontend + Rust Tauri backend)
npm run tauri dev

# Frontend only (UI / transport testing in browser)
npm run dev
```

### 3. Test & Typecheck

```bash
# Frontend unit tests (Vitest)
npm test

# TypeScript check + Vite production bundle
npm run build

# Rust backend tests
cd src-tauri && cargo test
```

### 4. Production Build

```bash
npm run tauri build
```

---

## Project Structure

<details>
<summary><strong>Click to expand repository layout</strong></summary>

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

</details>

---

## Releases & Auto-Updates

ShareAGent uses `tauri-plugin-updater` configured against GitHub Releases. Pushing a `v*` tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml) to build and publish signed release artifacts.

---

## License

Licensed under the **Apache License, Version 2.0** — see the [LICENSE](LICENSE) file for details.
