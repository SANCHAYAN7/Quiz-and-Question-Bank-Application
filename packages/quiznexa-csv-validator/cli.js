#!/usr/bin/env node
'use strict';

const {readFileSync} = require('node:fs');
const {readScheduledCsv} = require('./index.js');

const args = process.argv.slice(2);
const usage = 'Usage: quiznexa-csv-validator <questions.csv>\nChecks scheduled-exam MCQ CSV files locally; nothing is uploaded.';
if (args.length === 1 && ['-h','--help'].includes(args[0])) {
  console.log(usage);
} else if (args.length !== 1) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    const questions = readScheduledCsv(readFileSync(args[0], 'utf8'));
    console.log(`Valid scheduled-exam CSV: ${questions.length} question${questions.length === 1 ? '' : 's'}.`);
  } catch (error) {
    console.error(`CSV validation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
