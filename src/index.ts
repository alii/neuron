import { runEdge } from './edges/run.ts';
import { createStdioEdge } from './edges/stdio.ts';

await runEdge(({ stop }) =>
  createStdioEdge({ stdin: process.stdin, stdout: process.stdout, stop })
);
