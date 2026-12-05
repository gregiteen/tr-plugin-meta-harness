import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { notifyAlert } from '../src/alerts.mjs';

test('an explicit test alert sink records delivery and never invokes the configured CLI', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metaharness-alert-sink-'));
  const sink = path.join(directory, 'alerts.jsonl');
  const previousSink = process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  const previousBin = process.env.TOTAL_RECALL_BIN;
  const previousCapture = process.env.ALERT_CLI_CALLED;
  const forbiddenBin = path.join(directory, 'forbidden-total-recall');
  fs.writeFileSync(forbiddenBin, '#!/bin/sh\nprintf called >> "$ALERT_CLI_CALLED"\n', { mode: 0o700 });
  process.env.TR_META_HARNESS_ALERT_TEST_SINK = sink;
  process.env.TOTAL_RECALL_BIN = forbiddenBin;
  process.env.ALERT_CLI_CALLED = path.join(directory, 'cli-called');
  t.after(() => {
    if (previousSink === undefined) delete process.env.TR_META_HARNESS_ALERT_TEST_SINK;
    else process.env.TR_META_HARNESS_ALERT_TEST_SINK = previousSink;
    if (previousBin === undefined) delete process.env.TOTAL_RECALL_BIN;
    else process.env.TOTAL_RECALL_BIN = previousBin;
    if (previousCapture === undefined) delete process.env.ALERT_CLI_CALLED;
    else process.env.ALERT_CLI_CALLED = previousCapture;
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const receipt = await notifyAlert({ title: 'Synthetic pipeline', message: 'fixture event', severity: 'critical', eventId: 'test-event' });
  assert.equal(receipt.ok, true);
  assert.equal(receipt.recorded, true);
  assert.equal(receipt.delivered, false);
  const recorded = JSON.parse(fs.readFileSync(sink, 'utf8'));
  assert.equal(recorded.eventId, 'test-event');
  assert.equal(recorded.title, 'Synthetic pipeline');
  assert.equal(recorded.message, 'fixture event');
  assert.equal(fs.existsSync(process.env.ALERT_CLI_CALLED), false);
});

test('without the test sink the normal notifier forwards through the configured alerts CLI', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metaharness-alert-cli-'));
  const capture = path.join(directory, 'argv.txt');
  const fakeBin = path.join(directory, 'fake-total-recall');
  const previousSink = process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  const previousBin = process.env.TOTAL_RECALL_BIN;
  const previousCapture = process.env.ALERT_CLI_CAPTURE;
  const previousTestMode = process.env.TR_META_HARNESS_TEST_MODE;
  fs.writeFileSync(fakeBin, '#!/bin/sh\nprintf "%s\\n" "$*" > "$ALERT_CLI_CAPTURE"\nprintf \'[{"channel":"os","status":"accepted"}]\\n\'\n', { mode: 0o700 });
  delete process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  delete process.env.TR_META_HARNESS_TEST_MODE;
  process.env.TOTAL_RECALL_BIN = fakeBin;
  process.env.ALERT_CLI_CAPTURE = capture;
  t.after(() => {
    if (previousSink === undefined) delete process.env.TR_META_HARNESS_ALERT_TEST_SINK;
    else process.env.TR_META_HARNESS_ALERT_TEST_SINK = previousSink;
    if (previousBin === undefined) delete process.env.TOTAL_RECALL_BIN;
    else process.env.TOTAL_RECALL_BIN = previousBin;
    if (previousCapture === undefined) delete process.env.ALERT_CLI_CAPTURE;
    else process.env.ALERT_CLI_CAPTURE = previousCapture;
    if (previousTestMode === undefined) delete process.env.TR_META_HARNESS_TEST_MODE;
    else process.env.TR_META_HARNESS_TEST_MODE = previousTestMode;
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const receipt = await notifyAlert({ title: 'Production path check', message: 'fake endpoint only', severity: 'warning', eventId: 'boundary-test' });
  assert.equal(receipt.ok, true);
  assert.equal(receipt.delivered, true);
  const args = fs.readFileSync(capture, 'utf8');
  assert.match(args, /^alerts send /);
  assert.match(args, /--title Production path check/);
  assert.match(args, /--severity high/);
  assert.match(args, /--event-id boundary-test/);

  await notifyAlert({ title: 'Managed outcome', eventId: 'managed-run', failure: true, respond: false });
  const managedArgs = fs.readFileSync(capture, 'utf8');
  assert.match(managedArgs, /--event-id managed-run/);
  assert.match(managedArgs, /--no-respond/);
  assert.doesNotMatch(managedArgs, /--failure/);
});

test('test mode without a sink blocks at the outbound boundary before invoking any CLI', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metaharness-alert-block-'));
  const called = path.join(directory, 'called');
  const forbiddenBin = path.join(directory, 'forbidden-total-recall');
  const previousSink = process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  const previousMode = process.env.TR_META_HARNESS_TEST_MODE;
  const previousBin = process.env.TOTAL_RECALL_BIN;
  fs.writeFileSync(forbiddenBin, '#!/bin/sh\nprintf called >> "$ALERT_CLI_CALLED"\nprintf \'[]\\n\'\n', { mode: 0o700 });
  delete process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  process.env.TR_META_HARNESS_TEST_MODE = '1';
  process.env.TOTAL_RECALL_BIN = forbiddenBin;
  process.env.ALERT_CLI_CALLED = called;
  t.after(() => {
    if (previousSink === undefined) delete process.env.TR_META_HARNESS_ALERT_TEST_SINK;
    else process.env.TR_META_HARNESS_ALERT_TEST_SINK = previousSink;
    if (previousMode === undefined) delete process.env.TR_META_HARNESS_TEST_MODE;
    else process.env.TR_META_HARNESS_TEST_MODE = previousMode;
    if (previousBin === undefined) delete process.env.TOTAL_RECALL_BIN;
    else process.env.TOTAL_RECALL_BIN = previousBin;
    delete process.env.ALERT_CLI_CALLED;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const result = await notifyAlert({ title: 'Must be blocked', message: 'missing sink' });
  assert.equal(result.blocked, true);
  assert.equal(result.delivered, false);
  assert.equal(fs.existsSync(called), false);
});
