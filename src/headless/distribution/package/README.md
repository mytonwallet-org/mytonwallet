# My Wallet for agents

A self-custodial crypto wallet that your own AI agent operates, with you in control. It runs on your machine as an MCP server for agent apps (Claude Code, Cursor, Codex, OpenClaw, Hermes) and as a JSON command line for you.

- **Chains:** TON, Tron, Solana, Bitcoin, Litecoin, Bitcoin Cash, Dogecoin, Zcash, Ethereum, Base, BNB Chain, Polygon, Arbitrum, Optimism, Monad, Avalanche, Hyperliquid, Robinhood Chain and Arc.
- **The agent can:** check balances and activity, receive, and send transfers.
- **You decide what needs your approval:**
  - review mode: every transfer;
  - policy mode: only what falls outside your rules;
  - autonomous mode: small amounts within the caps you set.
- **Custody stays with you.** The recovery phrase never reaches the agent. The wallet secret is kept in your OS keychain when one is available, otherwise in a file or `MYWALLET_PASSCODE`; `status` says which.

More at [agents.mywallet.io](https://agents.mywallet.io).

## Requirements

- macOS or Linux. On Windows, use WSL.
- Node.js 22.6 or later, with `npx` on the `PATH` your agent app uses.

## Connect an agent app

The plugins in [mywallet-agents-plugins](https://github.com/mytonwallet-org/mywallet-agents-plugins) add the server and a skill that teaches the agent the workflow. To connect only the server:

```sh
claude mcp add --scope user mywallet -- {{NPX}} mcp
```

The plugins README has the settings for each app.

## Owner commands

Some actions are for you alone. Run them in your own terminal, not through the agent:

```sh
{{NPX}} backup                # show the recovery phrase; do this before funding the wallet
{{NPX}} contacts add --name Ana --chain ton --address UQ…
{{NPX}} mode set --mode policy
{{NPX}} limits set --scope policy --per-tx-usd 10 --daily-usd 50 --daily-count 20
{{NPX}} operation approve --operation-id <id>
{{NPX}} unfreeze
{{NPX}} help                  # every command
```

With `npm install -g {{PACKAGE}}`, the same commands run as `mywallet …`. The agent's tools print the exact command to run whenever they need you, with the wallet's home and profile, and each owner command names the wallet before you confirm it. To update, use the newer version in these commands and in your agent apps' settings.

Every command prints JSON: `{"ok": true, "data": …}`, or `{"ok": false, "error": {"code", "message", "isRetryable"}}`. Owner commands ask you to confirm in the terminal, and refuse to run without one.

| Exit code | Meaning | Error codes |
|---|---|---|
| 0 | Done | |
| 1 | Not done; the message says why | `refused` (valid, but cannot be done, such as for lack of funds or a frozen wallet), `conflict` (the operation changed or moved on), `cancelled`, `busy`, `network_error`, `not_found`, and others |
| 2 | The command or its input is malformed | `usage`, `invalid_input` |
| 3 | Only the owner can do this, or the owner declined | `owner_only`, `owner_confirmation_refused` |

## Where things are kept

- **Wallet data:** `~/.mywallet/<profile>/`, readable only by your user. Set `MYWALLET_HOME` to an absolute path to move it, and use `--profile` to keep separate wallets.
- **The wallet secret:** it unlocks the encrypted keys and is kept in the macOS Keychain or the Linux Secret Service. If neither is available, it is stored in a file in the profile or read from `MYWALLET_PASSCODE`. `status` says which store is in use.

## What protects the funds, and what does not

- Everything the agent asks for goes through the same checks: your mode and limits, hard caps for anything approved without a person, scam and look-alike address checks, and duplicate detection. A frozen wallet sends nothing.
- A transfer you approve is bound to exactly what you saw: the amount, the recipient, the fee cap and the network.
- **The hard caps and approvals bind an agent that reaches the wallet only through its tools.** An agent that can run commands or edit files as your user can change the limits in `~/.mywallet`, answer owner prompts itself, or read the wallet secret from the keychain. Against such an agent only the balance you fund the wallet with limits the loss, so keep it to what you are willing to let an agent spend. Denying the agent access to `~/.mywallet` and to your keychain (the `security` command on macOS, the Secret Service over D-Bus on Linux) narrows this but does not close it.
- Approval by the agent after you agree in chat, for apps without approval dialogs, is only as trustworthy as that chat.

## License

This package is an official build of My Wallet, published by the My Wallet team under the [My Wallet Source-Available License](LICENSE). Its source code is at [github.com/mytonwallet-org/mytonwallet](https://github.com/mytonwallet-org/mytonwallet) (`src/headless`), and each release is published with npm provenance that links it to that code. Third-party software included in it is listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
