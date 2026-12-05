# My Wallet for agents: plugins

A self-custodial crypto wallet that your own AI agent operates, with you in control. This repository holds the plugins that connect it to agent apps. Each plugin adds:

- the `mywallet` MCP server, which runs locally from the npm package [`{{PACKAGE}}`](https://www.npmjs.com/package/{{PACKAGE}}) at version {{VERSION}};
- a skill that teaches the agent the workflow: setting up, receiving, checking balances, and sending with your approval.

More at [agents.mywallet.io](https://agents.mywallet.io). The package README covers owner commands, where data is kept, and the security model.

**Requirements:**
- macOS or Linux; on Windows, use WSL.
- Node.js 22.6 or later, with `npx` on the `PATH` of the agent app. Apps started from the Dock or a desktop launcher may not see a Node.js installed with nvm. If the server does not start, replace `npx` with its full path (`which npx`).

## Install

### Claude Code

```
/plugin marketplace add mytonwallet-org/mywallet-agents-plugins
/plugin install mywallet@mywallet-agents-plugins
```

### Codex

```sh
codex plugin marketplace add mytonwallet-org/mywallet-agents-plugins
```

Then install **mywallet** from `/plugins`.

### Cursor

Add the server with [this link]({{CURSOR_DEEPLINK}}), or add it to `~/.cursor/mcp.json` yourself (see below). Then copy `plugins/mywallet/skills/mywallet` to `~/.cursor/skills/`.

The Cursor CLI also loads plugins installed in Claude Code. If you installed the Claude Code plugin, skip adding the server to Cursor, so it does not run twice.

### OpenClaw

```sh
openclaw mcp add mywallet --command npx --arg -y --arg {{PACKAGE}}@{{VERSION}} --arg mcp
```

Then copy `plugins/mywallet/skills/mywallet` to `~/.openclaw/skills/`.

### Hermes

Add the server to `~/.hermes/config.yaml` (see below), then:

```sh
hermes skills install mytonwallet-org/mywallet-agents-plugins/plugins/mywallet/skills/mywallet
```

## Adding the server by hand

The first start downloads the package, so allow it time.

**Claude Code**

```sh
claude mcp add --scope user mywallet -- {{NPX}} mcp
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.mywallet]
command = "npx"
args = ["-y", "{{PACKAGE}}@{{VERSION}}", "mcp"]
startup_timeout_sec = 60
tool_timeout_sec = 330
```

**Cursor** (`~/.cursor/mcp.json`)

```json
{ "mcpServers": { "mywallet": { "command": "npx", "args": ["-y", "{{PACKAGE}}@{{VERSION}}", "mcp"] } } }
```

**OpenClaw** (`~/.openclaw/openclaw.json`)

```json5
{ mcp: { servers: { mywallet: {
  command: "npx", args: ["-y", "{{PACKAGE}}@{{VERSION}}", "mcp"],
  connectionTimeoutMs: 60000, requestTimeoutMs: 330000,
} } } }
```

**Hermes** (`~/.hermes/config.yaml`)

```yaml
mcp_servers:
  mywallet:
    command: "npx"
    args: ["-y", "{{PACKAGE}}@{{VERSION}}", "mcp"]
    timeout: 330
    connect_timeout: 60
    # Hermes shows dialogs as yes/no prompts that cannot fill in the approval form, so it is turned off
    elicitation: { enabled: false }
```

## How you approve transfers

Where the app can show an approval dialog, you approve or reject each transfer there; the agent cannot answer it. Otherwise, the agent may confirm small transfers to your contacts after you agree in chat, within limits you control, and anything else waits for you to run the approve command it gives you in your own terminal.

| App | Approval dialog |
|---|---|
| Claude Code | Yes |
| Codex | Yes. With `approval_policy = "never"` Codex declines every dialog, so transfers wait for your terminal. |
| Cursor | Yes, in the editor. In the Agents window it may not appear, and the Cursor CLI declines dialogs without showing them, so transfers wait for your terminal. |
| Hermes | No: its prompts are yes/no only, so turn dialogs off for this server as shown above |
| OpenClaw | No. With an API-key model, the agent may confirm small transfers after you agree in chat. With a Claude Code or Codex sign-in as its engine, that engine declines dialogs unseen, so transfers wait for your terminal. |

## Updating

- Claude Code: `/plugin marketplace update mywallet-agents-plugins`, then `/plugin update mywallet@mywallet-agents-plugins`.
- Codex: `codex plugin marketplace upgrade mywallet-agents-plugins`, then reinstall **mywallet** from `/plugins`.
- Apps set up by hand: change the version in the server settings to the latest one on [npm](https://www.npmjs.com/package/{{PACKAGE}}), and copy the skill folder again.

## Coming from the earlier My Wallet plugin (4.9.4 or older)

The earlier plugin used a different runtime, which keeps its wallets in `~/.mywallet/mywallet/`, protected by the password you set. This version never reads or changes them, and updating the plugin does not remove them. Do not delete that folder before you have moved the funds.

To move funds out of an earlier wallet, switch to the earlier plugin for a moment:

1. Claude Code: `/plugin marketplace add mytonwallet-org/mywallet-agents-plugins#legacy-4.9.4`, then `/plugin install mywallet@mywallet-agents-plugins`. Codex: `codex plugin marketplace add mytonwallet-org/mywallet-agents-plugins --ref legacy-4.9.4`, then reinstall **mywallet** from `/plugins`.
2. Ask the agent to export the recovery phrase with the `mywallet_export_mnemonic` tool, giving it the password you set.
3. Send the funds to your new wallet, or import the phrase into the [My Wallet](https://mywallet.io) app. The phrase passed through the agent's conversation, so stop using that wallet afterwards.
4. Switch back: repeat step 1 without `#legacy-4.9.4` (or `--ref legacy-4.9.4`).

## License

- The plugin files in this repository (manifests and skills) are under the [MIT License](LICENSE).
- The `mywallet` runtime they start is the npm package [`{{PACKAGE}}`](https://www.npmjs.com/package/{{PACKAGE}}), an official My Wallet build under the My Wallet Source-Available License.
