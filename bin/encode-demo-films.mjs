#!/usr/bin/env node

// The `encode-demo-films` command. The logic lives in `src/demo-films/encode-demo-films-cli.ts`, built into `dist/`.
import process from 'node:process';

import { runEncodeDemoFilmsCli } from '../dist/lib/esm/demo-films/encode-demo-films-cli.mjs';

process.exitCode = await runEncodeDemoFilmsCli(process.argv.slice(2));
