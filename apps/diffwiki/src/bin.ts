import { createProgram } from './cli';
import { configureCliLogging } from './logging';

// Configure LogTape sinks BEFORE parsing/actions, so startup logs (and any
// plugin diagnostics forwarded by diffwiki-core) are captured at the level
// requested via -v/--log/DIFFWIKI_LOG. The stderr sink never writes to stdout.
configureCliLogging(process.argv);

// Normal commands initialize and guard ~/.diffwiki inside createProgram() via
// withErrors(), while maintenance commands (update, migrate, doctor, ui down,
// ui status) bypass the strict version guard so users can diagnose or migrate.
await createProgram().parseAsync(process.argv);
