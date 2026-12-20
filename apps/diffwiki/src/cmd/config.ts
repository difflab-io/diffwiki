import type { Command } from 'commander';
import { getConfigValue, setConfigValue } from 'diffwiki-core';
import { withErrors } from '../runtime';

// api -------------------------------------------------------------------------

export function registerConfigCommands(program: Command): void {
  const config = program.command('config').description('Read and write diffwiki config');

  config
    .command('set')
    .description('Set a config value (e.g. defaultWiki, or defaultSearch <engine[:type]>)')
    .argument('<key>', 'config key')
    .argument('<value>', 'config value')
    .action(withErrors((key: string, value: string) => configSetAction(key, value)));

  config
    .command('get')
    .description('Read a config value')
    .argument('<key>', 'config key')
    .action(withErrors((key: string) => configGetAction(key)));
}

// helpers ---------------------------------------------------------------------

async function configSetAction(key: string, value: string): Promise<void> {
  await setConfigValue(key, value);
  console.log(`Set ${key} = ${value}`);
}

async function configGetAction(key: string): Promise<void> {
  const value = await getConfigValue(key);
  console.log(value ?? '(unset)');
}
