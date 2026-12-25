// Gate 4: Targeted Mutation Testing (12 P0/P1 Mutants on holdem-core.js)
// Runs inside an isolated temp copy so the repository is never modified.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const baseSrc = readFileSync(join(root, 'holdem-core.js'), 'utf8');

const mutants = [
  { id: 'M01-wheel-disabled', from: 'if ((mask & 0x403c) === 0x403c) return 5;', to: 'if (false) return 5;' },
  { id: 'M02-sd-wheel-disabled', from: 'if ((mask & 0x43c0) === 0x43c0) return 9;', to: 'if (false) return 9;' },
  { id: 'M03-sd-flush-full-swap', from: 'if (c === 5) c = 6;\n      else if (c === 6) c = 5;', to: 'if (false) c = 6;' },
  { id: 'M04-flush-threshold', from: 'if (_suitCounts[s] >= 5)', to: 'if (_suitCounts[s] >= 6)' },
  { id: 'M05-sidepot-folded-contrib', from: 'if (players[i].totalContrib >= lvl) {', to: 'if (!players[i].folded && players[i].totalContrib >= lvl) {' },
  { id: 'M06-incomplete-raise-reopen', from: 'const raiseReopened = p.actedRaiseId !== state.raiseId;', to: 'const raiseReopened = true;' },
  { id: 'M07-headsup-sb-bb-swap', from: 'const sbSeat = n === 2 ? dealer : (dealer + 1) % n;', to: 'const sbSeat = (dealer + 1) % n;' },
  { id: 'M08-pot-limit-max-broken', from: 'maxTo = Math.min(allInTo, state.currentBet + potAfterCall);', to: 'maxTo = allInTo;' },
  { id: 'M09-limit-cap-disabled', from: 'if (isLimit && state.raisesThisStreet >= state.rules.limitCap) canBetOrRaise = false;', to: 'if (false) canBetOrRaise = false;' },
  { id: 'M10-uncalled-refund-skipped', from: 'if (top.p.totalContrib > secondContrib) {', to: 'if (false) {' },
  { id: 'M11-zero-peek-hole-leak', from: 'hole: canSee ? p.hole.slice() : [],', to: 'hole: p.hole.slice(),' },
  { id: 'M12-terminal-lock-off', from: 'if (state.ended) throw new Error(\'Hand already ended\');', to: 'if (false) throw new Error(\'Hand already ended\');' }
];

let killed = 0;
const survivors = [];
const tmp = mkdtempSync(join(tmpdir(), 'txh-mut-'));
try {
  cpSync(join(root, 'holdem-ai.js'), join(tmp, 'holdem-ai.js'));
  cpSync(join(root, 'tools', 'test-differential.mjs'), join(tmp, 'test-differential.mjs'));
  cpSync(join(root, 'tools', 'test-properties.mjs'), join(tmp, 'test-properties.mjs'));
  // Patch relative import paths inside copied test scripts
  for (const tf of ['test-differential.mjs', 'test-properties.mjs']) {
    const p = join(tmp, tf);
    writeFileSync(p, readFileSync(p, 'utf8').replaceAll("'../holdem-core.js'", "'./holdem-core.js'").replaceAll("'../holdem-ai.js'", "'./holdem-ai.js'"));
  }

  for (const m of mutants) {
    if (!baseSrc.includes(m.from)) {
      survivors.push(m.id + ' (pattern not found)');
      continue;
    }
    writeFileSync(join(tmp, 'holdem-core.js'), baseSrc.replace(m.from, m.to));
    let died = false;
    for (const testFile of ['test-differential.mjs', 'test-properties.mjs']) {
      try {
        execFileSync(process.execPath, [join(tmp, testFile)], { stdio: 'ignore', timeout: 15000 });
      } catch {
        died = true;
        break;
      }
    }
    if (died) killed++;
    else survivors.push(m.id);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (survivors.length) {
  console.error(`FAIL mutation: ${killed}/${mutants.length} killed; survivors=${survivors.join(', ')}`);
  process.exit(1);
}
console.log(`PASS mutation: ${killed}/${mutants.length} killed (100%)`);
