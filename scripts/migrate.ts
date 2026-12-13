import { migrate } from '../server/migration.js';

try {
  const [input, output, mode, ...extra] = process.argv.slice(2);
  if (!input || !output || (mode && mode !== '--apply') || extra.length)
    throw new Error(
      'Usage: npm run migrate -- ABSOLUTE_INPUT ABSOLUTE_SIBLING_OUTPUT [--apply]',
    );
  console.log(
    JSON.stringify(await migrate(input, output, mode === '--apply'), null, 2),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
