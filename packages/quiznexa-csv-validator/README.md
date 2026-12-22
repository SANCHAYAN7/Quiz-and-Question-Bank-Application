# Quiznexa CSV Validator

An offline, zero-dependency preflight checker for scheduled-exam MCQ CSV imports in Quiznexa. It does not upload files, use credentials, or connect to the Quiznexa backend.

## Usage

Configure the `@sanchayan7` scope to use GitHub Packages and authenticate with a GitHub account that has access to the package. Then run:

```sh
npm install -g @sanchayan7/quiznexa-csv-validator
quiznexa-csv-validator questions.csv
```

The program exits with `0` for a valid CSV, `1` for an invalid or unreadable file, or `2` for incorrect usage. It only reports the question count or a validation error; it does not print questions or answer keys.

The accepted columns are `subject,difficulty,prompt,a,b,c,d,correct`. The scheduled-exam uploader accepts 1–100 questions, optional recognized headers, Easy/Medium/Hard difficulty, and correct choices A–D or 1–4. The portal and server remain the final authority when creating an exam.

## JavaScript API

```js
const {readScheduledCsv} = require('@sanchayan7/quiznexa-csv-validator');
const questions = readScheduledCsv(csvText);
```

The package is intentionally limited to local CSV validation; it includes no question banks, student data, exam sessions, or production configuration.
