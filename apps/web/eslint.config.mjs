import parser from '@typescript-eslint/parser'

export default [{
  files: ['src/**/*.{ts,tsx}'],
  languageOptions: { parser },
  rules: {
    'no-debugger': 'error',
    'no-duplicate-imports': 'error',
    'no-unreachable': 'error',
    'no-constant-binary-expression': 'error',
  },
}]
