import js from '@eslint/js';
import functional from 'eslint-plugin-functional';
import tseslint from 'typescript-eslint';

const top =
  ':matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator';
const noGlobals = 'State belongs in a create function that can dispose it, not in a module.';

export default tseslint.config(
  { ignores: ['tools/oxlint/anti-slop'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['src/**/*.ts'],
    plugins: { functional },
    rules: {
      // Things that change go in a cell, from src/state/cell.ts.
      'functional/no-classes': 'error',
      'functional/no-let': 'error',
      'functional/no-this-expressions': 'error',
      'no-restricted-syntax': [
        'error',
        { selector: `${top} > NewExpression`, message: noGlobals },
        { selector: `${top} > ArrayExpression[elements.length=0]`, message: noGlobals },
        { selector: `${top} > ObjectExpression[properties.length=0]`, message: noGlobals },
      ],
      'no-restricted-globals': [
        'error',
        {
          name: 'process',
          message: 'Only the entry point may use process. Pass in what you need.',
        },
      ],
      'no-restricted-imports': ['error', { paths: ['process', 'node:process'] }],
    },
  },
  {
    files: ['src/index.ts', 'src/edges/run.ts'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-syntax': 'off' },
  },
  { files: ['src/state/cell.ts'], rules: { 'functional/no-let': 'off' } }
);
