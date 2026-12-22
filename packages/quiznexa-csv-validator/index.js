'use strict';

// Match the validation performed by the scheduled-exam upload in index.html.
function readScheduledCsv(csv) {
  const rows = [];
  let row = [], value = '', quoted = false, afterQuote = false;
  const cell = () => { row.push(value.trim()); value = ''; afterQuote = false; };
  const line = () => { cell(); if (row.some(Boolean)) rows.push(row); row = []; };
  const text = csv.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[index+1] === '"') { value += '"'; index++; }
      else { quoted = false; afterQuote = true; }
    } else if (char === ',') cell();
    else if (char === '\n') line();
    else if (char === '"' && !value && !afterQuote) quoted = true;
    else if (afterQuote || char === '"') throw Error('Check the quotation marks in the CSV.');
    else value += char;
  }
  if (quoted) throw Error('A quoted CSV field was left open.');
  line();
  const fields = ['subject','difficulty','prompt','a','b','c','d','correct'];
  const aliases = {
    question:'prompt', questiontext:'prompt', topic:'subject', level:'difficulty',
    optiona:'a', optionb:'b', optionc:'c', optiond:'d',
    option1:'a', option2:'b', option3:'c', option4:'d',
    correctanswer:'correct', correctoption:'correct', answer:'correct',
  };
  const first = rows[0]?.map(field => {
    const key = field.toLowerCase().replace(/[\s_-]/g,'');
    return Object.hasOwn(aliases,key) ? aliases[key] : key;
  }) || [];
  const hasHeader = first.length === fields.length && fields.every(field => first.includes(field));
  const header = hasHeader ? first : fields;
  if (hasHeader) rows.shift();
  if (!hasHeader && first.filter(field => fields.includes(field)).length >= 3) {
    const missing = fields.filter(field => !first.includes(field));
    throw Error('Check the CSV header.' + (missing.length ? ' Missing columns: ' + missing.join(', ') + '.' : ' Remove duplicate or extra columns.'));
  }
  if (rows.length < 1 || rows.length > 100) throw Error('Upload between 1 and 100 questions.');
  return rows.map((values,index) => {
    const item = Object.fromEntries(fields.map(field => [field, values[header.indexOf(field)]]));
    const correct = item.correct?.toUpperCase();
    item.correct = /^[A-D]$/.test(correct || '') ? correct.charCodeAt(0)-64 :
      /^[1-4]$/.test(correct || '') ? Number(correct) : 0;
    item.difficulty = ['Easy','Medium','Hard'].find(level => level.toLowerCase() === item.difficulty?.toLowerCase());
    if (values.length !== fields.length || fields.some(field => !item[field] || String(item[field]).length>4000)) {
      throw Error('Check the question and answer on CSV row ' + (index+(hasHeader ? 2 : 1)) + '.');
    }
    return item;
  });
}

module.exports = {readScheduledCsv};
