import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXPECTED_REPORT_SCHEMA,
  parseReportJson,
  parseRecordsJsonl,
  formatMetricValue,
  buildSafeExportSummary,
  sanitizeDisplayPath
} from '../src/utils/reportParser.js';
import { VERIFIED_BENCHMARK_SNAPSHOT } from '../src/data/verifiedBenchmark.js';
import { TECH_STACK_ITEMS } from '../src/data/techStackData.js';
import { PIPELINE_STAGES } from '../src/data/pipelineData.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, '../src');

test('parseReportJson accepts valid raksha-report/1 and preserves unavailable evaluator metrics as null', () => {
  const sample = JSON.stringify({
    schema: EXPECTED_REPORT_SCHEMA,
    files: [
      { input_sha256: 'abc123def4567890', output: 'sanitized/opd/note_001.txt', status: 'sanitized' },
      { input_sha256: 'fff0001112223334', output: null, status: 'quarantined', reason: 'unsupported_format' }
    ],
    counts: {
      files_total: 2,
      files_sanitized: 1,
      files_quarantined: 1,
      records_processed: 5,
      identifiers_detected: 12,
      records_linked: 4,
      records_generalized: 4,
      records_suppressed: 0,
      records_quarantined: 0
    },
    privacy_audit: {
      k_target: 5,
      distinct_patients: 5,
      equivalence_classes: 1,
      min_group_size: 5,
      groups_below_k: 0,
      k_anonymity_satisfied: true,
      tradeoff: {
        clinical_fields_preserved_pct: 100.0
      }
    },
    timing: { seconds: 1.25 },
    resources: { peak_rss_mb: 34.5 }
  });

  const result = parseReportJson(sample);
  assert.equal(result.ok, true);
  assert.equal(result.report.counts.files_total, 2);
  assert.equal(result.report.counts.files_quarantined, 1);
  assert.equal(result.report.aggregates.quarantineReasons[0].reason, 'unsupported_format');
  assert.equal(result.report.aggregates.directoryDistribution[0].directory, 'opd');
  // Must stay null rather than fabricated!
  assert.equal(result.report.evaluation.pii_leakage_pct, null);
  assert.equal(result.report.evaluation.linkage_f05, null);
  assert.equal(formatMetricValue(result.report.evaluation.linkage_f05), 'Not available');
});

test('parseReportJson rejects malformed JSON or wrong schema gracefully', () => {
  assert.equal(parseReportJson('').ok, false);
  assert.equal(parseReportJson('{not json').ok, false);
  assert.equal(parseReportJson(JSON.stringify({ schema: 'wrong/1', counts: {} })).ok, false);
  assert.equal(parseReportJson(JSON.stringify({ schema: EXPECTED_REPORT_SCHEMA })).ok, false);
});

test('parseRecordsJsonl handles valid NDJSON and skips malformed lines cleanly', () => {
  const ndjson = [
    JSON.stringify({ file: 'sanitized/opd/a.csv', loc: 'row:0', patient: 'PSN-AAAAAA' }),
    'not-valid-json',
    JSON.stringify({ file: 'sanitized/fhir/b.json', loc: 'doc', patient: null }),
    JSON.stringify({ file: 'sanitized/lab/c.txt', loc: 'doc', patient: 'PSN-AAAAAA' })
  ].join('\n');

  const res = parseRecordsJsonl(ndjson);
  assert.equal(res.ok, true);
  assert.equal(res.summary.totalRecords, 3);
  assert.equal(res.summary.malformedLines, 1);
  assert.equal(res.summary.linkedCount, 2);
  assert.equal(res.summary.unlinkedCount, 1);
  assert.equal(res.summary.distinctPsns, 1);
  assert.equal(res.summary.fhirRecordCount, 1);
});

test('sanitizeDisplayPath strips traversal segments and normalizes Windows backslashes', () => {
  assert.equal(sanitizeDisplayPath('..\\sanitized\\opd/note.txt'), 'sanitized/opd/note.txt');
  assert.equal(sanitizeDisplayPath(''), null);
});

test('buildSafeExportSummary includes zero secrets and matches schema metadata', () => {
  const exported = buildSafeExportSummary(VERIFIED_BENCHMARK_SNAPSHOT);
  assert.equal(exported.schema, EXPECTED_REPORT_SCHEMA);
  assert.equal(exported.counts.files_total, 200);
  const text = JSON.stringify(exported);
  assert.equal(text.includes('RAKSHA_SECRET'), false);
});

test('frontend covers all 18 technologies and 10 pipeline stages with zero macOS paths or localStorage usage', () => {
  assert.equal(TECH_STACK_ITEMS.length, 18);
  assert.equal(PIPELINE_STAGES.length, 10);

  function walk(dir) {
    let files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) files = files.concat(walk(full));
      else if (/\.(js|jsx|css|html)$/.test(entry.name)) files.push(full);
    }
    return files;
  }

  for (const file of walk(FRONTEND_SRC)) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(content.includes('/Users' + '/'), false, `Found macOS path in ${file}`);
    assert.equal(content.includes('dangerouslySetInnerHTML'), false, `Found unsafe HTML injection in ${file}`);
    assert.equal(/\blocalStorage\s*(\.|\[)/.test(content), false, `Found localStorage API call in ${file}`);
    assert.equal(/\bsessionStorage\s*(\.|\[)/.test(content), false, `Found sessionStorage API call in ${file}`);
    assert.equal(/\bconsole\.log\s*\(/.test(content), false, `Found console.log in ${file}`);
  }
});

test('data display modules contain zero raw markdown backtick strings or secrets', () => {
  const dataFiles = ['demoData.js', 'pipelineData.js', 'techStackData.js'].map((f) =>
    path.join(FRONTEND_SRC, 'data', f)
  );
  for (const file of dataFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(content.includes('`'), false, `Found literal backtick in ${file}`);
    assert.equal(content.includes('RAKSHA_SECRET='), false, `Found secret assignment in ${file}`);
  }
});

test('parseRecordsJsonl rejects pure malformed or empty inputs gracefully', () => {
  assert.equal(parseRecordsJsonl('').ok, false);
  assert.equal(parseRecordsJsonl('   \n  ').ok, false);
  assert.equal(parseRecordsJsonl('not-json\n{"missing_file": 1}').ok, false);
});

test('real workspace out/report.json and out/records.jsonl parse cleanly if present locally', () => {
  const reportPath = path.resolve(__dirname, '../../out/report.json');
  const recordsPath = path.resolve(__dirname, '../../out/records.jsonl');
  if (fs.existsSync(reportPath) && fs.existsSync(recordsPath)) {
    const rep = parseReportJson(fs.readFileSync(reportPath, 'utf8'));
    const rec = parseRecordsJsonl(fs.readFileSync(recordsPath, 'utf8'));
    assert.equal(rep.ok, true);
    assert.equal(rec.ok, true);
    assert.equal(rep.report.counts.files_total, 200);
    assert.equal(rec.summary.totalRecords, 824);
    assert.equal(rep.report.evaluation.pii_leakage_pct, null);
  }
});
