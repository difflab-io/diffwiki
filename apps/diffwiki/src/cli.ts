import { Command } from 'commander';
import { registerCommands } from './cmd';
import { version } from './version';

// api -------------------------------------------------------------------------

/** Build a fresh command tree. A new instance per call keeps e2e runs isolated. */
export function createProgram(): Command {
  const program = new Command();
  program
    .name('diffwiki')
    .description('A git-based knowledge base')
    .version(version)
    .showHelpAfterError()
    .option('-v, --verbose', 'verbose logging (sets the log level to debug)')
    .option('--log <level>', 'log level: trace|debug|info|warning|error|fatal');

  program.action(() => {
    program.outputHelp();
  });

  registerCommands(program);

  return program;
}
