# Status Graph

A page on your iPad that shows what your tasks and Claude Code threads are doing.
A small server on your Mac reads GitHub and your threads. Nothing is stored online.

It works only while the Mac is awake and the iPad is on the same Wi-Fi.

## Before you start

- A Mac with Node 20 or newer.
- `gh` and `claude`, both signed in.

## Install

In this folder, on the Mac:

```sh
npm install
npm run build
node dist/server/setup.js
```

Setup asks for the GitHub repository to track and a passcode, then:

- starts the server now and at every login,
- adds its hooks to `~/.claude/settings.json`, next to yours (a copy of the old file is kept),
- prints the address for the iPad.

Keep this folder where it is. If you move it, run setup again.

## Open on the iPad

1. In Safari, open the address that setup printed, such as `http://your-mac.local:3200`.
2. Type the passcode.
3. To get an app icon: Share, then "Add to Home Screen".

If the Mac asks whether Node may accept incoming connections, choose Allow.

The page is not encrypted, so use it on your home Wi-Fi only.

## Change things

- New passcode: run setup again.
- After an update: `npm run build`, then run setup again.
- Other settings: `~/.status-graph/config.json` (for example `{ "port": 3300 }`), then run setup again.
- Problems: look in `~/Library/Logs/status-graph.log`.

## Threads of a claude.ai project

The page lists only open threads, those waiting for you or working.

claude.ai leaves project threads out of the session list. To show them, ask in the project chat
"What is your Claude Code session id?" and run on the Mac:

```sh
node dist/server/setup.js --project-chat session_...
```

This reads through parts of the `claude` command line that are not documented, so an update of it can break this.

## Uninstall

```sh
node dist/server/setup.js --uninstall
```

This stops the server and removes the hooks. Your passcode and saved data stay in `~/.status-graph`.
Delete that folder to remove them too.
