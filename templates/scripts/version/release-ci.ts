import { runReleaseCiCli } from '@mnaoumov/obsidian-dev-toolkit/release-ci-cli';
import process from 'node:process';

process.exitCode = await runReleaseCiCli(process.argv.slice(2));
