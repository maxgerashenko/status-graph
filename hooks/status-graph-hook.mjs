#!/usr/bin/env node
// Claude Code hook: hands the event on stdin to the Status Graph server on this Mac.
// It must never block or fail the session: short timeout, no output, always exit 0.
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_PORT = 3200;
const POST_TIMEOUT_MS = 1000;
const GIVE_UP_AFTER_MS = 2000;
/** Only what the server reads: tool inputs and results can be huge. */
const FIELDS = [
  'hook_event_name', 'session_id', 'cwd', 'source', 'reason', 'agent_id', 'tool_name',
  'session_title', 'prompt', 'last_assistant_message',
];

setTimeout(() => process.exit(0), GIVE_UP_AFTER_MS).unref();

function readSettings(fileName) {
  try {
    return JSON.parse(readFileSync(join(homedir(), '.status-graph', fileName), 'utf8'));
  } catch {
    return {};
  }
}

function buildReport(payload) {
  const report = {};
  for (const name of FIELDS) {
    const value = payload[name];
    if (typeof value === 'string') report[name] = value.slice(0, 2000);
  }
  const question = payload.tool_name === 'AskUserQuestion' ? payload.tool_input?.questions?.[0]?.question : null;
  if (typeof question === 'string') report.tool_input = { questions: [{ question: question.slice(0, 2000) }] };
  const bridgeSessionId = process.env.CLAUDE_CODE_BRIDGE_SESSION_ID;
  if (bridgeSessionId) report.bridge_session_id = bridgeSessionId;
  return report;
}

function post(port, key, body) {
  return new Promise((resolve) => {
    const outgoing = request({
      host: '127.0.0.1',
      port,
      path: '/api/hook',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-status-graph-key': key },
      timeout: POST_TIMEOUT_MS,
    }, (answer) => {
      answer.resume();
      answer.on('end', resolve);
    });
    outgoing.on('timeout', () => outgoing.destroy());
    outgoing.on('error', resolve);
    outgoing.on('close', resolve);
    outgoing.end(body);
  });
}

async function main() {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;
  const key = readSettings('secrets.json').hookKey;
  if (typeof key !== 'string' || !key) return;
  const port = Number(readSettings('config.json').port) || DEFAULT_PORT;
  await post(port, key, JSON.stringify(buildReport(JSON.parse(input))));
}

main().catch(() => {}).finally(() => process.exit(0));
