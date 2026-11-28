import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PRONUNCIATION_CASES, PRONUNCIATION_DATASET_POLICY } from '../tests/fixtures/pronunciationCases';

const outputPath = resolve(process.argv[2] || 'tests/fixtures/pronunciation-audio/manifest.json');
const items = PRONUNCIATION_CASES.flatMap((entry) => entry.methods
  .filter((method) => method.wavPath)
  .map((method) => ({
    id: method.wavPath!.split('/').at(-1)!.replace(/\.wav$/u, ''),
    category: entry.category,
    originalText: method.speechText,
    inayaText: method.speechText,
  })));

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, JSON.stringify({ policy: PRONUNCIATION_DATASET_POLICY, count: items.length, items }, null, 2), 'utf8');
console.log(`Wrote ${items.length} local Inaya audio cases.`);
