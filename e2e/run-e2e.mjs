#!/usr/bin/env node
import { createTestContext } from './harness/test-context.mjs';
import { getTier1Tests } from './tier1-features.mjs';
import { getTier2Tests } from './tier2-boundaries.mjs';
import { getTier3Tests } from './tier3-combinations.mjs';
import { getTier4Tests } from './tier4-scenarios.mjs';

// Parse command line arguments
const args = process.argv.slice(2);
const options = {
  tier: 'all',
  feature: null,
  scenario: null,
  json: false,
  selfTest: false,
};

for (const arg of args) {
  if (arg.startsWith('--tier=')) {
    options.tier = arg.split('=')[1];
  } else if (arg.startsWith('--feature=')) {
    options.feature = arg.split('=')[1].toUpperCase();
  } else if (arg.startsWith('--scenario=')) {
    options.scenario = arg.split('=')[1].toUpperCase();
  } else if (arg === '--json') {
    options.json = true;
  } else if (arg === '--self-test') {
    options.selfTest = true;
  }
}

async function main() {
  const startTime = Date.now();

  let allTests = [];

  const t1 = getTier1Tests();
  const t2 = getTier2Tests();
  const t3 = getTier3Tests();
  const t4 = getTier4Tests();

  if (options.tier === 'all' || options.tier === '1') allTests.push(...t1);
  if (options.tier === 'all' || options.tier === '2') allTests.push(...t2);
  if (options.tier === 'all' || options.tier === '3') allTests.push(...t3);
  if (options.tier === 'all' || options.tier === '4') allTests.push(...t4);

  if (options.feature) {
    allTests = allTests.filter((t) => t.feature && t.feature.includes(options.feature));
  }
  if (options.scenario) {
    allTests = allTests.filter((t) => t.id === options.scenario);
  }

  if (!options.json) {
    console.log('='.repeat(78));
    console.log(`Agent Company (智能体公司 v2.0) - Opaque-Box E2E Test Suite`);
    console.log(`Total selected test cases: ${allTests.length} (Tier: ${options.tier})`);
    console.log('='.repeat(78));
  }

  const ctx = await createTestContext({ mode: 'auto' });

  const results = {
    total: allTests.length,
    passed: 0,
    failed: 0,
    skipped: 0,
    tests: [],
  };

  try {
    for (const test of allTests) {
      const testStart = Date.now();
      try {
        await test.run(ctx);
        const duration = Date.now() - testStart;
        results.passed++;
        results.tests.push({
          id: test.id,
          tier: test.tier,
          feature: test.feature,
          title: test.title,
          status: 'PASSED',
          durationMs: duration,
        });
        if (!options.json) {
          console.log(`✓ [Tier ${test.tier}] ${test.id}: ${test.title} (${duration}ms)`);
        }
      } catch (err) {
        const duration = Date.now() - testStart;
        results.failed++;
        results.tests.push({
          id: test.id,
          tier: test.tier,
          feature: test.feature,
          title: test.title,
          status: 'FAILED',
          error: err.message,
          stack: err.stack,
          durationMs: duration,
        });
        if (!options.json) {
          console.error(`✗ [Tier ${test.tier}] ${test.id}: ${test.title} (${duration}ms)`);
          console.error(`  Error: ${err.message}`);
        }
      }
    }
  } finally {
    await ctx.stop();
  }

  const totalDuration = Date.now() - startTime;

  if (options.json) {
    console.log(JSON.stringify({ ...results, durationMs: totalDuration }, null, 2));
  } else {
    console.log('='.repeat(78));
    console.log(`Test Execution Summary:`);
    console.log(`  Passed:  ${results.passed} / ${results.total}`);
    console.log(`  Failed:  ${results.failed} / ${results.total}`);
    console.log(`  Time:    ${(totalDuration / 1000).toFixed(2)}s`);
    console.log('='.repeat(78));
  }

  if (results.failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('Fatal Test Runner Error:', err);
  process.exit(2);
});
